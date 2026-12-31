use super::*;

fn sample_summoner(id: u64, level: u32, icon: u32) -> SummonerInfo {
    SummonerInfo {
        summoner_id: id,
        game_name: format!("Player{id}"),
        tag_line: "BR1".to_string(),
        display_name: format!("Player{id}"),
        summoner_level: level,
        profile_icon_id: icon,
        percent_complete_for_next_level: 0,
    }
}

#[test]
fn test_calculate_backoff_secs_caps_at_maximum() {
    assert_eq!(calculate_backoff_secs(0), 2);
    assert_eq!(calculate_backoff_secs(1), 4);
    assert_eq!(calculate_backoff_secs(2), 8);
    assert_eq!(calculate_backoff_secs(3), 10);
    assert_eq!(calculate_backoff_secs(10), 10);
}

#[test]
fn test_connected_poll_interval_spaces_polling_in_progress() {
    assert_eq!(
        connected_poll_interval(false),
        Duration::from_secs(CONNECTED_POLL_INTERVAL_SECS)
    );
    let in_progress_delay = connected_poll_interval(true);
    assert_eq!(
        in_progress_delay,
        Duration::from_secs(IN_PROGRESS_POLL_INTERVAL_SECS)
    );
    assert!((15..=30).contains(&in_progress_delay.as_secs()));
}

#[test]
fn test_should_emit_status_change_and_restart_missions_rules() {
    let summoner_a = sample_summoner(1, 100, 10);
    let summoner_a_leveled = sample_summoner(1, 101, 10);
    let summoner_a_icon = sample_summoner(1, 100, 99);
    let summoner_b = sample_summoner(2, 200, 20);

    // Initial connect emits and starts missions sweep.
    assert!(should_emit_status_change(
        &LcuStatus::Disconnected,
        &LcuStatus::Connected(summoner_a.clone())
    ));
    assert!(should_restart_missions_sweep(
        &LcuStatus::Disconnected,
        &LcuStatus::Connected(summoner_a.clone())
    ));

    // Identical payload does neither.
    assert!(!should_emit_status_change(
        &LcuStatus::Connected(summoner_a.clone()),
        &LcuStatus::Connected(summoner_a.clone())
    ));
    assert!(!should_restart_missions_sweep(
        &LcuStatus::Connected(summoner_a.clone()),
        &LcuStatus::Connected(summoner_a.clone())
    ));

    // Level-up or profile icon change updates UI status but must NOT restart the 65s sweep.
    assert!(should_emit_status_change(
        &LcuStatus::Connected(summoner_a.clone()),
        &LcuStatus::Connected(summoner_a_leveled.clone())
    ));
    assert!(!should_restart_missions_sweep(
        &LcuStatus::Connected(summoner_a.clone()),
        &LcuStatus::Connected(summoner_a_leveled)
    ));
    assert!(should_emit_status_change(
        &LcuStatus::Connected(summoner_a.clone()),
        &LcuStatus::Connected(summoner_a_icon.clone())
    ));
    assert!(!should_restart_missions_sweep(
        &LcuStatus::Connected(summoner_a.clone()),
        &LcuStatus::Connected(summoner_a_icon)
    ));

    // Account switch (different summoner_id) updates UI AND restarts missions sweep.
    assert!(should_emit_status_change(
        &LcuStatus::Connected(summoner_a.clone()),
        &LcuStatus::Connected(summoner_b.clone())
    ));
    assert!(should_restart_missions_sweep(
        &LcuStatus::Connected(summoner_a.clone()),
        &LcuStatus::Connected(summoner_b)
    ));

    // Disconnect transitions emit status change without starting a sweep.
    assert!(should_emit_status_change(
        &LcuStatus::Connected(summoner_a.clone()),
        &LcuStatus::Disconnected
    ));
    assert!(!should_restart_missions_sweep(
        &LcuStatus::Connected(summoner_a),
        &LcuStatus::Disconnected
    ));
    assert!(!should_emit_status_change(
        &LcuStatus::Disconnected,
        &LcuStatus::Disconnected
    ));
}

#[test]
fn test_should_use_lightweight_summoner_id_probe_only_when_connected_in_progress() {
    let connected = LcuStatus::Connected(sample_summoner(42, 100, 10));
    assert_eq!(
        should_use_lightweight_summoner_id_probe(&connected, true),
        Some(42)
    );
    assert_eq!(
        should_use_lightweight_summoner_id_probe(&connected, false),
        None
    );
    assert_eq!(
        should_use_lightweight_summoner_id_probe(&LcuStatus::Disconnected, true),
        None
    );
}

#[test]
fn test_connected_summoner_identity_caches_switches_and_clears_on_disconnect() {
    set_lcu_connected(false);
    assert_eq!(current_connected_summoner_id(), None);
    assert_eq!(current_connected_summoner_identity(), None);

    set_connected_summoner_identity(1001, Some("puuid-a".to_string()));
    set_lcu_connected(true);
    assert_eq!(current_connected_summoner_id(), Some(1001));
    assert_eq!(
        current_connected_summoner_identity(),
        Some((1001, Some("puuid-a".to_string())))
    );

    // Account switch updates both summoner_id and puuid atomically
    set_connected_summoner_identity(2002, Some("puuid-b".to_string()));
    assert_eq!(current_connected_summoner_id(), Some(2002));
    assert_eq!(
        current_connected_summoner_identity(),
        Some((2002, Some("puuid-b".to_string())))
    );

    // Disconnect clears both cached summoner_id and puuid
    set_lcu_connected(false);
    assert_eq!(current_connected_summoner_id(), None);
    assert_eq!(current_connected_summoner_identity(), None);
}
