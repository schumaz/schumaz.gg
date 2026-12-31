use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use super::*;
use crate::models::{ChampionMetadata, SummonerInfo};

struct CountingScoreboardLcu {
    detail_calls: AtomicUsize,
    summoner_calls: AtomicUsize,
    history_page_calls: AtomicUsize,
    cached_identity: Option<(u64, Option<String>)>,
    fail_details: bool,
}

impl ProfileLcuClient for CountingScoreboardLcu {
    fn cached_summoner_identity(&self) -> Option<(u64, Option<String>)> {
        self.cached_identity.clone()
    }

    async fn get_current_summoner_with_puuid(
        &self,
    ) -> Result<(SummonerInfo, Option<String>), String> {
        self.summoner_calls.fetch_add(1, Ordering::SeqCst);
        Ok((
            SummonerInfo {
                summoner_id: 4242,
                game_name: "Tester".to_string(),
                display_name: "Tester".to_string(),
                tag_line: "BR1".to_string(),
                profile_icon_id: 1,
                summoner_level: 100,
                percent_complete_for_next_level: 0,
            },
            Some("puuid-4242".to_string()),
        ))
    }

    async fn get_current_summoner(&self) -> Result<SummonerInfo, String> {
        self.summoner_calls.fetch_add(1, Ordering::SeqCst);
        Err("should_not_call_current_summoner".to_string())
    }

    async fn get_summoner_profile(&self) -> Result<serde_json::Value, String> {
        Err("unused".to_string())
    }

    async fn get_champion_masteries(
        &self,
        _summoner_id: u64,
        _puuid: Option<&str>,
    ) -> Result<serde_json::Value, String> {
        Err("unused".to_string())
    }

    async fn get_ranked_stats(&self) -> Result<serde_json::Value, String> {
        Err("unused".to_string())
    }

    async fn get_match_history(&self) -> Result<serde_json::Value, String> {
        Err("unused".to_string())
    }

    async fn get_match_history_page(
        &self,
        _beg_index: u32,
        _end_index: u32,
    ) -> Result<serde_json::Value, String> {
        self.history_page_calls.fetch_add(1, Ordering::SeqCst);
        Ok(serde_json::json!({
            "games": {
                "games": [{
                    "gameId": 9100,
                    "queueId": 420,
                    "gameMode": "CLASSIC",
                    "gameDuration": 1800,
                    "gameCreation": 1_700_000_000_000i64,
                    "participantIdentities": [{
                        "participantId": 1,
                        "player": { "summonerId": 4242 }
                    }],
                    "participants": [{
                        "participantId": 1,
                        "championId": 103,
                        "spell1Id": 4,
                        "spell2Id": 14,
                        "stats": { "win": true, "kills": 5, "deaths": 1, "assists": 4 }
                    }]
                }]
            }
        }))
    }

    async fn get_match_details(&self, game_id: u64) -> Result<serde_json::Value, String> {
        self.detail_calls.fetch_add(1, Ordering::SeqCst);
        if self.fail_details {
            return Err("lcu_unavailable".to_string());
        }
        Ok(serde_json::json!({
            "gameId": game_id,
            "queueId": 420,
            "gameMode": "CLASSIC",
            "gameDuration": 1800,
            "participantIdentities": [{
                "participantId": 1,
                "player": {
                    "summonerId": 4242,
                    "puuid": "puuid-4242",
                    "gameName": "Tester",
                    "tagLine": "BR1"
                }
            }],
            "participants": [{
                "participantId": 1,
                "teamId": 100,
                "championId": 103,
                "spell1Id": 4,
                "spell2Id": 14,
                "stats": { "win": true, "kills": 8, "deaths": 2, "assists": 7 }
            }]
        }))
    }

    async fn get_challenges_summary(&self) -> Result<serde_json::Value, String> {
        Err("unused".to_string())
    }
}

fn healthy_ddragon() -> Arc<DataDragonCache> {
    let mut champions = HashMap::new();
    champions.insert(
        103,
        ChampionMetadata {
            champion_id: 103,
            key_name: "Ahri".to_string(),
            display_name: "Ahri".to_string(),
            icon_url: "https://ddragon.leagueoflegends.com/cdn/16.24.1/img/champion/Ahri.png"
                .to_string(),
        },
    );
    Arc::new(DataDragonCache {
        version: "16.24.1".to_string(),
        champions,
        ..Default::default()
    })
}

#[tokio::test]
async fn test_load_match_scoreboard_detail_uses_l1_lru_cache_per_game_and_locale() {
    let cache = ScoreboardRamCache::new();
    let lcu = CountingScoreboardLcu {
        detail_calls: AtomicUsize::new(0),
        summoner_calls: AtomicUsize::new(0),
        history_page_calls: AtomicUsize::new(0),
        cached_identity: None,
        fail_details: false,
    };

    // Degraded DataDragon (empty champions) returns Ok without polluting L1 RAM cache
    let degraded = load_match_scoreboard_detail_with_cache(
        &cache,
        &lcu,
        9001,
        AppLocale::EnUs,
        async { Arc::new(DataDragonCache::default()) },
    )
    .await
    .expect("degraded scoreboard load should succeed");
    assert_eq!(degraded.game_id, 9001);
    assert_eq!(cache.len(), 0);
    assert_eq!(lcu.detail_calls.load(Ordering::SeqCst), 1);

    // Healthy load populates L1 RAM cache for (9001, EnUs)
    let first = load_match_scoreboard_detail_with_cache(
        &cache,
        &lcu,
        9001,
        AppLocale::EnUs,
        async { healthy_ddragon() },
    )
    .await
    .expect("healthy scoreboard load should succeed");
    assert_eq!(first.game_id, 9001);
    assert_eq!(cache.len(), 1);
    assert_eq!(lcu.detail_calls.load(Ordering::SeqCst), 2);
    assert_eq!(lcu.summoner_calls.load(Ordering::SeqCst), 2);

    // Reopening same (game_id, locale) hits L1 RAM with zero LCU or DataDragon calls
    let second = load_match_scoreboard_detail_with_cache(
        &cache,
        &lcu,
        9001,
        AppLocale::EnUs,
        std::future::pending::<Arc<DataDragonCache>>(),
    )
    .await
    .expect("cached scoreboard hit must succeed");
    assert_eq!(second.game_id, 9001);
    assert_eq!(lcu.detail_calls.load(Ordering::SeqCst), 2);
    assert_eq!(lcu.summoner_calls.load(Ordering::SeqCst), 2);

    // Different locale for same game_id misses and caches independently
    let pt = load_match_scoreboard_detail_with_cache(
        &cache,
        &lcu,
        9001,
        AppLocale::PtBr,
        async { healthy_ddragon() },
    )
    .await
    .expect("pt_BR scoreboard load should succeed");
    assert_eq!(pt.game_id, 9001);
    assert_eq!(cache.len(), 2);
    assert_eq!(lcu.detail_calls.load(Ordering::SeqCst), 3);

    // Failed LCU call is not cached
    let failing_lcu = CountingScoreboardLcu {
        detail_calls: AtomicUsize::new(0),
        summoner_calls: AtomicUsize::new(0),
        history_page_calls: AtomicUsize::new(0),
        cached_identity: None,
        fail_details: true,
    };
    let err = load_match_scoreboard_detail_with_cache(
        &cache,
        &failing_lcu,
        9002,
        AppLocale::EnUs,
        std::future::pending::<Arc<DataDragonCache>>(),
    )
    .await
    .expect_err("LCU failure must propagate");
    assert_eq!(err, "lcu_unavailable");
    assert_eq!(cache.len(), 2);
}

#[tokio::test]
async fn test_history_page_and_scoreboard_reuse_cached_summoner_identity() {
    let cache = ScoreboardRamCache::new();
    let lcu = CountingScoreboardLcu {
        detail_calls: AtomicUsize::new(0),
        summoner_calls: AtomicUsize::new(0),
        history_page_calls: AtomicUsize::new(0),
        cached_identity: Some((4242, Some("puuid-4242".to_string()))),
        fail_details: false,
    };

    let page = load_match_history_page_with_ddragon(&lcu, 10, Some(10), AppLocale::EnUs, async {
        healthy_ddragon()
    })
    .await
    .expect("paginated match history should succeed using cached summoner_id");
    assert_eq!(page.matches.len(), 1);
    assert_eq!(lcu.history_page_calls.load(Ordering::SeqCst), 1);
    assert_eq!(lcu.summoner_calls.load(Ordering::SeqCst), 0);

    let detail = load_match_scoreboard_detail_with_cache(
        &cache,
        &lcu,
        9100,
        AppLocale::EnUs,
        async { healthy_ddragon() },
    )
    .await
    .expect("scoreboard detail should succeed using cached (summoner_id, puuid)");
    assert_eq!(detail.game_id, 9100);
    assert!(detail.teams[0].participants[0].is_local_player);
    assert_eq!(lcu.detail_calls.load(Ordering::SeqCst), 1);
    assert_eq!(lcu.summoner_calls.load(Ordering::SeqCst), 0);
}
