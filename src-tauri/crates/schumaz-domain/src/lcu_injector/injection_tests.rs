use super::*;
use crate::build_provider::{ItemBlock, ItemBlockKind, RunePageOption};
use crate::lcu_injector::{
    FlashKeyPreference, TEST_SELECTIONS_LOCK, build_item_sets_payload, build_rune_page_payload,
    build_spells_payload, clear_champion_selections, resolve_injection_spell_pair,
    resolve_injection_spell_pair_for_queue, set_selected_rune_page, set_selected_spell_pair,
};
use crate::models::AppLocale;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Default)]
pub(super) struct MockInjectionSink {
    pub(super) rune_payloads: Mutex<Vec<serde_json::Value>>,
    pub(super) spell_pairs: Mutex<Vec<(i32, i32)>>,
    pub(super) item_payloads: Mutex<Vec<serde_json::Value>>,
    pub(super) fail_runes: AtomicBool,
    pub(super) fail_spells: bool,
}

impl SafetyInjectionSink for MockInjectionSink {
    async fn inject_runes_for_build(&self, build: &ChampionBuild) -> Result<(), String> {
        if self.fail_runes.load(Ordering::SeqCst) {
            return Err("rune page creation failed".to_string());
        }
        let payload = build_rune_page_payload(build)?;
        self.rune_payloads
            .lock()
            .map_err(|_| "lock poisoned".to_string())?
            .push(payload);
        Ok(())
    }

    async fn inject_spells_for_build(
        &self,
        build: &ChampionBuild,
        queue_id: Option<i32>,
        flash_key: FlashKeyPreference,
    ) -> Result<(), String> {
        if self.fail_spells {
            return Err("transient spell patch failure".to_string());
        }
        let pair = resolve_injection_spell_pair_for_queue(build, queue_id, flash_key);
        let _ = build_spells_payload(pair.0, pair.1)?;
        self.spell_pairs
            .lock()
            .map_err(|_| "lock poisoned".to_string())?
            .push(pair);
        Ok(())
    }

    async fn inject_items_for_build(
        &self,
        summoner_id: u64,
        build: &ChampionBuild,
    ) -> Result<(), String> {
        let payload = build_item_sets_payload(summoner_id, build);
        self.item_payloads
            .lock()
            .map_err(|_| "lock poisoned".to_string())?
            .push(payload);
        Ok(())
    }
}

#[test]
fn test_injection_report_serialization() {
    let report = InjectionReport {
        champion_name: "Ahri".to_string(),
        runes_injected: true,
        spells_injected: true,
        items_injected: false,
        message: "Runes injected | Spells injected".to_string(),
    };

    let json = serde_json::to_string(&report).unwrap();
    let parsed: InjectionReport = serde_json::from_str(&json).unwrap();
    assert_eq!(report, parsed);
}

#[test]
fn test_format_injection_report_message_localizes_pt_br_and_en_us() {
    assert_eq!(
        format_injection_report_message(
            AppLocale::EnUs,
            true,
            true,
            Some(&Ok(())),
            Some(&Err("timeout".to_string())),
            Some(&Ok(())),
        ),
        "Runes injected | Spells failed: timeout | Items injected"
    );
    assert_eq!(
        format_injection_report_message(
            AppLocale::PtBr,
            true,
            true,
            Some(&Ok(())),
            Some(&Err("timeout".to_string())),
            Some(&Ok(())),
        ),
        "Runas injetadas | Falha nos Feitiços: timeout | Itens injetados"
    );
    assert_eq!(
        format_injection_report_message(AppLocale::EnUs, false, true, None, None, None),
        "ARAM Mayhem mode (runes disabled by Riot)"
    );
    assert_eq!(
        format_injection_report_message(AppLocale::EnUs, false, false, None, None, Some(&Ok(())),),
        "Arena mode (runes and spells disabled by Riot) | Items injected"
    );
    assert_eq!(
        format_injection_report_message(AppLocale::PtBr, false, false, None, None, Some(&Ok(())),),
        "Modo Arena (runas e feitiços desativados pela Riot) | Itens injetados"
    );
    assert_eq!(
        format_injection_report_message(AppLocale::EnUs, true, true, None, None, None),
        "No injections enabled in preferences"
    );
    assert_eq!(
        format_injection_report_message(AppLocale::PtBr, true, true, None, None, None),
        "Nenhuma injeção configurada nas preferências"
    );
}

#[test]
fn test_resolve_injection_spell_pair_all_modes_and_numeric_opgg_order() {
    let _test_guard = TEST_SELECTIONS_LOCK.blocking_lock();
    clear_champion_selections();

    let build_cleanse = ChampionBuild {
        champion_id: 18,
        spell1_id: 1,
        spell2_id: 4,
        active_position: "".to_string(),
        ..Default::default()
    };
    assert_eq!(
        resolve_injection_spell_pair(&build_cleanse, FlashKeyPreference::D),
        (4, 1)
    );
    assert_eq!(
        resolve_injection_spell_pair(&build_cleanse, FlashKeyPreference::F),
        (1, 4)
    );

    set_selected_spell_pair(18, 4, 21);
    assert_eq!(
        resolve_injection_spell_pair(&build_cleanse, FlashKeyPreference::D),
        (4, 21)
    );
    assert_eq!(
        resolve_injection_spell_pair(&build_cleanse, FlashKeyPreference::F),
        (21, 4)
    );

    clear_champion_selections();
    let build_darius = ChampionBuild {
        champion_id: 122,
        spell1_id: 4,
        spell2_id: 6,
        active_position: "top".to_string(),
        ..Default::default()
    };
    set_selected_spell_pair(122, 6, 12); // Switch both spells from Flash+Ghost to Ghost+Teleport
    assert_eq!(
        resolve_injection_spell_pair(&build_darius, FlashKeyPreference::D),
        (6, 12)
    );

    clear_champion_selections();
    let build_jungle = ChampionBuild {
        champion_id: 120,
        spell1_id: 4,
        spell2_id: 11,
        active_position: "jungle".to_string(),
        ..Default::default()
    };
    set_selected_spell_pair(120, 6, 11);
    assert_eq!(
        resolve_injection_spell_pair(&build_jungle, FlashKeyPreference::D),
        (6, 11)
    );

    clear_champion_selections();
}

#[tokio::test]
async fn test_safety_reinject_with_runes_mode_preserves_manual_selections() {
    let _test_guard = TEST_SELECTIONS_LOCK.lock().await;
    clear_champion_selections();

    let build = ChampionBuild {
        champion_id: 103,
        champion_name: "Ahri".to_string(),
        primary_style_id: 8100,
        sub_style_id: 8200,
        selected_perk_ids: vec![8112, 8126, 8138, 8135, 8226, 8210, 5008, 5008, 5001],
        rune_pages: vec![
            RunePageOption {
                primary_style_id: 8100,
                sub_style_id: 8200,
                selected_perk_ids: vec![8112, 8126, 8138, 8135, 8226, 8210, 5008, 5008, 5001],
                ..Default::default()
            },
            RunePageOption {
                primary_style_id: 8300,
                sub_style_id: 8200,
                selected_perk_ids: vec![8369, 8304, 8345, 8347, 8226, 8210, 5008, 5008, 5001],
                ..Default::default()
            },
        ],
        spell1_id: 4,
        spell2_id: 14,
        item_blocks: vec![ItemBlock {
            kind: ItemBlockKind::Core,
            title: "Primeiros 3 Itens".to_string(),
            item_ids: vec![6655, 3020, 4645],
            ..Default::default()
        }],
        supports_runes: true,
        supports_spells: true,
        ..Default::default()
    };

    // Simulate user manual selections made before FINALIZATION timer expires
    set_selected_rune_page(103, 1);
    set_selected_spell_pair(103, 12, 14); // Full pair switch (Teleport + Ignite) instead of Flash + Ignite

    let prefs = UserPreferences::default();
    let sink = MockInjectionSink::default();

    let (report, applied) = safety_reinject_build_with_sink(&sink, 999, 420, &build, &prefs).await;

    assert!(report.runes_injected);
    assert!(report.spells_injected);
    assert!(report.items_injected);
    assert_eq!(
        report.message,
        "Runes injected | Spells injected | Items injected"
    );
    assert!(applied.matches_expected(103, 420, &build, &prefs));

    // Verify all three categories were injected and manual selections were respected
    let rune_payloads = sink.rune_payloads.lock().unwrap();
    assert_eq!(rune_payloads.len(), 1);
    assert_eq!(rune_payloads[0]["primaryStyleId"], 8300);

    let spell_pairs = sink.spell_pairs.lock().unwrap();
    assert_eq!(spell_pairs.as_slice(), &[(12, 14)]);

    let item_payloads = sink.item_payloads.lock().unwrap();
    assert_eq!(item_payloads.len(), 1);

    clear_champion_selections();
}

#[tokio::test]
async fn test_safety_reinject_aram_mayhem_skips_runes_and_injects_spells_and_items() {
    let _test_guard = TEST_SELECTIONS_LOCK.lock().await;
    clear_champion_selections();

    let build_mayhem = ChampionBuild {
        champion_id: 222,
        champion_name: "Jinx".to_string(),
        spell1_id: 4,
        spell2_id: 32,
        item_blocks: vec![ItemBlock {
            kind: ItemBlockKind::Core,
            title: "Primeiros 3 Itens".to_string(),
            item_ids: vec![3032, 6675, 3031],
            ..Default::default()
        }],
        supports_runes: false,
        supports_spells: true,
        ..Default::default()
    };

    let prefs = UserPreferences {
        language: AppLocale::PtBr,
        ..Default::default()
    };
    let sink = MockInjectionSink::default();

    let (report, applied) =
        safety_reinject_build_with_sink(&sink, 999, 2400, &build_mayhem, &prefs).await;

    assert!(!report.runes_injected);
    assert!(report.spells_injected);
    assert!(report.items_injected);
    assert_eq!(
        report.message,
        "Modo ARAM Mayhem (runas desativadas pela Riot) | Feitiços injetados | Itens injetados"
    );
    assert!(applied.matches_expected(222, 2400, &build_mayhem, &prefs));

    // Runes must NEVER be injected in ARAM Mayhem even when auto_inject_runes is true
    assert_eq!(sink.rune_payloads.lock().unwrap().len(), 0);
    assert_eq!(sink.spell_pairs.lock().unwrap().as_slice(), &[(4, 32)]);
    assert_eq!(sink.item_payloads.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn test_applied_injection_state_detects_partial_failure() {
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
        supports_runes: true,
        supports_spells: true,
        ..Default::default()
    };
    let prefs = UserPreferences::default();
    let sink = MockInjectionSink {
        fail_spells: true,
        ..Default::default()
    };

    let (report, applied) = safety_reinject_build_with_sink(&sink, 999, 420, &build, &prefs).await;
    assert!(report.runes_injected);
    assert!(!report.spells_injected);
    assert!(!applied.matches_expected(103, 420, &build, &prefs));
}
