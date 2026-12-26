use super::*;
use serde_json::json;
use std::{fs::OpenOptions, io::Write};
use uuid::Uuid;

struct Home(PathBuf);
impl Home {
    fn new() -> Self {
        let p = std::env::temp_dir().join(format!("pip-test-{}", Uuid::new_v4()));
        fs::create_dir(&p).unwrap();
        Self(p)
    }
    fn file(&self, name: &str, s: &str) -> PathBuf {
        let p = self.0.join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, s).unwrap();
        p
    }
    fn report(&self, c: &mut Cache) -> Reports {
        let range: Vec<i64> = (0..8).map(|i| i as i64 * 86400 + 1).collect();
        let end = range[7] - 1;
        c.read(
            &self.0,
            vec![
                Kind::Codex,
                Kind::Grok,
                Kind::Opus,
                Kind::Deepseek,
                Kind::Agy,
            ],
            range,
            end,
        )
    }
}
impl Drop for Home {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}
fn event(day: u8, cumulative: u64, used: u64) -> String {
    let row = json!({"type":"event_msg","timestamp":format!("1970-01-{day:02}T08:00:00Z"),"payload":{"type":"token_count",
        "info":{"last_token_usage":{"input_tokens":used-1,"output_tokens":1,"cached_input_tokens":4,"total_tokens":used},
        "total_token_usage":{"total_tokens":cumulative}}}});
    format!("{row}\n")
}
fn ctx(model: &str) -> String {
    format!(
        "{}\n",
        json!({"type":"turn_context","timestamp":"1970-01-01T08:00:00Z","payload":{"model":model}})
    )
}

#[test]
fn codex_counts_per_call_across_days_forks_and_resets() {
    let h = Home::new();
    let mut c = Cache::default();
    let data = [
        event(5, 1030, 30),
        event(6, 1030, 30),
        event(6, 1070, 40),
        event(7, 20, 20),
    ]
    .concat();
    h.file(".codex/sessions/1970/01/05/rollout-original.jsonl", &data);
    h.file(".codex/archived_sessions/rollout-copy.jsonl", &data);
    let r = h.report(&mut c);
    assert_eq!(
        r[&Kind::Codex]
            .days
            .iter()
            .map(|v| v.map(Counts::total))
            .collect::<Vec<_>>(),
        vec![None, None, None, None, Some(30), Some(40), Some(20)]
    );
    assert_eq!(r[&Kind::Codex].days[5].unwrap().cached, 4);
    assert!(!r[&Kind::Codex].partial);
}

#[test]
fn incremental_incomplete_lines_rotation_and_model_routing() {
    let h = Home::new();
    let mut c = Cache::default();
    let path = h.file(
        ".codex/sessions/rollout-1.jsonl",
        &[
            event(6, 10, 10),
            ctx("deepseek-v4"),
            event(7, 22, 12).trim().to_string(),
        ]
        .concat(),
    );
    let r = h.report(&mut c);
    assert_eq!(r[&Kind::Deepseek].last, None);
    assert!(c.files[&path].ledger.offset < fs::metadata(&path).unwrap().len());
    let mut file = OpenOptions::new().append(true).open(&path).unwrap();
    writeln!(file).unwrap();
    write!(file, "{}{}", ctx("claude-opus-5-5"), event(7, 52, 30)).unwrap();
    file.flush().unwrap();
    drop(file);
    for _ in 0..2 {
        let r = h.report(&mut c);
        assert_eq!(r[&Kind::Deepseek].days[6].unwrap().total(), 12);
        assert_eq!(r[&Kind::Opus].days[6].unwrap().total(), 30);
        assert_eq!(r[&Kind::Codex].days[5].unwrap().total(), 10);
        assert!(r[&Kind::Codex].days[6].is_none());
    }
    fs::write(path, event(7, 22, 22)).unwrap();
    let r = h.report(&mut c);
    assert_eq!(r[&Kind::Codex].days[6].unwrap().total(), 22);
    assert!(r[&Kind::Deepseek].last.is_none());
}

#[test]
fn grok_turns_not_summary_or_reasoning_twice() {
    let h = Home::new();
    let mut c = Cache::default();
    let turn = json!({"turnNumber":1,"endedAt":"1970-01-07T02:30:00+08:00","inputTokens":500,
        "outputTokens":100,"totalTokens":600,"cachedReadTokens":160,"reasoningTokens":20});
    let next = json!({"turnNumber":2,"endedAt":"1970-01-07T03:00:00Z","inputTokens":7,"outputTokens":5,"totalTokens":12});
    let mut log =
        json!({"sessionId":"fake","session":{"totalTokens":612},"turns":[turn,turn,next]});
    let p = h.file(".grok/sessions/project/1/usage.json", &log.to_string());
    let r = h.report(&mut c);
    let g = &r[&Kind::Grok];
    assert_eq!(
        g.days[5],
        Some(Counts {
            input: 500,
            output: 100,
            cached: 160,
            other: 0
        })
    );
    assert_eq!(g.days[6].unwrap().total(), 12);
    assert!(!g.partial);
    for bad in [
        json!(-1),
        json!(2.5),
        json!(9223372036854775807_u64),
        json!("5"),
        json!(null),
    ] {
        log["turns"][0]["outputTokens"] = bad;
        fs::write(&p, log.to_string()).unwrap();
        let r = h.report(&mut c);
        assert!(r[&Kind::Grok].partial);
        assert_eq!(r[&Kind::Grok].last, None);
    }
}

#[cfg(unix)]
#[test]
fn messages_are_ignored_and_only_totals_are_serialized() {
    let h = Home::new();
    let mut c = Cache::default();
    let chat = json!({"type":"assistant","timestamp":"1970-01-07T08:00:00Z","message":{"id":"sensitive-id",
        "model":"claude-opus-5-5","content":"private text","usage":{"cache_creation_input_tokens":4,"cache_read_input_tokens":8,"input_tokens":6,"output_tokens":2}}});
    h.file(
        ".claude/projects/demo/a.jsonl",
        &format!("{chat}\n{chat}\n"),
    );
    let x = h.file("hidden.txt", &event(6, 33, 33));
    let link = h.file(".codex/sessions/other.jsonl", "ignored");
    std::os::unix::fs::symlink(x, link.with_file_name("rollout-link.jsonl")).unwrap();
    h.file(
        ".codex/sessions/rollout-noise.jsonl",
        &format!(
            "{{\"type\":\"response_item\",\"body\":{}}}\n",
            json!(event(7, 123, 123))
        ),
    );
    let r = h.report(&mut c);
    assert!(r[&Kind::Codex].last.is_none());
    assert_eq!(
        r[&Kind::Opus].days[6],
        Some(Counts {
            input: 18,
            output: 2,
            cached: 8,
            other: 0
        })
    );
    let s = serde_json::to_string(&r).unwrap();
    for field in ["private", "sensitive", "usage.json", "/.claude", "message"] {
        assert!(!s.contains(field))
    }
}
#[cfg(target_os = "macos")]
#[test]
fn agy_reads_only_finished_metadata_and_deduplicates_calls() {
    let h = Home::new();
    let mut c = Cache::default();
    let p = h.file(".gemini/antigravity-cli/conversations/t.db", "");
    {
        let db = rusqlite::Connection::open(p).unwrap();
        db.execute_batch(
            "CREATE TABLE steps(step_type INTEGER,status INTEGER,metadata BLOB);
          INSERT INTO steps VALUES(15,3,x'420208634a0b100b1808200228045a012a');
          INSERT INTO steps VALUES(15,3,x'420208634a0b100b1808200228045a012a');
          INSERT INTO steps VALUES(15,1,x'00');
          INSERT INTO steps VALUES(23,3,x'00');",
        )
        .unwrap();
    }
    let r = h.report(&mut c);
    assert_eq!(r[&Kind::Agy].days[0].unwrap().total(), 25);
    assert!(!r[&Kind::Agy].partial);
}
#[test]
fn codex_unallocated_usage_stays_separate() {
    let h = Home::new();
    let row = json!({"type":"event_msg","timestamp":"1970-01-07T09:00:00Z","payload":{"type":"token_count","info":{
        "last_token_usage":{"input_tokens":0,"output_tokens":0,"total_tokens":47},"total_token_usage":{"total_tokens":47}}}});
    h.file(
        ".codex/sessions/rollout-1.jsonl",
        &format!("{row}\n{row}\n"),
    );
    let r = h.report(&mut Cache::default());
    assert_eq!(
        r[&Kind::Codex].days[6],
        Some(Counts {
            input: 0,
            output: 0,
            cached: 0,
            other: 47
        })
    );
    assert!(!r[&Kind::Codex].partial);
}

#[test]
fn invalid_ranges_rejected_without_touching_home() {
    assert!(usage(vec!["codex".into()], vec![i64::MAX; 8]).is_err());
    assert!(usage(vec!["codex".into()], vec![1; 10]).is_err());
    assert!(usage(vec!["codex".into()], vec![1; 32]).is_err());
    assert!(Counts::new(2, 3, 5).is_none());
    assert!(Counts::new(u64::MAX, 1, 0).is_none());
}

#[test]
fn thirty_day_and_seven_day_overlap_are_identical() {
    let h = Home::new();
    let range30: Vec<i64> = (0..31).map(|i| i as i64 * 86400 + 1).collect();
    let range7: Vec<i64> = range30[23..].to_vec();
    let now = range30[30] - 1;
    let lines = [event(5, 50, 50), event(25, 100, 50), event(30, 150, 50)].concat();
    h.file(".codex/sessions/rollout-30d.jsonl", &lines);
    let mut c = Cache::default();
    let r30 = c.read(&h.0, vec![Kind::Codex], range30, now);
    let r7 = c.read(&h.0, vec![Kind::Codex], range7, now);
    assert_eq!(r30[&Kind::Codex].days.len(), 30);
    assert_eq!(r7[&Kind::Codex].days.len(), 7);
    assert_eq!(&r30[&Kind::Codex].days[23..], &r7[&Kind::Codex].days[..]);
}

#[test]
fn codex_cumulative_dedupe_and_generic_claude_excluded() {
    let h = Home::new();
    let mut c = Cache::default();
    // Q11: cumulative 100, 100, 150 (with delta 50) -> total strictly 150
    let lines = [event(6, 100, 100), event(6, 100, 100), event(6, 150, 50)].concat();
    h.file(".codex/sessions/rollout-q11.jsonl", &lines);
    // Q14: generic Claude model label must NOT be attributed to Opus 5.5
    let generic = json!({"type":"assistant","timestamp":"1970-01-07T08:00:00Z","message":{"id":"gen-1",
        "model":"claude-3-sonnet","usage":{"input_tokens":50,"output_tokens":10}}});
    h.file(
        ".claude/projects/demo/generic.jsonl",
        &format!("{generic}\n"),
    );
    let r = h.report(&mut c);
    assert_eq!(r[&Kind::Codex].days[5].unwrap().total(), 150);
    assert_eq!(r[&Kind::Opus].last, None);
}

#[test]
fn claude_code_general_models_stay_separate_from_opus_without_double_counting() {
    let h = Home::new();
    let mut c = Cache::default();
    let sonnet = json!({"type":"assistant","timestamp":"1970-01-07T08:00:00Z","message":{"id":"gen-sonnet",
        "model":"claude-sonnet-4","usage":{"input_tokens":30,"output_tokens":10}}});
    let opus = json!({"type":"assistant","timestamp":"1970-01-07T09:00:00Z","message":{"id":"gen-opus55",
        "model":"claude-opus-5-5","usage":{"input_tokens":50,"output_tokens":20}}});
    h.file(
        ".claude/projects/demo/mixed.jsonl",
        &format!("{sonnet}\n{opus}\n"),
    );
    let range: Vec<i64> = (0..8).map(|i| i as i64 * 86400 + 1).collect();
    let end = range[7] - 1;
    let r = c.read(&h.0, vec![Kind::Claude, Kind::Opus], range, end);
    assert_eq!(r[&Kind::Claude].days[6].unwrap().total(), 40);
    assert_eq!(r[&Kind::Opus].days[6].unwrap().total(), 70);
    assert!(!r[&Kind::Claude].partial);
    assert!(!r[&Kind::Opus].partial);
}

#[test]
fn grok_cross_midnight_and_missing_details_rejected() {
    let h = Home::new();
    let mut c = Cache::default();
    let log = json!({
        "sessionId": "q12",
        "session": {"totalTokens": 100},
        "turns": [
            {"turnNumber": 1, "endedAt": "1970-01-06T10:00:00Z", "inputTokens": 15, "outputTokens": 5, "totalTokens": 20},
            {"turnNumber": 2, "endedAt": "1970-01-06T22:00:00Z", "inputTokens": 20, "outputTokens": 10, "totalTokens": 30},
            {"turnNumber": 3, "endedAt": "1970-01-07T02:00:00Z", "inputTokens": 40, "outputTokens": 10, "totalTokens": 50}
        ]
    });
    let p = h.file(".grok/sessions/q12/usage.json", &log.to_string());
    let r = h.report(&mut c);
    assert_eq!(r[&Kind::Grok].days[5].unwrap().total(), 50);
    assert_eq!(r[&Kind::Grok].days[6].unwrap().total(), 50);
    // Delete details -> must NOT fabricate daily split
    let empty_turns = json!({"sessionId": "q12", "session": {"totalTokens": 100}, "turns": []});
    fs::write(&p, empty_turns.to_string()).unwrap();
    let r2 = h.report(&mut c);
    assert!(r2[&Kind::Grok].partial);
    assert!(r2[&Kind::Grok].days[5].is_none());
    assert!(r2[&Kind::Grok].days[6].is_none());
}

#[test]
fn yesterday_same_time_handles_normal_zero_base_and_partial() {
    let h = Home::new();
    let range: Vec<i64> = (0..8).map(|i| i as i64 * 86400 + 1).collect();
    // now = day 7 at 06:00 -> elapsed = 6h (21600s)
    let now = range[6] + 21600;
    // Case 1: yesterday event at 04:00 (before cutoff) and 10:00 (after cutoff)
    let early = json!({"type":"event_msg","timestamp":"1970-01-06T04:00:00Z","payload":{"type":"token_count",
        "info":{"last_token_usage":{"input_tokens":30,"output_tokens":10,"cached_input_tokens":0,"total_tokens":40},
        "total_token_usage":{"total_tokens":40}}}});
    let late = json!({"type":"event_msg","timestamp":"1970-01-06T10:00:00Z","payload":{"type":"token_count",
        "info":{"last_token_usage":{"input_tokens":60,"output_tokens":20,"cached_input_tokens":0,"total_tokens":80},
        "total_token_usage":{"total_tokens":120}}}});
    let p = h.file(
        ".codex/sessions/rollout-yday.jsonl",
        &format!("{early}\n{late}\n"),
    );
    let mut c = Cache::default();
    let r1 = c.read(&h.0, vec![Kind::Codex], range.clone(), now);
    assert_eq!(r1[&Kind::Codex].yesterday_same_time, Some(40));
    assert_eq!(r1[&Kind::Codex].days[5].unwrap().total(), 120);

    // Case 2: only late yesterday event -> yesterday_same_time must be Some(0) (zero base, not missing!)
    fs::write(&p, format!("{late}\n")).unwrap();
    let r2 = c.read(&h.0, vec![Kind::Codex], range.clone(), now);
    assert_eq!(r2[&Kind::Codex].yesterday_same_time, Some(0));

    // Case 3: partial/malformed line -> degraded to None
    fs::write(
        &p,
        format!("{early}\n{{\"type\":\"event_msg\",\"payload\":{{\"type\":\"token_count\"}}}}\n"),
    )
    .unwrap();
    let r3 = c.read(&h.0, vec![Kind::Codex], range, now);
    assert!(r3[&Kind::Codex].partial);
    assert_eq!(r3[&Kind::Codex].yesterday_same_time, None);
}

#[test]
fn q09_dst_fallback_two_distinct_0130_instants_both_counted() {
    let h = Home::new();
    // 2026-11-01 in America/New_York is a 25-hour civil day: [04:00Z .. next day 05:00Z)
    let start = chrono::DateTime::parse_from_rfc3339("2026-11-01T00:00:00-04:00")
        .unwrap()
        .timestamp();
    let end = chrono::DateTime::parse_from_rfc3339("2026-11-02T00:00:00-05:00")
        .unwrap()
        .timestamp();
    assert_eq!(end - start, 25 * 3600);
    let mut range: Vec<i64> = (0..6).map(|i| start - (6 - i) * 86400).collect();
    range.push(start);
    range.push(end);
    range.push(end + 86400);
    let ev1 = json!({"type":"event_msg","timestamp":"2026-11-01T01:30:00-04:00","payload":{"type":"token_count",
        "info":{"last_token_usage":{"input_tokens":10,"output_tokens":5,"cached_input_tokens":0,"total_tokens":15},
        "total_token_usage":{"total_tokens":15}}}});
    let ev2 = json!({"type":"event_msg","timestamp":"2026-11-01T01:30:00-05:00","payload":{"type":"token_count",
        "info":{"last_token_usage":{"input_tokens":20,"output_tokens":5,"cached_input_tokens":0,"total_tokens":25},
        "total_token_usage":{"total_tokens":40}}}});
    h.file(
        ".codex/sessions/rollout-dst.jsonl",
        &format!("{ev1}\n{ev2}\n"),
    );
    let mut c = Cache::default();
    let r = c.read(&h.0, vec![Kind::Codex], range, end + 100);
    assert_eq!(r[&Kind::Codex].days[6].unwrap().total(), 40);
    assert!(!r[&Kind::Codex].partial);
}

#[cfg(target_os = "macos")]
#[test]
fn q17_sqlite_concurrent_wal_writer_does_not_corrupt_or_double_count() {
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };
    use std::time::Duration;

    let h = Home::new();
    let p = h.file(".gemini/antigravity-cli/conversations/concurrent.db", "");
    let db = rusqlite::Connection::open(&p).unwrap();
    db.execute_batch(
        "PRAGMA journal_mode=WAL;
         CREATE TABLE steps(step_type INTEGER, status INTEGER, metadata BLOB);",
    )
    .unwrap();
    // Pre-insert row 0 so the table exists and WAL file is active before concurrent reads.
    let make_blob = |id: u8| -> Vec<u8> {
        // field 8: { field 1: 99 }, field 9: { f2=11, f3=8, f4=2, f5=4, f11=[id] } -> 25 tokens each
        vec![66, 2, 8, 99, 74, 11, 16, 11, 24, 8, 32, 2, 40, 4, 90, 1, id]
    };
    db.execute(
        "INSERT INTO steps VALUES(15, 3, ?1)",
        rusqlite::params![make_blob(1)],
    )
    .unwrap();

    let done = Arc::new(AtomicBool::new(false));
    let done_writer = Arc::clone(&done);
    let writer_path = p.clone();
    let writer = std::thread::spawn(move || {
        let wdb = rusqlite::Connection::open(&writer_path).unwrap();
        wdb.busy_timeout(Duration::from_millis(200)).unwrap();
        for id in 2_u8..=25 {
            wdb.execute(
                "INSERT INTO steps VALUES(15, 3, ?1)",
                rusqlite::params![make_blob(id)],
            )
            .unwrap();
            std::thread::sleep(Duration::from_millis(1));
        }
        done_writer.store(true, Ordering::Release);
    });

    let mut c = Cache::default();
    let mut prev_total = 0_u64;
    while !done.load(Ordering::Acquire) {
        let r = h.report(&mut c);
        if let Some(day) = r[&Kind::Agy].days[0] {
            let t = day.total();
            assert!(t >= prev_total, "total regressed during concurrent read");
            assert!(t <= 25 * 25, "total exceeded expected upper bound");
            prev_total = t;
        }
    }
    writer.join().unwrap();

    // Verify DB integrity and idempotent final reads.
    let integrity: String = db
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .unwrap();
    assert_eq!(integrity, "ok");
    drop(db);

    let r1 = h.report(&mut c);
    let r2 = h.report(&mut c);
    assert_eq!(r1[&Kind::Agy].days[0].unwrap().total(), 25 * 25);
    assert_eq!(r2[&Kind::Agy].days[0].unwrap().total(), 25 * 25);
    assert!(!r1[&Kind::Agy].partial);
    assert!(!r2[&Kind::Agy].partial);
}

#[test]
#[ignore]
fn bench_token_scanner_four_tiers() {
    use std::time::Instant;
    let base = 1_700_000_000_i64;
    let range: Vec<i64> = (0..8).map(|i| base + (i as i64 - 6) * 86400).collect();
    let now = range[6] + 3600;
    for (tier, files, per_file, expect_partial) in [
        ("small", 5, 10, false),
        ("typical", 40, 50, false),
        ("near_cap", 150, 200, false),
        ("over_cap", 250, 500, true),
    ] {
        let h = Home::new();
        for f in 0..files {
            let mut s = String::with_capacity(per_file * 200);
            for e in 0..per_file {
                let ts = chrono::DateTime::from_timestamp(range[6] + (e as i64 % 3000), 0)
                    .unwrap()
                    .to_rfc3339();
                let cum = f as u64 * 10_000 + (e as u64 + 1) * 100;
                s.push_str(&format!(
                    "{{\"type\":\"event_msg\",\"timestamp\":\"{ts}\",\"payload\":{{\"type\":\"token_count\",\"info\":{{\"last_token_usage\":{{\"input_tokens\":80,\"output_tokens\":20,\"cached_input_tokens\":10,\"total_tokens\":100}},\"total_token_usage\":{{\"total_tokens\":{cum}}}}}}}}}\n"
                ));
            }
            h.file(&format!(".codex/sessions/rollout-{f:04}.jsonl"), &s);
        }
        let mut c = Cache::default();
        let t0 = Instant::now();
        let r1 = c.read(&h.0, vec![Kind::Codex], range.clone(), now);
        let cold_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let t1 = Instant::now();
        let r2 = c.read(&h.0, vec![Kind::Codex], range.clone(), now);
        let warm_ms = t1.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(r1[&Kind::Codex].days, r2[&Kind::Codex].days);
        assert_eq!(r1[&Kind::Codex].partial, expect_partial);
        println!(
            "BENCH tier={tier} files={files} events={} cold_ms={cold_ms:.2} warm_ms={warm_ms:.2} partial={} total={}",
            files * per_file,
            r1[&Kind::Codex].partial,
            r1[&Kind::Codex].days[6].map_or(0, Counts::total)
        );
    }
}

#[test]
fn project_sanitization_handles_unix_windows_cjk_and_rejects_traversal() {
    assert_eq!(
        sanitize_project("/Users/alice/work/my-app/").as_deref(),
        Some("my-app")
    );
    assert_eq!(
        sanitize_project(r"C:\Users\bob\repo\win-app\").as_deref(),
        Some("win-app")
    );
    assert_eq!(sanitize_project("."), None);
    assert_eq!(sanitize_project(".."), None);
    assert_eq!(sanitize_project("/Users/alice/."), None);
    assert_eq!(sanitize_project("/Users/alice/.."), None);
    assert_eq!(sanitize_project(r"C:\"), None);
    assert_eq!(sanitize_project("D:"), None);
    assert_eq!(sanitize_project("   "), None);
    assert_eq!(sanitize_project("/tmp/a\x00b\nc").as_deref(), Some("abc"));

    let long_cjk = format!("/Users/alice/{}", "额".repeat(45));
    let sanitized = sanitize_project(&long_cjk).unwrap();
    assert_eq!(sanitized.chars().count(), 40);
    assert_eq!(sanitized, "额".repeat(40));
}

#[test]
fn projects_aggregate_safely_omit_when_empty_and_preserve_dedupe() {
    let h = Home::new();
    let mut c = Cache::default();
    let meta = format!(
        "{}\n",
        json!({"type":"session_meta","timestamp":"1970-01-05T08:00:00Z","payload":{"cwd":"/Users/secretuser/work/alpha/"}})
    );
    let switch = format!(
        "{}\n",
        json!({"type":"turn_context","timestamp":"1970-01-06T08:00:00Z","payload":{"model":"gpt-5","cwd":r"C:\Users\bob\projects\beta\"}})
    );
    let data = [meta, event(5, 30, 30), switch, event(6, 70, 40)].concat();
    h.file(".codex/sessions/rollout-proj-1.jsonl", &data);
    // Duplicate archived copy under a different cwd must still deduplicate identically.
    let copy_meta = format!(
        "{}\n",
        json!({"type":"session_meta","timestamp":"1970-01-05T08:00:00Z","payload":{"cwd":"/Users/other/gamma"}})
    );
    h.file(
        ".codex/archived_sessions/rollout-proj-copy.jsonl",
        &[copy_meta, event(5, 30, 30)].concat(),
    );

    // Claude with missing cwd on second streaming update preserves first cwd,
    // and never uses `.claude/projects/` encoded folder name.
    let c1 = json!({"type":"assistant","timestamp":"1970-01-07T08:00:00Z","cwd":"/Users/secretuser/code/delta","message":{"id":"msg-1","model":"claude-sonnet-4","usage":{"input_tokens":10,"output_tokens":5}}});
    let c2 = json!({"type":"assistant","timestamp":"1970-01-07T08:00:00Z","message":{"id":"msg-1","model":"claude-sonnet-4","usage":{"input_tokens":20,"output_tokens":10}}});
    h.file(
        ".claude/projects/-Users-secretuser-encoded-folder/sess.jsonl",
        &format!("{c1}\n{c2}\n"),
    );

    let range: Vec<i64> = (0..8).map(|i| i as i64 * 86400 + 1).collect();
    let end = range[7] - 1;
    let r = c.read(
        &h.0,
        vec![
            Kind::Codex,
            Kind::Claude,
            Kind::Grok,
            Kind::Opus,
            Kind::Deepseek,
            Kind::Agy,
        ],
        range,
        end,
    );

    assert_eq!(r[&Kind::Codex].projects["alpha"].total(), 30);
    assert_eq!(r[&Kind::Codex].projects["beta"].total(), 40);
    assert!(!r[&Kind::Codex].projects.contains_key("gamma"));
    assert_eq!(r[&Kind::Codex].days[4].unwrap().total(), 30);
    assert_eq!(r[&Kind::Codex].days[5].unwrap().total(), 40);

    assert_eq!(r[&Kind::Claude].projects["delta"].total(), 30);
    assert_eq!(r[&Kind::Claude].projects.len(), 1);
    assert!(r[&Kind::Grok].projects.is_empty());

    let serialized = serde_json::to_string(&r).unwrap();
    for forbidden in ["secretuser", "/Users/", r"C:\", "encoded-folder", "bob"] {
        assert!(!serialized.contains(forbidden), "leaked {forbidden}");
    }
    let val = serde_json::to_value(&r).unwrap();
    assert!(val["grok"].get("projects").is_none());
    assert!(val["codex"].get("projects").is_some());
}

#[test]
fn project_sanitization_rejects_home_and_system_dirs() {
    assert_eq!(sanitize_project("/Users/alice"), None);
    assert_eq!(sanitize_project("/home/bob"), None);
    assert_eq!(sanitize_project(r"C:\Users\alice\"), None);
    assert_eq!(sanitize_project(r"C:\Users"), None);
    assert_eq!(sanitize_project("/Users"), None);
    assert_eq!(sanitize_project("/home"), None);
    assert_eq!(sanitize_project("/root"), None);
    assert_eq!(sanitize_project("/tmp"), None);
    assert_eq!(
        sanitize_project("/Users/alice/my-repo").as_deref(),
        Some("my-repo")
    );
    assert_eq!(
        sanitize_project_with_home("/srv/custom/alice/", Some(Path::new("/srv/custom/alice"))),
        None
    );
    assert_eq!(
        sanitize_project_with_home(
            "/srv/custom/alice/proj",
            Some(Path::new("/srv/custom/alice"))
        )
        .as_deref(),
        Some("proj")
    );
}

#[test]
fn claude_oversized_user_line_does_not_mark_partial() {
    let h = Home::new();
    let mut c = Cache::default();
    let big_user = format!(
        "{{\"type\":\"user\",\"timestamp\":\"1970-01-07T07:00:00Z\",\"message\":{{\"role\":\"user\",\"content\":\"{}\"}}}}\n",
        "x".repeat(1_200_000)
    );
    let spaced_user = format!(
        "{{\"type\": \"user\", \"timestamp\":\"1970-01-07T07:30:00Z\",\"message\":{{\"role\":\"user\",\"content\":\"{}\"}}}}\n",
        "y".repeat(1_200_000)
    );
    let reply = json!({
        "type": "assistant",
        "timestamp": "1970-01-07T08:00:00Z",
        "cwd": "/Users/alice/my-repo",
        "message": {
            "id": "msg-big-user",
            "model": "claude-sonnet-4",
            "usage": {"input_tokens": 12, "output_tokens": 8}
        }
    });
    h.file(
        ".claude/projects/demo/big.jsonl",
        &format!("{big_user}{spaced_user}{reply}\n"),
    );
    let range: Vec<i64> = (0..8).map(|i| i as i64 * 86400 + 1).collect();
    let end = range[7] - 1;
    let r = c.read(&h.0, vec![Kind::Claude], range, end);
    assert!(!r[&Kind::Claude].partial);
    assert_eq!(r[&Kind::Claude].days[6].unwrap().total(), 20);
    assert_eq!(r[&Kind::Claude].projects["my-repo"].total(), 20);
}

#[test]
fn claude_long_prefix_and_incomplete_eof_line_are_handled() {
    let h = Home::new();
    let mut c = Cache::default();
    let long_cwd = format!("/Users/alice/projects/{}", "deep-".repeat(120));
    let long_prefix_row = format!(
        "{{\"parentUuid\":\"11111111-1111-4111-8111-111111111111\",\"cwd\":\"{long_cwd}\",\"type\":\"assistant\",\"timestamp\":\"1970-01-07T08:00:00Z\",\"message\":{{\"id\":\"msg-long-prefix\",\"model\":\"claude-sonnet-4\",\"usage\":{{\"input_tokens\":30,\"output_tokens\":10}}}}}}"
    );
    let partial_no_nl = format!(
        "{{\"padding\":\"{}\",\"type\":\"assistant\",\"timestamp\":\"1970-01-07T08:10:00Z\",\"message\":{{\"id\":\"msg-tail\",\"model\":\"claude-sonnet-4\",\"usage\":{{\"input_tokens\":5,\"output_tokens\":5}}}}}}",
        "z".repeat(600)
    );
    let rel = ".claude/projects/demo/long.jsonl";
    h.file(rel, &format!("{long_prefix_row}\n{partial_no_nl}"));
    let range: Vec<i64> = (0..8).map(|i| i as i64 * 86400 + 1).collect();
    let end = range[7] - 1;
    let first = c.read(&h.0, vec![Kind::Claude], range.clone(), end);
    assert_eq!(first[&Kind::Claude].days[6].unwrap().total(), 40);

    // Finish the trailing row with a newline and ensure it is picked up without skipping.
    use std::io::Write;
    let mut f = fs::OpenOptions::new()
        .append(true)
        .open(h.0.join(rel))
        .unwrap();
    writeln!(f).unwrap();
    f.flush().unwrap();
    drop(f);
    let second = c.read(&h.0, vec![Kind::Claude], range, end);
    assert_eq!(second[&Kind::Claude].days[6].unwrap().total(), 50);
}

#[test]
fn routed_usage_is_counted_once_even_without_a_dedicated_model_account() {
    let home = Home::new();
    let data = [ctx("claude-opus-5-5"), event(6, 42, 42)].concat();
    home.file(".codex/sessions/rollout-routed.jsonl", &data);
    home.file(".codex/archived_sessions/rollout-copy.jsonl", &data);
    let mut cache = Cache::default();
    let range: Vec<i64> = (0..8).map(|i| i * 86400 + 1).collect();
    let now = range[7] - 1;
    let local = cache.read(&home.0, vec![Kind::Codex], range.clone(), now);
    assert_eq!(local[&Kind::Codex].days[5].map(Counts::total), Some(42));
    let split = cache.read(&home.0, vec![Kind::Codex, Kind::Opus], range, now);
    assert_eq!(split[&Kind::Opus].days[5].map(Counts::total), Some(42));
    assert!(split[&Kind::Codex].days[5].is_none());
}

#[test]
fn extended_breakdown_is_deduplicated_and_does_not_reveal_raw_model_or_path() {
    let h = Home::new();
    let mut cache = Cache::default();
    let row = json!({"type":"assistant","timestamp":"1970-01-07T08:00:00Z",
        "cwd":"/private/hidden/Studio","message":{"id":"secret-id","model":"claude-sonnet-private",
        "content":"private text","usage":{"input_tokens":12,"output_tokens":2,"cache_read_input_tokens":3,"cache_creation_input_tokens":4}}});
    h.file(".claude/projects/demo/a.jsonl", &format!("{row}\n{row}\n"));
    let range: Vec<i64> = (0..63).map(|i| i * 86400 + 1).collect();
    let end = range[62] - 1;
    let r = cache.read(&h.0, vec![Kind::Claude], range, end);
    let report = &r[&Kind::Claude];
    assert_eq!(report.facets.len(), 1);
    let f = &report.facets[0];
    assert_eq!((f.model, f.day, f.events), ("Claude Sonnet", 6, 1));
    assert_eq!(f.project.as_deref(), Some("Studio"));
    assert_eq!(f.counts.total(), 21);
    assert_eq!(f.counts.cached, 3);
    assert_eq!(f.cache_write, Some(4));
    assert_eq!(report.days[6], Some(f.counts));
    let serialized = serde_json::to_string(report).unwrap();
    for text in ["secret-id", "private", "hidden", "content"] {
        assert!(!serialized.contains(text));
    }
}

#[test]
fn breakdown_preserves_series_when_appending_to_a_cached_session() {
    let h = Home::new();
    let mut cache = Cache::default();
    let path = h.file(
        ".codex/sessions/rollout-model.jsonl",
        &[ctx("gpt-6.3-astra"), event(5, 30, 30)].concat(),
    );
    let range: Vec<i64> = (0..63).map(|i| i * 86400 + 1).collect();
    let end = range[62] - 1;
    cache.read(&h.0, vec![Kind::Codex], range.clone(), end);
    let mut file = OpenOptions::new().append(true).open(path).unwrap();
    file.write_all(
        [
            event(5, 79, 49),
            ctx("user-private-alias"),
            event(7, 139, 60),
        ]
        .concat()
        .as_bytes(),
    )
    .unwrap();
    let r = cache.read(&h.0, vec![Kind::Codex], range, end);
    let report = &r[&Kind::Codex];
    assert_eq!(report.facets.len(), 2);
    assert_eq!(report.facets[0].model, "GPT-6.3");
    assert_eq!(report.facets[0].events, 2);
    assert_eq!(report.facets[0].counts.total(), 79);
    assert_eq!(report.facets[1].model, "unknown");
    assert_eq!(report.facets[1].cache_write, None);
    assert!(!serde_json::to_string(report)
        .unwrap()
        .contains("user-private-alias"));
}

#[test]
fn bounded_breakdown_does_not_truncate_daily_totals() {
    let h = Home::new();
    let mut cache = Cache::default();
    let mut scan = Scan {
        home: &h.0,
        range: (0..63).map(|i| i * 86400 + 1).collect(),
        now: 62 * 86400,
        old: &mut cache,
        next: Cache::default(),
        seen: HashSet::new(),
        result: BTreeMap::from([(
            Kind::Codex,
            Report {
                days: vec![None; 62],
                ..Report::default()
            },
        )]),
        visited: 0,
        facet_index: HashMap::new(),
    };
    for i in 0..=MAX_FACETS_PER_REPORT {
        scan.add(
            Event {
                model: ModelSeries::Unknown,
                cache_write: None,
                cache_read_known: true,
                kind: Kind::Codex,
                at: 3600,
                key: i as u64,
                counts: Counts::new(1, 0, 0).unwrap(),
                project: None,
            },
            Some(&format!("p{i}")),
            Format::Codex,
        );
    }
    let r = &scan.result[&Kind::Codex];
    assert!(r.facet_partial);
    assert_eq!(r.facets.len(), MAX_FACETS_PER_REPORT);
    assert_eq!(r.days[0].unwrap().total(), MAX_FACETS_PER_REPORT as u64 + 1);
}

#[test]
fn cache_fields_distinguish_unreported_from_explicit_zero() {
    let home = Home::new();
    let log = concat!(
        r#"{"type":"assistant","timestamp":"1970-01-07T08:00:00Z","message":{"id":"m1","model":"claude-sonnet-4","usage":{"input_tokens":3,"output_tokens":1}}}"#,
        "\n",
        r#"{"type":"assistant","timestamp":"1970-01-08T08:00:00Z","message":{"id":"m2","model":"claude-sonnet-4","usage":{"input_tokens":3,"output_tokens":1,"cache_creation_input_tokens":0,"cache_read_input_tokens":0}}}"#,
        "\n"
    );
    home.file(".claude/projects/demo/a.jsonl", log);
    let range: Vec<_> = (0..63).map(|i| i * 86400 + 1).collect();
    let now = range[62] - 1;
    let reports = Cache::default().read(&home.0, vec![Kind::Claude], range, now);
    let rows = &reports[&Kind::Claude].facets;
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].cache_write, None);
    assert!(!rows[0].cache_read_known);
    assert!(rows[1].cache_read_known);
    assert!(reports[&Kind::Claude].cache_missing[6]);
    assert!(!reports[&Kind::Claude].cache_missing[7]);
    assert_eq!(rows[1].cache_write, Some(0));
    assert_eq!(rows[0].counts.total(), 4);
}
