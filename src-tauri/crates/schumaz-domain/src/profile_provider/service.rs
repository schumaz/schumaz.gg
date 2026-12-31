mod history;
mod live_fetch;

use std::sync::Arc;

use crate::build_provider;
use crate::models::{AppLocale, CachedProfileResult, DataDragonCache, PlayerProfile, SummonerInfo};

pub use history::{
    build_match_history_page_response, load_match_history_page, load_match_scoreboard_detail,
};
use live_fetch::{fetch_and_assemble_live_profile, fetch_and_assemble_live_profile_parallel};
use super::cache::{
    FreshProfileRamLookup, get_cached_profile_for_last_summoner,
    get_cached_profile_for_summoner_id, lookup_cached_profile_ram, lookup_fresh_profile_ram,
    spawn_save_profile_to_dir, store_profile_in_ram,
};
use super::skins::fetch_skin_name_for_locale;

pub(super) async fn resolve_ddragon_cache_for_locale(
    http_client: &reqwest::Client,
    locale: AppLocale,
) -> Arc<DataDragonCache> {
    match build_provider::get_or_init_ddragon_cache_for_locale(http_client, locale).await {
        Ok(c) => c,
        Err(_) => Arc::new(DataDragonCache {
            version: build_provider::latest_cached_ddragon_version_async()
                .await
                .unwrap_or_default(),
            ..Default::default()
        }),
    }
}

/// LCU read interface required by the profile aggregator without coupling domain logic to transport.
pub trait ProfileLcuClient: Send + Sync {
    /// Returns a synchronously cached `(summoner_id, puuid)` identity when available
    /// (for example from the active LCU monitor), avoiding redundant `/current-summoner` calls.
    fn cached_summoner_identity(&self) -> Option<(u64, Option<String>)> {
        None
    }
    fn get_current_summoner_with_puuid(
        &self,
    ) -> impl std::future::Future<Output = Result<(SummonerInfo, Option<String>), String>> + Send;
    fn get_current_summoner(
        &self,
    ) -> impl std::future::Future<Output = Result<SummonerInfo, String>> + Send;
    fn get_summoner_profile(
        &self,
    ) -> impl std::future::Future<Output = Result<serde_json::Value, String>> + Send;
    fn get_champion_masteries(
        &self,
        summoner_id: u64,
        puuid: Option<&str>,
    ) -> impl std::future::Future<Output = Result<serde_json::Value, String>> + Send;
    fn get_ranked_stats(
        &self,
    ) -> impl std::future::Future<Output = Result<serde_json::Value, String>> + Send;
    fn get_match_history(
        &self,
    ) -> impl std::future::Future<Output = Result<serde_json::Value, String>> + Send;
    fn get_match_history_page(
        &self,
        beg_index: u32,
        end_index: u32,
    ) -> impl std::future::Future<Output = Result<serde_json::Value, String>> + Send;
    fn get_match_details(
        &self,
        game_id: u64,
    ) -> impl std::future::Future<Output = Result<serde_json::Value, String>> + Send;
    fn get_challenges_summary(
        &self,
    ) -> impl std::future::Future<Output = Result<serde_json::Value, String>> + Send;
}

/// Fetches and assembles the full `PlayerProfile` from an active LCU client + DataDragon cache,
/// supporting L1 RAM + L2 `.lz4` caching (48h TTL, SWR > 5m, `force_refresh` bypass) and `LastSummonerId` persistence.
pub async fn load_player_profile_with_cache(
    conn: &impl ProfileLcuClient,
    force_refresh: bool,
) -> Result<PlayerProfile, String> {
    let locale = crate::lcu_injector::get_active_locale();
    let http_client = build_provider::shared_http_client();
    let fetch_skin =
        |ver: String, key_name: String, skin_num: i32, background_skin_id: i32| async move {
            fetch_skin_name_for_locale(
                http_client,
                &ver,
                &key_name,
                skin_num,
                background_skin_id,
                locale,
            )
            .await
        };

    let (profile, version) = if force_refresh {
        let (profile, version) = fetch_and_assemble_live_profile_parallel(
            conn,
            locale,
            resolve_ddragon_cache_for_locale(http_client, locale),
            fetch_skin,
        )
        .await?;

        let summoner_id = profile.summoner.summoner_id;
        if summoner_id > 0
            && crate::storage::get_global_settings()
                .navigation
                .last_summoner_id
                != Some(summoner_id)
        {
            let _ = tokio::task::spawn_blocking(move || {
                let _ = crate::storage::update_global_settings(|s| {
                    s.navigation.last_summoner_id = Some(summoner_id);
                });
            })
            .await;
        }
        (profile, version)
    } else {
        let (summoner, puuid) = conn.get_current_summoner_with_puuid().await?;
        let summoner_id = summoner.summoner_id;
        let needs_last_summoner_update = summoner_id > 0
            && crate::storage::get_global_settings()
                .navigation
                .last_summoner_id
                != Some(summoner_id);

        let mut should_check_disk = needs_last_summoner_update;
        if !needs_last_summoner_update {
            match lookup_fresh_profile_ram(summoner_id, locale) {
                FreshProfileRamLookup::Fresh(profile) => return Ok((*profile).clone()),
                FreshProfileRamLookup::Stale => {}
                FreshProfileRamLookup::Miss => should_check_disk = true,
            }
        }

        if should_check_disk {
            let cached_fresh = tokio::task::spawn_blocking(move || {
                if needs_last_summoner_update {
                    let _ = crate::storage::update_global_settings(|s| {
                        s.navigation.last_summoner_id = Some(summoner_id);
                    });
                }

                get_cached_profile_for_summoner_id(summoner_id, locale)
                    .filter(|c| !c.is_stale)
                    .map(|c| c.profile)
            })
            .await
            .ok()
            .flatten();

            if let Some(profile) = cached_fresh {
                return Ok(profile);
            }
        }

        fetch_and_assemble_live_profile(
            conn,
            summoner,
            puuid,
            locale,
            resolve_ddragon_cache_for_locale(http_client, locale),
            fetch_skin,
        )
        .await
    };

    if profile.summoner.summoner_id > 0
        && let Some(paths) = crate::storage::global_paths()
    {
        let saved_at_unix = crate::storage::now_unix_secs();
        let cached_profile = Arc::new(profile.clone());
        store_profile_in_ram(Arc::clone(&cached_profile), saved_at_unix, locale, &version);
        drop(spawn_save_profile_to_dir(
            paths.profile_dir.clone(),
            cached_profile,
            version,
        ));
    }

    Ok(profile)
}

pub async fn load_player_profile(conn: &impl ProfileLcuClient) -> Result<PlayerProfile, String> {
    load_player_profile_with_cache(conn, false).await
}

/// Non-blocking pure-RAM L1 lookup for `summoner_id` (or the last known summoner) in the active locale.
pub fn lookup_cached_profile_ram_for_active_locale(
    summoner_id: Option<u64>,
) -> Option<CachedProfileResult> {
    let locale = crate::lcu_injector::get_active_locale();
    let target_id = match summoner_id {
        Some(id) if id > 0 => id,
        _ => crate::storage::get_global_settings()
            .navigation
            .last_summoner_id?,
    };
    lookup_cached_profile_ram(target_id, locale)
}

/// Returns the cached profile for `summoner_id` (or the last known summoner) using the active locale.
pub fn get_cached_profile_for_active_locale(
    summoner_id: Option<u64>,
) -> Option<CachedProfileResult> {
    let locale = crate::lcu_injector::get_active_locale();
    match summoner_id {
        Some(id) if id > 0 => get_cached_profile_for_summoner_id(id, locale),
        _ => get_cached_profile_for_last_summoner(locale),
    }
}

#[cfg(test)]
#[path = "match_pagination_tests.rs"]
mod pagination_tests;

#[cfg(test)]
#[path = "service_tests.rs"]
mod service_tests;
