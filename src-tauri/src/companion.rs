//! AppKit owns drawing and positioning. All state updates are delivered on the main thread.
use crate::desktop::OrbDisplay;
use std::{
    ffi::{c_char, c_void, CString},
    sync::OnceLock,
};
use tauri::{AppHandle, Emitter, Manager};

static APP: OnceLock<AppHandle> = OnceLock::new();

extern "C" {
    fn qp_make_orb(png: *const u8, len: usize, callback: extern "C" fn(i32));
    fn qp_pet_orb();
    fn qp_reset_orb();
    #[allow(clippy::too_many_arguments)]
    fn qp_update_orb(
        show: i32,
        badge: *const c_char,
        tip: *const c_char,
        meter: *const c_char,
        fraction: f64,
        low: i32,
        zh: i32,
        busy: i32,
        mascot: i32,
        scale: f64,
        snap: i32,
        dim: i32,
        fullscreen_hide: i32,
        scroll: i32,
        privacy: i32,
    );
    fn qp_anchor_orb(win: *mut c_void);
    fn qp_set_hotkeys(enabled: i32);
}

pub fn set_hotkeys(enabled: bool) {
    unsafe { qp_set_hotkeys(enabled.into()) }
}

pub fn install(app: &AppHandle) {
    let png = include_bytes!("../icons/128x128@2x.png");
    if APP.set(app.clone()).is_ok() {
        // The PNG is static, and the callback has process lifetime.
        unsafe { qp_make_orb(png.as_ptr(), png.len(), action) }
    }
}
pub fn pet() {
    // Called on AppKit's main thread, just like update.
    unsafe { qp_pet_orb() }
}
pub fn reset() {
    unsafe { qp_reset_orb() }
}
pub fn update(d: OrbDisplay) {
    let Ok(title) = CString::new(if d.private { "" } else { d.title.as_str() }) else {
        return;
    };
    let Ok(tip) = CString::new(if d.private {
        "QuotaPip"
    } else {
        d.tip.as_str()
    }) else {
        return;
    };
    let Ok(meter) = CString::new(if d.private { "" } else { d.meter.as_str() }) else {
        return;
    };
    let scale = match d.size.as_str() {
        "small" => 0.85,
        "large" => 1.2,
        _ => 1.0,
    };
    // AppKit copies strings synchronously.
    unsafe {
        qp_update_orb(
            d.show.into(),
            title.as_ptr(),
            tip.as_ptr(),
            meter.as_ptr(),
            if d.private {
                -1.
            } else {
                d.fraction.unwrap_or(-1.)
            },
            (d.low && !d.private).into(),
            d.zh.into(),
            d.busy.into(),
            d.mascot.into(),
            scale,
            d.snap.into(),
            d.dim.into(),
            d.fullscreen_hide.into(),
            d.scroll.into(),
            d.private.into(),
        )
    }
}
extern "C" fn action(n: i32) {
    let Some(app) = APP.get() else { return };
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let event = match n {
        1 => "glance",
        2 => "orb-prev",
        3 => "orb-next",
        4 => "refresh",
        5 => "orb-hide",
        6 => "settings",
        9 => "tokens",
        10 => "wake",
        11 => "toggle-panel",
        12 => "toggle-private",
        _ => return,
    };
    if n == 11 {
        if win.is_visible().unwrap_or(false) {
            let _ = win.hide();
            return;
        }
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        let _ = win.emit("action", "shown");
        let _ = win.emit("action", "glance");
        return;
    }
    if n == 12 {
        let _ = win.emit("action", "toggle-private");
        return;
    }
    if matches!(n, 1 | 6 | 9) {
        if n == 1 && win.is_visible().unwrap_or(false) && win.is_focused().unwrap_or(false) {
            let _ = win.hide();
            return;
        }
        if let Ok(native) = win.ns_window() {
            // Event originated on the AppKit main thread. The window stays owned by Tauri.
            unsafe { qp_anchor_orb(native) }
        }
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        let _ = win.emit("action", "shown");
    }
    let _ = win.emit("action", event);
}
