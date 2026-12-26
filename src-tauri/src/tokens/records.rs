//! Stream local counters only. Do not deserialize transcript bodies into a JSON tree.
use super::{fingerprint, Counts, Event, Format, Kind, Ledger};
use chrono::DateTime;
use serde::Deserialize;
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
use std::{
    collections::HashMap,
    fs::OpenOptions,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::Path,
};

#[cfg(target_os = "macos")]
fn has_token(haystack: &[u8], needle: &[u8]) -> bool {
    memchr::memmem::find(haystack, needle).is_some()
}
#[cfg(not(target_os = "macos"))]
fn has_token(haystack: &[u8], needle: &[u8]) -> bool {
    !needle.is_empty() && haystack.windows(needle.len()).any(|w| w == needle)
}

fn millis(text: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(text)
        .ok()
        .map(|v| v.timestamp_millis())
        .filter(|&v| v > 0)
}
fn routed(model: &str) -> Option<Kind> {
    let id = model.to_ascii_lowercase().replace(['.', '_', ' '], "-");
    if id.contains("deepseek") {
        Some(Kind::Deepseek)
    } else if id.contains("opus-5-5") || id.contains("opus5-5") {
        Some(Kind::Opus)
    } else {
        None
    }
}
#[derive(Deserialize)]
struct Envelope<T> {
    timestamp: String,
    #[serde(rename = "type")]
    tag: String,
    payload: T,
}
#[derive(Deserialize)]
struct Context {
    model: Option<String>,
    #[serde(default)]
    cwd: Option<String>,
}
#[derive(Deserialize)]
struct Payload {
    #[serde(rename = "type")]
    tag: String,
    info: Option<Info>,
}
#[derive(Deserialize)]
struct Info {
    total_token_usage: Option<Cumulative>,
    last_token_usage: Last,
}
#[derive(Deserialize)]
struct Cumulative {
    total_tokens: u64,
}
#[derive(Deserialize)]
struct Last {
    input_tokens: u64,
    output_tokens: u64,
    total_tokens: u64,
    #[serde(default)]
    cached_input_tokens: Option<u64>,
}

fn codex(line: &[u8], context: bool, l: &mut Ledger, home: Option<&Path>) -> Option<()> {
    if context {
        let Ok(v) = serde_json::from_slice::<Envelope<Context>>(line) else {
            // Unrelated session_meta lines may omit Context fields; don't mark token counts partial.
            return if has_token(line, br#""session_meta""#) {
                Some(())
            } else {
                None
            };
        };
        if v.tag == "session_meta" {
            if v.payload.cwd.is_some() {
                l.current_project = l.intern_project(v.payload.cwd.as_deref(), home);
            }
        } else if v.tag == "turn_context" {
            l.current_model = super::model_series(v.payload.model.as_deref().unwrap_or_default());
            l.kind = v
                .payload
                .model
                .as_deref()
                .and_then(routed)
                .unwrap_or_default();
            if v.payload.cwd.is_some() {
                l.current_project = l.intern_project(v.payload.cwd.as_deref(), home);
            }
        }
        return Some(());
    }
    let v: Envelope<Payload> = serde_json::from_slice(line).ok()?;
    if v.tag != "event_msg" || v.payload.tag != "token_count" {
        return Some(());
    }
    let Some(info) = v.payload.info else {
        return Some(());
    };
    let stamp = millis(&v.timestamp)?;
    let cursor = info.total_token_usage.map(|v| v.total_tokens);
    // The CLI also emits a copy of the last reading on rate-limit changes.
    // Forks and compactions can start with a non-zero inherited total.
    if cursor.is_some() && cursor == l.previous {
        return Some(());
    }
    let t = info.last_token_usage;
    let mut counts = Counts::new(
        t.input_tokens,
        t.output_tokens,
        t.cached_input_tokens.unwrap_or(0),
    )?;
    if counts.total() == 0 && t.total_tokens <= 100_000_000 {
        counts.other = t.total_tokens;
    } else if counts.total() != t.total_tokens {
        return None;
    }
    l.previous = cursor;
    l.push(Event {
        at: stamp / 1000,
        kind: l.kind,
        model: l.current_model,
        cache_read_known: t.cached_input_tokens.is_some(),
        cache_write: None,
        key: fingerprint(("codex", stamp, cursor, counts)),
        counts,
        project: l.current_project,
    });
    Some(())
}

#[derive(Deserialize)]
struct ClaudeRecord {
    #[serde(rename = "type")]
    tag: String,
    timestamp: String,
    #[serde(default)]
    cwd: Option<String>,
    message: ClaudeMessage,
}
#[derive(Deserialize)]
struct ClaudeMessage {
    id: Option<String>,
    model: Option<String>,
    usage: Option<ClaudeCount>,
}
#[derive(Deserialize)]
struct ClaudeCount {
    input_tokens: u64,
    output_tokens: u64,
    #[serde(default)]
    cache_creation_input_tokens: Option<u32>,
    #[serde(default)]
    cache_read_input_tokens: Option<u64>,
}
fn claude(line: &[u8], l: &mut Ledger, home: Option<&Path>) -> Option<()> {
    let v: ClaudeRecord = serde_json::from_slice(line).ok()?;
    if v.tag != "assistant" {
        return Some(());
    }
    let m = v.message;
    let model = m.model.as_deref().unwrap_or("");
    let kind = match routed(model) {
        Some(k) => k,
        None if model.to_ascii_lowercase().contains("claude") => Kind::Claude,
        None => return Some(()),
    };
    let Some(u) = m.usage else { return Some(()) };
    let at = millis(&v.timestamp)? / 1000;
    let key = fingerprint(("claude", m.id.filter(|id| !id.is_empty())?));
    let input = u
        .input_tokens
        .checked_add(u.cache_read_input_tokens.unwrap_or(0))?
        .checked_add(u64::from(u.cache_creation_input_tokens.unwrap_or(0)))?;
    let counts = Counts::new(
        input,
        u.output_tokens,
        u.cache_read_input_tokens.unwrap_or(0),
    )?;
    let project = l.intern_project(v.cwd.as_deref(), home);
    let event = Event {
        model: super::model_series(model),
        cache_write: u.cache_creation_input_tokens,
        cache_read_known: u.cache_read_input_tokens.is_some(),
        at,
        kind,
        key,
        counts,
        project,
    };
    if let Some(current) = l.events.iter_mut().rev().find(|e| e.key == key) {
        if counts.total() >= current.counts.total() {
            let kept_project = event.project.or(current.project);
            *current = event;
            current.project = kept_project;
        }
    } else {
        l.push(event)
    }
    Some(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokLog {
    session_id: String,
    session: GrokTotal,
    turns: Vec<GrokTurn>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokTotal {
    total_tokens: u64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokTurn {
    turn_number: u64,
    ended_at: String,
    input_tokens: u64,
    output_tokens: u64,
    total_tokens: u64,
    #[serde(default)]
    cached_read_tokens: Option<u64>,
}

fn grok(log: GrokLog, l: &mut Ledger) -> Option<()> {
    if log.session_id.is_empty() || log.session_id.len() > 200 {
        return None;
    }
    let mut turns = HashMap::new();
    for row in log.turns {
        let counts = Counts::new(
            row.input_tokens,
            row.output_tokens,
            row.cached_read_tokens.unwrap_or(0),
        )?;
        if row.total_tokens != counts.total() {
            return None;
        }
        let e = Event {
            kind: Kind::Grok,
            model: super::ModelSeries::Unknown,
            cache_read_known: row.cached_read_tokens.is_some(),
            cache_write: None,
            at: millis(&row.ended_at)? / 1000,
            counts,
            key: fingerprint((&log.session_id, row.turn_number)),
            project: None,
        };
        if turns
            .insert(row.turn_number, e)
            .is_some_and(|other| other != e)
        {
            return None;
        }
    }
    // The session summary has no daily attribution. Use it as a checksum only.
    if turns.values().map(|e| e.counts.total()).sum::<u64>() != log.session.total_tokens {
        return None;
    }
    for event in turns.into_values() {
        l.push(event)
    }
    Some(())
}

fn skip_to_newline(input: &mut impl BufRead) -> std::io::Result<(usize, bool)> {
    let mut skipped = 0usize;
    loop {
        let buf = input.fill_buf()?;
        if buf.is_empty() {
            return Ok((skipped, false));
        }
        if let Some(pos) = buf.iter().position(|&b| b == b'\n') {
            let n = pos + 1;
            input.consume(n);
            return Ok((skipped + n, true));
        }
        let n = buf.len();
        input.consume(n);
        skipped += n;
    }
}

fn lines(
    mut input: impl BufRead,
    fmt: Format,
    l: &mut Ledger,
    home: Option<&Path>,
) -> std::io::Result<()> {
    const SNIFF_BYTES: u64 = 4096;
    const MAX_LINE: u64 = 1024 * 1024;
    let mut buf = Vec::with_capacity(4096);
    loop {
        buf.clear();
        let mut size = input
            .by_ref()
            .take(SNIFF_BYTES)
            .read_until(b'\n', &mut buf)?;
        if size == 0 {
            break;
        }
        let context = fmt == Format::Codex
            && (has_token(&buf, br#""turn_context""#) || has_token(&buf, br#""session_meta""#));
        let wanted = context
            || match fmt {
                Format::Codex => {
                    has_token(&buf, br#""event_msg""#) && has_token(&buf, br#""token_count""#)
                }
                Format::Claude => {
                    let is_user = has_token(&buf, br#""type":"user""#)
                        || has_token(&buf, br#""type": "user""#);
                    let has_assistant = has_token(&buf, br#""assistant""#);
                    if is_user && !has_assistant {
                        false
                    } else {
                        has_assistant || has_token(&buf, br#""message""#)
                    }
                }
                _ => false,
            };
        if !buf.ends_with(b"\n") && wanted {
            size += input.by_ref().take(MAX_LINE).read_until(b'\n', &mut buf)?;
        }
        if !buf.ends_with(b"\n") {
            let (rest, found_nl) = skip_to_newline(&mut input)?;
            // Keep the previous offset if EOF was reached mid-write without a trailing newline.
            if !found_nl {
                break;
            }
            if wanted {
                l.partial = true
            }
            size += rest;
        } else if wanted {
            let ok = if fmt == Format::Codex {
                codex(&buf, context, l, home)
            } else {
                claude(&buf, l, home)
            };
            if ok.is_none() {
                l.partial = true
            }
        }
        l.offset += size as u64;
    }
    Ok(())
}

pub(super) fn scan(
    path: &Path,
    fmt: Format,
    size: u64,
    l: &mut Ledger,
    home: Option<&Path>,
) -> Result<(), ()> {
    #[cfg(not(unix))]
    {
        if !path.symlink_metadata().map_err(|_| ())?.is_file() {
            return Err(());
        }
    }
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    let mut f = opts.open(path).map_err(|_| ())?;
    if !f.metadata().map_err(|_| ())?.is_file() {
        return Err(());
    }
    if fmt == Format::Grok {
        if size > 8 * 1024 * 1024 {
            return Err(());
        }
        let mut bytes = Vec::new();
        f.take(size).read_to_end(&mut bytes).map_err(|_| ())?;
        return grok(serde_json::from_slice(&bytes).map_err(|_| ())?, l).ok_or(());
    }
    f.seek(SeekFrom::Start(l.offset)).map_err(|_| ())?;
    lines(
        BufReader::with_capacity(128 * 1024, f.take(size - l.offset)),
        fmt,
        l,
        home,
    )
    .map_err(|_| ())
}
