use super::super::analytics::cooldown::{
    FAILURE_COOLDOWN_TTL, FailureCooldownStore, is_cooldown_status,
};
use super::super::items::set_dynamic_item_classifications;
use super::super::models::{
    DDRAGON_ITEM_TOOLTIPS_VERSION, DataDragonCache, ItemClassificationCache,
};
use super::augments::fetch_arena_augments_catalog;
use super::cache::DataDragonDiskBundle;
use super::catalog_parsers::{
    RawDDragonChampionsResponse, RawDDragonRuneTree, RawDDragonSummonersResponse,
    parse_all_ddragon_champion_profiles_from_raw, parse_ddragon_rune_trees_from_raw,
};
use super::item_parser::{RawDDragonItemsResponse, parse_ddragon_item_classifications_from_raw};
use super::parsers::{
    parse_all_ddragon_champion_abilities_from_raw, parse_all_ddragon_champions_from_raw,
    parse_ddragon_runes_from_raw, parse_ddragon_summoners_from_raw, parse_latest_ddragon_version,
};
use super::tooltip_parser::parse_ddragon_items_from_raw;
use crate::models::AppLocale;
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use std::time::Instant;

const DDRAGON_COOLDOWN_MAX_ENTRIES: usize = 16;

static DDRAGON_VERSIONS_COOLDOWN: OnceLock<FailureCooldownStore> = OnceLock::new();

pub(super) fn ddragon_versions_cooldown_store() -> &'static FailureCooldownStore {
    DDRAGON_VERSIONS_COOLDOWN.get_or_init(|| {
        FailureCooldownStore::with_capacity(FAILURE_COOLDOWN_TTL, DDRAGON_COOLDOWN_MAX_ENTRIES)
    })
}

pub(super) fn versions_url_for_base(base_url: &str) -> String {
    format!("{base_url}/api/versions.json")
}

pub(super) fn clear_ddragon_versions_cooldown_for_base(base_url: &str) {
    ddragon_versions_cooldown_store().clear(&versions_url_for_base(base_url));
}

pub(super) async fn fetch_ddragon_versions(
    client: &reqwest::Client,
    base_url: &str,
) -> Result<String, String> {
    let versions_url = versions_url_for_base(base_url);
    let cooldown = ddragon_versions_cooldown_store();
    if let Some((remaining, reason)) = cooldown.check_at(&versions_url, Instant::now()) {
        let secs = remaining.as_secs().max(1);
        crate::logging::log_debug(
            "ddragon.cooldown",
            format!("event=cooldown_short_circuit reason={reason} remaining_secs={secs}"),
        );
        return Err(format!(
            "DataDragon versions request in cooldown ({secs}s remaining, reason={reason})"
        ));
    }

    let started = Instant::now();
    let res = client.get(&versions_url).send().await.map_err(|e| {
        crate::logging::record_http_network_error_log(
            "ddragon",
            started.elapsed().as_millis(),
            &e.to_string(),
        );
        cooldown.record_failure_at(&versions_url, "network_error", Instant::now());
        crate::logging::log_warn(
            "ddragon.cooldown",
            format!(
                "event=cooldown_activated reason=network_error ttl_secs={}",
                FAILURE_COOLDOWN_TTL.as_secs()
            ),
        );
        format!("Failed to fetch versions.json: {e}")
    })?;

    let status = res.status();
    let status_u16 = status.as_u16();
    crate::logging::record_http_status_log(
        "ddragon",
        status_u16,
        started.elapsed().as_millis(),
    );
    if is_cooldown_status(status_u16) {
        let reason = format!("http_{status_u16}");
        cooldown.record_failure_at(&versions_url, &reason, Instant::now());
        crate::logging::log_warn(
            "ddragon.cooldown",
            format!(
                "event=cooldown_activated reason={reason} ttl_secs={}",
                FAILURE_COOLDOWN_TTL.as_secs()
            ),
        );
        return Err(format!("DataDragon versions.json HTTP error: {status}"));
    }
    if !status.is_success() {
        return Err(format!("DataDragon versions.json HTTP error: {status}"));
    }

    let json = res
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Failed to parse versions.json: {e}"))?;
    let latest = parse_latest_ddragon_version(&json)?;
    cooldown.clear(&versions_url);
    Ok(latest)
}

pub(super) async fn load_ddragon_bundle_for_version(
    client: &reqwest::Client,
    base_url: &str,
    version: &str,
    locale: AppLocale,
) -> Result<DataDragonDiskBundle, String> {
    let dd_locale = locale.ddragon_code();

    let champion_full_url = format!("{base_url}/cdn/{version}/data/{dd_locale}/championFull.json");
    let champions_url = format!("{base_url}/cdn/{version}/data/{dd_locale}/champion.json");
    let runes_url = format!("{base_url}/cdn/{version}/data/{dd_locale}/runesReforged.json");
    let items_url = format!("{base_url}/cdn/{version}/data/{dd_locale}/item.json");
    let summoners_url = format!("{base_url}/cdn/{version}/data/{dd_locale}/summoner.json");

    let champions_fut = async {
        let t0_full = Instant::now();
        if let Ok(res) = client.get(&champion_full_url).send().await {
            crate::logging::record_http_status_log(
                "ddragon",
                res.status().as_u16(),
                t0_full.elapsed().as_millis(),
            );
            if res.status().is_success()
                && let Ok(full_raw) = res.json::<RawDDragonChampionsResponse>().await
                && full_raw.data.as_ref().is_some_and(|m| !m.is_empty())
            {
                return Ok(full_raw);
            }
        }

        let t0 = Instant::now();
        let res = client.get(&champions_url).send().await.map_err(|e| {
            crate::logging::record_http_network_error_log(
                "ddragon",
                t0.elapsed().as_millis(),
                &e.to_string(),
            );
            format!("Failed to fetch champion.json: {e}")
        })?;
        crate::logging::record_http_status_log(
            "ddragon",
            res.status().as_u16(),
            t0.elapsed().as_millis(),
        );
        res.json::<RawDDragonChampionsResponse>()
            .await
            .map_err(|e| format!("Failed to parse champion.json: {e}"))
    };

    let runes_fut = async {
        let t0 = Instant::now();
        let res = client.get(&runes_url).send().await.map_err(|e| {
            crate::logging::record_http_network_error_log(
                "ddragon",
                t0.elapsed().as_millis(),
                &e.to_string(),
            );
            format!("Failed to fetch runesReforged.json: {e}")
        })?;
        crate::logging::record_http_status_log(
            "ddragon",
            res.status().as_u16(),
            t0.elapsed().as_millis(),
        );
        res.json::<Vec<RawDDragonRuneTree>>()
            .await
            .map_err(|e| format!("Failed to parse runesReforged.json: {e}"))
    };

    let items_fut = async {
        let t0 = Instant::now();
        let res = match client.get(&items_url).send().await {
            Ok(res) => res,
            Err(e) => {
                crate::logging::record_http_network_error_log(
                    "ddragon",
                    t0.elapsed().as_millis(),
                    &e.to_string(),
                );
                return (Arc::new(ItemClassificationCache::default()), HashMap::new());
            }
        };
        crate::logging::record_http_status_log(
            "ddragon",
            res.status().as_u16(),
            t0.elapsed().as_millis(),
        );
        if res.status().is_success()
            && let Ok(items_raw) = res.json::<RawDDragonItemsResponse>().await
        {
            let items = parse_ddragon_items_from_raw(&items_raw);
            if !items.is_empty() {
                let classification =
                    Arc::new(parse_ddragon_item_classifications_from_raw(&items_raw));
                set_dynamic_item_classifications(Arc::clone(&classification));
                return (classification, items);
            }
        }
        (Arc::new(ItemClassificationCache::default()), HashMap::new())
    };

    let summoners_fut = async {
        let t0 = Instant::now();
        let res = match client.get(&summoners_url).send().await {
            Ok(res) => res,
            Err(e) => {
                crate::logging::record_http_network_error_log(
                    "ddragon",
                    t0.elapsed().as_millis(),
                    &e.to_string(),
                );
                return HashMap::new();
            }
        };
        crate::logging::record_http_status_log(
            "ddragon",
            res.status().as_u16(),
            t0.elapsed().as_millis(),
        );
        if res.status().is_success()
            && let Ok(summoners_raw) = res.json::<RawDDragonSummonersResponse>().await
            && let Ok(parsed_spells) = parse_ddragon_summoners_from_raw(&summoners_raw, version)
        {
            return parsed_spells;
        }
        HashMap::new()
    };

    let arena_augments_fut = fetch_arena_augments_catalog(client, base_url, locale);

    let (champions_res, runes_res, (item_classifications, items), spells, arena_augments) = tokio::join!(
        champions_fut,
        runes_fut,
        items_fut,
        summoners_fut,
        arena_augments_fut
    );

    let champions_raw = champions_res?;
    let champions = parse_all_ddragon_champions_from_raw(&champions_raw, version)?;
    let champion_abilities = parse_all_ddragon_champion_abilities_from_raw(&champions_raw, version);
    let champion_profiles = parse_all_ddragon_champion_profiles_from_raw(&champions_raw);
    let runes_raw = runes_res?;
    let runes = parse_ddragon_runes_from_raw(&runes_raw);
    let rune_trees = parse_ddragon_rune_trees_from_raw(&runes_raw);

    let item_tooltips_version = if items.is_empty() {
        0
    } else {
        DDRAGON_ITEM_TOOLTIPS_VERSION
    };

    Ok(DataDragonDiskBundle {
        ddragon: DataDragonCache {
            version: version.to_string(),
            champions,
            runes,
            spells,
            items,
            item_tooltips_version,
            arena_augments,
            champion_abilities,
            champion_profiles,
            rune_trees,
            item_classifications,
        },
    })
}
