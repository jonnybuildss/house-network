fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    // Expose the Rust target triple so the shell can locate the sidecar binary
    // during development (binaries/house-network-monitor-<triple>).
    let target = std::env::var("TARGET").unwrap_or_default();
    println!("cargo:rustc-env=HN_TARGET_TRIPLE={target}");
    tauri_build::build();
}
