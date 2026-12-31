use super::tests::MockInjectionSink;
use super::*;
use crate::build_provider::{ItemBlock, ItemBlockKind};
use crate::draft_session::{
    ChampSelectSessionState, ChampSelectedPayload, ReconciliationDecision,
    evaluate_reconciliation_decision,
};
use crate::lcu_injector::{TEST_SELECTIONS_LOCK, clear_champion_selections};
use crate::models::{QUEUE_SOLO_DUO, QueueMode};
use std::sync::atomic::Ordering;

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
        safety_reinject_build_with_sink_options(&sink, 999, 420, &build, &prefs, true, false).await;

    assert!(!report.runes_injected);
    assert!(report.spells_injected);
    assert!(report.items_injected);
    assert_eq!(sink.rune_payloads.lock().unwrap().len(), 0);
    assert_eq!(sink.spell_pairs.lock().unwrap().as_slice(), &[(4, 14)]);
    assert_eq!(sink.item_payloads.lock().unwrap().len(), 1);
    assert!(applied.runes_injected);
    assert!(applied.matches_expected(103, 420, &build, &prefs));
}

#[tokio::test]
async fn test_safety_reinject_rune_failure_keeps_runes_injected_false_and_allows_retry() {
    let _test_guard = TEST_SELECTIONS_LOCK.lock().await;
    clear_champion_selections();

    let payload = ChampSelectedPayload {
        champion_id: 103,
        queue_id: QUEUE_SOLO_DUO,
        queue_mode: QueueMode::SummonersRift,
        locked_in: true,
        assigned_position: Some("mid".to_string()),
        ..Default::default()
    };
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
    sink.fail_runes.store(true, Ordering::SeqCst);

    let (failed_report, failed_applied) = safety_reinject_build_with_sink_options(
        &sink,
        999,
        QUEUE_SOLO_DUO,
        &build,
        &prefs,
        false,
        false,
    )
    .await;

    assert!(!failed_report.runes_injected);
    assert!(failed_report.spells_injected);
    assert!(failed_report.items_injected);
    assert!(!failed_applied.runes_injected);
    assert!(!failed_applied.matches_expected(103, QUEUE_SOLO_DUO, &build, &prefs));

    let mut session_state = ChampSelectSessionState {
        last_payload: Some(payload.clone()),
        last_build: Some(build.clone()),
        last_applied: Some(failed_applied),
        ui_displayed_champion_id: Some(103),
        reconciled_champion_id: Some(103),
        ..Default::default()
    };

    assert_eq!(
        evaluate_reconciliation_decision(&session_state, &payload, &prefs, QUEUE_SOLO_DUO),
        ReconciliationDecision::SafetyReinject {
            need_build_fetch: false,
            skip_runes: false,
            skip_spells: true,
        }
    );

    sink.fail_runes.store(false, Ordering::SeqCst);
    let (retry_report, retry_applied) = safety_reinject_build_with_sink_options(
        &sink,
        999,
        QUEUE_SOLO_DUO,
        &build,
        &prefs,
        false,
        false,
    )
    .await;

    assert!(retry_report.runes_injected);
    assert!(retry_applied.runes_injected);
    assert!(retry_applied.matches_expected(103, QUEUE_SOLO_DUO, &build, &prefs));
    assert_eq!(sink.rune_payloads.lock().unwrap().len(), 1);

    session_state.last_applied = Some(retry_applied);
    assert_eq!(
        evaluate_reconciliation_decision(&session_state, &payload, &prefs, QUEUE_SOLO_DUO),
        ReconciliationDecision::AlreadyReconciled
    );
}

#[tokio::test]
async fn test_safety_reinject_skip_spells_leaves_spells_untouched_and_preserves_applied_state() {
    let _test_guard = TEST_SELECTIONS_LOCK.lock().await;
    clear_champion_selections();

    let mayhem_build = ChampionBuild {
        champion_id: 103,
        champion_name: "Ahri".to_string(),
        spell1_id: 4,
        spell2_id: 32,
        item_blocks: vec![ItemBlock {
            kind: ItemBlockKind::Core,
            title: "Core".to_string(),
            item_ids: vec![6655, 3020, 4645],
            ..Default::default()
        }],
        supports_runes: false,
        supports_spells: true,
        ..Default::default()
    };
    let prefs = UserPreferences::default();
    let sink = MockInjectionSink::default();

    let (report, applied) = safety_reinject_build_with_sink_options(
        &sink,
        999,
        crate::models::QUEUE_ARAM_MAYHEM,
        &mayhem_build,
        &prefs,
        false,
        true,
    )
    .await;

    assert!(!report.runes_injected);
    assert!(!report.spells_injected);
    assert!(report.items_injected);
    assert!(sink.rune_payloads.lock().unwrap().is_empty());
    assert!(sink.spell_pairs.lock().unwrap().is_empty());
    assert_eq!(sink.item_payloads.lock().unwrap().len(), 1);
    assert!(!applied.runes_injected);
    assert!(applied.spells_injected);
    assert!(applied.matches_expected(
        103,
        crate::models::QUEUE_ARAM_MAYHEM,
        &mayhem_build,
        &prefs,
    ));
}
