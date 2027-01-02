use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, RwLock, mpsc};
use std::thread;

use super::*;

#[test]
fn test_window_settings_serialized_eq_matches_ini_rounding_and_monitor_normalization() {
    let base = WindowSettings {
        window_width: 1280.2,
        window_height: 720.4,
        window_x: Some(100.3),
        window_y: Some(200.4),
        window_maximized: false,
        window_monitor: None,
    };
    let equivalent = WindowSettings {
        window_width: 1279.8,
        window_height: 719.6,
        window_x: Some(99.7),
        window_y: Some(199.6),
        window_maximized: false,
        window_monitor: Some("   ".to_string()),
    };
    assert!(window_settings_serialized_eq(&base, &equivalent));

    let moved_x = WindowSettings {
        window_x: Some(101.0),
        ..base.clone()
    };
    assert!(!window_settings_serialized_eq(&base, &moved_x));

    let toggled_max = WindowSettings {
        window_maximized: true,
        ..base.clone()
    };
    assert!(!window_settings_serialized_eq(&base, &toggled_max));

    let changed_monitor = WindowSettings {
        window_monitor: Some(r"\\.\DISPLAY2".to_string()),
        ..base
    };
    assert!(!window_settings_serialized_eq(&equivalent, &changed_monitor));
}

#[test]
fn test_concurrent_settings_writes_serialize_and_persist_latest_snapshot() {
    let store = Arc::new(RwLock::new(SettingsStore {
        settings: AppSettings::default(),
        ini_path: Some(PathBuf::from("UserSettings.ini")),
    }));
    let disk_lock = Arc::new(Mutex::new(()));
    let in_flight_writes = Arc::new(AtomicUsize::new(0));
    let persisted = Arc::new(Mutex::new(Vec::<AppSettings>::new()));

    let (w0_entered_tx, w0_entered_rx) = mpsc::channel();
    let (w0_release_tx, w0_release_rx) = mpsc::channel();

    let t0 = {
        let store = Arc::clone(&store);
        let disk_lock = Arc::clone(&disk_lock);
        let in_flight_writes = Arc::clone(&in_flight_writes);
        let persisted = Arc::clone(&persisted);
        thread::spawn(move || {
            update_global_settings_in(
                &store,
                &disk_lock,
                |s| s.profile_appearance.profile_blur_percent = 20,
                |_path, snapshot| {
                    assert_eq!(in_flight_writes.fetch_add(1, Ordering::SeqCst), 0);
                    w0_entered_tx.send(()).expect("signal write 0 entered");
                    w0_release_rx.recv().expect("wait to release write 0");
                    persisted.lock().unwrap().push(snapshot.clone());
                    in_flight_writes.fetch_sub(1, Ordering::SeqCst);
                    Ok(())
                },
            )
        })
    };

    // Wait until write 0 holds the disk mutex while the RAM lock is free.
    w0_entered_rx.recv().expect("write 0 should enter disk lock");

    let (a_mutated_tx, a_mutated_rx) = mpsc::channel();
    let t_a = {
        let store = Arc::clone(&store);
        let disk_lock = Arc::clone(&disk_lock);
        let in_flight_writes = Arc::clone(&in_flight_writes);
        let persisted = Arc::clone(&persisted);
        thread::spawn(move || {
            update_global_settings_in(
                &store,
                &disk_lock,
                |s| {
                    s.general.close_to_tray = true;
                    a_mutated_tx.send(()).expect("signal thread A mutated RAM");
                },
                |_path, snapshot| {
                    assert_eq!(in_flight_writes.fetch_add(1, Ordering::SeqCst), 0);
                    persisted.lock().unwrap().push(snapshot.clone());
                    in_flight_writes.fetch_sub(1, Ordering::SeqCst);
                    Ok(())
                },
            )
        })
    };

    a_mutated_rx.recv().expect("thread A should mutate RAM");

    let t_b = {
        let store = Arc::clone(&store);
        let disk_lock = Arc::clone(&disk_lock);
        let in_flight_writes = Arc::clone(&in_flight_writes);
        let persisted = Arc::clone(&persisted);
        thread::spawn(move || {
            let next_window = WindowSettings {
                window_width: 1600.0,
                ..WindowSettings::default()
            };
            update_window_settings_if_changed_in(
                &store,
                &disk_lock,
                next_window,
                |_path, snapshot| {
                    assert_eq!(in_flight_writes.fetch_add(1, Ordering::SeqCst), 0);
                    persisted.lock().unwrap().push(snapshot.clone());
                    in_flight_writes.fetch_sub(1, Ordering::SeqCst);
                    Ok(())
                },
            )
        })
    };

    while store.read().unwrap().settings.window.window_width != 1600.0 {
        thread::yield_now();
    }
    assert!(persisted.lock().unwrap().is_empty());

    w0_release_tx.send(()).expect("release write 0");

    assert!(t0.join().expect("join t0").is_ok());
    assert!(t_a.join().expect("join t_a").is_ok());
    assert!(t_b.join().expect("join t_b").expect("t_b ok"));

    let writes = persisted.lock().unwrap();
    assert_eq!(writes.len(), 3);
    assert_eq!(writes[0].profile_appearance.profile_blur_percent, 20);
    assert!(!writes[0].general.close_to_tray);

    for snap in &writes[1..] {
        assert_eq!(snap.profile_appearance.profile_blur_percent, 20);
        assert!(snap.general.close_to_tray);
        assert_eq!(snap.window.window_width, 1600.0);
    }
}

#[test]
fn test_favorite_champions_store_normalizes_and_clears_without_ini_key() {
    let store = RwLock::new(SettingsStore {
        settings: AppSettings::default(),
        ini_path: Some(PathBuf::from("UserSettings.ini")),
    });
    let disk_lock = Mutex::new(());
    let mut written_inis: Vec<String> = Vec::new();

    let updated = update_global_settings_in(
        &store,
        &disk_lock,
        |s| {
            s.navigation.favorite_champions =
                normalize_favorite_champions(vec![145, 1, 103, 1, 0, -4]);
        },
        |_path, snap| {
            written_inis.push(serialize_user_settings_ini(snap));
            Ok(())
        },
    )
    .expect("set favorites should succeed");
    assert_eq!(updated.navigation.favorite_champions, vec![1, 103, 145]);
    assert!(written_inis[0].contains("FavoriteChampions=1,103,145\n"));

    let cleared = update_global_settings_in(
        &store,
        &disk_lock,
        |s| {
            s.navigation.favorite_champions = normalize_favorite_champions(Vec::new());
        },
        |_path, snap| {
            written_inis.push(serialize_user_settings_ini(snap));
            Ok(())
        },
    )
    .expect("clear favorites should succeed");
    assert!(cleared.navigation.favorite_champions.is_empty());
    assert!(!written_inis[1].contains("FavoriteChampions"));
}

#[test]
fn test_update_global_settings_skips_disk_write_when_unchanged() {
    let store = RwLock::new(SettingsStore {
        settings: AppSettings::default(),
        ini_path: Some(PathBuf::from("UserSettings.ini")),
    });
    let disk_lock = Mutex::new(());
    let mut write_calls = 0usize;

    let result = update_global_settings_in(
        &store,
        &disk_lock,
        |s| {
            s.general.close_to_tray = false;
        },
        |_path, _snap| {
            write_calls += 1;
            Ok(())
        },
    )
    .expect("no-op update should succeed");
    assert!(!result.general.close_to_tray);
    assert_eq!(write_calls, 0);

    let updated = update_global_settings_in(
        &store,
        &disk_lock,
        |s| {
            s.general.close_to_tray = true;
        },
        |_path, _snap| {
            write_calls += 1;
            Ok(())
        },
    )
    .expect("changing update should succeed");
    assert!(updated.general.close_to_tray);
    assert_eq!(write_calls, 1);
}
