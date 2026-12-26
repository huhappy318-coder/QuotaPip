use crate::source::{parse, Reading};
use keyring::Entry;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::PathBuf,
    process::{Command, Stdio},
    sync::{mpsc, Mutex, OnceLock},
    time::Duration,
};
use uuid::Uuid;

const MAX_BYTES: u64 = 1024 * 1024;

static ACTIVE_PIDS: OnceLock<Mutex<Vec<u32>>> = OnceLock::new();

fn active_pids() -> &'static Mutex<Vec<u32>> {
    ACTIVE_PIDS.get_or_init(|| Mutex::new(Vec::new()))
}

pub(crate) struct ChildGuard(u32);

impl ChildGuard {
    pub(crate) fn new(pid: u32) -> Self {
        if let Ok(mut pids) = active_pids().lock() {
            pids.push(pid);
        }
        Self(pid)
    }
}

impl Drop for ChildGuard {
    fn drop(&mut self) {
        if let Ok(mut pids) = active_pids().lock() {
            if let Some(pos) = pids.iter().position(|&p| p == self.0) {
                pids.swap_remove(pos);
            }
        }
    }
}

pub fn kill_active_children() {
    let pids = match active_pids().lock() {
        Ok(mut guard) => std::mem::take(&mut *guard),
        Err(_) => return,
    };
    #[cfg(unix)]
    for pid in pids {
        if pid > 0 && pid <= i32::MAX as u32 {
            unsafe {
                libc::kill(pid as libc::pid_t, libc::SIGKILL);
            }
        }
    }
    #[cfg(windows)]
    {
        const PROCESS_TERMINATE: u32 = 0x0001;
        #[link(name = "kernel32")]
        extern "system" {
            fn OpenProcess(access: u32, inherit: i32, pid: u32) -> isize;
            fn TerminateProcess(handle: isize, code: u32) -> i32;
            fn CloseHandle(handle: isize) -> i32;
        }
        for pid in pids {
            if pid > 0 {
                unsafe {
                    let handle = OpenProcess(PROCESS_TERMINATE, 0, pid);
                    if handle != 0 {
                        let _ = TerminateProcess(handle, 1);
                        let _ = CloseHandle(handle);
                    }
                }
            }
        }
    }
    #[cfg(not(any(unix, windows)))]
    let _ = pids;
}

pub fn tool(kind: &str) -> Option<PathBuf> {
    if !matches!(kind, "codex" | "agy") && !(cfg!(target_os = "macos") && kind == "grok") {
        return None;
    }
    let name = if cfg!(windows) {
        format!("{kind}.exe")
    } else {
        kind.to_owned()
    };
    let mut dirs = Vec::new();
    if let Some(home) = std::env::home_dir() {
        dirs.push(home.join(".local/bin"));
        dirs.push(home.join(".cargo/bin"));
        dirs.push(home.join(
            "Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS",
        ));
        dirs.push(home.join("AppData/Local/Microsoft/WinGet/Links"));
        dirs.push(home.join("AppData/Local/Programs/Antigravity"));
        dirs.push(home.join("AppData/Roaming/npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/codex"));
    }
    #[cfg(target_os = "macos")]
    dirs.extend(
        [
            "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS",
            "/opt/homebrew/bin",
            "/usr/local/bin",
        ]
        .map(PathBuf::from),
    );
    if let Some(paths) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&paths).filter(|p| p.is_absolute()));
    }
    dirs.into_iter().map(|d| d.join(&name)).find(|p| {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            p.metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        }
        #[cfg(not(unix))]
        {
            p.is_file()
        }
    })
}

// Presence only. Never feed these paths to query_cli or broaden tool()'s allowlist.
pub fn detected(kind: &str) -> bool {
    if !matches!(kind, "claude" | "gemini" | "opencode" | "cursor") {
        return tool(kind).is_some();
    }
    let mut dirs = Vec::new();
    if let Some(home) = std::env::home_dir() {
        dirs.extend(
            [
                ".local/bin",
                ".opencode/bin",
                ".npm-global/bin",
                "Library/pnpm",
                "Library/pnpm/bin",
                "AppData/Roaming/npm",
                "AppData/Local/pnpm",
                "AppData/Local/Programs/cursor/resources/app/bin",
                "Applications/Cursor.app/Contents/Resources/app/bin",
            ]
            .map(|name| home.join(name)),
        );
    }
    #[cfg(target_os = "macos")]
    dirs.extend(
        [
            "/Applications/Cursor.app/Contents/Resources/app/bin",
            "/opt/homebrew/bin",
            "/usr/local/bin",
        ]
        .map(PathBuf::from),
    );
    if let Some(paths) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&paths));
    }
    installed_in(&dirs, kind)
}

fn installed_in(dirs: &[PathBuf], kind: &str) -> bool {
    dirs.iter().filter(|dir| dir.is_absolute()).any(|dir| {
        #[cfg(windows)]
        {
            ["exe", "cmd"]
                .iter()
                .any(|ext| dir.join(kind).with_extension(ext).is_file())
        }
        #[cfg(not(windows))]
        {
            use std::os::unix::fs::PermissionsExt;
            dir.join(kind)
                .metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        }
    })
}

fn codex_rpc(input: impl Read, mut output: impl Write) -> Result<Value, String> {
    let mut reader = BufReader::new(input.take(MAX_BYTES));
    for (id, method) in ["initialize", "initialized", "account/rateLimits/read"]
        .iter()
        .enumerate()
    {
        let mut msg = json!({"method":method,"params":{}});
        if id == 0 {
            msg["params"] =
                json!({"clientInfo":{"name":"quotapip","version":env!("CARGO_PKG_VERSION")}});
        }
        if id != 1 {
            msg["id"] = json!(id);
        }
        writeln!(output, "{msg}")
            .and_then(|_| output.flush())
            .map_err(|_| "cli")?;
        if id == 1 {
            continue;
        }
        loop {
            let mut line = String::new();
            if reader.read_line(&mut line).map_err(|_| "format")? == 0 {
                return Err("cli".into());
            }
            if line.trim().is_empty() {
                continue;
            }
            let obj: Value = serde_json::from_str(&line).map_err(|_| "format")?;
            if obj["id"] != id || !obj["method"].is_null() {
                continue;
            }
            if !obj["error"].is_null() {
                let s = obj["error"]["message"]
                    .as_str()
                    .unwrap_or_default()
                    .to_ascii_lowercase();
                let code = if s.contains("429") {
                    "limited"
                } else if s.contains("login")
                    || s.contains("auth")
                    || s.contains("401")
                    || s.contains("sign in")
                {
                    "auth"
                } else {
                    "cli"
                };
                return Err(code.into());
            }
            if id == 2 {
                return Ok(obj["result"].clone());
            }
            break;
        }
    }
    Err("format".into())
}

fn read_json(input: impl Read) -> Result<Value, String> {
    let mut buf = Vec::new();
    input
        .take(MAX_BYTES + 1)
        .read_to_end(&mut buf)
        .map_err(|_| "network")?;
    if buf.len() as u64 > MAX_BYTES {
        return Err("format".into());
    }
    serde_json::from_slice(&buf).map_err(|_| "format".into())
}

fn query_cli(kind: &str) -> Result<Vec<Reading>, String> {
    let exe = tool(kind).ok_or("missing")?;
    let is_codex = kind == "codex";
    let work = std::env::temp_dir().join(format!("quotapip-{}", Uuid::new_v4()));
    std::fs::create_dir(&work).map_err(|_| "cli")?;
    let mut cmd = Command::new(exe);
    if is_codex {
        cmd.arg("app-server");
    } else {
        cmd.args(["usage", "--json"]);
    }
    cmd.current_dir(&work).env_clear();
    for name in [
        "HOME",
        "USER",
        "PATH",
        "LANG",
        "LC_ALL",
        "SHELL",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "SystemRoot",
        "TEMP",
        "TMP",
        "TMPDIR",
        "COMSPEC",
        "HOMEDRIVE",
        "HOMEPATH",
        "HTTPS_PROXY",
        "HTTP_PROXY",
        "NO_PROXY",
        "https_proxy",
        "http_proxy",
        "no_proxy",
        "XDG_CONFIG_HOME",
        "CODEX_HOME",
    ] {
        if let Some(v) = std::env::var_os(name) {
            cmd.env(name, v);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let result = match child {
        Err(_) => Err("cli".into()),
        Ok(mut p) => {
            let _guard = ChildGuard::new(p.id());
            let input = p.stdout.take().expect("piped stdout");
            let output = p.stdin.take().expect("piped stdin");
            let (tx, rx) = mpsc::channel();
            std::thread::spawn(move || {
                let parsed = if is_codex {
                    codex_rpc(input, output)
                } else {
                    drop(output);
                    read_json(input)
                };
                let _ = tx.send(parsed);
            });
            let raw = rx.recv_timeout(Duration::from_secs(18));
            // app-server stays alive for further requests after the response.
            let _ = p.kill();
            let _ = p.wait();
            match raw {
                Ok(Ok(json)) => parse(kind, &json),
                Ok(Err(e)) => Err(e),
                Err(mpsc::RecvTimeoutError::Timeout) => Err("timeout".into()),
                Err(_) => Err("cli".into()),
            }
        }
    };
    let _ = std::fs::remove_dir_all(&work);
    result
}

fn endpoint(kind: &str) -> Result<&'static str, String> {
    match kind {
        "deepseek" => Ok("https://api.deepseek.com/user/balance"),
        "kimi" => Ok("https://api.moonshot.cn/v1/users/me/balance"),
        "kimi-int" => Ok("https://api.moonshot.ai/v1/users/me/balance"),
        "minimax" => Ok("https://api.minimax.cn/backend/account/token_plan/remains_percent"),
        "minimax-int" => Ok("https://api.minimax.io/backend/account/token_plan/remains_percent"),
        "siliconflow" => Ok("https://api.siliconflow.cn/v1/user/info"),
        "siliconflow-int" => Ok("https://api.siliconflow.com/v1/user/info"),
        "openrouter" => Ok("https://openrouter.ai/api/v1/key"),
        _ => Err("unsupported".into()),
    }
}

fn classify_status(status: u16, retry: Option<&str>) -> String {
    match status {
        401 => "auth".into(),
        403 => "denied".into(),
        429 => {
            let delay = retry
                .and_then(|s| {
                    let s = s.trim();
                    s.parse::<u64>().ok().or_else(|| {
                        let t = chrono::DateTime::parse_from_rfc2822(s).ok()?.timestamp();
                        let now = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .ok()?
                            .as_secs();
                        Some((t.max(0) as u64).saturating_sub(now))
                    })
                })
                .unwrap_or(300);
            format!("limited:{}", delay.clamp(60, 86_400))
        }
        300..=399 => "redirect".into(),
        _ => "service".into(),
    }
}

fn query_api(kind: &str, token: &str) -> Result<Vec<Reading>, String> {
    let url = endpoint(kind)?;
    parse(kind, &quota_json(url, token)?)
}

static HTTP_CLIENT: OnceLock<Result<reqwest::blocking::Client, String>> = OnceLock::new();

pub(crate) fn quota_json(url: &str, token: &str) -> Result<Value, String> {
    if token.is_empty() || token.len() > 2048 || !token.bytes().all(|c| c.is_ascii_graphic()) {
        return Err("invalid".into());
    }
    let client = HTTP_CLIENT
        .get_or_init(|| {
            reqwest::blocking::Client::builder()
                .https_only(true)
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(12))
                .build()
                .map_err(|_| "network".into())
        })
        .as_ref()
        .map_err(Clone::clone)?;
    let res = client.get(url).bearer_auth(token).send().map_err(|e| {
        if e.is_timeout() {
            "timeout"
        } else {
            "network"
        }
    })?;
    if !res.status().is_success() {
        return Err(classify_status(
            res.status().as_u16(),
            res.headers()
                .get("Retry-After")
                .and_then(|v| v.to_str().ok()),
        ));
    }
    read_json(res)
}

fn entry(kind: &str, id: &str) -> Result<Entry, String> {
    endpoint(kind)?;
    let uid = Uuid::parse_str(id).map_err(|_| "invalid")?;
    Entry::new(&format!("app.quotapip.desktop.{kind}"), &uid.to_string())
        .map_err(|_| "vault".into())
}

pub fn connect(kind: &str, secret: &str) -> Result<(String, Vec<Reading>), String> {
    let rows = query_api(kind, secret)?;
    let id = Uuid::new_v4().to_string();
    entry(kind, &id)?
        .set_password(secret)
        .map_err(|_| "vault")?;
    Ok((id, rows))
}

pub fn refresh(kind: &str, id: &str) -> Result<Vec<Reading>, String> {
    #[cfg(target_os = "macos")]
    if kind == "grok" && id == "grok" {
        return crate::grok::read(tool(kind).ok_or("missing")?);
    }
    #[cfg(all(target_os = "macos", feature = "local-links"))]
    if kind == "opus" {
        return crate::local_links::read_offer(id);
    }
    if matches!(kind, "codex" | "agy") {
        if id != kind {
            return Err("invalid".into());
        }
        return query_cli(kind);
    }
    let token = entry(kind, id)?.get_password().map_err(|e| match e {
        keyring::Error::NoEntry => "auth",
        _ => "vault",
    })?;
    query_api(kind, &token)
}

pub fn forget(kind: &str, id: &str) -> Result<(), String> {
    #[cfg(all(target_os = "macos", feature = "local-links"))]
    if kind == "opus" {
        return crate::local_links::forget_offer(id);
    }
    if matches!(kind, "codex" | "agy" | "grok") {
        return Ok(());
    }
    match entry(kind, id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("vault".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    // Only run on a disposable release runner. Recreate the v1.0 credential
    // namespace independently, then disconnect through the current app path.
    #[cfg(feature = "release-checks")]
    #[test]
    fn disconnect_removes_legacy_credential() {
        let id = Uuid::new_v4().to_string();
        let fixture = Entry::new("app.quotapip.desktop.deepseek", &id).unwrap();
        assert!(matches!(
            fixture.get_password(),
            Err(keyring::Error::NoEntry)
        ));
        fixture.set_password("synthetic-release-fixture").unwrap();
        let current = entry("deepseek", &id).unwrap().get_password();
        let removed = forget("deepseek", &id);
        let after = fixture.get_password();
        if after.is_ok() {
            fixture.delete_credential().unwrap();
        }
        assert_eq!(current.unwrap(), "synthetic-release-fixture");
        removed.unwrap();
        assert!(matches!(after, Err(keyring::Error::NoEntry)));
        forget("deepseek", &id).unwrap();
    }

    #[test]
    fn discovery_does_not_authorize_execution() {
        for kind in ["claude", "gemini", "opencode", "cursor", "../claude"] {
            assert!(tool(kind).is_none());
        }
        assert!(!detected("../claude"));
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&root).unwrap();
        let path = root.join(if cfg!(windows) {
            "claude.cmd"
        } else {
            "claude"
        });
        let dirs = std::slice::from_ref(&root);
        std::fs::create_dir(&path).unwrap();
        assert!(!installed_in(dirs, "claude"));
        std::fs::remove_dir(&path).unwrap();
        std::fs::write(&path, []).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert!(!installed_in(dirs, "claude"));
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        }
        assert!(installed_in(dirs, "claude"));
        assert!(!installed_in(dirs, "gemini"));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn cli_exchange_filters_notifications_and_never_sends_prompts() {
        let data=b"\n  \n{\"id\":0,\"result\":{}}\n{\"method\":\"notice\"}\n{\"id\":2,\"method\":\"server/ping\"}\n{\"id\":2,\"result\":{\"rateLimits\":{}}}\n";
        let mut bytes = vec![];
        let result = codex_rpc(&data[..], &mut bytes).unwrap();
        assert!(result["rateLimits"].is_object());
        let methods: Vec<String> = String::from_utf8(bytes)
            .unwrap()
            .lines()
            .map(|l| {
                serde_json::from_str::<Value>(l).unwrap()["method"]
                    .as_str()
                    .unwrap()
                    .to_owned()
            })
            .collect();
        assert_eq!(
            methods,
            ["initialize", "initialized", "account/rateLimits/read"]
        );
    }
    #[test]
    fn cli_failure_is_classified_not_echoed() {
        let data=b"{\"id\":0,\"result\":{}}\n{\"id\":2,\"error\":{\"message\":\"401 private detail\"}}\n";
        assert_eq!(codex_rpc(&data[..], Vec::new()).unwrap_err(), "auth");
        assert!(codex_rpc(&b""[..], Vec::new()).is_err());
        assert!(read_json(&vec![b' '; MAX_BYTES as usize + 1][..]).is_err());
    }
    #[test]
    fn strict_endpoint_and_secret_validation() {
        assert!(endpoint("https://example.org").is_err());
        assert_ne!(endpoint("kimi"), endpoint("kimi-int"));
        assert_ne!(endpoint("minimax"), endpoint("minimax-int"));
        assert_ne!(endpoint("siliconflow"), endpoint("siliconflow-int"));
        assert_eq!(
            endpoint("siliconflow").unwrap(),
            "https://api.siliconflow.cn/v1/user/info"
        );
        assert_eq!(
            endpoint("siliconflow-int").unwrap(),
            "https://api.siliconflow.com/v1/user/info"
        );
        assert!(entry("deepseek", "not-a-uuid").is_err());
        for key in ["", "a b", "aaa\nbbb", &"x".repeat(2049)] {
            assert_eq!(query_api("deepseek", key).unwrap_err(), "invalid");
        }
    }
    #[test]
    fn respects_throttling_and_refuses_redirects() {
        assert_eq!(classify_status(429, Some("3600")), "limited:3600");
        assert_eq!(classify_status(429, Some(" 120 ")), "limited:120");
        assert_eq!(classify_status(429, None), "limited:300");
        assert_eq!(classify_status(307, None), "redirect");
        assert_eq!(classify_status(403, None), "denied");
    }
    #[test]
    fn child_guard_and_cleanup_lifecycle() {
        let fake_pid = u32::MAX - 7;
        {
            let _guard = ChildGuard::new(fake_pid);
            assert!(active_pids().lock().unwrap().contains(&fake_pid));
        }
        assert!(!active_pids().lock().unwrap().contains(&fake_pid));
        #[cfg(unix)]
        {
            let mut child = Command::new("sleep")
                .arg("30")
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .expect("spawn sleep");
            let pid = child.id();
            let _guard = ChildGuard::new(pid);
            assert!(active_pids().lock().unwrap().contains(&pid));
            kill_active_children();
            let status = child.wait().expect("wait killed sleep");
            assert!(!status.success());
            assert!(!active_pids().lock().unwrap().contains(&pid));
        }
    }
}
