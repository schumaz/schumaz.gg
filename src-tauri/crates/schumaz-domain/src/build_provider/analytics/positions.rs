use super::client::OPGG_REST_API_BASE;
use super::cooldown::send_analytics_request;
use crate::build_provider::cache::{STALE_FALLBACK_RAM_TTL, build_provider_caches};
use crate::storage::{TieredCache, TieredResolutionSource};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

pub const MIN_LANE_ROSTER_ROLE_RATE: f64 = 0.25;
pub const POSITIONS_CACHE_TTL: Duration = Duration::from_secs(900);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OpggPositionInfo {
    pub name: String,
    pub play: u64,
    pub role_rate: f64,
}

pub type ChampionPositionsMap = HashMap<i32, Vec<OpggPositionInfo>>;
pub type PositionsCache = HashMap<String, ChampionPositionsMap>;

#[derive(Debug, Deserialize)]
struct RestPositionsResponse { #[serde(default)] data: Vec<RestPositionChampion> }
#[derive(Debug, Deserialize)]
struct RestPositionChampion { #[serde(default)] id: Option<i32>, #[serde(default)] positions: Vec<RestPositionEntry> }
#[derive(Debug, Deserialize)]
struct RestPositionEntry { #[serde(default)] name: Option<String>, #[serde(default)] stats: Option<RestPositionStats> }
#[derive(Debug, Deserialize)]
struct RestPositionStats { #[serde(default)] play: Option<u64>, #[serde(default)] role_rate: Option<f64> }

pub(crate) fn positions_cache_key(rest_base: &str, region: &str, tier: &str, version: Option<&str>) -> String {
    format!("{rest_base}:{region}:{tier}:{}", version.unwrap_or("latest"))
}

pub fn positions_file_path(dir: &Path, region: &str, tier: &str, version: Option<&str>) -> PathBuf {
    let reg = crate::storage::sanitize_key_component(region);
    let tr = crate::storage::sanitize_key_component(tier);
    let ver = crate::storage::sanitize_key_component(version.unwrap_or("latest"));
    dir.join(format!("positions_{reg}_{tr}_{ver}.lz4"))
}

/// Normalizes an OP.GG position name ("TOP", "JUNGLE", "MID", "ADC", "SUPPORT") into standard lowercase lane.
pub fn normalize_opgg_lane_name(raw: &str) -> Option<&'static str> {
    if raw.eq_ignore_ascii_case("TOP") {
        Some("top")
    } else if raw.eq_ignore_ascii_case("JUNGLE") || raw.eq_ignore_ascii_case("JNG") {
        Some("jungle")
    } else if raw.eq_ignore_ascii_case("MID") || raw.eq_ignore_ascii_case("MIDDLE") {
        Some("mid")
    } else if raw.eq_ignore_ascii_case("ADC")
        || raw.eq_ignore_ascii_case("BOTTOM")
        || raw.eq_ignore_ascii_case("BOT")
    {
        Some("adc")
    } else if raw.eq_ignore_ascii_case("SUPPORT")
        || raw.eq_ignore_ascii_case("SUPP")
        || raw.eq_ignore_ascii_case("UTILITY")
    {
        Some("support")
    } else {
        None
    }
}

/// Given a list of OP.GG positions for a champion, returns the lane with the highest game count (`stats.play`).
pub fn select_most_played_lane(positions: &[OpggPositionInfo]) -> Option<&'static str> {
    positions
        .iter()
        .filter_map(|p| {
            let lane = normalize_opgg_lane_name(&p.name)?;
            Some((lane, p.play))
        })
        .max_by_key(|&(_, play)| play)
        .map(|(lane, _)| lane)
}

fn build_positions_map(parsed: RestPositionsResponse) -> ChampionPositionsMap {
    let mut map = HashMap::new();
    for champ in parsed.data {
        let Some(champ_id) = champ.id else {
            continue;
        };
        let mut positions = Vec::new();
        for pos in champ.positions {
            let Some(name) = pos.name else {
                continue;
            };
            let play = pos.stats.as_ref().and_then(|s| s.play).unwrap_or(0);
            let role_rate = pos.stats.as_ref().and_then(|s| s.role_rate).unwrap_or(0.0);
            positions.push(OpggPositionInfo {
                name,
                play,
                role_rate,
            });
        }
        map.insert(champ_id, positions);
    }
    map
}

/// Extracts champion position statistics from the OP.GG champions/ranked JSON payload without cloning `Value`.
pub fn parse_opgg_champion_positions_ranking(json: &serde_json::Value) -> ChampionPositionsMap {
    RestPositionsResponse::deserialize(json)
        .map(build_positions_map)
        .unwrap_or_default()
}

/// Extracts the set of champion IDs that genuinely belong to `target_lane`
/// (either primary lane or flex pick with `role_rate >= 25%`).
pub fn extract_lane_champion_roster(
    positions_map: &ChampionPositionsMap,
    target_lane: &str,
) -> HashSet<i32> {
    let Some(lane) = normalize_opgg_lane_name(target_lane.trim()) else {
        return HashSet::new();
    };
    positions_map
        .iter()
        .filter_map(|(&champ_id, positions)| {
            let primary = select_most_played_lane(positions);
            let plays_lane = positions.iter().any(|p| {
                if normalize_opgg_lane_name(&p.name) != Some(lane) {
                    return false;
                }
                let rr = if p.role_rate > 1.0 {
                    p.role_rate / 100.0
                } else {
                    p.role_rate
                };
                primary == Some(lane) || rr >= MIN_LANE_ROSTER_ROLE_RATE
            });
            plays_lane.then_some(champ_id)
        })
        .collect()
}

struct ArcPositions(Arc<ChampionPositionsMap>);

impl Serialize for ArcPositions {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        self.0.serialize(s)
    }
}

/// Seeds the shared RAM + optional `.lz4` positions cache from an already-parsed positions map.
pub(crate) async fn seed_champion_positions_map(
    rest_base: &str, region: &str, tier: &str, version: Option<&str>,
    parsed_map: ChampionPositionsMap, positions_dir: Option<&Path>,
) {
    if parsed_map.is_empty() {
        return;
    }
    let cache = &build_provider_caches().positions;
    let cache_key = positions_cache_key(rest_base, region, tier, version);
    let patch_str = version.unwrap_or("").trim();
    let arc = Arc::new(parsed_map);
    if let Some(dir) = positions_dir {
        let path = positions_file_path(dir, region, tier, version);
        let _ = crate::storage::write_lz4_envelope_async(&path, patch_str, ArcPositions(Arc::clone(&arc))).await;
    }
    cache.insert_ram(cache_key, patch_str, arc);
}

pub async fn fetch_champion_positions_map_with_base_and_dir(
    client: &reqwest::Client, rest_base: &str, region: &str, tier: &str,
    version: Option<&str>, positions_dir: Option<&Path>,
) -> Result<Arc<ChampionPositionsMap>, String> {
    fetch_champion_positions_map_in(
        &build_provider_caches().positions, client, rest_base, region, tier, version,
        positions_dir, POSITIONS_CACHE_TTL,
    ).await
}

#[allow(clippy::too_many_arguments)]
async fn fetch_champion_positions_map_in(
    cache: &TieredCache<String, Arc<ChampionPositionsMap>>, client: &reqwest::Client, rest_base: &str,
    region: &str, tier: &str, version: Option<&str>, positions_dir: Option<&Path>, ram_ttl: Duration,
) -> Result<Arc<ChampionPositionsMap>, String> {
    let cache_key = positions_cache_key(rest_base, region, tier, version);
    let disk_path = positions_dir.map(|dir| positions_file_path(dir, region, tier, version));

    cache
        .resolve_with_ram(
            cache_key.clone(),
            || cache.get_ram_with(&cache_key, Some(ram_ttl), |entry| Some(Arc::clone(&entry.payload))),
            || async {
                let disk_env = match disk_path.as_deref() {
                    Some(path) => crate::storage::read_lz4_envelope_async::<ChampionPositionsMap>(path).await,
                    None => None,
                };
                let stale_env = match disk_env {
                    Some(env) => {
                        let fresh = !env.payload.is_empty()
                            && crate::storage::is_envelope_fresh(
                                env.created_at_unix, crate::storage::OPGG_CACHE_TTL_SECS, crate::storage::now_unix_secs(),
                            )
                            && version.map(str::trim).filter(|v| !v.is_empty()).is_none_or(|v| env.patch == v);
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

                let mut url = format!("{}/{}/champions/ranked?tier={}", rest_base.trim_end_matches('/'), region, tier);
                if let Some(v) = version.map(str::trim).filter(|v| !v.is_empty()) {
                    url.push_str(&format!("&version={v}"));
                }
                let fetch_res = async {
                    let res = send_analytics_request(&url, client.get(&url), "analytics champions/ranked").await?;
                    res.json::<RestPositionsResponse>().await
                        .map_err(|e| format!("Failed to parse analytics champions/ranked JSON: {e}"))
                }.await;

                match fetch_res {
                    Ok(resp) => {
                        let arc = Arc::new(build_positions_map(resp));
                        let patch_str = version.unwrap_or("").trim();
                        if !arc.is_empty() {
                            if let Some(path) = disk_path.as_deref() {
                                let _ = crate::storage::write_lz4_envelope_async(
                                    path, patch_str, ArcPositions(Arc::clone(&arc)),
                                ).await;
                            }
                            if cache.max_entries() > 0 {
                                cache.insert_ram(cache_key.clone(), patch_str, Arc::clone(&arc));
                            }
                        }
                        Ok((arc, TieredResolutionSource::Network))
                    }
                    Err(err) => {
                        if let Some(env) = stale_env && !env.payload.is_empty() {
                            let arc = Arc::new(env.payload);
                            if cache.max_entries() > 0 {
                                cache.insert_ram_with_ttl(
                                    cache_key.clone(), env.patch, Arc::clone(&arc), Some(STALE_FALLBACK_RAM_TTL),
                                );
                            }
                            return Ok((arc, TieredResolutionSource::StaleFallback));
                        }
                        Err(err)
                    }
                }
            },
            |_| {},
        )
        .await
}

fn lane_from_positions_map(map: &ChampionPositionsMap, champion_id: i32) -> Result<String, String> {
    map.get(&champion_id)
        .and_then(|positions| select_most_played_lane(positions))
        .map(str::to_string)
        .ok_or_else(|| format!("Champion ID {champion_id} has no active positions in analytics ranked stats"))
}

pub async fn resolve_champion_most_played_lane_with_base_and_dir(
    client: &reqwest::Client, rest_base: &str, champion_id: i32,
    region: &str, tier: &str, version: Option<&str>, positions_dir: Option<&Path>,
) -> Result<String, String> {
    let cache_key = positions_cache_key(rest_base, region, tier, version);
    if let Some(res) = build_provider_caches().positions.get_ram_with(
        &cache_key, Some(POSITIONS_CACHE_TTL),
        |entry| Some(lane_from_positions_map(&entry.payload, champion_id)),
    ) {
        return res;
    }
    let map = fetch_champion_positions_map_with_base_and_dir(client, rest_base, region, tier, version, positions_dir).await?;
    lane_from_positions_map(&map, champion_id)
}

#[allow(clippy::too_many_arguments)]
async fn fetch_lane_roster_slice(
    client: &reqwest::Client, rest_base: &str, target_lane: &str,
    region: &str, tier: &str, version: Option<&str>, positions_dir: Option<&Path>,
) -> Option<HashSet<i32>> {
    let cache_key = positions_cache_key(rest_base, region, tier, version);
    if let Some(roster) = build_provider_caches().positions.get_ram_with(
        &cache_key, Some(POSITIONS_CACHE_TTL),
        |entry| Some(extract_lane_champion_roster(&entry.payload, target_lane)),
    ) {
        return Some(roster);
    }
    let map = fetch_champion_positions_map_with_base_and_dir(client, rest_base, region, tier, version, positions_dir)
        .await.ok()?;
    Some(extract_lane_champion_roster(&map, target_lane))
}

/// Best-effort lookup of all champions that legitimately play `target_lane` (falls back to
/// `global`/`emerald_plus` when a narrow region/elo slice has < 10 champions). Returns `None` on failure.
pub async fn resolve_lane_champion_roster_with_base_and_dir(
    client: &reqwest::Client, rest_base: &str, target_lane: &str,
    region: &str, tier: &str, version: Option<&str>, positions_dir: Option<&Path>,
) -> Option<HashSet<i32>> {
    let primary_roster = fetch_lane_roster_slice(client, rest_base, target_lane, region, tier, version, positions_dir).await?;
    if primary_roster.len() >= 10 {
        return Some(primary_roster);
    }
    if (region != "global" || tier != "emerald_plus")
        && let Some(fallback_roster) = fetch_lane_roster_slice(
            client, rest_base, target_lane, "global", "emerald_plus", version, positions_dir,
        ).await
        && fallback_roster.len() > primary_roster.len()
    {
        return (!fallback_roster.is_empty()).then_some(fallback_roster);
    }
    (!primary_roster.is_empty()).then_some(primary_roster)
}

/// Resolves the champion's primary lane dynamically by querying OP.GG's ranking data
/// and picking the position with the highest game count (play count).
pub async fn resolve_champion_most_played_lane(
    client: &reqwest::Client,
    champion_id: i32,
    region: &str,
    tier: &str,
    version: Option<&str>,
) -> Result<String, String> {
    let dir = crate::storage::global_paths().map(|p| p.opgg_positions_dir.as_path());
    resolve_champion_most_played_lane_with_base_and_dir(client, OPGG_REST_API_BASE, champion_id, region, tier, version, dir).await
}

#[cfg(test)]
#[path = "positions_tests.rs"]
mod tests;
