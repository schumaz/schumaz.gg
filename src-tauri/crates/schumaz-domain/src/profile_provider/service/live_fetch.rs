use std::future::Future;
use std::sync::Arc;

use crate::lcu_parsers::DEFAULT_MATCH_HISTORY_PAGE_SIZE;
use crate::models::{AppLocale, DataDragonCache, PlayerProfile, SummonerInfo};

use super::ProfileLcuClient;
use super::super::challenges_parser::parse_challenges_summary_for_locale;
use super::super::masteries_parser::parse_all_masteries_for_locale;
use super::super::match_metadata::{
    collect_matches_augment_metadata, collect_matches_item_metadata, collect_matches_rune_metadata,
    collect_matches_spell_metadata,
};
use super::super::matches_parser::parse_match_history_page_for_locale;
use super::super::ranked_parser::parse_ranked_stats_for_locale;
use super::super::skins::{
    extract_background_skin_id, resolve_background_splash_urls_for_locale,
};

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
    DFut: Future<Output = Arc<DataDragonCache>>,
    SFn: FnOnce(String, String, i32, i32) -> SFut,
    SFut: Future<Output = Option<String>>,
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

#[allow(clippy::too_many_arguments)]
fn assemble_live_profile(
    summoner: SummonerInfo,
    locale: AppLocale,
    cache: &DataDragonCache,
    bg_skin: ResolvedBackgroundSkin,
    masteries_res: Result<serde_json::Value, String>,
    ranked_res: Result<serde_json::Value, String>,
    history_res: Result<serde_json::Value, String>,
    challenges_res: Result<serde_json::Value, String>,
) -> (PlayerProfile, String) {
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
        .map(|val| parse_all_masteries_for_locale(val, cache, locale))
        .unwrap_or_default();
    let top_masteries = all_masteries.iter().take(3).cloned().collect();

    let initial_page = history_res
        .as_ref()
        .map(|val| {
            parse_match_history_page_for_locale(
                val,
                summoner.summoner_id,
                cache,
                0,
                DEFAULT_MATCH_HISTORY_PAGE_SIZE,
                locale,
            )
        })
        .unwrap_or_default();
    let recent_matches = initial_page.matches;
    let item_metadata = collect_matches_item_metadata(&recent_matches, &cache.items);
    let rune_metadata = collect_matches_rune_metadata(&recent_matches, &cache.runes);
    let spell_metadata = collect_matches_spell_metadata(&recent_matches, cache, locale);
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

pub(super) async fn fetch_and_assemble_live_profile<DFut, SFn, SFut>(
    conn: &impl ProfileLcuClient,
    summoner: SummonerInfo,
    puuid: Option<String>,
    locale: AppLocale,
    ddragon_fut: DFut,
    fetch_skin: SFn,
) -> (PlayerProfile, String)
where
    DFut: Future<Output = Arc<DataDragonCache>>,
    SFn: FnOnce(String, String, i32, i32) -> SFut,
    SFut: Future<Output = Option<String>>,
{
    let ((cache, bg_skin), masteries_res, ranked_res, history_res, challenges_res) = tokio::join!(
        resolve_ddragon_and_background_skin(conn, locale, ddragon_fut, fetch_skin),
        conn.get_champion_masteries(summoner.summoner_id, puuid.as_deref()),
        conn.get_ranked_stats(),
        conn.get_match_history(),
        conn.get_challenges_summary(),
    );

    assemble_live_profile(
        summoner,
        locale,
        &cache,
        bg_skin,
        masteries_res,
        ranked_res,
        history_res,
        challenges_res,
    )
}

/// Fetches the current summoner alongside all independent LCU and DataDragon endpoints
/// in parallel (`force_refresh` path), chaining only `get_champion_masteries` after
/// `(summoner_id, puuid)` resolves and short-circuiting immediately if summoner lookup fails.
pub(super) async fn fetch_and_assemble_live_profile_parallel<DFut, SFn, SFut>(
    conn: &impl ProfileLcuClient,
    locale: AppLocale,
    ddragon_fut: DFut,
    fetch_skin: SFn,
) -> Result<(PlayerProfile, String), String>
where
    DFut: Future<Output = Arc<DataDragonCache>>,
    SFn: FnOnce(String, String, i32, i32) -> SFut,
    SFut: Future<Output = Option<String>>,
{
    let ((summoner, masteries_res), (cache, bg_skin), ranked_res, history_res, challenges_res) =
        tokio::try_join!(
            async {
                let (summoner, puuid) = conn.get_current_summoner_with_puuid().await?;
                let masteries_res = conn
                    .get_champion_masteries(summoner.summoner_id, puuid.as_deref())
                    .await;
                Ok::<_, String>((summoner, masteries_res))
            },
            async {
                Ok::<_, String>(
                    resolve_ddragon_and_background_skin(conn, locale, ddragon_fut, fetch_skin)
                        .await,
                )
            },
            async { Ok::<_, String>(conn.get_ranked_stats().await) },
            async { Ok::<_, String>(conn.get_match_history().await) },
            async { Ok::<_, String>(conn.get_challenges_summary().await) },
        )?;

    Ok(assemble_live_profile(
        summoner,
        locale,
        &cache,
        bg_skin,
        masteries_res,
        ranked_res,
        history_res,
        challenges_res,
    ))
}

#[cfg(test)]
#[path = "live_fetch_tests.rs"]
mod tests;
