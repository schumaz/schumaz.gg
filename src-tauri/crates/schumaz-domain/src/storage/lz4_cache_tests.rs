use super::*;
use crate::storage::paths::{AppPaths, next_test_seq};

fn temp_test_paths(suffix: &str) -> AppPaths {
    let dir = std::env::temp_dir().join(format!(
        "schumazgg_lz4_test_{}_{}_{}",
        std::process::id(),
        suffix,
        next_test_seq()
    ));
    let _ = fs::remove_dir_all(&dir);
    let paths = AppPaths::from_root(dir);
    paths.ensure_dirs().unwrap();
    paths
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
struct DummyPayload {
    name: String,
    values: Vec<i32>,
}

fn encode_legacy_slz4_envelope<T: Serialize>(
    patch: &str,
    payload: &T,
    created_at_unix: u64,
) -> Vec<u8> {
    let encoded = rmp_serde::to_vec_named(payload).unwrap();
    let max_compressed = lz4_flex::block::get_maximum_output_size(encoded.len());
    let mut out = vec![0u8; LZ4_ENVELOPE_HEADER_LEN + 4 + max_compressed];
    let header = encode_lz4_header(CACHE_SCHEMA_VERSION, created_at_unix, patch);
    out[..LZ4_ENVELOPE_HEADER_LEN].copy_from_slice(&header);
    out[LZ4_ENVELOPE_HEADER_LEN..LZ4_ENVELOPE_HEADER_LEN + 4]
        .copy_from_slice(&(encoded.len() as u32).to_le_bytes());
    let written =
        lz4_flex::block::compress_into(&encoded, &mut out[LZ4_ENVELOPE_HEADER_LEN + 4..]).unwrap();
    out.truncate(LZ4_ENVELOPE_HEADER_LEN + 4 + written);
    out
}

#[test]
fn test_lz4_envelope_roundtrip_and_corrupt_or_old_schema_discard() {
    let paths = temp_test_paths("envelope");
    let file_path = paths.opgg_builds_dir.join("ahri.lz4");

    let payload = DummyPayload {
        name: "Ahri".to_string(),
        values: vec![1, 2, 3, 4],
    };
    write_lz4_envelope_at(&file_path, "16.22", &payload, 1_700_000_000).unwrap();

    let loaded: CacheEnvelope<DummyPayload> = read_lz4_envelope(&file_path).unwrap();
    assert_eq!(loaded.schema_version, CACHE_SCHEMA_VERSION);
    assert_eq!(loaded.created_at_unix, 1_700_000_000);
    assert_eq!(loaded.patch, "16.22");
    assert_eq!(loaded.payload, payload);

    let header = read_lz4_envelope_header(&file_path).unwrap();
    assert_eq!(header.schema_version, CACHE_SCHEMA_VERSION);
    assert_eq!(header.patch, "16.22");
    assert_eq!(
        read_lz4_envelope_meta(&file_path),
        Some((1_700_000_000, "16.22".to_string()))
    );

    // O(1) header reader works without decompressing the LZ4 payload body.
    let header_only_path = paths.opgg_builds_dir.join("header_only.lz4");
    let mut fake_file = vec![0u8; LZ4_ENVELOPE_HEADER_LEN + 10];
    fake_file[..LZ4_ENVELOPE_HEADER_LEN].copy_from_slice(&encode_lz4_header(
        CACHE_SCHEMA_VERSION,
        1_700_000_123,
        "16.23",
    ));
    fake_file[64..68].copy_from_slice(&128u32.to_le_bytes());
    atomic_write(&header_only_path, &fake_file).unwrap();
    assert_eq!(
        read_lz4_envelope_meta(&header_only_path),
        Some((1_700_000_123, "16.23".to_string()))
    );

    // Old schema version in header is silently discarded without decompressing
    let mut old_bytes = fs::read(&file_path).unwrap();
    old_bytes[..LZ4_ENVELOPE_HEADER_LEN].copy_from_slice(&encode_lz4_header(
        CACHE_SCHEMA_VERSION + 99,
        1_700_000_000,
        "16.22",
    ));
    atomic_write(&file_path, &old_bytes).unwrap();
    assert!(read_lz4_envelope::<DummyPayload>(&file_path).is_none());
    assert!(!file_path.exists());

    // Legacy headerless or corrupt bytes are silently discarded
    atomic_write(&file_path, b"not-valid-lz4-data").unwrap();
    assert!(read_lz4_envelope::<DummyPayload>(&file_path).is_none());
    assert!(!file_path.exists());

    let _ = fs::remove_dir_all(&paths.root);
}

#[test]
fn test_lz4_envelope_binary_layout_matches_legacy_slz4_format() {
    let paths = temp_test_paths("binary_layout");
    let patch = "16.22.1";
    let created_at = 1_700_123_456;

    // Exercise both <4096B (fits initial capacity) and >4096B (grows MessagePack buffer).
    let payloads = [
        DummyPayload {
            name: "Ahri".to_string(),
            values: vec![1, 2, 3, 4],
        },
        DummyPayload {
            name: "LargeBundle".to_string(),
            values: (0..2500).collect(),
        },
    ];

    for (idx, payload) in payloads.iter().enumerate() {
        let encoded = encode_lz4_envelope_at(patch, payload, created_at).unwrap();
        let legacy = encode_legacy_slz4_envelope(patch, payload, created_at);
        let expected_msgpack = rmp_serde::to_vec_named(payload).unwrap();

        // Exact byte-for-byte parity with legacy [64B SLZ4 header][4B LE size][LZ4 block].
        assert_eq!(&encoded[0..4], b"SLZ4");
        assert_eq!(
            u32::from_le_bytes(encoded[4..8].try_into().unwrap()),
            CACHE_SCHEMA_VERSION
        );
        assert_eq!(
            u64::from_le_bytes(encoded[8..16].try_into().unwrap()),
            created_at
        );
        assert_eq!(encoded[16] as usize, patch.len());
        assert_eq!(&encoded[17..17 + patch.len()], patch.as_bytes());
        assert!(encoded[17 + patch.len()..LZ4_ENVELOPE_HEADER_LEN]
            .iter()
            .all(|&b| b == 0));
        assert_eq!(
            u32::from_le_bytes(encoded[64..68].try_into().unwrap()) as usize,
            expected_msgpack.len()
        );
        assert_eq!(encoded, legacy);

        // Existing on-disk legacy bytes decode cleanly through the current reader.
        let file_path = paths.opgg_builds_dir.join(format!("legacy_{idx}.lz4"));
        atomic_write(&file_path, &legacy).unwrap();
        let loaded: CacheEnvelope<DummyPayload> = read_lz4_envelope(&file_path).unwrap();
        assert_eq!(loaded.schema_version, CACHE_SCHEMA_VERSION);
        assert_eq!(loaded.created_at_unix, created_at);
        assert_eq!(loaded.patch, patch);
        assert_eq!(&loaded.payload, payload);
        assert_eq!(
            read_lz4_envelope_meta(&file_path),
            Some((created_at, patch.to_string()))
        );
    }

    let _ = fs::remove_dir_all(&paths.root);
}
