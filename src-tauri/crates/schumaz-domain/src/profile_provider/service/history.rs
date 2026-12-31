use std::future::Future;
use std::sync::Arc;

use crate::build_provider;
use crate::lcu_parsers::{DEFAULT_MATCH_HISTORY_PAGE_SIZE, MAX_MATCH_HISTORY_PAGE_SIZE};
use crate::models::{AppLocale, DataDragonCache, MatchHistoryPage, MatchScoreboardDetail};

use super::super::cache::{
    ScoreboardRamCache, global_scoreboard_ram_cache, lookup_cached_scoreboard_ram,
};
use super::super::match_metadata::{
    collect_matches_augment_metadata, collect_matches_item_metadata, collect_matches_rune_metadata,
    collect_matches_spell_metadata,
};
use super::super::matches_parser::parse_match_history_page_for_locale;
use super::super::scoreboard_parser::parse_match_scoreboard_detail_for_locale;
use super::{ProfileLcuClient, resolve_ddragon_cache_for_locale};

/// Parses a match history JSON payload into a paginated response with deduplicated tooltip metadata.
pub fn build_match_history_page_response(
    history_json: &serde_json::Value,
    summoner_id: u64,
    cache: &DataDragonCache,
    beg_index: u32,
    page_size: u32,
    locale: AppLocale,
) -> MatchHistoryPage {
    let parsed = parse_match_history_page_for_locale(
        history_json,
        summoner_id,
        cache,
        beg_index,
        page_size,
        locale,
    );
    let item_metadata = collect_matches_item_metadata(&parsed.matches, &cache.items);
    let rune_metadata = collect_matches_rune_metadata(&parsed.matches, &cache.runes);
    let spell_metadata = collect_matches_spell_metadata(&parsed.matches, cache, locale);
    let augment_metadata =
        collect_matches_augment_metadata(&parsed.matches, &cache.arena_augments);

    MatchHistoryPage {
        matches: parsed.matches,
        next_beg_index: parsed.next_beg_index,
        has_more: parsed.has_more,
        item_metadata,
        rune_metadata,
        spell_metadata,
        augment_metadata,
    }
}

pub(super) async fn load_match_history_page_with_ddragon<DFut>(
    conn: &impl ProfileLcuClient,
    beg_index: u32,
    count: Option<u32>,
    locale: AppLocale,
    ddragon_fut: DFut,
) -> Result<MatchHistoryPage, String>
where
    DFut: Future<Output = Arc<DataDragonCache>>,
{
    let page_size = count
        .unwrap_or(DEFAULT_MATCH_HISTORY_PAGE_SIZE)
        .clamp(1, MAX_MATCH_HISTORY_PAGE_SIZE);
    let end_index = beg_index.saturating_add(page_size - 1);

    let summoner_id_fut = async {
        if let Some((summoner_id, _)) = conn.cached_summoner_identity() {
            return Ok(summoner_id);
        }
        conn.get_current_summoner().await.map(|s| s.summoner_id)
    };

    let (summoner_id, history_json, cache) = tokio::try_join!(
        summoner_id_fut,
        conn.get_match_history_page(beg_index, end_index),
        async { Ok::<_, String>(ddragon_fut.await) }
    )?;

    Ok(build_match_history_page_response(
        &history_json,
        summoner_id,
        &cache,
        beg_index,
        page_size,
        locale,
    ))
}

/// Fetches and enriches a single match history page (`beg_index..=beg_index+count-1`) from LCU.
pub async fn load_match_history_page(
    conn: &impl ProfileLcuClient,
    beg_index: u32,
    count: Option<u32>,
) -> Result<MatchHistoryPage, String> {
    let locale = crate::lcu_injector::get_active_locale();
    let http_client = build_provider::shared_http_client();
    load_match_history_page_with_ddragon(
        conn,
        beg_index,
        count,
        locale,
        resolve_ddragon_cache_for_locale(http_client, locale),
    )
    .await
}

pub(super) async fn load_match_scoreboard_detail_with_cache<DFut>(
    scoreboard_cache: &ScoreboardRamCache,
    conn: &impl ProfileLcuClient,
    game_id: u64,
    locale: AppLocale,
    ddragon_fut: DFut,
) -> Result<MatchScoreboardDetail, String>
where
    DFut: Future<Output = Arc<DataDragonCache>>,
{
    if let Some(cached) = scoreboard_cache.get(game_id, locale) {
        return Ok((*cached).clone());
    }

    let identity_fut = async {
        if let Some(identity) = conn.cached_summoner_identity() {
            return Ok(identity);
        }
        let (summoner, puuid) = conn.get_current_summoner_with_puuid().await?;
        Ok((summoner.summoner_id, puuid))
    };

    let ((summoner_id, puuid), game_json, cache) = tokio::try_join!(
        identity_fut,
        conn.get_match_details(game_id),
        async { Ok::<_, String>(ddragon_fut.await) }
    )?;

    let detail = parse_match_scoreboard_detail_for_locale(
        &game_json,
        summoner_id,
        puuid.as_deref(),
        &cache,
        locale,
    )?;

    if game_id > 0 && !cache.champions.is_empty() {
        scoreboard_cache.insert(game_id, locale, Arc::new(detail.clone()));
    }
    Ok(detail)
}

#[cfg(test)]
pub(super) async fn load_match_scoreboard_detail_with_ddragon<DFut>(
    conn: &impl ProfileLcuClient,
    game_id: u64,
    locale: AppLocale,
    ddragon_fut: DFut,
) -> Result<MatchScoreboardDetail, String>
where
    DFut: Future<Output = Arc<DataDragonCache>>,
{
    let uncached = ScoreboardRamCache::with_max_entries(0);
    load_match_scoreboard_detail_with_cache(&uncached, conn, game_id, locale, ddragon_fut).await
}

/// Fetches and parses full match scoreboard details (`/lol-match-history/v1/games/{gameId}`) from LCU,
/// serving immutable completed scoreboards from the bounded L1 LRU cache `(game_id, locale)`.
pub async fn load_match_scoreboard_detail(
    conn: &impl ProfileLcuClient,
    game_id: u64,
) -> Result<MatchScoreboardDetail, String> {
    let locale = crate::lcu_injector::get_active_locale();
    if let Some(cached) = lookup_cached_scoreboard_ram(game_id, locale) {
        return Ok((*cached).clone());
    }
    let http_client = build_provider::shared_http_client();
    load_match_scoreboard_detail_with_cache(
        global_scoreboard_ram_cache(),
        conn,
        game_id,
        locale,
        resolve_ddragon_cache_for_locale(http_client, locale),
    )
    .await
}

#[cfg(test)]
#[path = "history_tests.rs"]
mod tests;
