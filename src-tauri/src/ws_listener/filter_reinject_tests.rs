use super::*;
use crate::lcu_injector::{AppliedInjectionState, InjectionReport};
use crate::models::{
    ChampSelectedPayload, LobbyPreselectSlot, QUEUE_SOLO_DUO, QUEUE_SWIFTPLAY, QueueMode,
};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

type StateMutator = Box<dyn Fn(&mut ChampSelectSessionState) + Send + Sync>;

struct MockFilterGateway {
    delay_ms: u64,
    bump_coordinator: Option<(super::super::coordinator::ChampSelectCoordinator, u64)>,
    clear_session_on_fetch: Option<Arc<tokio::sync::Mutex<ChampSelectSessionState>>>,
    mutate_state_on_fetch: Option<(Arc<tokio::sync::Mutex<ChampSelectSessionState>>, StateMutator)>,
    lobby_state_ref: Option<Arc<tokio::sync::Mutex<ChampSelectSessionState>>>,
    summoner_id: Option<u64>,
    summoner_resolved_notify: Option<Arc<tokio::sync::Notify>>,
    injected_summoner_ids: tokio::sync::Mutex<Vec<Option<u64>>>,
    cleared: AtomicUsize,
    emitted_builds: tokio::sync::Mutex<Vec<i32>>,
    standard_injects: AtomicUsize,
    lobby_injects: AtomicUsize,
    emitted_reports: AtomicUsize,
}

impl MockFilterGateway {
    fn new(delay_ms: u64) -> Self {
        Self {
            delay_ms,
            bump_coordinator: None,
            clear_session_on_fetch: None,
            mutate_state_on_fetch: None,
            lobby_state_ref: None,
            summoner_id: Some(42),
            summoner_resolved_notify: None,
            injected_summoner_ids: tokio::sync::Mutex::new(Vec::new()),
            cleared: AtomicUsize::new(0),
            emitted_builds: tokio::sync::Mutex::new(Vec::new()),
            standard_injects: AtomicUsize::new(0),
            lobby_injects: AtomicUsize::new(0),
            emitted_reports: AtomicUsize::new(0),
        }
    }
}

impl FilterReinjectGateway for MockFilterGateway {
    async fn fetch_build(
        &self,
        champion_id: i32,
        _queue_id: i32,
        _effective_position: Option<&str>,
        tier: Option<&str>,
        _region: Option<&str>,
        _patch: Option<&str>,
    ) -> Result<ChampionBuild, String> {
        if self.delay_ms > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(self.delay_ms)).await;
        }
        if let Some((coord, _)) = &self.bump_coordinator {
            coord.cancel_pending().await;
        }
        if let Some(state_ref) = &self.clear_session_on_fetch {
            state_ref.lock().await.reset_session();
        }
        if let Some((state_ref, mutate)) = &self.mutate_state_on_fetch {
            let mut guard = state_ref.lock().await;
            mutate(&mut guard);
        }
        Ok(ChampionBuild {
            champion_id,
            champion_name: format!("Champ{champion_id}"),
            active_tier: tier.unwrap_or_default().to_string(),
            ..Default::default()
        })
    }

    fn clear_champion_selection(&self, _champion_id: i32) {
        self.cleared.fetch_add(1, Ordering::SeqCst);
    }

    fn emit_recommended_build(&self, build: ChampionBuild) {
        if let Ok(mut guard) = self.emitted_builds.try_lock() {
            guard.push(build.champion_id);
        }
    }

    async fn resolve_summoner_id(&self) -> Option<u64> {
        if let Some(notify) = &self.summoner_resolved_notify {
            notify.notify_one();
        }
        self.summoner_id
    }

    async fn reinject_lobby_filter_update(
        &self,
        champion_id: i32,
        build: &ChampionBuild,
        _summoner_id: Option<u64>,
    ) -> bool {
        self.lobby_injects.fetch_add(1, Ordering::SeqCst);
        if let Some(state_ref) = &self.lobby_state_ref {
            let mut guard = state_ref.lock().await;
            return super::super::lobby_actions::apply_lobby_filter_update(
                &mut guard, champion_id, build,
            )
            .is_some();
        }
        true
    }

    async fn inject_standard_build(
        &self,
        _queue_id: i32,
        build: &ChampionBuild,
        summoner_id: Option<u64>,
    ) -> Option<(InjectionReport, AppliedInjectionState)> {
        self.standard_injects.fetch_add(1, Ordering::SeqCst);
        self.injected_summoner_ids.lock().await.push(summoner_id);
        let report = InjectionReport {
            champion_name: build.champion_name.clone(),
            runes_injected: true,
            spells_injected: true,
            items_injected: true,
            message: "OK".to_string(),
        };
        let applied = AppliedInjectionState::from_report(QUEUE_SOLO_DUO, build, &report);
        Some((report, applied))
    }

    fn emit_build_injected(&self, _report: InjectionReport) {
        self.emitted_reports.fetch_add(1, Ordering::SeqCst);
    }
}

fn make_build(champion_id: i32, tier: &str, position: &str) -> ChampionBuild {
    ChampionBuild {
        champion_id,
        champion_name: format!("Champ{champion_id}"),
        active_tier: tier.to_string(),
        active_position: position.to_string(),
        ..Default::default()
    }
}

struct TestEnv {
    state_ref: Arc<tokio::sync::Mutex<ChampSelectSessionState>>,
    phase_ref: Arc<tokio::sync::Mutex<String>>,
    coordinator: super::super::coordinator::ChampSelectCoordinator,
}

impl TestEnv {
    fn new(state_ref: Arc<tokio::sync::Mutex<ChampSelectSessionState>>, phase: &str) -> Self {
        Self {
            state_ref,
            phase_ref: Arc::new(tokio::sync::Mutex::new(phase.to_string())),
            coordinator: super::super::coordinator::ChampSelectCoordinator::default(),
        }
    }

    async fn reinject(
        &self, gw: &MockFilterGateway, champion_id: i32, queue_id: i32,
        position: Option<&str>, tier: Option<&str>,
    ) -> ChampionBuild {
        run_filter_reinject_with_gateway(
            gw, champion_id, Some(queue_id), position, tier, None, None,
            &self.state_ref, &self.phase_ref, &self.coordinator,
        )
        .await
        .unwrap()
    }
}

fn active_ahri_state() -> Arc<tokio::sync::Mutex<ChampSelectSessionState>> {
    Arc::new(tokio::sync::Mutex::new(ChampSelectSessionState {
        last_payload: Some(ChampSelectedPayload {
            champion_id: 103,
            queue_id: QUEUE_SOLO_DUO,
            queue_mode: QueueMode::SummonersRift,
            locked_in: true,
            assigned_position: Some("mid".to_string()),
            ..Default::default()
        }),
        last_build: Some(make_build(103, "", "mid")),
        ..Default::default()
    }))
}

#[tokio::test]
async fn test_filter_reinject_skips_superseded_and_ended_sessions() {
    let env = TestEnv::new(active_ahri_state(), "ChampSelect");

    let mut gw_superseded = MockFilterGateway::new(10);
    gw_superseded.bump_coordinator = Some((env.coordinator.clone(), 1));
    let res = env
        .reinject(&gw_superseded, 103, QUEUE_SOLO_DUO, Some("mid"), Some("diamond_plus"))
        .await;
    assert_eq!(res.champion_id, 103);
    assert_eq!(gw_superseded.cleared.load(Ordering::SeqCst), 1);
    assert!(gw_superseded.emitted_builds.lock().await.is_empty());
    assert_eq!(gw_superseded.standard_injects.load(Ordering::SeqCst), 0);

    // Dodged/ended session while fetching -> must NOT emit or inject
    let mut gw_ended = MockFilterGateway::new(10);
    gw_ended.clear_session_on_fetch = Some(Arc::clone(&env.state_ref));
    env.reinject(&gw_ended, 103, QUEUE_SOLO_DUO, Some("mid"), Some("master_plus")).await;
    assert!(gw_ended.emitted_builds.lock().await.is_empty());
    assert_eq!(gw_ended.standard_injects.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn test_filter_reinject_preserves_hover_selections_on_lock_and_injects_active_session() {
    let env = TestEnv::new(active_ahri_state(), "ChampSelect");
    let gw = MockFilterGateway::new(0);

    // Same position with no explicit tier/region/patch (e.g. draft lock-in fetch) preserves selections
    let res = env.reinject(&gw, 103, QUEUE_SOLO_DUO, Some("mid"), None).await;
    assert_eq!(res.champion_id, 103);
    assert_eq!(gw.cleared.load(Ordering::SeqCst), 0);
    assert_eq!(gw.emitted_builds.lock().await.as_slice(), &[103]);
    assert_eq!(gw.standard_injects.load(Ordering::SeqCst), 1);
    assert_eq!(gw.emitted_reports.load(Ordering::SeqCst), 1);

    // InProgress phase prevents injection even if payload exists
    *env.phase_ref.lock().await = "InProgress".to_string();
    let gw_ingame = MockFilterGateway::new(0);
    env.reinject(&gw_ingame, 103, QUEUE_SOLO_DUO, Some("top"), Some("emerald_plus")).await;
    assert_eq!(gw_ingame.standard_injects.load(Ordering::SeqCst), 0);
}

fn make_lobby_slot(slot_index: u32, champion_id: i32) -> LobbyPreselectSlot {
    LobbyPreselectSlot {
        slot_index,
        champion_id,
        champion_name: format!("Champ{champion_id}"),
        champion_icon_url: String::new(),
        assigned_position: Some("mid".to_string()),
    }
}

fn active_swiftplay_lobby_state() -> Arc<tokio::sync::Mutex<ChampSelectSessionState>> {
    let mut state = ChampSelectSessionState {
        last_payload: Some(ChampSelectedPayload {
            champion_id: 103,
            queue_id: QUEUE_SWIFTPLAY,
            queue_mode: QueueMode::SummonersRift,
            locked_in: true,
            assigned_position: Some("mid".to_string()),
            is_lobby_preselect: true,
            active_slot_index: Some(0),
            lobby_slots: vec![make_lobby_slot(0, 103), make_lobby_slot(1, 99)],
        }),
        last_build: Some(make_build(103, "emerald_plus", "mid")),
        ..Default::default()
    };
    state.lobby_builds.insert(0, make_build(103, "emerald_plus", "mid"));
    state.lobby_builds.insert(1, make_build(99, "emerald_plus", "mid"));
    Arc::new(tokio::sync::Mutex::new(state))
}

#[tokio::test]
async fn test_filter_reinject_lobby_slot_switch_in_flight() {
    let env = TestEnv::new(active_swiftplay_lobby_state(), "Lobby");

    // 1. User starts filter change on slot 0 (Ahri=103), then switches to slot 1 (Lux=99) in flight:
    //    must still update/reinject slot 0, but NOT emit RecommendedBuild or overwrite last_build.
    let mut gw_switched = MockFilterGateway::new(0);
    gw_switched.lobby_state_ref = Some(Arc::clone(&env.state_ref));
    gw_switched.mutate_state_on_fetch = Some((
        Arc::clone(&env.state_ref),
        Box::new(|state| {
            if let Some(payload) = state.last_payload.as_mut() {
                payload.active_slot_index = Some(1);
                payload.champion_id = 99;
            }
            state.last_build = state.lobby_builds.get(&1).cloned();
        }),
    ));
    env.reinject(&gw_switched, 103, QUEUE_SWIFTPLAY, Some("mid"), Some("diamond_plus")).await;
    assert!(gw_switched.emitted_builds.lock().await.is_empty());
    assert_eq!(gw_switched.lobby_injects.load(Ordering::SeqCst), 1);
    {
        let guard = env.state_ref.lock().await;
        assert_eq!(guard.lobby_builds[&0].active_tier, "diamond_plus");
        assert_eq!(guard.lobby_builds[&1].active_tier, "emerald_plus");
        assert_eq!(guard.last_build.as_ref().map(|b| b.champion_id), Some(99));
        assert_eq!(guard.last_build.as_ref().map(|b| b.active_tier.as_str()), Some("emerald_plus"));
    }

    // 2. Active slot matches target slot 1 (Lux=99): emits RecommendedBuild and updates last_build.
    let mut gw_active = MockFilterGateway::new(0);
    gw_active.lobby_state_ref = Some(Arc::clone(&env.state_ref));
    env.reinject(&gw_active, 99, QUEUE_SWIFTPLAY, Some("mid"), Some("master_plus")).await;
    assert_eq!(gw_active.emitted_builds.lock().await.as_slice(), &[99]);
    assert_eq!(gw_active.lobby_injects.load(Ordering::SeqCst), 1);
    {
        let guard = env.state_ref.lock().await;
        assert_eq!(guard.lobby_builds[&1].active_tier, "master_plus");
        assert_eq!(guard.last_build.as_ref().map(|b| b.champion_id), Some(99));
        assert_eq!(guard.last_build.as_ref().map(|b| b.active_tier.as_str()), Some("master_plus"));
    }

    // 3. Champion removed from all slots in flight: skips emit and reinject.
    let mut gw_removed = MockFilterGateway::new(0);
    gw_removed.lobby_state_ref = Some(Arc::clone(&env.state_ref));
    gw_removed.mutate_state_on_fetch = Some((
        Arc::clone(&env.state_ref),
        Box::new(|state| {
            if let Some(payload) = state.last_payload.as_mut() {
                payload.lobby_slots[1] = make_lobby_slot(1, 238);
                payload.champion_id = 238;
            }
        }),
    ));
    env.reinject(&gw_removed, 99, QUEUE_SWIFTPLAY, Some("mid"), Some("challenger")).await;
    assert!(gw_removed.emitted_builds.lock().await.is_empty());
    assert_eq!(gw_removed.lobby_injects.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn test_filter_reinject_resolves_summoner_id_outside_inject_lock() {
    let env = Arc::new(TestEnv::new(active_ahri_state(), "ChampSelect"));
    let resolved_notify = Arc::new(tokio::sync::Notify::new());
    let mut gw = MockFilterGateway::new(0);
    gw.summoner_id = Some(777);
    gw.summoner_resolved_notify = Some(Arc::clone(&resolved_notify));
    let gw = Arc::new(gw);

    let guard = env.coordinator.lock_injection_owned().await;
    let task = {
        let (env, gw) = (Arc::clone(&env), Arc::clone(&gw));
        tokio::spawn(async move {
            env.reinject(&gw, 103, QUEUE_SOLO_DUO, Some("mid"), Some("diamond_plus")).await
        })
    };

    resolved_notify.notified().await;
    assert_eq!(gw.standard_injects.load(Ordering::SeqCst), 0);
    drop(guard);

    let res = task.await.unwrap();
    assert_eq!(res.champion_id, 103);
    assert_eq!(gw.standard_injects.load(Ordering::SeqCst), 1);
    assert_eq!(gw.injected_summoner_ids.lock().await.as_slice(), &[Some(777)]);
}
