use super::tests::MockInjectionSink;
use super::*;
use crate::build_provider::{ItemBlock, ItemBlockKind};
use crate::lcu_injector::{TEST_SELECTIONS_LOCK, clear_champion_selections};

#[tokio::test]
async fn test_safety_reinject_skip_runes_leaves_runes_untouched_and_preserves_applied_state() {
    let _test_guard = TEST_SELECTIONS_LOCK.lock().await;
    clear_champion_selections();

    let build = ChampionBuild {
        champion_id: 103,
        champion_name: "Ahri".to_string(),
        primary_style_id: 8100,
        sub_style_id: 8200,
        selected_perk_ids: vec![8112, 8126, 8138, 8135, 8226, 8210, 5008, 5008, 5001],
        spell1_id: 4,
        spell2_id: 14,
        item_blocks: vec![ItemBlock {
            kind: ItemBlockKind::Core,
            title: "Core".to_string(),
            item_ids: vec![6655, 3020, 4645],
            ..Default::default()
        }],
        supports_runes: true,
        supports_spells: true,
        ..Default::default()
    };
    let prefs = UserPreferences::default();
    let sink = MockInjectionSink::default();

    let (report, applied) =
        safety_reinject_build_with_sink_options(&sink, 999, 420, &build, &prefs, true).await;

    assert!(!report.runes_injected);
    assert!(report.spells_injected);
    assert!(report.items_injected);
    assert_eq!(sink.rune_payloads.lock().unwrap().len(), 0);
    assert_eq!(sink.spell_pairs.lock().unwrap().as_slice(), &[(4, 14)]);
    assert_eq!(sink.item_payloads.lock().unwrap().len(), 1);
    assert!(applied.runes_injected);
    assert!(applied.matches_expected(103, 420, &build, &prefs));
}
