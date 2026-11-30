use super::*;

#[test]
fn test_sweep_session_ignores_same_summoner_and_restarts_only_on_reset_or_account_switch() {
    let mut session = AutoMarkSweepSession::default();

    // First connect for summoner 42 starts the 65s sweep.
    let gen1 = match begin_sweep_for_summoner_inner(&mut session, 42) {
        SweepStartDecision::StartSweep(g) => g,
        other => panic!("expected StartSweep, got {other:?}"),
    };
    assert_eq!(session.swept_summoner_id, Some(42));
    assert!(session.active);

    // Same summoner_id while active or after finishing (e.g. level-up / icon change) must NOT restart.
    assert_eq!(
        begin_sweep_for_summoner_inner(&mut session, 42),
        SweepStartDecision::Skip
    );
    session.active = false;
    assert_eq!(
        begin_sweep_for_summoner_inner(&mut session, 42),
        SweepStartDecision::Skip
    );
    assert_eq!(
        begin_sweep_for_settings_inner(&mut session, Some(42)),
        SweepStartDecision::Skip
    );

    // Account switch to summoner 99 starts a new generation.
    let gen2 = match begin_sweep_for_summoner_inner(&mut session, 99) {
        SweepStartDecision::StartSweep(g) => g,
        other => panic!("expected StartSweep on account switch, got {other:?}"),
    };
    assert_ne!(gen1, gen2);
    assert_eq!(session.swept_summoner_id, Some(99));

    // Resetting on disconnect or OFF->ON toggle invalidates active sweep and allows a new one.
    reset_sweep_session_inner(&mut session);
    assert!(!session.active);
    assert_eq!(session.swept_summoner_id, None);
    assert!(matches!(
        begin_sweep_for_settings_inner(&mut session, Some(99)),
        SweepStartDecision::StartSweep(g) if g != gen2
    ));
}

#[test]
fn test_should_continue_auto_mark_sweep_stops_on_disconnect_in_progress_or_stale_gen() {
    assert!(should_continue_auto_mark_sweep(true, true, true, false));
    assert!(!should_continue_auto_mark_sweep(false, true, true, false));
    assert!(!should_continue_auto_mark_sweep(true, false, true, false));
    assert!(!should_continue_auto_mark_sweep(true, true, false, false));
    assert!(!should_continue_auto_mark_sweep(true, true, true, true));
}
