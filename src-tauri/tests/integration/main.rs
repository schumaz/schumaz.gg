mod analytics;
mod arena_real_payloads;
mod ddragon;
mod ddragon_items;
mod ranked_matchups_real_payloads;
mod updater_probe;

ctor::declarative::ctor! {
    #[ctor(unsafe)]
    fn init_test_rustls_provider() {
        // Intentional: keep lean `ring` TLS stack without reintroducing `aws-lc-rs`.
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
}

pub(crate) static TEST_CLASSIFICATION_MUTEX: std::sync::Mutex<()> = std::sync::Mutex::new(());
