// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Intentional: keep lean `ring` TLS stack without reintroducing `aws-lc-rs`.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    schumazgg_lib::run()
}
