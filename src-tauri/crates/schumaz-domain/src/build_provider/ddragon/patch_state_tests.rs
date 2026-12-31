use super::cache::{get_ddragon_cache_store, refresh_ddragon_if_outdated_with_base};
use super::fetch::{
    clear_ddragon_versions_cooldown_for_base, ddragon_versions_cooldown_store,
    fetch_ddragon_versions, versions_url_for_base,
};
use super::patch_state::{
    BgPatchCheckGuard, DDRAGON_PATCH_RECHECK_MIN_BACKOFF, clear_patch_state, needs_ddragon_backfill,
    patch_state_snapshot, record_version_check_attempt, should_recheck_current_patch,
};
use crate::build_provider::items::TEST_CLASSIFICATION_MUTEX;
use crate::build_provider::models::{
    ChampionAbilityMetadata, ChampionProfile, DDRAGON_ITEM_TOOLTIPS_VERSION, DataDragonCache,
    ItemMetadata, RuneMetadata, RuneTreeCatalog, SpellMetadata,
};
use crate::models::ArenaAugmentMetadata;
use crate::models::AppLocale;
use std::sync::Arc;
use std::time::{Duration, Instant};
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

#[test]
fn test_patch_mismatch_with_active_backoff_and_offline_attempt_prevents_infinite_recheck() {
    let _lock = TEST_CLASSIFICATION_MUTEX.lock().unwrap();
    clear_patch_state();

    // 1. Mismatch cached_mm != opgg_mm is suppressed while minimum backoff is active,
    //    whether the recent timestamp came from a successful check or only a failed attempt.
    let within_backoff = Some(DDRAGON_PATCH_RECHECK_MIN_BACKOFF - Duration::from_secs(1));
    assert!(!should_recheck_current_patch(
        "16.30.1",
        within_backoff,
        within_backoff,
        Some("16.31"),
    ));
    assert!(!should_recheck_current_patch(
        "16.30.1",
        None,
        within_backoff,
        Some("16.31"),
    ));
    assert!(should_recheck_current_patch(
        "16.30.1",
        None,
        Some(DDRAGON_PATCH_RECHECK_MIN_BACKOFF),
        Some("16.31"),
    ));

    // 2. Offline failure with no prior `last_version_check_at`: `record_version_check_attempt()`
    //    must keep `last_check_elapsed == None` while bounding retries via `last_attempt_elapsed`.
    record_version_check_attempt();
    let snap = patch_state_snapshot();
    assert!(snap.latest_known_version.is_none());
    assert!(snap.last_check_elapsed.is_none());
    assert!(
        snap.last_attempt_elapsed
            .is_some_and(|e| e < DDRAGON_PATCH_RECHECK_MIN_BACKOFF)
    );
    assert!(!should_recheck_current_patch(
        "16.30.1",
        snap.last_check_elapsed,
        snap.last_attempt_elapsed,
        Some("16.31"),
    ));
    assert!(!should_recheck_current_patch(
        "16.30.1",
        snap.last_check_elapsed,
        snap.last_attempt_elapsed,
        Some("16.30"),
    ));

    clear_patch_state();
}

#[test]
fn test_bg_patch_check_guard_releases_on_drop_and_panic_unwind() {
    let _lock = TEST_CLASSIFICATION_MUTEX.lock().unwrap();
    clear_patch_state();

    {
        let guard = BgPatchCheckGuard::try_claim(AppLocale::PtBr)
            .expect("first claim for PtBr must succeed");
        assert!(
            BgPatchCheckGuard::try_claim(AppLocale::PtBr).is_none(),
            "duplicate claim for PtBr must be rejected while guard is alive"
        );
        let other = BgPatchCheckGuard::try_claim(AppLocale::EnUs)
            .expect("independent locale EnUs must still be claimable");
        drop(other);
        drop(guard);
    }

    // Normal drop must release PtBr.
    let reclaimed = BgPatchCheckGuard::try_claim(AppLocale::PtBr)
        .expect("PtBr must be claimable again after normal drop");
    drop(reclaimed);

    // Panic unwind while holding the guard must still release PtBr.
    let panic_res = std::panic::catch_unwind(|| {
        let _guard = BgPatchCheckGuard::try_claim(AppLocale::PtBr)
            .expect("PtBr claim before simulated panic must succeed");
        panic!("simulated background check panic");
    });
    assert!(panic_res.is_err());

    let after_panic = BgPatchCheckGuard::try_claim(AppLocale::PtBr)
        .expect("PtBr must be released when guard drops during panic unwind");
    drop(after_panic);

    clear_patch_state();
}

#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn test_bg_patch_check_guard_releases_on_cancelled_async_task() {
    let _lock = TEST_CLASSIFICATION_MUTEX.lock().unwrap();
    clear_patch_state();

    let guard = BgPatchCheckGuard::try_claim(AppLocale::PtBr)
        .expect("claim for cancelled task test must succeed");
    let (started_tx, started_rx) = tokio::sync::oneshot::channel::<()>();

    let handle = tokio::spawn(async move {
        let _guard = guard;
        let _ = started_tx.send(());
        std::future::pending::<()>().await;
    });

    started_rx.await.unwrap();
    assert!(
        BgPatchCheckGuard::try_claim(AppLocale::PtBr).is_none(),
        "locale must remain claimed while spawned task is suspended"
    );

    handle.abort();
    let join_err = handle.await.unwrap_err();
    assert!(join_err.is_cancelled());

    let after_abort = BgPatchCheckGuard::try_claim(AppLocale::PtBr)
        .expect("locale must be released after task cancellation drops guard");
    drop(after_abort);

    clear_patch_state();
}

#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn test_fetch_ddragon_versions_cooldown_short_circuits_and_refresh_falls_back_once() {
    let _lock = TEST_CLASSIFICATION_MUTEX.lock().unwrap();
    let server = MockServer::start().await;
    let base_url = server.uri();
    clear_ddragon_versions_cooldown_for_base(&base_url);

    Mock::given(method("GET"))
        .and(path("/api/versions.json"))
        .respond_with(ResponseTemplate::new(503))
        .expect(1)
        .mount(&server)
        .await;

    if let Ok(mut g) = get_ddragon_cache_store().write() {
        g.insert(
            AppLocale::EnUs,
            Arc::new(DataDragonCache {
                version: "16.30.1".to_string(),
                ..Default::default()
            }),
        );
    }

    let client = reqwest::Client::new();

    // First offline refresh hits `/api/versions.json` once, activates cooldown, and falls back to RAM cache.
    let first = refresh_ddragon_if_outdated_with_base(&client, &base_url, None, AppLocale::EnUs)
        .await
        .unwrap();
    assert_eq!(first.version, "16.30.1");

    let versions_url = versions_url_for_base(&base_url);
    assert!(
        ddragon_versions_cooldown_store()
            .check_at(&versions_url, Instant::now())
            .is_some(),
        "503 response must activate DataDragon versions cooldown"
    );

    // Second immediate call must short-circuit via FailureCooldownStore without hitting MockServer again
    // (enforced by `.expect(1)` on server teardown).
    let second = refresh_ddragon_if_outdated_with_base(&client, &base_url, None, AppLocale::EnUs)
        .await
        .unwrap();
    assert_eq!(second.version, "16.30.1");

    let direct_err = fetch_ddragon_versions(&client, &base_url).await.unwrap_err();
    assert!(direct_err.contains("in cooldown"));

    // Clearing cooldown + healthy 200 response recovers cleanly.
    clear_ddragon_versions_cooldown_for_base(&base_url);
    server.reset().await;
    Mock::given(method("GET"))
        .and(path("/api/versions.json"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!(["16.31.1"])))
        .expect(1)
        .mount(&server)
        .await;

    let recovered = fetch_ddragon_versions(&client, &base_url).await.unwrap();
    assert_eq!(recovered, "16.31.1");
    assert!(
        ddragon_versions_cooldown_store()
            .check_at(&versions_url, Instant::now())
            .is_none()
    );

    if let Ok(mut g) = get_ddragon_cache_store().write() {
        g.remove(&AppLocale::EnUs);
    }
    clear_ddragon_versions_cooldown_for_base(&base_url);
}

#[test]
fn test_needs_ddragon_backfill_detects_outdated_item_tooltips_version() {
    let mut cache = DataDragonCache {
        version: "16.24.1".to_string(),
        item_tooltips_version: 0,
        ..Default::default()
    };
    cache.items.insert(3118, ItemMetadata::default());
    cache.spells.insert(
        4,
        SpellMetadata {
            id: 4,
            description: "Flash".to_string(),
            ..Default::default()
        },
    );
    cache.runes.insert(
        8112,
        RuneMetadata {
            id: 8112,
            short_desc: "Damage".to_string(),
            ..Default::default()
        },
    );
    cache.rune_trees.push(RuneTreeCatalog::default());
    cache.champion_abilities.insert(
        103,
        vec![ChampionAbilityMetadata::default()],
    );
    cache.champion_profiles.insert(103, ChampionProfile::default());
    cache.arena_augments.insert(
        1,
        ArenaAugmentMetadata {
            id: 1,
            name: "Aug".to_string(),
            ability_slot: Some("Q".to_string()),
            ..Default::default()
        },
    );
    std::sync::Arc::make_mut(&mut cache.item_classifications)
        .map11_items
        .insert(3118);

    assert!(needs_ddragon_backfill(&cache, false));
    cache.item_tooltips_version = DDRAGON_ITEM_TOOLTIPS_VERSION;
    assert!(!needs_ddragon_backfill(&cache, false));
}
