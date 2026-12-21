mod analytics;
mod arena_real_payloads;
mod ddragon;
mod ddragon_items;
mod ranked_matchups_real_payloads;
mod updater_probe;

pub(crate) static TEST_CLASSIFICATION_MUTEX: std::sync::Mutex<()> = std::sync::Mutex::new(());
