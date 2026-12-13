use super::super::items::set_dynamic_item_classifications;
use super::super::models::{DataDragonCache, ItemClassificationCache};
use super::augment_interpolate::{has_raw_riot_augment_markup, strip_riot_inline_markup};
use super::cache::get_ddragon_cache_store;
use crate::build_provider::analytics::aram::clean_augment_description;
use crate::models::AppLocale;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// On-disk DataDragon bundle persisted to `metadata_{locale}.lz4`.
///
/// `item_classifications` lives solely inside `ddragon.item_classifications` so it is never
/// serialized twice. Legacy v14 bundles carrying a separate top-level `item_classifications`
/// field are still deserialized seamlessly and merged into `ddragon.item_classifications` when
/// the nested field is empty.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(from = "DataDragonDiskBundleWire")]
pub struct DataDragonDiskBundle {
    pub ddragon: DataDragonCache,
}

#[derive(Deserialize)]
struct DataDragonDiskBundleWire {
    ddragon: DataDragonCache,
    #[serde(default)]
    item_classifications: Option<ItemClassificationCache>,
}

impl From<DataDragonDiskBundleWire> for DataDragonDiskBundle {
    fn from(mut wire: DataDragonDiskBundleWire) -> Self {
        if let Some(legacy_cls) = wire.item_classifications
            && wire.ddragon.item_classifications.is_empty()
        {
            wire.ddragon.item_classifications = legacy_cls;
        }
        Self {
            ddragon: wire.ddragon,
        }
    }
}

struct ArcDataDragon(Arc<DataDragonCache>);

impl Serialize for ArcDataDragon {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.0.as_ref().serialize(serializer)
    }
}

#[derive(Serialize)]
struct DataDragonDiskBundleArc {
    ddragon: ArcDataDragon,
}

pub fn ddragon_metadata_file_path(dir: &Path, locale: AppLocale) -> PathBuf {
    dir.join(format!("metadata_{}.lz4", locale.as_str()))
}

/// Synchronously persists a DataDragon bundle to `metadata_{locale}.lz4`.
///
/// Async callers must prefer [`save_ddragon_bundle_to_dir_async`].
pub fn save_ddragon_bundle_to_dir(
    dir: &Path,
    locale: AppLocale,
    bundle: &DataDragonDiskBundle,
) -> Result<(), String> {
    let path = ddragon_metadata_file_path(dir, locale);
    crate::storage::write_lz4_envelope(&path, &bundle.ddragon.version, bundle)
}

/// Asynchronously persists a DataDragon bundle to `metadata_{locale}.lz4` via `spawn_blocking`.
pub async fn save_ddragon_bundle_to_dir_async(
    dir: &Path,
    locale: AppLocale,
    bundle: &DataDragonDiskBundle,
) -> Result<(), String> {
    let path = ddragon_metadata_file_path(dir, locale);
    let version = bundle.ddragon.version.clone();
    crate::storage::write_lz4_envelope_async(&path, &version, bundle.clone()).await
}

/// Returns `true` when core DataDragon metadata (`items` and `spells`) is populated
/// and safe to persist to `metadata_{locale}.lz4`.
pub(super) fn is_persistable_ddragon_cache(cache: &DataDragonCache) -> bool {
    !cache.items.is_empty() && !cache.spells.is_empty()
}

/// Persists `metadata_{locale}.lz4` only when both `items` and `spells` are non-empty.
/// Returns `true` when the bundle is complete (eligible for persistence), `false` otherwise.
pub(super) async fn persist_ddragon_arc_if_complete(
    disk_dir: Option<&Path>,
    locale: AppLocale,
    ddragon: &Arc<DataDragonCache>,
) -> bool {
    if !is_persistable_ddragon_cache(ddragon) {
        return false;
    }
    if let Some(dir) = disk_dir {
        let _ = save_ddragon_arc_bundle_to_dir_async(dir, locale, Arc::clone(ddragon)).await;
    }
    true
}

/// Persists an `Arc<DataDragonCache>` bundle asynchronously without cloning `DataDragonCache`.
pub(super) async fn save_ddragon_arc_bundle_to_dir_async(
    dir: &Path,
    locale: AppLocale,
    ddragon: Arc<DataDragonCache>,
) -> Result<(), String> {
    let path = ddragon_metadata_file_path(dir, locale);
    let version = ddragon.version.clone();
    let payload = DataDragonDiskBundleArc {
        ddragon: ArcDataDragon(ddragon),
    };
    crate::storage::write_lz4_envelope_async(&path, &version, payload).await
}

/// Synchronously loads a DataDragon bundle from `metadata_{locale}.lz4`.
///
/// Async callers must prefer [`load_ddragon_bundle_from_dir_async`].
pub fn load_ddragon_bundle_from_dir(dir: &Path, locale: AppLocale) -> Option<DataDragonDiskBundle> {
    let path = ddragon_metadata_file_path(dir, locale);
    crate::storage::read_lz4_envelope::<DataDragonDiskBundle>(&path).map(|env| env.payload)
}

/// Asynchronously loads a DataDragon bundle from `metadata_{locale}.lz4` via `spawn_blocking`.
pub async fn load_ddragon_bundle_from_dir_async(
    dir: &Path,
    locale: AppLocale,
) -> Option<DataDragonDiskBundle> {
    let path = ddragon_metadata_file_path(dir, locale);
    crate::storage::read_lz4_envelope_async::<DataDragonDiskBundle>(&path)
        .await
        .map(|env| env.payload)
}

fn heal_dirty_augment_descriptions(bundle: &mut DataDragonDiskBundle, locale: AppLocale) -> bool {
    let mut healed_dirty_desc = false;
    for aug in bundle.ddragon.arena_augments.values_mut() {
        if has_raw_riot_augment_markup(&aug.desc) {
            let stripped = strip_riot_inline_markup(&aug.desc, Some(locale));
            aug.desc = clean_augment_description(&stripped);
            healed_dirty_desc = true;
        }
    }
    healed_dirty_desc
}

fn extract_hydrated_classifications(
    ddragon: &DataDragonCache,
) -> Option<ItemClassificationCache> {
    (!ddragon.item_classifications.is_empty()).then(|| ddragon.item_classifications.clone())
}

fn apply_hydrated_to_l1(
    locale: AppLocale,
    arc: Arc<DataDragonCache>,
    classifications: Option<ItemClassificationCache>,
) {
    if let Some(cls) = classifications {
        set_dynamic_item_classifications(cls);
    }
    if let Ok(mut guard) = get_ddragon_cache_store().write() {
        guard.insert(locale, arc);
    }
}

/// Synchronously hydrates L1 RAM and dynamic item classifications from `metadata_{locale}.lz4`.
///
/// Async callers must prefer [`hydrate_ddragon_from_dir_async`].
pub fn hydrate_ddragon_from_dir(dir: &Path, locale: AppLocale) -> Option<Arc<DataDragonCache>> {
    let mut bundle = load_ddragon_bundle_from_dir(dir, locale)?;
    if heal_dirty_augment_descriptions(&mut bundle, locale) {
        let _ = save_ddragon_bundle_to_dir(dir, locale, &bundle);
    }
    let classifications = extract_hydrated_classifications(&bundle.ddragon);
    let arc = Arc::new(bundle.ddragon);
    apply_hydrated_to_l1(locale, Arc::clone(&arc), classifications);
    Some(arc)
}

/// Asynchronously hydrates L1 RAM and dynamic item classifications from `metadata_{locale}.lz4`
/// via `spawn_blocking`, persisting healed augment descriptions asynchronously when needed.
pub async fn hydrate_ddragon_from_dir_async(
    dir: &Path,
    locale: AppLocale,
) -> Option<Arc<DataDragonCache>> {
    let mut bundle = load_ddragon_bundle_from_dir_async(dir, locale).await?;
    let healed = heal_dirty_augment_descriptions(&mut bundle, locale);
    let classifications = extract_hydrated_classifications(&bundle.ddragon);
    let arc = Arc::new(bundle.ddragon);
    if healed {
        let _ = save_ddragon_arc_bundle_to_dir_async(dir, locale, Arc::clone(&arc)).await;
    }
    apply_hydrated_to_l1(locale, Arc::clone(&arc), classifications);
    Some(arc)
}

/// Synchronously prewarms L1 RAM from the global DataDragon disk directory.
///
/// Async callers must prefer [`prewarm_ddragon_from_disk_async`].
pub fn prewarm_ddragon_from_disk(locale: AppLocale) -> Option<Arc<DataDragonCache>> {
    let paths = crate::storage::global_paths()?;
    hydrate_ddragon_from_dir(&paths.ddragon_dir, locale)
}

/// Asynchronously prewarms L1 RAM from the global DataDragon disk directory via `spawn_blocking`.
pub async fn prewarm_ddragon_from_disk_async(locale: AppLocale) -> Option<Arc<DataDragonCache>> {
    let paths = crate::storage::global_paths()?;
    hydrate_ddragon_from_dir_async(&paths.ddragon_dir, locale).await
}
