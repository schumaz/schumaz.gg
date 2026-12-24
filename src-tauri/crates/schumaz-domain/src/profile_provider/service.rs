mod history;

use std::sync::Arc;

use crate::build_provider;
use crate::lcu_parsers::DEFAULT_MATCH_HISTORY_PAGE_SIZE;
use crate::models::{AppLocale, CachedProfileResult, DataDragonCache, PlayerProfile, SummonerInfo};

pub use history::{
    build_match_history_page_response, load_match_history_page, load_match_scoreboard_detail,
};
use super::cache::{
    get_cached_profile_for_last_summoner, get_cached_profile_for_summoner_id,
    lookup_cached_profile_ram, save_profile_to_dir, store_profile_in_ram,
};
use super::challenges_parser::parse_challenges_summary_for_locale;
use super::masteries_parser::parse_all_masteries_for_locale;
use super::match_metadata::{
    collect_matches_augment_metadata, collect_matches_item_metadata, collect_matches_rune_metadata,
    collect_matches_spell_metadata,
};
use super::matches_parser::parse_match_history_page_for_locale;
use super::ranked_parser::parse_ranked_stats_for_locale;
use super::skins::{
    extract_background_skin_id, fetch_skin_name_for_locale,
    resolve_background_splash_urls_for_locale,
};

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

struct ResolvedBackgroundSkin {
    skin_id: i32,
    skin_name: String,
    splash_url: String,
    splash_fallback_url: String,
}

async fn resolve_ddragon_and_background_skin<DFut, SFn, SFut>(
    conn: &impl ProfileLcuClient,
    locale: AppLocale,
    ddragon_fut: DFut,
    fetch_skin: SFn,
) -> (Arc<DataDragonCache>, ResolvedBackgroundSkin)
where
    DFut: std::future::Future<Output = Arc<DataDragonCache>>,
    SFn: FnOnce(String, String, i32, i32) -> SFut,
    SFut: std::future::Future<Output = Option<String>>,
{
    let (cache, profile_res) = tokio::join!(ddragon_fut, conn.get_summoner_profile());
    let skin_id = profile_res
        .as_ref()
        .map(extract_background_skin_id)
        .unwrap_or(0);
    let (splash_url, splash_fallback_url, default_label, key_name, skin_num) =
        resolve_background_splash_urls_for_locale(skin_id, &cache, locale);
    let skin_name = if skin_id > 0 && !key_name.is_empty() {
        fetch_skin(cache.version.clone(), key_name, skin_num, skin_id)
            .await
            .unwrap_or(default_label)
    } else {
        String::new()
    };
    (
        cache,
        ResolvedBackgroundSkin {
            skin_id,
            skin_name,
            splash_url,
            splash_fallback_url,
        },
    )
}

async fn fetch_and_assemble_live_profile<DFut, SFn, SFut>(
    conn: &impl ProfileLcuClient,
    summoner: SummonerInfo,
    puuid: Option<String>,
    locale: AppLocale,
    ddragon_fut: DFut,
    fetch_skin: SFn,
) -> (PlayerProfile, String)
where
    DFut: std::future::Future<Output = Arc<DataDragonCache>>,
    SFn: FnOnce(String, String, i32, i32) -> SFut,
    SFut: std::future::Future<Output = Option<String>>,
{
    let ((cache, bg_skin), masteries_res, ranked_res, history_res, challenges_res) = tokio::join!(
        resolve_ddragon_and_background_skin(conn, locale, ddragon_fut, fetch_skin),
        conn.get_champion_masteries(summoner.summoner_id, puuid.as_deref()),
        conn.get_ranked_stats(),
        conn.get_match_history(),
        conn.get_challenges_summary(),
    );

    let ranked_stats = ranked_res
        .as_ref()
        .map(|val| parse_ranked_stats_for_locale(val, locale))
        .unwrap_or_else(|_| parse_ranked_stats_for_locale(&serde_json::Value::Null, locale));

    let challenges = challenges_res
        .as_ref()
        .ok()
        .and_then(|val| parse_challenges_summary_for_locale(val, locale));

    let all_masteries = masteries_res
        .as_ref()
        .map(|val| parse_all_masteries_for_locale(val, &cache, locale))
        .unwrap_or_default();
    let top_masteries = all_masteries.iter().take(3).cloned().collect();

    let initial_page = history_res
        .as_ref()
        .map(|val| {
            parse_match_history_page_for_locale(
                val,
                summoner.summoner_id,
                &cache,
                0,
                DEFAULT_MATCH_HISTORY_PAGE_SIZE,
                locale,
            )
        })
        .unwrap_or_default();
    let recent_matches = initial_page.matches;
    let item_metadata = collect_matches_item_metadata(&recent_matches, &cache.items);
    let rune_metadata = collect_matches_rune_metadata(&recent_matches, &cache.runes);
    let spell_metadata = collect_matches_spell_metadata(&recent_matches, &cache, locale);
    let augment_metadata =
        collect_matches_augment_metadata(&recent_matches, &cache.arena_augments);

    let profile_icon_url = if !cache.version.is_empty() {
        format!(
            "https://ddragon.leagueoflegends.com/cdn/{}/img/profileicon/{}.png",
            cache.version, summoner.profile_icon_id
        )
    } else {
        String::new()
    };

    let profile = PlayerProfile {
        summoner,
        profile_icon_url,
        background_skin_id: bg_skin.skin_id,
        background_skin_name: bg_skin.skin_name,
        background_splash_url: bg_skin.splash_url,
        background_splash_fallback_url: bg_skin.splash_fallback_url,
        ranked_stats,
        top_masteries,
        all_masteries,
        recent_matches,
        history_next_beg_index: initial_page.next_beg_index,
        history_has_more: initial_page.has_more,
        item_metadata,
        rune_metadata,
        spell_metadata,
        augment_metadata,
        challenges,
    };

    (profile, cache.version.clone())
}

/// Fetches and assembles the full `PlayerProfile` from an active LCU client + DataDragon cache,
/// supporting L1 RAM + L2 `.lz4` caching (48h TTL, SWR > 5m, `force_refresh` bypass) and `LastSummonerId` persistence.
pub async fn load_player_profile_with_cache(
    conn: &impl ProfileLcuClient,
    force_refresh: bool,
) -> Result<PlayerProfile, String> {
    let locale = crate::lcu_injector::get_active_locale();
    let (summoner, puuid) = conn.get_current_summoner_with_puuid().await?;
    let http_client = build_provider::shared_http_client();

    let summoner_id = summoner.summoner_id;
    let needs_last_summoner_update = summoner_id > 0
        && crate::storage::get_global_settings()
            .navigation
            .last_summoner_id
            != Some(summoner_id);

    if !force_refresh
        && !needs_last_summoner_update
        && let Some(cached) = lookup_cached_profile_ram(summoner_id, locale)
    {
        if !cached.is_stale {
            return Ok(cached.profile);
        }
    } else if needs_last_summoner_update || !force_refresh {
        let cached_fresh = tokio::task::spawn_blocking(move || {
            if needs_last_summoner_update {
                let _ = crate::storage::update_global_settings(|s| {
                    s.navigation.last_summoner_id = Some(summoner_id);
                });
            }

            if !force_refresh
                && let Some(cached) = get_cached_profile_for_summoner_id(summoner_id, locale)
                && !cached.is_stale
            {
                Some(cached.profile)
            } else {
                None
            }
        })
        .await
        .ok()
        .flatten();

        if let Some(profile) = cached_fresh {
            return Ok(profile);
        }
    }

    let (profile, version) = fetch_and_assemble_live_profile(
        conn,
        summoner,
        puuid,
        locale,
        resolve_ddragon_cache_for_locale(http_client, locale),
        |ver, key_name, skin_num, background_skin_id| async move {
            fetch_skin_name_for_locale(
                http_client,
                &ver,
                &key_name,
                skin_num,
                background_skin_id,
                locale,
            )
            .await
        },
    )
    .await;

    if let Some(paths) = crate::storage::global_paths() {
        let profile_dir = paths.profile_dir.clone();
        let save_version = version.clone();
        let profile_snapshot = profile.clone();
        let _ = tokio::task::spawn_blocking(move || {
            let _ = save_profile_to_dir(&profile_dir, &profile_snapshot, &save_version);
        })
        .await;
        let saved_at_unix = crate::storage::now_unix_secs();
        store_profile_in_ram(profile.clone(), saved_at_unix, locale, &version);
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
