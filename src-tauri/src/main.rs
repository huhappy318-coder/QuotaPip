#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
mod companion;
mod desktop;
#[cfg(target_os = "macos")]
mod grok;
#[cfg(all(target_os = "macos", feature = "local-links"))]
mod local_links;
mod source;
#[cfg(any(target_os = "macos", target_os = "windows"))]
mod tokens;
mod transport;
mod trends;

fn main() {
    #[cfg(all(target_os = "macos", feature = "local-links"))]
    if std::env::args().nth(1).as_deref() == Some("--link-local") {
        if let Err(code) = local_links::provision() {
            eprintln!("Local setup failed ({code})");
            std::process::exit(1);
        }
        return;
    }
    desktop::run();
}
