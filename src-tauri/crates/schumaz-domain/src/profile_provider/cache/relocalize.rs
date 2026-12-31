use crate::models::{AppLocale, DataDragonCache, PlayerProfile};

use super::super::masteries_parser::localized_unknown_champion_name;
use super::super::match_metadata::{
    collect_matches_augment_metadata, collect_matches_item_metadata, collect_matches_rune_metadata,
    collect_matches_spell_metadata, heal_match_icons_from_ddragon,
};
use super::super::queue_mapper::relocalize_queue_mode_label;
use super::super::ranked_parser::{
    translate_optional_ranked_tier_for_locale, translate_ranked_tier_for_locale,
};
use super::super::skins::{lookup_cached_skin_name, resolve_background_splash_urls_for_locale};

/// Re-localizes cached ranked tier labels, queue mode labels, champion names,
/// item/rune/spell/augment tooltip metadata, and cached skin name in-memory when switching UI language without waiting on LCU.
pub fn relocalize_player_profile(
    profile: &mut PlayerProfile,
    locale: AppLocale,
    ddragon: Option<&DataDragonCache>,
) {
    for stat in &mut profile.ranked_stats {
        stat.tier_label = translate_ranked_tier_for_locale(&stat.tier, locale);
        stat.highest_tier_label =
            translate_optional_ranked_tier_for_locale(&stat.highest_tier, locale);
        stat.previous_season_tier_label =
            translate_optional_ranked_tier_for_locale(&stat.previous_season_tier, locale);
    }
    if let Some(ch) = &mut profile.challenges {
        ch.overall_level_label =
            translate_optional_ranked_tier_for_locale(&ch.overall_level, locale);
    }

    for m in &mut profile.recent_matches {
        m.game_mode_label = relocalize_queue_mode_label(m.queue_id, &m.game_mode_key, locale);
        if let Some(cache) = ddragon
            && let Some(champ) = cache.champions.get(&m.champion_id)
        {
            m.champion_name = champ.display_name.clone();
        }
    }

    for mastery in profile
        .top_masteries
        .iter_mut()
        .chain(profile.all_masteries.iter_mut())
    {
        if let Some(champ) = ddragon.and_then(|c| c.champions.get(&mastery.champion_id)) {
            mastery.champion_name = champ.display_name.clone();
            if mastery.champion_icon_url.is_empty() && !champ.icon_url.is_empty() {
                mastery.champion_icon_url = champ.icon_url.clone();
            }
        } else if mastery.champion_name.is_empty()
            || mastery.champion_name.starts_with("Campeão ")
            || mastery.champion_name.starts_with("Champion ")
        {
            mastery.champion_name = localized_unknown_champion_name(mastery.champion_id, locale);
        }
    }

    if let Some(cache) = ddragon {
        if profile.profile_icon_url.is_empty()
            && profile.summoner.profile_icon_id > 0
            && !cache.version.trim().is_empty()
        {
            profile.profile_icon_url = format!(
                "https://ddragon.leagueoflegends.com/cdn/{}/img/profileicon/{}.png",
                cache.version.trim(),
                profile.summoner.profile_icon_id
            );
        }
        heal_match_icons_from_ddragon(&mut profile.recent_matches, cache, locale);
        if !cache.items.is_empty() {
            profile.item_metadata =
                collect_matches_item_metadata(&profile.recent_matches, &cache.items);
        }
        if !cache.runes.is_empty() {
            profile.rune_metadata =
                collect_matches_rune_metadata(&profile.recent_matches, &cache.runes);
        }
        if !cache.spells.is_empty() {
            profile.spell_metadata =
                collect_matches_spell_metadata(&profile.recent_matches, cache, locale);
        }
        if !cache.arena_augments.is_empty() {
            profile.augment_metadata =
                collect_matches_augment_metadata(&profile.recent_matches, &cache.arena_augments);
        }
    }

    let cached_skin = lookup_cached_skin_name(locale, profile.background_skin_id);
    if let Some(skin_name) = cached_skin {
        profile.background_skin_name = skin_name;
    }
    if profile.background_skin_id > 0
        && let Some(cache) = ddragon
    {
        let (splash_url, fallback_url, default_label, _, _) =
            resolve_background_splash_urls_for_locale(profile.background_skin_id, cache, locale);
        if profile.background_splash_url.is_empty() {
            profile.background_splash_url = splash_url;
        }
        if profile.background_splash_fallback_url.is_empty() {
            profile.background_splash_fallback_url = fallback_url;
        }
        if profile.background_skin_name.is_empty()
            || profile.background_skin_name.ends_with("(Clássica)")
            || profile.background_skin_name.ends_with("(Classic)")
        {
            profile.background_skin_name = default_label;
        }
    }
}
