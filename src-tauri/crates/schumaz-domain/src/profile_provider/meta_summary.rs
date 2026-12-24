use std::collections::BTreeMap;

use crate::build_provider::analytics::aram::{
    ARAM_CACHE_TTL, ARAM_MAYHEM_CACHE_TTL, OPGG_ARAM_MAYHEM_WEB_URL, OPGG_ARAM_REST_URL,
    aram_rest_cache_key, aram_tier_cache_key,
};
use crate::build_provider::analytics::arena::ARENA_TIER_CACHE_TTL;
use crate::build_provider::analytics::client::OPGG_REST_API_BASE;
use crate::build_provider::analytics::ranked::RANKED_CACHE_TTL;
use crate::build_provider::cache::{BuildProviderCaches, build_provider_caches};
use crate::models::{
    AppLocale, AramChampionRank, AramMode, ArenaChampionEntry, ProfileChampionMeta,
    RankedChampionEntry,
};

fn normalize_tier(tier: i32) -> i32 {
    tier.clamp(0, 4)
}

fn positive_rank(rank: i32) -> Option<i32> {
    (rank > 0).then_some(rank)
}

fn is_better_ranked_entry(
    current_tier: Option<i32>,
    current_rank: Option<i32>,
    candidate_tier: i32,
    candidate_rank: Option<i32>,
) -> bool {
    match current_tier {
        None => true,
        Some(existing_tier) if candidate_tier < existing_tier => true,
        Some(existing_tier) if candidate_tier == existing_tier => {
            candidate_rank.unwrap_or(i32::MAX) < current_rank.unwrap_or(i32::MAX)
        }
        Some(_) => false,
    }
}

fn merge_ranked_champions(
    map: &mut BTreeMap<i32, ProfileChampionMeta>,
    champions: &[RankedChampionEntry],
) {
    for champ in champions {
        if champ.id <= 0 {
            continue;
        }
        let norm_tier = normalize_tier(champ.tier);
        let norm_rank = positive_rank(champ.rank);
        let entry = map.entry(champ.id).or_insert_with(|| ProfileChampionMeta {
            champion_id: champ.id,
            ..Default::default()
        });
        if is_better_ranked_entry(entry.ranked_tier, entry.ranked_rank, norm_tier, norm_rank) {
            entry.ranked_tier = Some(norm_tier);
            entry.ranked_rank = norm_rank;
            entry.ranked_lane = Some(champ.lane);
        }
    }
}

fn merge_arena_champions(
    map: &mut BTreeMap<i32, ProfileChampionMeta>,
    champions: &[ArenaChampionEntry],
) {
    for champ in champions {
        if champ.id <= 0 {
            continue;
        }
        let norm_tier = normalize_tier(champ.tier);
        let norm_rank = positive_rank(champ.rank);
        let entry = map.entry(champ.id).or_insert_with(|| ProfileChampionMeta {
            champion_id: champ.id,
            ..Default::default()
        });
        if is_better_ranked_entry(entry.arena_tier, entry.arena_rank, norm_tier, norm_rank) {
            entry.arena_tier = Some(norm_tier);
            entry.arena_rank = norm_rank;
        }
    }
}

fn merge_aram_champions(
    map: &mut BTreeMap<i32, ProfileChampionMeta>,
    champions: &[AramChampionRank],
    is_mayhem: bool,
) {
    for champ in champions {
        if champ.id <= 0 {
            continue;
        }
        let norm_tier = normalize_tier(champ.tier);
        let entry = map.entry(champ.id).or_insert_with(|| ProfileChampionMeta {
            champion_id: champ.id,
            ..Default::default()
        });
        let target = if is_mayhem {
            &mut entry.aram_mayhem_tier
        } else {
            &mut entry.aram_tier
        };
        if target.is_none_or(|prev| norm_tier < prev) {
            *target = Some(norm_tier);
        }
    }
}

/// Pure-RAM snapshot aggregator reading prewarmed Ranked, Arena, and ARAM tier lists from `caches`.
pub fn collect_cached_profile_meta_summary_from(
    caches: &BuildProviderCaches,
    region: &str,
    tier: &str,
    manual_patch: Option<&str>,
    patch_48h_protection: bool,
    locale: AppLocale,
) -> Vec<ProfileChampionMeta> {
    let mut map: BTreeMap<i32, ProfileChampionMeta> = BTreeMap::new();

    let ranked_key = format!(
        "{}:{}:{}:{}:{}:{}",
        OPGG_REST_API_BASE,
        region,
        tier,
        manual_patch.unwrap_or(""),
        patch_48h_protection,
        locale.as_str()
    );
    let ranked_hit = caches
        .ranked_tiers
        .get_ram_with(&ranked_key, Some(RANKED_CACHE_TTL), |entry| {
            merge_ranked_champions(&mut map, &entry.payload.champions);
            Some(())
        });
    if ranked_hit.is_none() {
        let _ = caches.ranked_tiers.get_freshest_ram_matching_with(
            Some(RANKED_CACHE_TTL),
            |_| true,
            |entry| {
                merge_ranked_champions(&mut map, &entry.payload.champions);
                Some(())
            },
        );
    }

    let arena_key = format!(
        "{}::{}:{}",
        OPGG_REST_API_BASE,
        patch_48h_protection,
        locale.as_str()
    );
    let arena_hit = caches
        .arena_tiers
        .get_ram_with(&arena_key, Some(ARENA_TIER_CACHE_TTL), |entry| {
            merge_arena_champions(&mut map, &entry.payload.champions);
            Some(())
        });
    if arena_hit.is_none() {
        let _ = caches.arena_tiers.get_freshest_ram_matching_with(
            Some(ARENA_TIER_CACHE_TTL),
            |_| true,
            |entry| {
                merge_arena_champions(&mut map, &entry.payload.champions);
                Some(())
            },
        );
    }

    let aram_key = aram_rest_cache_key(locale, OPGG_ARAM_REST_URL);
    let aram_hit = caches
        .aram_tiers
        .get_ram_with(&aram_key, Some(ARAM_CACHE_TTL), |entry| {
            merge_aram_champions(&mut map, &entry.payload, false);
            Some(())
        });
    if aram_hit.is_none() {
        let _ = caches.aram_tiers.get_freshest_ram_matching_with(
            Some(ARAM_CACHE_TTL),
            |k| k.starts_with("aram_rest:"),
            |entry| {
                merge_aram_champions(&mut map, &entry.payload, false);
                Some(())
            },
        );
    }

    let mayhem_key = aram_tier_cache_key(
        AramMode::AramMayhem,
        locale,
        OPGG_ARAM_REST_URL,
        OPGG_ARAM_MAYHEM_WEB_URL,
    );
    let mayhem_hit = caches
        .aram_tiers
        .get_ram_with(&mayhem_key, Some(ARAM_MAYHEM_CACHE_TTL), |entry| {
            merge_aram_champions(&mut map, &entry.payload, true);
            Some(())
        });
    let has_dedicated_mayhem = mayhem_hit.is_some()
        || caches
            .aram_tiers
            .get_freshest_ram_matching_with(
                Some(ARAM_MAYHEM_CACHE_TTL),
                |k| k.starts_with("mayhem:"),
                |entry| {
                    merge_aram_champions(&mut map, &entry.payload, true);
                    Some(())
                },
            )
            .is_some();

    // Prewarm shares the fresh REST ARAM list across Classic and Mayhem without duplicating it under `mayhem:`.
    if !has_dedicated_mayhem {
        for entry in map.values_mut() {
            if entry.aram_mayhem_tier.is_none() {
                entry.aram_mayhem_tier = entry.aram_tier;
            }
        }
    }

    map.into_values().collect()
}

/// Non-blocking pure-RAM lookup summarizing prewarmed Ranked, Arena, and ARAM tiers for the Profile tab.
pub fn get_cached_profile_meta_summary_ram() -> Vec<ProfileChampionMeta> {
    let settings = crate::storage::get_global_settings();
    let locale = crate::lcu_injector::get_active_locale();
    let region = settings.navigation.ranked_filter_region.trim();
    let region = if region.is_empty() { "global" } else { region };
    let tier = settings.navigation.ranked_filter_tier.trim();
    let tier = if tier.is_empty() {
        "emerald_plus"
    } else {
        tier
    };
    let manual_patch = settings
        .navigation
        .ranked_filter_patch
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    collect_cached_profile_meta_summary_from(
        build_provider_caches(),
        region,
        tier,
        manual_patch,
        settings.automation.patch_48h_protection,
        locale,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ArenaTierListResponse, RankedLane, RankedTierListResponse};

    fn ranked_entry(id: i32, lane: RankedLane, tier: i32, rank: i32) -> RankedChampionEntry {
        RankedChampionEntry {
            id, key: "Ahri".into(), name: "Ahri".into(), icon_url: String::new(),
            lane, tier, rank, overall_rank: rank, win_rate: None, pick_rate: None, ban_rate: None, role_rate: None,
        }
    }

    #[test]
    fn test_collect_cached_profile_meta_summary_merges_ranked_arena_and_aram_from_ram() {
        let caches = BuildProviderCaches::default();
        let ranked_key = format!("{}:global:emerald_plus::true:pt_BR", OPGG_REST_API_BASE);
        caches.ranked_tiers.insert_ram(
            ranked_key,
            "16.24",
            RankedTierListResponse {
                region: "global".into(), tier: "emerald_plus".into(), active_patch: "16.24".into(),
                available_patches: vec!["16.24".into()], patch_fallback_applied: false,
                patch_protection_remaining_hours: None,
                champions: vec![
                    ranked_entry(103, RankedLane::Support, 2, 15),
                    ranked_entry(103, RankedLane::Mid, 0, 2),
                ],
            },
        );
        caches.arena_tiers.insert_ram(
            format!("{}::true:pt_BR", OPGG_REST_API_BASE),
            "16.24",
            ArenaTierListResponse {
                active_patch: "16.24".into(), available_patches: vec!["16.24".into()],
                patch_fallback_applied: false, patch_protection_remaining_hours: None,
                champions: vec![ArenaChampionEntry {
                    id: 103, key: "Ahri".into(), name: "Ahri".into(), icon_url: String::new(),
                    tier: 1, rank: 7, win_rate: None, first_place_rate: None,
                    avg_placement: None, pick_rate: None, ban_rate: None, play: 1000,
                }],
            },
        );
        caches.aram_tiers.insert_ram(
            aram_rest_cache_key(AppLocale::PtBr, OPGG_ARAM_REST_URL),
            "16.24",
            vec![AramChampionRank {
                id: 103, key: "Ahri".into(), name: "Ahri".into(), icon_url: String::new(),
                tier: 1, rank: 5, win_rate: None, pick_rate: None,
            }],
        );

        let summary = collect_cached_profile_meta_summary_from(
            &caches, "global", "emerald_plus", None, true, AppLocale::PtBr,
        );
        assert_eq!(summary.len(), 1);
        assert_eq!(summary[0].champion_id, 103);
        assert_eq!(summary[0].ranked_tier, Some(0));
        assert_eq!(summary[0].ranked_rank, Some(2));
        assert_eq!(summary[0].ranked_lane, Some(RankedLane::Mid));
        assert_eq!(summary[0].arena_tier, Some(1));
        assert_eq!(summary[0].arena_rank, Some(7));
        assert_eq!(summary[0].aram_tier, Some(1));
        assert_eq!(summary[0].aram_mayhem_tier, Some(1));
    }
}
