//! Read the local dashboard's weekly limit. No conversation or token-cost files.
use crate::source::Reading;
use chrono::{Datelike, NaiveDateTime, Timelike};
use regex::Regex;
use std::{
    fs::File,
    io::{Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::process::CommandExt,
    },
    path::PathBuf,
    process::{Command, Stdio},
    sync::OnceLock,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

fn reset_local(label: &str, now: i64) -> Option<i64> {
    if now <= 0 {
        return None;
    }
    // The dashboard omits the year. Choose the nearest credible reset on the local clock.
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    if unsafe { libc::localtime_r(&now, &mut tm) }.is_null() {
        return None;
    }
    let year = tm.tm_year + 1900;
    [year - 1, year, year + 1]
        .into_iter()
        .filter_map(|y| {
            let d =
                NaiveDateTime::parse_from_str(&format!("{y} {label}"), "%Y %B %e, %H:%M").ok()?;
            let mut parts: libc::tm = unsafe { std::mem::zeroed() };
            parts.tm_year = y - 1900;
            parts.tm_mon = d.month0() as i32;
            parts.tm_mday = d.day() as i32;
            parts.tm_hour = d.hour() as i32;
            parts.tm_min = d.minute() as i32;
            parts.tm_isdst = -1;
            let at = unsafe { libc::mktime(&mut parts) };
            (at >= now - 180 && at <= now + 8 * 86400).then_some(at)
        })
        .min()
}

fn parse(raw: &[u8], now: i64) -> Result<Vec<Reading>, String> {
    static ANSI: OnceLock<Regex> = OnceLock::new();
    static WEEKLY: OnceLock<Regex> = OnceLock::new();
    let text = String::from_utf8_lossy(raw);
    let ansi =
        ANSI.get_or_init(|| Regex::new(r"\x1b\[[0-9;?<>:]*[a-zA-Z~]").expect("valid ANSI regex"));
    let normalized = ansi
        .replace_all(&text, " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let re = WEEKLY.get_or_init(|| {
        Regex::new(r"(?i)\bWeekly limit\b[^%]{0,110}?(\d{1,3})\s*%(.{0,100}?)Resets:\s*([a-z]+ \d{1,2}, \d{1,2}:\d{2})")
            .expect("valid weekly regex")
    });
    let m = re.captures_iter(&normalized).last().ok_or("format")?;
    let n = m[1].parse::<u8>().map_err(|_| "format")?;
    if n > 100 {
        return Err("format".into());
    }
    let labels = m[0].to_ascii_lowercase();
    let left = labels.contains("left") || labels.contains("remaining");
    if left && labels.contains("used") {
        return Err("format".into());
    }
    Ok(vec![Reading {
        pool: "supergrok".into(),
        window: "weekly".into(),
        remaining: Some(f64::from(if left { n } else { 100 - n })),
        reset: reset_local(&m[3], now),
        ..Default::default()
    }])
}

fn collect(master: &mut File) -> Result<Vec<Reading>, String> {
    let mut data = Vec::with_capacity(16384);
    let mut buf = [0u8; 16384];
    let mut pollfd = libc::pollfd {
        fd: master.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    };
    // Fixed read-only command, never type through a trust prompt or an empty terminal.
    'read: for (input, ms) in [("", 4000), ("/usage show", 500), ("\r", 6200)] {
        if !input.is_empty() {
            let s = String::from_utf8_lossy(&data).to_ascii_lowercase();
            if s.contains("sign in to grok") {
                return Err("auth".into());
            }
            if data.len() < 256
                || s.contains("trust this folder")
                || s.contains("trust this directory")
            {
                return Err("cli".into());
            }
            master.write_all(input.as_bytes()).map_err(|_| "cli")?;
        }
        let deadline = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < deadline {
            let ready = unsafe { libc::poll(&mut pollfd, 1, 130) };
            if ready < 0 {
                if std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
                    continue;
                }
                return Err("cli".into());
            }
            if ready == 0 {
                continue;
            }
            let count = match master.read(&mut buf) {
                Ok(0) => break 'read,
                Ok(n) => n,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) if e.raw_os_error() == Some(libc::EIO) => break 'read,
                Err(_) => return Err("cli".into()),
            };
            if data.len() + count > 1024 * 1024 {
                return Err("format".into());
            }
            if buf[..count].windows(4).any(|c| c == b"\x1b[6n") {
                master.write_all(b"\x1b[1;1R").map_err(|_| "cli")?;
            }
            data.extend_from_slice(&buf[..count]);
            if input == "\r" && data.windows(6).any(|x| x == b"Resets") {
                let now = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map_err(|_| "format")?
                    .as_secs() as i64;
                if let Ok(rows) = parse(&data, now) {
                    return Ok(rows);
                }
            }
        }
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "format")?
        .as_secs() as i64;
    parse(&data, now)
}

pub fn read(path: PathBuf) -> Result<Vec<Reading>, String> {
    let (mut a, mut b) = (-1, -1);
    let mut size = libc::winsize {
        ws_row: 40,
        ws_col: 120,
        ws_xpixel: 0,
        ws_ypixel: 0,
    };
    // openpty initializes both descriptors on success. Each is owned exactly once.
    if unsafe {
        libc::openpty(
            &mut a,
            &mut b,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut size,
        )
    } != 0
    {
        return Err("cli".into());
    }
    let (mut master, slave) = unsafe { (File::from_raw_fd(a), File::from_raw_fd(b)) };
    for fd in [a, b] {
        if unsafe { libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) } < 0 {
            return Err("cli".into());
        }
    }
    let mut cmd = Command::new(path);
    cmd.arg("dashboard")
        .env_clear()
        .env("TERM", "xterm-256color");
    for name in [
        "HOME",
        "USER",
        "PATH",
        "LANG",
        "LC_ALL",
        "SHELL",
        "TMPDIR",
        "XDG_CONFIG_HOME",
        "HTTPS_PROXY",
        "HTTP_PROXY",
        "NO_PROXY",
        "https_proxy",
        "http_proxy",
        "no_proxy",
    ] {
        if let Some(v) = std::env::var_os(name) {
            cmd.env(name, v);
        }
    }
    cmd.stdin(Stdio::from(slave.try_clone().map_err(|_| "cli")?))
        .stdout(Stdio::from(slave.try_clone().map_err(|_| "cli")?))
        .stderr(Stdio::from(slave));
    // The child gets its own controlling PTY. Only async-signal-safe operations run after fork.
    unsafe {
        cmd.pre_exec(|| {
            if libc::setsid() < 0 || libc::ioctl(0, libc::TIOCSCTTY.into(), 0) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let dir = std::env::temp_dir().join(format!("quota-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).map_err(|_| "cli")?;
    let child = cmd.current_dir(&dir).spawn();
    drop(cmd);
    let result = match child {
        Err(_) => Err("cli".into()),
        Ok(mut child) => {
            let _guard = crate::transport::ChildGuard::new(child.id());
            let value = collect(&mut master);
            drop(master);
            let _ = child.kill();
            let _ = child.wait();
            value
        }
    };
    let _ = std::fs::remove_dir_all(&dir);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn weekly_usage_is_separate_from_other_percentages() {
        let rows = parse(
            b"Daily 2% Weekly limit \x1b[32m23%\x1b[0m Resets: January 1, 13:40",
            0,
        )
        .unwrap();
        assert_eq!(rows[0].remaining, Some(77.0));
        assert_eq!(rows[0].reset, None);
        assert_eq!(
            parse(b"Weekly limit 8% remaining Resets: October 1, 11:25", 0).unwrap()[0].remaining,
            Some(8.0)
        );
        for s in [
            "Weekly limit 107% Resets: December 9, 11:45",
            "47%",
            "Weekly limit 1%",
        ] {
            assert!(parse(s.as_bytes(), 0).is_err())
        }
    }
    #[test]
    fn reset_crosses_the_local_year_boundary() {
        let now = chrono::DateTime::parse_from_rfc3339("2028-12-30T19:00:00Z")
            .unwrap()
            .timestamp();
        let reset = reset_local("January 2, 10:30", now).unwrap();
        assert!((now..now + 5 * 86400).contains(&reset));
        assert!(reset_local("November 4, 00:00", now).is_none());
    }
}
