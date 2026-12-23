fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/orb.m");
        cc::Build::new()
            .file("src/orb.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("pip_orb");
        println!("cargo:rustc-link-lib=framework=Cocoa");
        println!("cargo:rustc-link-lib=framework=QuartzCore");
        println!("cargo:rustc-link-lib=framework=Carbon");
    }
    tauri_build::build()
}
