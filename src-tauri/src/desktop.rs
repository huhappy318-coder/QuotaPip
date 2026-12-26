use crate::{source::Reading, transport};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex, OnceLock,
};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

static TRAY_STATE: OnceLock<Mutex<(bool, bool)>> = OnceLock::new();
static LAST_BLUR_HIDE_MS: AtomicU64 = AtomicU64::new(0);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn tray_state() -> &'static Mutex<(bool, bool)> {
    TRAY_STATE.get_or_init(|| Mutex::new((false, false)))
}

fn menu(app: &AppHandle, zh: bool, private: bool) -> tauri::Result<Menu<tauri::Wry>> {
    let words = if zh {
        ["打开余量獭", "立即刷新", "设置", "退出"]
    } else {
        ["Open QuotaPip", "Refresh now", "Settings", "Quit"]
    };
    let mut menu = MenuBuilder::new(app).text("open", words[0]);
    if cfg!(target_os = "macos") {
        menu = menu
            .text("glance", if zh { "全部额度" } else { "All quotas" })
            .text(
                "orb-toggle",
                if zh {
                    "显示 / 隐藏皮皮"
                } else {
                    "Show / hide Pip"
                },
            )
            .text(
                "orb-reset",
                if zh {
                    "恢复皮皮默认位置"
                } else {
                    "Reset Pip position"
                },
            );
    }
    let private_item = CheckMenuItem::with_id(
        app,
        "toggle-private",
        if zh { "隐私遮挡" } else { "Privacy mode" },
        true,
        private,
        None::<&str>,
    )?;
    menu.text("refresh", words[1])
        .item(&private_item)
        .text("settings", words[2])
        .separator()
        .text("quit", words[3])
        .build()
}

fn rebuild_tray_menu(app: &AppHandle, zh: bool, private: bool) -> Result<(), String> {
    let mut guard = tray_state().lock().map_err(|_| "tray")?;
    if *guard == (zh, private) {
        return Ok(());
    }
    let tray = app.tray_by_id("pip").ok_or("tray")?;
    tray.set_menu(Some(menu(app, zh, private).map_err(|_| "tray")?))
        .map_err(|_| "tray")?;
    *guard = (zh, private);
    Ok(())
}

fn axis(start: i32, extent: u32, size: u32, ideal: i32, padding: i32) -> i32 {
    let room = (extent as i32 - size as i32).max(0);
    let gap = padding.min(room / 2);
    ideal.clamp(start + gap, start + room - gap)
}

fn place(win: &WebviewWindow, x: f64, y: f64) -> tauri::Result<()> {
    let Some(screen) = win.monitor_from_point(x, y)? else {
        return win.center();
    };
    let work = screen.work_area();
    let bounds = win.outer_size()?;
    let pad = (8. * screen.scale_factor()).round() as i32;
    let top = y < f64::from(work.position.y) + f64::from(work.size.height) / 2.;
    let ideal_y = if top {
        y as i32 + pad
    } else {
        y as i32 - bounds.height as i32 - pad
    };
    let left = axis(
        work.position.x,
        work.size.width,
        bounds.width,
        x as i32 - bounds.width as i32 / 2,
        pad,
    );
    let up = axis(
        work.position.y,
        work.size.height,
        bounds.height,
        ideal_y,
        pad,
    );
    win.set_position(PhysicalPosition::new(left, up))
}

fn present(app: &AppHandle, click: Option<(f64, f64)>) -> tauri::Result<()> {
    if let Some(win) = app.get_webview_window("main") {
        if let Some((x, y)) = click {
            let last_blur_hide = LAST_BLUR_HIDE_MS.swap(0, Ordering::AcqRel);
            if last_blur_hide > 0 && now_ms().saturating_sub(last_blur_hide) < 280 {
                return Ok(());
            }
            if win.is_visible()? && win.is_focused()? {
                return win.hide();
            }
            win.unminimize()?;
            place(&win, x, y)?;
        } else {
            win.unminimize()?;
        }
        win.show()?;
        win.set_focus()?;
        if click.is_some() {
            win.emit("action", "glance")?;
        }
        win.emit("action", "shown")?;
    }
    Ok(())
}

#[tauri::command]
fn detect() -> Vec<&'static str> {
    [
        "codex", "grok", "agy", "claude", "gemini", "opencode", "cursor",
    ]
    .into_iter()
    .filter(|k| transport::detected(k))
    .collect()
}

fn portal(kind: &str) -> Option<&'static str> {
    match kind {
        "claude" => Some("https://claude.ai/settings/usage"),
        "grok" => Some("https://grok.com/dashboard/usage"),
        "glm" => Some("https://www.bigmodel.cn/coding-plan/personal/usage"),
        "kimi-code" => Some("https://www.kimi.com/code/console"),
        "cursor" => Some("https://cursor.com/dashboard?tab=usage"),
        _ => None,
    }
}

#[tauri::command]
fn open_portal(kind: String) -> Result<(), String> {
    let url = portal(&kind).ok_or("unsupported")?;
    open::that_detached(url).map_err(|_| "browser".into())
}

async fn background<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "internal".to_owned())?
}

#[tauri::command]
async fn connect(kind: String, secret: String) -> Result<(String, Vec<Reading>), String> {
    background(move || transport::connect(&kind, secret.trim())).await
}

#[tauri::command]
async fn refresh(kind: String, id: String) -> Result<Vec<Reading>, String> {
    background(move || transport::refresh(&kind, &id)).await
}

#[tauri::command]
async fn forget(kind: String, id: String) -> Result<(), String> {
    background(move || transport::forget(&kind, &id)).await
}

#[tauri::command]
fn launch_at_login(app: AppHandle, enabled: Option<bool>) -> Result<bool, String> {
    let manager = app.autolaunch();
    if let Some(on) = enabled {
        if on {
            manager.enable()
        } else {
            manager.disable()
        }
        .map_err(|_| "startup")?;
    }
    manager.is_enabled().map_err(|_| "startup".into())
}

#[tauri::command]
fn set_language(app: AppHandle, zh: bool) -> Result<(), String> {
    let private = tray_state().lock().map_err(|_| "tray")?.1;
    rebuild_tray_menu(&app, zh, private)
}

fn clean(s: &str, cap: usize) -> String {
    let mut normalized = String::with_capacity(s.len());
    let mut prev_space = false;
    for ch in s.chars() {
        let mapped = match ch {
            '\n' | '\r' | '\t' => ' ',
            c if c.is_control() => continue,
            '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2066}'..='\u{2069}'
            | '\u{FEFF}' => continue,
            c => c,
        };
        if mapped.is_whitespace() {
            if !prev_space {
                normalized.push(' ');
                prev_space = true;
            }
        } else {
            normalized.push(mapped);
            prev_space = false;
        }
    }
    let trimmed = normalized.trim();
    let capped: String = trimmed.chars().take(cap).collect();
    capped.trim_end().to_owned()
}

#[tauri::command]
async fn token_usage(kinds: Vec<String>, range: Vec<i64>) -> Result<serde_json::Value, String> {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        background(move || {
            serde_json::to_value(crate::tokens::usage(kinds, range)?)
                .map_err(|_| "internal".to_string())
        })
        .await
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (kinds, range);
        Err("unsupported".into())
    }
}

fn has_proxy_env(mut get: impl FnMut(&str) -> Option<std::ffi::OsString>) -> bool {
    ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy"]
        .into_iter()
        .any(|k| get(k).is_some_and(|v| !v.to_string_lossy().trim().is_empty()))
}

fn proxy_detected() -> bool {
    has_proxy_env(|k| std::env::var_os(k))
}

// WKWebView cancels download links without a native handler. The web
// view may request only our fixed report names, never a destination path.
fn valid_export_name(name: &str) -> bool {
    if matches!(
        name,
        "quotapip-settings.json"
            | "quotapip-settings-backup.json"
            | "quotapip-intake.json"
            | "quotapip-diagnostics.txt"
            | "quotapip-usage-summary.csv"
    ) {
        return true;
    }
    [
        ("csv", "csv"),
        ("json", "json"),
        ("week", "txt"),
        ("month", "txt"),
    ]
    .iter()
    .any(|(report, ext)| {
        name.strip_prefix(&format!("quotapip-{report}-"))
            .and_then(|s| s.strip_suffix(&format!(".{ext}")))
            .is_some_and(|s| {
                s.len() == 10
                    && s.bytes().all(|b| b.is_ascii_digit() || b == b'-')
                    && chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
            })
    })
}

fn write_export(dir: &std::path::Path, filename: &str, content: &str) -> Result<(), String> {
    use std::io::{ErrorKind, Write};
    if !valid_export_name(filename) || content.is_empty() || content.len() > 8 * 1024 * 1024 {
        return Err("download".into());
    }
    let (stem, ext) = filename.rsplit_once('.').ok_or("download")?;
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    for n in 0..100 {
        let path = if n == 0 {
            dir.join(filename)
        } else {
            dir.join(format!("{stem} ({n}).{ext}"))
        };
        let mut file = match opts.open(&path) {
            Ok(f) => f,
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(_) => return Err("download".into()),
        };
        if file
            .write_all(content.as_bytes())
            .and_then(|_| file.sync_all())
            .is_err()
        {
            drop(file);
            let _ = std::fs::remove_file(path);
            return Err("download".into());
        }
        return Ok(());
    }
    Err("download".into())
}

#[tauri::command]
async fn save_export(app: AppHandle, filename: String, content: String) -> Result<(), String> {
    let dir = app.path().download_dir().map_err(|_| "download")?;
    tauri::async_runtime::spawn_blocking(move || write_export(&dir, &filename, &content))
        .await
        .map_err(|_| "download")?
}

#[tauri::command]
fn desktop_options() -> Result<serde_json::Value, String> {
    #[cfg(all(target_os = "macos", feature = "local-links"))]
    let pending = crate::local_links::pending()?;
    #[cfg(not(all(target_os = "macos", feature = "local-links")))]
    let pending = serde_json::Value::Null;
    Ok(serde_json::json!({
        "mac": cfg!(target_os = "macos"),
        "windows": cfg!(target_os = "windows"),
        "nativeExport": true,
        "localMeters": cfg!(all(target_os = "macos", feature = "local-links")),
        "links": pending,
        "proxyDetected": proxy_detected()
    }))
}

#[tauri::command]
fn complete_links(id: String) -> Result<(), String> {
    #[cfg(all(target_os = "macos", feature = "local-links"))]
    {
        crate::local_links::finish(&id)
    }
    #[cfg(not(all(target_os = "macos", feature = "local-links")))]
    {
        let _ = id;
        Err("unsupported".into())
    }
}

fn default_true() -> bool {
    true
}
fn default_size() -> String {
    "standard".into()
}
#[derive(serde::Deserialize)]
pub(crate) struct OrbDisplay {
    pub show: bool,
    pub title: String,
    pub tip: String,
    #[serde(default)]
    pub meter: String,
    pub fraction: Option<f64>,
    #[serde(default)]
    pub low: bool,
    pub zh: bool,
    pub busy: bool,
    pub mascot: bool,
    #[serde(default = "default_size")]
    pub size: String,
    #[serde(default = "default_true")]
    pub snap: bool,
    #[serde(default)]
    pub dim: bool,
    #[serde(default = "default_true", rename = "fullscreenHide")]
    pub fullscreen_hide: bool,
    #[serde(default = "default_true")]
    pub scroll: bool,
    #[serde(default)]
    pub private: bool,
}
#[tauri::command]
fn orb_update(app: AppHandle, mut display: OrbDisplay) -> Result<(), String> {
    display.title = clean(&display.title, 14);
    display.tip = clean(&display.tip, 98);
    display.meter = clean(&display.meter, 62);
    rebuild_tray_menu(&app, display.zh, display.private)?;
    #[cfg(target_os = "macos")]
    {
        app.run_on_main_thread(move || crate::companion::update(display))
            .map_err(|_| "tray".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (
            app,
            display.show,
            display.fraction,
            display.low,
            display.zh,
            display.busy,
            display.mascot,
            display.size,
            display.snap,
            display.dim,
            display.fullscreen_hide,
            display.scroll,
            display.private,
        );
        Ok(())
    }
}

#[tauri::command]
fn orb_reset(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        app.run_on_main_thread(crate::companion::reset)
            .map_err(|_| "tray".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(())
    }
}

#[tauri::command]
fn pet_orb(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        app.run_on_main_thread(crate::companion::pet)
            .map_err(|_| "tray".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(())
    }
}

#[tauri::command]
fn status(app: AppHandle, title: String, tip: String, private: Option<bool>) -> Result<(), String> {
    if let Some(p) = private {
        let zh = tray_state().lock().map_err(|_| "tray")?.0;
        rebuild_tray_menu(&app, zh, p)?;
    }
    let tray = app.tray_by_id("pip").ok_or("tray")?;
    if cfg!(target_os = "macos") {
        tray.set_title(Some(clean(&title, 18)))
            .map_err(|_| "tray")?;
    }
    tray.set_tooltip(Some(clean(&tip, 60)))
        .map_err(|_| "tray".into())
}

#[tauri::command]
fn notify(app: AppHandle, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title("QuotaPip")
        .body(clean(&body, 110))
        .show()
        .map_err(|_| "notify".into())
}

#[tauri::command]
fn hide(win: WebviewWindow, from_blur: Option<bool>) -> Result<(), String> {
    if from_blur.unwrap_or(false) {
        LAST_BLUR_HIDE_MS.store(now_ms(), Ordering::Release);
    }
    win.hide().map_err(|_| "window".into())
}

#[tauri::command]
fn set_hotkeys(app: AppHandle, enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        app.run_on_main_thread(move || crate::companion::set_hotkeys(enabled))
            .map_err(|_| "tray".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, enabled);
        Ok(())
    }
}

fn cleanup_on_exit() {
    #[cfg(target_os = "macos")]
    crate::companion::set_hotkeys(false);
    crate::transport::kill_active_children();
}

#[tauri::command]
fn quit(app: AppHandle) {
    cleanup_on_exit();
    app.exit(0);
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if present(app, None).is_err() {
                eprintln!("Failed to show dashboard");
            }
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg("--background")
                .build(),
        )
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            #[cfg(target_os = "macos")]
            crate::companion::install(app.handle());
            let tray_menu = menu(app.handle(), false, false)?;
            let _ = TRAY_STATE.set(Mutex::new((false, false)));
            let icon = tauri::image::Image::from_bytes(if cfg!(target_os = "macos") {
                include_bytes!("../icons/tray.png")
            } else {
                include_bytes!("../icons/32x32.png")
            })?;
            TrayIconBuilder::with_id("pip")
                .icon_templated(icon)
                .tooltip("QuotaPip")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| {
                    let action = e.id().as_ref();
                    if action == "quit" {
                        cleanup_on_exit();
                        app.exit(0);
                        return;
                    }
                    if !matches!(
                        action,
                        "refresh" | "orb-toggle" | "orb-reset" | "toggle-private"
                    ) && present(app, None).is_err()
                    {
                        eprintln!("Failed to open dashboard");
                    }
                    if app.emit("action", action).is_err() {
                        eprintln!("Dashboard not available");
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        position,
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if present(tray.app_handle(), Some((position.x, position.y))).is_err() {
                            eprintln!("Failed to position dashboard");
                        }
                    }
                })
                .build(app)?;
            if !std::env::args().any(|arg| arg == "--background") {
                present(app.handle(), None)?;
            }
            Ok(())
        })
        .on_window_event(|win, e| {
            #[cfg(target_os = "macos")]
            if matches!(e, WindowEvent::Focused(false)) {
                let _ = win.emit("action", "blur-glance");
            }
            if let WindowEvent::CloseRequested { api, .. } = e {
                api.prevent_close();
                if win.hide().is_err() {
                    eprintln!("Failed to hide dashboard");
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            detect,
            desktop_options,
            save_export,
            token_usage,
            crate::trends::trends_load,
            crate::trends::trends_save,
            crate::trends::trends_clear,
            complete_links,
            orb_update,
            orb_reset,
            pet_orb,
            open_portal,
            connect,
            refresh,
            forget,
            notify,
            status,
            set_language,
            set_hotkeys,
            launch_at_login,
            hide,
            quit
        ])
        .build(tauri::generate_context!())
        .expect("QuotaPip failed to start")
        .run(|_app, event| {
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                cleanup_on_exit();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exports_only_fixed_reports_without_overwriting_files() {
        use std::fs;
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let name = "quotapip-csv-2026-12-25.csv";
        write_export(&dir, name, "原始值").unwrap();
        write_export(&dir, name, "retry").unwrap();
        assert_eq!(fs::read_to_string(dir.join(name)).unwrap(), "原始值");
        assert_eq!(
            fs::read_to_string(dir.join("quotapip-csv-2026-12-25 (1).csv")).unwrap(),
            "retry"
        );
        for other in [
            "quotapip-intake.json",
            "quotapip-week-2026-12-25.txt",
            "quotapip-month-2026-12-25.txt",
            "quotapip-json-2026-12-25.json",
        ] {
            write_export(&dir, other, "{}").unwrap();
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(dir.join(name)).unwrap().permissions().mode() & 0o077,
                0
            );
            std::os::unix::fs::symlink(dir.join(name), dir.join("quotapip-settings.json")).unwrap();
            write_export(&dir, "quotapip-settings.json", "{}").unwrap();
            assert_eq!(fs::read_to_string(dir.join(name)).unwrap(), "原始值");
        }
        for bad in [
            "../quotapip-intake.json",
            "quotapip-week-2026-02-30.txt",
            "quotapip-json-2026-12-25.cmd",
            "quotapip-intake.json:stream",
            "quotapip-json-../../x.json",
        ] {
            assert_eq!(write_export(&dir, bad, "bad").unwrap_err(), "download");
        }
        assert!(write_export(&dir, name, "").is_err());
        assert!(write_export(&dir, name, &"x".repeat(8 * 1024 * 1024 + 1)).is_err());
        assert!(write_export(&dir.join("missing"), name, "{}").is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn accepts_only_known_dashboard_identifiers() {
        assert!(portal("claude").unwrap().starts_with("https://claude.ai/"));
        assert!(portal("https://example.org").is_none());
        assert!(portal("grok?secret=").is_none());
    }
    #[test]
    fn position_is_clamped_on_negative_origin_and_small_displays() {
        assert_eq!(axis(-1920, 1920, 400, 40, 8), -408);
        assert_eq!(axis(-1920, 1920, 400, -2000, 8), -1912);
        assert_eq!(axis(0, 300, 400, -100, 8), 0);
        assert_eq!(axis(100, 400, 390, 120, 12), 105);
    }
    #[test]
    fn proxy_diagnostic_detects_non_empty_proxy_env() {
        use std::ffi::OsString;
        assert!(!has_proxy_env(|_| None));
        assert!(!has_proxy_env(|_| Some(OsString::from("   "))));
        for var in ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy"] {
            assert!(has_proxy_env(|k| {
                (k == var).then(|| OsString::from("http://127.0.0.1:7890"))
            }));
        }
        assert!(!has_proxy_env(|k| {
            (k == "NO_PROXY").then(|| OsString::from("localhost"))
        }));
    }
    #[test]
    fn clean_strips_controls_bidi_normalizes_whitespace_and_truncates() {
        assert_eq!(clean("  a\nb\r\nc\t\td  ", 20), "a b c d");
        assert_eq!(
            clean("hi\u{202E}evil\u{200B}\u{FEFF}\u{2066}ok\u{2069}\x07!", 20),
            "hievilok!"
        );
        assert_eq!(clean("hello world again", 6), "hello");
        assert_eq!(clean("额度 85% 剩余", 6), "额度 85%");
    }
}
