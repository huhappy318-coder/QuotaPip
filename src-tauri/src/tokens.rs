//! Local counters grouped by day, tool, model family and sanitized project name.
//! Never persist a transcript, file name, model alias, or per-turn identifier.
#[cfg(target_os = "macos")]
mod antigravity;
mod records;

use serde::Serialize;
#[cfg(unix)]
use std::os::unix::fs::MetadataExt;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs::{self, Metadata},
    hash::{DefaultHasher, Hash, Hasher},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_EVENTS: usize = 120_000;
const MAX_FILES: usize = 12_000;
const MAX_FACETS_PER_REPORT: usize = 4096;

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Hash, Ord, PartialOrd, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    #[default]
    Codex,
    Grok,
    Agy,
    Opus,
    Deepseek,
    Claude,
}
impl Kind {
    fn from_name(name: &str) -> Option<Self> {
        match name {
            "codex" => Some(Self::Codex),
            "grok" => Some(Self::Grok),
            "agy" => Some(Self::Agy),
            "opus" => Some(Self::Opus),
            "deepseek" => Some(Self::Deepseek),
            "claude" => Some(Self::Claude),
            _ => None,
        }
    }
}

/// Static model-series whitelist. Raw model names and aliases are classified
/// at parse time and never stored in the cache or serialized.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Hash, Ord, PartialOrd)]
enum ModelSeries {
    #[default]
    Unknown,
    Gpt63,
    Gpt6,
    Gpt55,
    Gpt5,
    DeepSeek,
    ClaudeOpus55,
    ClaudeOpus,
    ClaudeSonnet,
    ClaudeHaiku,
    Claude,
    Grok,
}
impl ModelSeries {
    fn as_str(self) -> &'static str {
        match self {
            Self::Unknown => "unknown",
            Self::Gpt63 => "GPT-6.3",
            Self::Gpt6 => "GPT-6",
            Self::Gpt55 => "GPT-5.5",
            Self::Gpt5 => "GPT-5",
            Self::DeepSeek => "DeepSeek",
            Self::ClaudeOpus55 => "Claude Opus 5.5",
            Self::ClaudeOpus => "Claude Opus",
            Self::ClaudeSonnet => "Claude Sonnet",
            Self::ClaudeHaiku => "Claude Haiku",
            Self::Claude => "Claude",
            Self::Grok => "Grok",
        }
    }
}
fn model_series(raw: &str) -> ModelSeries {
    let id = raw.to_ascii_lowercase().replace(['_', ' '], "-");
    let has = |pats: &[&str]| {
        pats.iter().any(|p| {
            id.strip_prefix(p)
                .is_some_and(|tail| tail.is_empty() || tail.starts_with(['-', '.']))
        })
    };
    if has(&["gpt-6-3", "gpt-6.3", "gpt6-3", "gpt6.3"]) {
        ModelSeries::Gpt63
    } else if has(&["gpt-6", "gpt6"]) {
        ModelSeries::Gpt6
    } else if has(&["gpt-5-5", "gpt-5.5", "gpt5-5", "gpt5.5"]) {
        ModelSeries::Gpt55
    } else if has(&["gpt-5", "gpt5"]) {
        ModelSeries::Gpt5
    } else if id.contains("deepseek") {
        ModelSeries::DeepSeek
    } else if has(&["opus-5-5", "opus5-5", "opus-5.5", "opus5.5"]) {
        ModelSeries::ClaudeOpus55
    } else if id.contains("opus") {
        ModelSeries::ClaudeOpus
    } else if id.contains("sonnet") {
        ModelSeries::ClaudeSonnet
    } else if id.contains("haiku") {
        ModelSeries::ClaudeHaiku
    } else if id.contains("grok") {
        ModelSeries::Grok
    } else if id.contains("claude") {
        ModelSeries::Claude
    } else {
        ModelSeries::Unknown
    }
}

#[derive(Default, Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
pub struct Counts {
    input: u64,
    output: u64,
    cached: u64,
    other: u64,
}
impl Counts {
    fn new(input: u64, output: u64, cached: u64) -> Option<Self> {
        (cached <= input && input <= 100_000_000 && output <= 100_000_000).then_some(Self {
            input,
            output,
            cached,
            other: 0,
        })
    }
    fn total(self) -> u64 {
        self.input + self.output + self.other
    }
    fn add(&mut self, c: Self) {
        self.input += c.input;
        self.output += c.output;
        self.cached += c.cached;
        self.other += c.other;
    }
}

#[derive(Debug, Serialize)]
struct Facet {
    day: usize,
    tool: Kind,
    model: &'static str,
    project: Option<String>,
    events: usize,
    #[serde(rename = "cacheWrite")]
    cache_write: Option<u64>,
    cache_read_known: bool,
    #[serde(flatten)]
    counts: Counts,
}

#[derive(Default, Debug, Serialize)]
pub struct Report {
    facets: Vec<Facet>,
    facet_partial: bool,
    cache_missing: Vec<bool>,
    days: Vec<Option<Counts>>,
    partial: bool,
    last: Option<i64>,
    yesterday_same_time: Option<u64>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    projects: BTreeMap<String, Counts>,
}

fn split_path_segments(raw: &str) -> Vec<String> {
    raw.chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .split(['/', '\\'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect()
}

fn is_win_drive_seg(seg: &str) -> bool {
    let bytes = seg.as_bytes();
    bytes.len() == 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

fn sanitize_project_with_home(raw: &str, home: Option<&Path>) -> Option<String> {
    let segs = split_path_segments(raw);
    if segs.is_empty() {
        return None;
    }
    if let Some(home_path) = home.and_then(Path::to_str) {
        let home_segs = split_path_segments(home_path);
        if !home_segs.is_empty() && segs.len() == home_segs.len() {
            let same = if cfg!(windows) {
                segs.iter()
                    .zip(&home_segs)
                    .all(|(a, b)| a.eq_ignore_ascii_case(b))
            } else {
                segs == home_segs
            };
            if same {
                return None;
            }
        }
    }
    if segs.len() == 2 && (segs[0].eq_ignore_ascii_case("users") || segs[0] == "home") {
        return None;
    }
    if segs.len() == 3 && is_win_drive_seg(&segs[0]) && segs[1].eq_ignore_ascii_case("users") {
        return None;
    }
    if segs.len() == 1
        && matches!(
            segs[0].to_ascii_lowercase().as_str(),
            "users" | "home" | "root" | "tmp"
        )
    {
        return None;
    }
    if segs.len() == 2 && is_win_drive_seg(&segs[0]) && segs[1].eq_ignore_ascii_case("users") {
        return None;
    }
    let seg = segs.last()?;
    let bytes = seg.as_bytes();
    let is_win_drive = bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':';
    if seg == "." || seg == ".." || is_win_drive || seg.ends_with(':') {
        return None;
    }
    let capped: String = seg.chars().take(40).collect();
    let final_name = capped.trim();
    if final_name.is_empty() {
        None
    } else {
        Some(final_name.to_owned())
    }
}

#[cfg(test)]
fn sanitize_project(raw: &str) -> Option<String> {
    sanitize_project_with_home(raw, None)
}

fn fingerprint(s: impl Hash) -> u64 {
    let mut h = DefaultHasher::new();
    s.hash(&mut h);
    h.finish()
}
#[derive(Clone, Copy, PartialEq, Debug)]
struct Event {
    model: ModelSeries,
    // Per-event counts are capped at 100M. Aggregate in u64 below.
    cache_write: Option<u32>,
    cache_read_known: bool,
    kind: Kind,
    at: i64,
    key: u64,
    counts: Counts,
    project: Option<u16>,
}

#[derive(Default)]
struct Ledger {
    events: Vec<Event>,
    offset: u64,
    previous: Option<u64>,
    kind: Kind,
    partial: bool,
    projects: Vec<String>,
    current_project: Option<u16>,
    current_model: ModelSeries,
}
impl Ledger {
    fn intern_project(&mut self, raw: Option<&str>, home: Option<&Path>) -> Option<u16> {
        let name = sanitize_project_with_home(raw?, home)?;
        if let Some(idx) = self.projects.iter().position(|p| p == &name) {
            return u16::try_from(idx).ok();
        }
        if self.projects.len() >= 64 {
            return None;
        }
        let idx = self.projects.len();
        self.projects.push(name);
        u16::try_from(idx).ok()
    }
    fn push(&mut self, e: Event) {
        if self.events.len() >= MAX_EVENTS {
            self.partial = true
        } else if e.counts.total() > 0 {
            self.events.push(e)
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Format {
    Codex,
    Grok,
    Agy,
    Claude,
}
impl Format {
    fn matches(self, name: &str) -> bool {
        match self {
            Self::Codex => name.starts_with("rollout-") && name.ends_with(".jsonl"),
            Self::Grok => name == "usage.json",
            Self::Agy => name.ends_with(".db"),
            Self::Claude => name.ends_with(".jsonl"),
        }
    }
    fn relevant(self, k: Kind) -> bool {
        match self {
            Self::Codex => matches!(k, Kind::Codex | Kind::Opus | Kind::Deepseek),
            Self::Grok => k == Kind::Grok,
            Self::Agy => k == Kind::Agy,
            Self::Claude => matches!(k, Kind::Claude | Kind::Opus | Kind::Deepseek),
        }
    }
}

#[derive(PartialEq, Default, Clone, Copy)]
struct Stamp {
    dev: u64,
    inode: u64,
    size: u64,
    mtime: i64,
    nanos: i64,
}
impl From<&Metadata> for Stamp {
    fn from(m: &Metadata) -> Self {
        #[cfg(unix)]
        {
            Self {
                dev: m.dev(),
                inode: m.ino(),
                size: m.len(),
                mtime: m.mtime(),
                nanos: m.mtime_nsec(),
            }
        }
        #[cfg(not(unix))]
        {
            let dur = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok());
            Self {
                dev: 0,
                inode: 0,
                size: m.len(),
                mtime: dur.map_or(0, |d| d.as_secs() as i64),
                nanos: dur.map_or(0, |d| i64::from(d.subsec_nanos())),
            }
        }
    }
}
struct FileData {
    stamp: Stamp,
    wal: Option<Stamp>,
    ledger: Ledger,
}
#[derive(Default)]
struct Cache {
    files: HashMap<PathBuf, FileData>,
}
type Reports = BTreeMap<Kind, Report>;

type FacetKey = (Kind, usize, Kind, ModelSeries, Option<String>);

struct Scan<'a> {
    home: &'a Path,
    range: Vec<i64>,
    now: i64,
    old: &'a mut Cache,
    next: Cache,
    seen: HashSet<(Kind, u64)>,
    result: Reports,
    visited: usize,
    facet_index: HashMap<FacetKey, usize>,
}
impl Scan<'_> {
    fn problem(&mut self, fmt: Format) {
        for (&k, r) in &mut self.result {
            if fmt.relevant(k) {
                r.partial = true;
            }
        }
    }
    fn add(&mut self, event: Event, project: Option<&str>, fmt: Format) {
        // Attribute a routed model to its own meter when selected, otherwise
        // keep it in the originating CLI. Never charge both for a single row.
        let tool = match fmt {
            Format::Codex => Kind::Codex,
            Format::Claude => Kind::Claude,
            Format::Grok => Kind::Grok,
            Format::Agy => Kind::Agy,
        };
        let meter = if self.result.contains_key(&event.kind) {
            event.kind
        } else {
            tool
        };
        let Some(r) = self.result.get_mut(&meter) else {
            return;
        };
        if event.at > self.now + 60 {
            r.partial = true;
            return;
        }
        let end = *self.range.last().unwrap_or(&0);
        if event.at < self.range[0] - 24 * 86400 || event.at >= end {
            return;
        }
        if self.seen.len() >= MAX_EVENTS {
            r.partial = true;
            return;
        }
        if !self.seen.insert((event.kind, event.key)) {
            return;
        }
        r.last = Some(r.last.unwrap_or(0).max(event.at));
        if event.at >= self.range[0] {
            let index = self.range.partition_point(|&d| d <= event.at) - 1;
            if let Some(slot) = r.days.get_mut(index) {
                slot.get_or_insert_with(Counts::default).add(event.counts);
                if !event.cache_read_known {
                    r.cache_missing.resize(r.days.len(), false);
                    r.cache_missing[index] = true;
                }
            }
            // Only the statistics and planning screens request the extended range.
            // Daily totals above remain authoritative even if the grouping cap is hit.
            if self.range.len() == 63 && !r.facet_partial {
                let key = (meter, index, tool, event.model, project.map(str::to_owned));
                if let Some(&i) = self.facet_index.get(&key) {
                    let group = &mut r.facets[i];
                    group.events += 1;
                    group.cache_read_known &= event.cache_read_known;
                    group.counts.add(event.counts);
                    group.cache_write = group
                        .cache_write
                        .zip(event.cache_write.map(u64::from))
                        .map(|(a, b)| a + b);
                } else if r.facets.len() >= MAX_FACETS_PER_REPORT {
                    r.facet_partial = true;
                } else {
                    self.facet_index.insert(key, r.facets.len());
                    r.facets.push(Facet {
                        day: index,
                        tool,
                        model: event.model.as_str(),
                        project: project.map(str::to_owned),
                        events: 1,
                        cache_write: event.cache_write.map(u64::from),
                        cache_read_known: event.cache_read_known,
                        counts: event.counts,
                    });
                }
            }
            if let Some(name) = project {
                r.projects
                    .entry(name.to_owned())
                    .or_default()
                    .add(event.counts);
            }
            let n = r.days.len();
            if n >= 2 && index == n - 2 {
                let today_start = self.range[n - 1];
                let yday_start = self.range[n - 2];
                let elapsed = (self.now - today_start)
                    .max(0)
                    .min(today_start - yday_start);
                if event.at < yday_start + elapsed {
                    *r.yesterday_same_time.get_or_insert(0) += event.counts.total();
                }
            }
        }
    }
    fn file(&mut self, path: PathBuf, fmt: Format, stamp: Stamp) {
        let wal = if fmt == Format::Agy {
            let p = path.with_extension("db-wal");
            match p.symlink_metadata() {
                Ok(m) if m.is_file() => Some(Stamp::from(&m)),
                Ok(_) => {
                    self.problem(fmt);
                    return;
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                Err(_) => {
                    self.problem(fmt);
                    return;
                }
            }
        } else {
            None
        };
        let earliest = if fmt == Format::Claude {
            self.range[0] - 24 * 86400
        } else {
            self.range[0]
        };
        if stamp.mtime.max(wal.map_or(0, |w| w.mtime)) < earliest {
            return;
        }
        let previous = self.old.files.remove(&path);
        let ledger = match previous {
            Some(old) if old.stamp == stamp && old.wal == wal => old.ledger,
            old => {
                // JSONL writers append. Never resume a rotated, shortened or replaced file.
                // On non-Unix platforms (no stable dev/inode check here), rescan safely on change.
                let prior = old.filter(|o| {
                    cfg!(unix)
                        && matches!(fmt, Format::Codex | Format::Claude)
                        && o.stamp.inode == stamp.inode
                        && o.stamp.dev == stamp.dev
                        && o.stamp.size < stamp.size
                        && o.stamp.mtime <= stamp.mtime
                });
                let mut l = prior.map(|o| o.ledger).unwrap_or_default();
                let read = match fmt {
                    #[cfg(target_os = "macos")]
                    Format::Agy => antigravity::scan(&path, &mut l),
                    #[cfg(not(target_os = "macos"))]
                    Format::Agy => Err(()),
                    other => records::scan(&path, other, stamp.size, &mut l, Some(self.home)),
                };
                if read.is_err() {
                    self.problem(fmt);
                    return;
                }
                l
            }
        };
        if ledger.partial {
            self.problem(fmt)
        }
        for &e in &ledger.events {
            let project = e
                .project
                .and_then(|idx| ledger.projects.get(idx as usize))
                .map(String::as_str);
            self.add(e, project, fmt)
        }
        self.next
            .files
            .insert(path, FileData { stamp, wal, ledger });
    }
    fn walk(&mut self, dir: &Path, fmt: Format, depth: u8) {
        if self.seen.len() >= MAX_EVENTS {
            self.problem(fmt);
            return;
        }
        let entries = match fs::read_dir(dir) {
            Ok(e) => e,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
            Err(_) => {
                self.problem(fmt);
                return;
            }
        };
        for entry in entries {
            self.visited += 1;
            if self.visited > MAX_FILES * 5
                || self.next.files.len() >= MAX_FILES
                || self.seen.len() >= MAX_EVENTS
            {
                self.problem(fmt);
                break;
            }
            let Ok(entry) = entry else {
                self.problem(fmt);
                continue;
            };
            let Ok(ty) = entry.file_type() else {
                self.problem(fmt);
                continue;
            };
            if ty.is_dir() && depth > 0 {
                self.walk(&entry.path(), fmt, depth - 1);
            } else if ty.is_file() {
                let name = entry.file_name();
                let Some(name) = name.to_str() else { continue };
                let packed = fmt == Format::Codex && name.ends_with(".jsonl.zst");
                if !fmt.matches(name) && !packed {
                    continue;
                }
                let path = entry.path();
                let Ok(m) = path.symlink_metadata() else {
                    self.problem(fmt);
                    continue;
                };
                if packed {
                    if Stamp::from(&m).mtime >= self.range[0] {
                        self.problem(fmt)
                    }
                } else {
                    self.file(path, fmt, Stamp::from(&m))
                }
            }
        }
    }
    fn source(&mut self, home: &Path, sub: &str, fmt: Format, depth: u8) {
        if !self.result.keys().any(|&k| fmt.relevant(k)) {
            return;
        }
        // SQLite NOFOLLOW checks every ancestor, including the system /var alias.
        // Resolve only the trusted root for SQLite. Keep JSONL cache paths stable.
        let mut dir = if fmt == Format::Agy {
            let Ok(dir) = home.canonicalize() else {
                self.problem(fmt);
                return;
            };
            dir
        } else {
            home.to_owned()
        };
        for part in sub.split('/') {
            dir.push(part);
            match dir.symlink_metadata() {
                Ok(m) if m.is_dir() => (),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
                _ => {
                    self.problem(fmt);
                    return;
                }
            }
        }
        self.walk(&dir, fmt, depth);
    }
}
impl Cache {
    fn read(&mut self, home: &Path, kinds: Vec<Kind>, range: Vec<i64>, now: i64) -> Reports {
        let day_count = range.len().saturating_sub(1);
        let result = kinds
            .into_iter()
            .map(|k| {
                (
                    k,
                    Report {
                        days: vec![None; day_count],
                        facets: Vec::new(),
                        facet_partial: false,
                        cache_missing: Vec::new(),
                        partial: false,
                        last: None,
                        yesterday_same_time: None,
                        projects: BTreeMap::new(),
                    },
                )
            })
            .collect();
        let mut scan = Scan {
            home,
            range,
            now,
            old: self,
            next: Self::default(),
            seen: HashSet::new(),
            visited: 0,
            facet_index: HashMap::new(),
            result,
        };
        scan.source(home, ".codex/sessions", Format::Codex, 3);
        scan.source(home, ".codex/archived_sessions", Format::Codex, 3);
        scan.source(home, ".grok/sessions", Format::Grok, 2);
        scan.source(home, ".claude/projects", Format::Claude, 3);
        #[cfg(target_os = "macos")]
        {
            scan.source(
                home,
                ".gemini/antigravity-cli/conversations",
                Format::Agy,
                0,
            );
            scan.source(home, ".gemini/antigravity/conversations", Format::Agy, 0);
        }
        for r in scan.result.values_mut() {
            if r.projects.len() > 32 {
                let mut ranked: Vec<(String, Counts)> =
                    std::mem::take(&mut r.projects).into_iter().collect();
                ranked.sort_by(|a, b| b.1.total().cmp(&a.1.total()).then_with(|| a.0.cmp(&b.0)));
                ranked.truncate(32);
                r.projects = ranked.into_iter().collect();
            }
            if r.partial {
                r.yesterday_same_time = None;
            } else {
                let n = r.days.len();
                if n >= 2 && r.days[n - 2].is_some() && r.yesterday_same_time.is_none() {
                    r.yesterday_same_time = Some(0);
                }
            }
        }
        *scan.old = scan.next;
        scan.result
    }
}

pub fn usage(names: Vec<String>, range: Vec<i64>) -> Result<Reports, String> {
    static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "time")?
        .as_secs() as i64;
    let len = range.len();
    if names.len() > 6
        || !matches!(len, 8 | 31 | 63)
        || range[0] < 1
        || range[len - 2] > now
        || range[len - 1] <= now
        || range
            .windows(2)
            .any(|s| !(22 * 3600..=26 * 3600).contains(&s[1].saturating_sub(s[0])))
    {
        return Err("invalid".into());
    }
    let kinds = names
        .iter()
        .map(|n| Kind::from_name(n).ok_or("invalid"))
        .collect::<Result<Vec<_>, _>>()?;
    let home = std::env::home_dir().ok_or("missing")?;
    let mut cache = CACHE
        .get_or_init(Mutex::default)
        .lock()
        .map_err(|_| "internal")?;
    Ok(cache.read(&home, kinds, range, now))
}

#[cfg(test)]
mod tests;
