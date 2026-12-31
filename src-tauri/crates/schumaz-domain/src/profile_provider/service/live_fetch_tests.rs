use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::Barrier;

use super::fetch_and_assemble_live_profile_parallel;
use crate::models::{AppLocale, ChampionMetadata, DataDragonCache, SummonerInfo};
use crate::profile_provider::ProfileLcuClient;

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

struct ForceRefreshBarrierLcu {
    initial_barrier: Option<Arc<Barrier>>,
    fail_summoner: bool,
}

impl ProfileLcuClient for ForceRefreshBarrierLcu {
    async fn get_current_summoner_with_puuid(
        &self,
    ) -> Result<(SummonerInfo, Option<String>), String> {
        if self.fail_summoner {
            return Err("summoner_unavailable".to_string());
        }
        if let Some(ref b) = self.initial_barrier {
            b.wait().await;
        }
        Ok((
            SummonerInfo {
                summoner_id: 7777,
                game_name: "ParallelForce".to_string(),
                display_name: "ParallelForce".to_string(),
                tag_line: "BR1".to_string(),
                profile_icon_id: 10,
                summoner_level: 150,
                percent_complete_for_next_level: 25,
            },
            Some("puuid-7777".to_string()),
        ))
    }

    async fn get_current_summoner(&self) -> Result<SummonerInfo, String> {
        Err("unused".to_string())
    }

    async fn get_summoner_profile(&self) -> Result<serde_json::Value, String> {
        if let Some(ref b) = self.initial_barrier {
            b.wait().await;
        }
        Ok(serde_json::json!({ "backgroundSkinId": 103027 }))
    }

    async fn get_champion_masteries(
        &self,
        summoner_id: u64,
        puuid: Option<&str>,
    ) -> Result<serde_json::Value, String> {
        assert_eq!(summoner_id, 7777);
        assert_eq!(puuid, Some("puuid-7777"));
        Ok(serde_json::json!([{
            "championId": 103,
            "championLevel": 12,
            "championPoints": 220000
        }]))
    }

    async fn get_ranked_stats(&self) -> Result<serde_json::Value, String> {
        if let Some(ref b) = self.initial_barrier {
            b.wait().await;
        }
        Ok(serde_json::json!({ "queues": [] }))
    }

    async fn get_match_history(&self) -> Result<serde_json::Value, String> {
        if let Some(ref b) = self.initial_barrier {
            b.wait().await;
        }
        Ok(serde_json::json!({ "games": { "games": [] } }))
    }

    async fn get_match_history_page(
        &self,
        _beg_index: u32,
        _end_index: u32,
    ) -> Result<serde_json::Value, String> {
        Err("unused".to_string())
    }

    async fn get_match_details(&self, _game_id: u64) -> Result<serde_json::Value, String> {
        Err("unused".to_string())
    }

    async fn get_challenges_summary(&self) -> Result<serde_json::Value, String> {
        if let Some(ref b) = self.initial_barrier {
            b.wait().await;
        }
        Ok(serde_json::json!({}))
    }
}

#[tokio::test]
async fn test_force_refresh_parallelizes_summoner_with_independent_fetches_and_short_circuits() {
    // 6-way barrier proves get_current_summoner_with_puuid starts concurrently with
    // DataDragon, summoner-profile, ranked, match-history, and challenges
    let barrier = Arc::new(Barrier::new(6));
    let lcu = ForceRefreshBarrierLcu {
        initial_barrier: Some(barrier.clone()),
        fail_summoner: false,
    };
    let dd_barrier = barrier.clone();

    let (profile, version) = tokio::time::timeout(
        Duration::from_secs(2),
        fetch_and_assemble_live_profile_parallel(
            &lcu,
            AppLocale::EnUs,
            async move {
                dd_barrier.wait().await;
                sample_ddragon()
            },
            |_ver, _key, _num, _skin_id| async { Some("Spirit Blossom Ahri".to_string()) },
        ),
    )
    .await
    .expect("force_refresh fetches must execute concurrently without deadlock")
    .expect("force_refresh should succeed");

    assert_eq!(version, "16.24.1");
    assert_eq!(profile.summoner.summoner_id, 7777);
    assert_eq!(profile.top_masteries.len(), 1);
    assert_eq!(profile.background_skin_name, "Spirit Blossom Ahri");

    // Summoner error short-circuits without waiting for DataDragon
    let err_lcu = ForceRefreshBarrierLcu {
        initial_barrier: None,
        fail_summoner: true,
    };
    let err = tokio::time::timeout(
        Duration::from_secs(1),
        fetch_and_assemble_live_profile_parallel(
            &err_lcu,
            AppLocale::EnUs,
            std::future::pending::<Arc<DataDragonCache>>(),
            |_ver, _key, _num, _skin_id| async { None },
        ),
    )
    .await
    .expect("summoner failure must short-circuit without waiting for DataDragon")
    .expect_err("expected summoner failure");
    assert_eq!(err, "summoner_unavailable");
}
