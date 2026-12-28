use super::super::cooldown::send_analytics_request;
use super::cache::{ARAM_MAYHEM_CACHE_TTL, is_aram_patch_compatible};
use super::html_extract::{
    clean_augment_description, clean_augment_description_with_context, is_internal_augment_key,
};
use super::tooltip_clean::clean_augment_tooltip_with_context;
use crate::build_provider::cache::build_provider_caches;
use crate::build_provider::ddragon::{has_raw_riot_augment_markup, strip_riot_inline_markup};
use crate::build_provider::models::DataDragonCache;
use crate::models::{AppLocale, AramAugmentEntry};
use crate::storage::TieredResolutionSource;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub const OPGG_ARAM_AUGMENTS_META_BASE: &str =
    "https://lol-api-champion.op.gg/api/meta/aram-augments";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MayhemAugmentMeta {
    pub name: String,
    pub raw_desc: String,
}

pub type MayhemAugmentMetaMap = HashMap<i32, MayhemAugmentMeta>;

#[derive(Debug, Deserialize)]
struct MetaAugmentResponse {
    #[serde(default)]
    data: Vec<MetaAugmentItem>,
}

#[derive(Debug, Deserialize)]
struct MetaAugmentItem {
    id: i32,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    desc: Option<String>,
    #[serde(default)]
    tooltip: Option<String>,
}

pub fn aram_augment_meta_file_path(dir: &Path, locale: AppLocale) -> PathBuf {
    dir.join(format!("meta_aram_augments_{}.lz4", locale.as_str()))
}

pub fn aram_augment_meta_cache_key(locale: AppLocale, meta_base: &str) -> String {
    format!(
        "aram_aug_meta:{}:{}",
        locale.as_str(),
        meta_base.trim_end_matches('/')
    )
}

pub fn opgg_aram_augments_meta_url(base: &str, locale: AppLocale) -> String {
    format!("{}?hl={}", base.trim_end_matches('/'), locale.as_str())
}

pub fn parse_mayhem_augment_meta_json(
    json: &serde_json::Value,
) -> Result<MayhemAugmentMetaMap, String> {
    let parsed = MetaAugmentResponse::deserialize(json)
        .map_err(|e| format!("Failed to parse ARAM Mayhem augment meta JSON: {e}"))?;
    let mut map = HashMap::with_capacity(parsed.data.len());
    for item in parsed.data {
        let name = item
            .name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !is_internal_augment_key(s))
            .unwrap_or("")
            .to_string();
        let raw_desc = item
            .desc
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| {
                item.tooltip
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
            })
            .unwrap_or("")
            .to_string();
        if name.is_empty() && raw_desc.is_empty() {
            continue;
        }
        map.insert(item.id, MayhemAugmentMeta { name, raw_desc });
    }
    if map.is_empty() {
        return Err("ARAM Mayhem augment meta payload had no usable entries".to_string());
    }
    Ok(map)
}

pub(crate) fn is_truncated_tooltip_stub(id: i32, desc: &str) -> bool {
    let trimmed = desc.trim();
    trimmed.is_empty()
        || (id == 3176 && matches!(trimmed, "Empowered" | "Fortalecido"))
        || (id == 2103 && trimmed.starts_with("Bang! Bang!"))
}

pub(crate) fn clean_meta_catalog_desc(
    entry: &MayhemAugmentMeta,
    locale: AppLocale,
    ability_slot: Option<&str>,
) -> String {
    if entry.raw_desc.is_empty() {
        return String::new();
    }
    clean_augment_description_with_context(&entry.raw_desc, locale, ability_slot)
}

/// Resolves an augment description across payload `desc`, payload `tooltip` (skipping known
/// truncated stubs when `meta_catalog` has a fuller entry), OP.GG `meta_catalog`, and CDragon.
pub(crate) fn resolve_mayhem_augment_desc(
    id: i32,
    raw_desc: Option<&str>,
    raw_tooltip: Option<&str>,
    ddragon_desc: &str,
    ability_slot: Option<&str>,
    meta_catalog: Option<&MayhemAugmentMetaMap>,
    locale: AppLocale,
) -> String {
    let from_desc = clean_augment_description_with_context(
        raw_desc.unwrap_or(""),
        locale,
        ability_slot,
    );
    if !from_desc.is_empty() {
        return from_desc;
    }

    let from_tooltip = clean_augment_tooltip_with_context(
        raw_tooltip.unwrap_or(""),
        locale,
        ability_slot,
    );
    if !from_tooltip.is_empty() && !is_truncated_tooltip_stub(id, &from_tooltip) {
        return from_tooltip;
    }

    if let Some(from_meta) = meta_catalog
        .and_then(|mc| mc.get(&id))
        .map(|entry| clean_meta_catalog_desc(entry, locale, ability_slot))
        .filter(|d| !d.is_empty())
    {
        return from_meta;
    }

    if !from_tooltip.is_empty() {
        return from_tooltip;
    }

    if has_raw_riot_augment_markup(ddragon_desc) {
        let localized = strip_riot_inline_markup(ddragon_desc, Some(locale));
        clean_augment_description(&localized)
    } else {
        ddragon_desc.trim().to_string()
    }
}

/// Reconciles cached ARAM Mayhem augment entries against the active OP.GG meta catalog:
/// drops retired ghost cards (absent from `meta_catalog` with empty description or Tier D/E
/// ghost stats) and backfills empty or truncated descriptions in place.
/// Returns `true` if `list` was modified.
pub(crate) fn apply_meta_catalog_to_cached_augments(
    list: &mut Vec<AramAugmentEntry>,
    ddragon: &DataDragonCache,
    meta_catalog: &MayhemAugmentMetaMap,
    locale: AppLocale,
) -> bool {
    if meta_catalog.is_empty() {
        return false;
    }
    let mut mutated = false;
    list.retain_mut(|entry| {
        let Some(meta_entry) = meta_catalog.get(&entry.id) else {
            let is_retired_ghost =
                entry.desc.trim().is_empty() || (entry.tier >= 4 && entry.popular <= 0.05);
            if is_retired_ghost {
                mutated = true;
                return false;
            }
            return true;
        };

        if entry.name.trim().is_empty() && !meta_entry.name.is_empty() {
            entry.name = meta_entry.name.clone();
            mutated = true;
        }

        if is_truncated_tooltip_stub(entry.id, &entry.desc) {
            let ability_slot = ddragon
                .arena_augments
                .get(&entry.id)
                .and_then(|m| m.ability_slot.as_deref());
            let cleaned = clean_meta_catalog_desc(meta_entry, locale, ability_slot);
            if !cleaned.is_empty() && cleaned != entry.desc {
                entry.desc = cleaned;
                mutated = true;
            }
        }
        true
    });
    mutated
}

struct ArcSerialize<T>(Arc<T>);

impl<T: Serialize> Serialize for ArcSerialize<T> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.0.serialize(serializer)
    }
}

/// Best-effort fetch of the OP.GG ARAM Mayhem augment metadata catalog (`id -> {name, raw_desc}`),
/// cached in L1 RAM as `Arc<MayhemAugmentMetaMap>` (60 min) + `.lz4` disk (72h, patch-invalidated)
/// with `Singleflight`.
pub(crate) async fn fetch_mayhem_augment_meta_best_effort(
    client: &reqwest::Client,
    meta_base: Option<&str>,
    locale: AppLocale,
    aram_dir: Option<&Path>,
    known_latest: Option<&str>,
) -> Option<Arc<MayhemAugmentMetaMap>> {
    let base = meta_base.map(str::trim).filter(|s| !s.is_empty())?;
    let cache_key = aram_augment_meta_cache_key(locale, base);
    let disk_path = aram_dir.map(|dir| aram_augment_meta_file_path(dir, locale));
    let cache = &build_provider_caches().aram_augment_meta;

    cache
        .resolve_with_ram(
            cache_key.clone(),
            || {
                cache.get_ram_with(&cache_key, Some(ARAM_MAYHEM_CACHE_TTL), |entry| {
                    (is_aram_patch_compatible(&entry.patch, known_latest)
                        && !entry.payload.is_empty())
                    .then(|| Arc::clone(&entry.payload))
                })
            },
            || async {
                let disk_env = match disk_path.as_deref() {
                    Some(path) => {
                        crate::storage::read_lz4_envelope_async::<MayhemAugmentMetaMap>(path).await
                    }
                    None => None,
                };

                let stale_env = match disk_env {
                    Some(env) => {
                        let fresh = !env.payload.is_empty()
                            && crate::storage::is_envelope_fresh(
                                env.created_at_unix,
                                crate::storage::ARAM_MAYHEM_DISK_TTL_SECS,
                                crate::storage::now_unix_secs(),
                            )
                            && is_aram_patch_compatible(&env.patch, known_latest);
                        if fresh {
                            let arc = Arc::new(env.payload);
                            if cache.max_entries() > 0 {
                                cache.insert_ram(cache_key.clone(), env.patch, Arc::clone(&arc));
                            }
                            return Ok((arc, TieredResolutionSource::DiskHit));
                        }
                        Some(env)
                    }
                    None => None,
                };

                let url = opgg_aram_augments_meta_url(base, locale);
                let fetch_res = async {
                    let res = send_analytics_request(
                        &url,
                        client.get(&url),
                        "analytics ARAM augments meta",
                    )
                    .await?;
                    let json: serde_json::Value = res.json().await.map_err(|err| {
                        format!("Failed to parse ARAM Mayhem augment meta JSON: {err}")
                    })?;
                    parse_mayhem_augment_meta_json(&json)
                }
                .await;

                match fetch_res {
                    Ok(map) => {
                        let arc = Arc::new(map);
                        let patch = known_latest.unwrap_or("");
                        if let Some(path) = disk_path.as_deref() {
                            let _ = crate::storage::write_lz4_envelope_async(
                                path,
                                patch,
                                ArcSerialize(Arc::clone(&arc)),
                            )
                            .await;
                        }
                        if cache.max_entries() > 0 {
                            cache.insert_ram(cache_key.clone(), patch, Arc::clone(&arc));
                        }
                        Ok((arc, TieredResolutionSource::Network))
                    }
                    Err(err) => {
                        if let Some(env) = stale_env
                            && !env.payload.is_empty()
                        {
                            return Ok((
                                Arc::new(env.payload),
                                TieredResolutionSource::StaleFallback,
                            ));
                        }
                        Err(err)
                    }
                }
            },
            |_| {},
        )
        .await
        .ok()
}

#[cfg(test)]
#[path = "meta_catalog_tests.rs"]
mod tests;
