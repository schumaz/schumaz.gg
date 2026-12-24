use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::Barrier;

use super::history::{load_match_history_page_with_ddragon, load_match_scoreboard_detail_with_ddragon};
use super::{ProfileLcuClient, fetch_and_assemble_live_profile};
use crate::models::{AppLocale, ChampionMetadata, DataDragonCache, SummonerInfo};

fn sample_ddragon() -> Arc<DataDragonCache> {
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

fn sample_summoner() -> SummonerInfo {
    SummonerInfo {
        summoner_id: 4242,
        game_name: "ParallelTester".to_string(),
        display_name: "ParallelTester".to_string(),
        tag_line: "BR1".to_string(),
        profile_icon_id: 99,
        summoner_level: 120,
        percent_complete_for_next_level: 45,
    }
}

struct BarrierMockLcu {
    profile_barrier: Option<Arc<Barrier>>,
    skin_overlap_barrier: Option<Arc<Barrier>>,
    page_barrier: Option<Arc<Barrier>>,
    scoreboard_barrier: Option<Arc<Barrier>>,
    fail_history_page: bool,
    fail_match_details: bool,
}

impl ProfileLcuClient for BarrierMockLcu {
    async fn get_current_summoner_with_puuid(&self) -> Result<(SummonerInfo, Option<String>), String> {
        if let Some(ref b) = self.scoreboard_barrier {
            b.wait().await;
        }
        Ok((sample_summoner(), Some("puuid-4242".to_string())))
    }

    async fn get_current_summoner(&self) -> Result<SummonerInfo, String> {
        if let Some(ref b) = self.page_barrier {
            b.wait().await;
        }
        Ok(sample_summoner())
    }

    async fn get_summoner_profile(&self) -> Result<serde_json::Value, String> {
        if let Some(ref b) = self.profile_barrier {
            b.wait().await;
        }
        Ok(serde_json::json!({ "backgroundSkinId": 103027 }))
    }

    async fn get_champion_masteries(
        &self,
        _summoner_id: u64,
        _puuid: Option<&str>,
    ) -> Result<serde_json::Value, String> {
        if let Some(ref b) = self.profile_barrier {
            b.wait().await;
        }
        Ok(serde_json::json!([{
            "championId": 103,
            "championLevel": 10,
            "championPoints": 125000
        }]))
    }

    async fn get_ranked_stats(&self) -> Result<serde_json::Value, String> {
        if let Some(ref b) = self.profile_barrier {
            b.wait().await;
        }
        Ok(serde_json::json!({
            "queues": [{
                "queueType": "RANKED_SOLO_5x5",
                "tier": "DIAMOND",
                "division": "IV",
                "leaguePoints": 75,
                "wins": 20,
                "losses": 15
            }]
        }))
    }

    async fn get_match_history(&self) -> Result<serde_json::Value, String> {
        if let Some(ref b) = self.profile_barrier {
            b.wait().await;
        }
        if let Some(ref b) = self.skin_overlap_barrier {
            b.wait().await;
        }
        Ok(serde_json::json!({
            "games": {
                "games": [{
                    "gameId": 9001,
                    "queueId": 420,
                    "gameMode": "CLASSIC",
                    "gameType": "MATCHED_GAME",
                    "gameDuration": 1800,
                    "gameCreation": 1_700_000_000_000i64,
                    "participants": [{
                        "championId": 103,
                        "spell1Id": 4,
                        "spell2Id": 14,
                        "stats": { "win": true, "kills": 8, "deaths": 2, "assists": 7 }
                    }]
                }]
            }
        }))
    }

    async fn get_match_history_page(
        &self,
        _beg_index: u32,
        _end_index: u32,
    ) -> Result<serde_json::Value, String> {
        if self.fail_history_page {
            return Err("lcu_history_unavailable".to_string());
        }
        if let Some(ref b) = self.page_barrier {
            b.wait().await;
        }
        Ok(serde_json::json!({ "games": { "games": [] } }))
    }

    async fn get_match_details(&self, game_id: u64) -> Result<serde_json::Value, String> {
        if self.fail_match_details {
            return Err("lcu_match_details_unavailable".to_string());
        }
        if let Some(ref b) = self.scoreboard_barrier {
            b.wait().await;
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
                    "gameName": "ParallelTester",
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
        if let Some(ref b) = self.profile_barrier {
            b.wait().await;
        }
        Ok(serde_json::json!({
            "overallChallengeLevel": "DIAMOND",
            "totalChallengeScore": 14250,
            "title": {
                "itemId": 1001,
                "name": "Poroking's Champion",
                "challengeTitleData": { "level": "MASTER" }
            }
        }))
    }
}

#[tokio::test]
async fn test_live_profile_parallelizes_ddragon_lcu_and_skin_fetch() {
    // 6-way barrier proves DataDragon + all 5 LCU calls start concurrently
    let initial_barrier = Arc::new(Barrier::new(6));
    // 2-way barrier proves skin fetch runs while match history is still in flight
    let skin_overlap = Arc::new(Barrier::new(2));

    let mock = BarrierMockLcu {
        profile_barrier: Some(initial_barrier.clone()),
        skin_overlap_barrier: Some(skin_overlap.clone()),
        page_barrier: None,
        scoreboard_barrier: None,
        fail_history_page: false,
        fail_match_details: false,
    };

    let dd_barrier = initial_barrier.clone();
    let skin_barrier = skin_overlap.clone();

    let (profile, version) = tokio::time::timeout(
        Duration::from_secs(2),
        fetch_and_assemble_live_profile(
            &mock,
            sample_summoner(),
            Some("puuid-4242".to_string()),
            AppLocale::EnUs,
            async move {
                dd_barrier.wait().await;
                sample_ddragon()
            },
            move |_ver, key_name, skin_num, skin_id| async move {
                assert_eq!(key_name, "Ahri");
                assert_eq!(skin_num, 27);
                assert_eq!(skin_id, 103027);
                skin_barrier.wait().await;
                Some("Spirit Blossom Ahri".to_string())
            },
        ),
    )
    .await
    .expect("DDRagon, LCU calls, and skin fetch must execute concurrently without deadlock");

    assert_eq!(version, "16.24.1");
    assert_eq!(profile.background_skin_id, 103027);
    assert_eq!(profile.background_skin_name, "Spirit Blossom Ahri");
    assert_eq!(profile.ranked_stats[0].tier_label, "Diamond");
    assert_eq!(profile.top_masteries.len(), 1);
    assert_eq!(profile.recent_matches.len(), 1);
    let ch = profile.challenges.expect("challenges should be populated");
    assert_eq!(ch.overall_level, "DIAMOND");
    assert_eq!(ch.overall_level_label, "Diamond");
    assert_eq!(ch.total_points, 14250);
    assert_eq!(ch.title, "Poroking's Champion");
    assert_eq!(ch.title_level, "MASTER");
}

#[tokio::test]
async fn test_match_history_page_parallelizes_ddragon_with_lcu_and_short_circuits_on_error() {
    let barrier = Arc::new(Barrier::new(3));
    let mock = BarrierMockLcu {
        profile_barrier: None,
        skin_overlap_barrier: None,
        page_barrier: Some(barrier.clone()),
        scoreboard_barrier: None,
        fail_history_page: false,
        fail_match_details: false,
    };

    let dd_barrier = barrier.clone();
    let page = tokio::time::timeout(
        Duration::from_secs(2),
        load_match_history_page_with_ddragon(&mock, 0, Some(10), AppLocale::EnUs, async move {
            dd_barrier.wait().await;
            sample_ddragon()
        }),
    )
    .await
    .expect("match history page and DataDragon must run concurrently")
    .expect("page load should succeed");
    assert_eq!(page.next_beg_index, 0);
    assert!(!page.has_more);

    let err_mock = BarrierMockLcu {
        profile_barrier: None,
        skin_overlap_barrier: None,
        page_barrier: None,
        scoreboard_barrier: None,
        fail_history_page: true,
        fail_match_details: false,
    };
    let err = tokio::time::timeout(
        Duration::from_secs(1),
        load_match_history_page_with_ddragon(
            &err_mock,
            0,
            Some(10),
            AppLocale::EnUs,
            std::future::pending::<Arc<DataDragonCache>>(),
        ),
    )
    .await
    .expect("LCU error must short-circuit without waiting for DataDragon")
    .expect_err("expected LCU failure");
    assert_eq!(err, "lcu_history_unavailable");
}

#[tokio::test]
async fn test_match_scoreboard_parallelizes_ddragon_with_lcu_and_short_circuits_on_error() {
    let barrier = Arc::new(Barrier::new(3));
    let mock = BarrierMockLcu {
        profile_barrier: None,
        skin_overlap_barrier: None,
        page_barrier: None,
        scoreboard_barrier: Some(barrier.clone()),
        fail_history_page: false,
        fail_match_details: false,
    };

    let dd_barrier = barrier.clone();
    let detail = tokio::time::timeout(
        Duration::from_secs(2),
        load_match_scoreboard_detail_with_ddragon(&mock, 9001, AppLocale::EnUs, async move {
            dd_barrier.wait().await;
            sample_ddragon()
        }),
    )
    .await
    .expect("scoreboard detail and DataDragon must run concurrently")
    .expect("scoreboard parse should succeed");
    assert_eq!(detail.game_id, 9001);

    let err_mock = BarrierMockLcu {
        profile_barrier: None,
        skin_overlap_barrier: None,
        page_barrier: None,
        scoreboard_barrier: None,
        fail_history_page: false,
        fail_match_details: true,
    };
    let err = tokio::time::timeout(
        Duration::from_secs(1),
        load_match_scoreboard_detail_with_ddragon(
            &err_mock,
            9001,
            AppLocale::EnUs,
            std::future::pending::<Arc<DataDragonCache>>(),
        ),
    )
    .await
    .expect("LCU error must short-circuit without waiting for DataDragon")
    .expect_err("expected LCU failure");
    assert_eq!(err, "lcu_match_details_unavailable");
}
