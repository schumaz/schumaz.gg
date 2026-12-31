use super::tooltip_parser::{
    extract_item_plaintext, extract_item_stats, parse_ddragon_items, sanitize_ddragon_html,
};
use super::{parse_ddragon_runes, parse_ddragon_summoners};
use serde_json::json;

#[test]
fn test_sanitize_ddragon_html_strips_tags_preserves_breaks_and_decodes_entities() {
    let raw = "Gain bonuses:<br>Level 5: +5 <lol-uikit-tooltipped-keyword key='LinkTooltip_Description_CDR'>Ability Haste</lol-uikit-tooltipped-keyword> <br><br>Level 11: &amp; <b>20%</b> refund&nbsp;.";
    let cleaned = sanitize_ddragon_html(raw);
    assert_eq!(
        cleaned,
        "Gain bonuses:\nLevel 5: +5 Ability Haste\nLevel 11: & 20% refund."
    );
    assert!(!cleaned.contains('<'));
    assert!(!cleaned.contains('>'));
}

#[test]
fn test_parse_ddragon_items_prefers_description_over_stale_plaintext() {
    let items_json = json!({
        "data": {
            "3089": {
                "name": "Capuz da Morte de Rabadon",
                "plaintext": "Aumenta drasticamente o Poder de Habilidade",
                "gold": { "total": 3500 },
                "description": "<mainText><stats><attention>130</attention> de Poder de Habilidade</stats><br><br><passive>Apogeu Mágico</passive><br>Aumenta o <scaleAP>Poder de Habilidade total em 30%</scaleAP>.</mainText>"
            },
            "3118": {
                "name": "Malignance",
                "plaintext": "Partner with an ally to protect each other",
                "gold": { "total": 2700 },
                "description": "<mainText><stats><attention>90</attention> Ability Power<br><attention>600</attention> Mana<br><attention>15</attention> Ability Haste</stats><br><br><passive>Scorn</passive><br>Gain 20 Ultimate Ability Haste.<br><br><passive>Hatefog</passive><br>Damaging a champion with your Ultimate burns the ground beneath them for 3s, dealing <magicDamage>magic damage</magicDamage> per second and reducing their <scaleMR>Magic Resist</scaleMR>.<br></mainText>"
            },
            "2503": {
                "name": "Tocha de Chamas Negras",
                "plaintext": "",
                "gold": { "total": 2800 },
                "description": "<mainText><stats><attention>80</attention> de Poder de Habilidade<br><attention>600</attention> de Mana<br><attention>20</attention> de Aceleração de Habilidade</stats><br><br><passive>Labareda Nefasta</passive><br>Habilidades de dano causam <magicDamage>Dano Mágico</magicDamage> adicional por 3s.<br><br><rules>Regra auxiliar ocultada.</rules></mainText>"
            },
            "3172": {
                "name": "Gunmetal Greaves",
                "plaintext": "Mobility and Tenacity",
                "gold": { "total": 1100 },
                "description": "<mainText><stats><attention>45%</attention> Attack Speed<br><attention>45</attention> Move Speed<br><attention>5%</attention> Life Steal</stats><br><br></mainText>"
            },
            "3117": {
                "name": "Mobility Boots",
                "plaintext": "Greatly enhances Move Speed when out of combat",
                "gold": { "total": 1000 },
                "description": ""
            },
            "3901": {
                "name": "<rarityLegendary>Fire at Will</rarityLegendary><br><subtitleLeft><silver>500 Silver Serpents</silver></subtitleLeft>",
                "plaintext": "Cannon Barrage fires faster.",
                "gold": { "total": 0 },
                "description": ""
            },
            "2051": {
                "name": "Guardian's Horn",
                "plaintext": "",
                "gold": { "total": 950 },
                "description": "<mainText><stats><attention>150</attention> Health</stats><br><br><li><passive>Recovery:</passive> Restores <healing>20 Health</healing> every 5 seconds.<flavorText>Lore text.</flavorText></mainText>"
            }
        }
    });

    let items = parse_ddragon_items(&items_json);
    assert_eq!(items.len(), 7);

    let rabadon = items.get(&3089).expect("Rabadon parsed");
    assert_eq!(rabadon.gold_total, 3500);
    assert_eq!(rabadon.stats, vec!["130 de Poder de Habilidade"]);
    assert_eq!(
        rabadon.plaintext,
        "Apogeu Mágico: Aumenta o Poder de Habilidade total em 30%."
    );

    let malignance = items.get(&3118).expect("Malignance parsed");
    assert_eq!(malignance.gold_total, 2700);
    assert!(!malignance.plaintext.contains("Partner with an ally"));
    assert!(malignance.plaintext.contains("Scorn: Gain 20 Ultimate Ability Haste."));
    assert!(malignance.plaintext.contains("Hatefog: Damaging a champion"));

    let blackfire = items.get(&2503).expect("Blackfire parsed");
    assert_eq!(
        blackfire.plaintext,
        "Labareda Nefasta: Habilidades de dano causam Dano Mágico adicional por 3s."
    );
    assert!(!blackfire.plaintext.contains("Regra auxiliar"));

    let greaves = items.get(&3172).expect("Stat-only item parsed");
    assert_eq!(
        greaves.stats,
        vec!["45% Attack Speed", "45 Move Speed", "5% Life Steal"]
    );
    assert!(
        greaves.plaintext.is_empty(),
        "Stat-only item must suppress obsolete plaintext"
    );

    let mobis = items.get(&3117).expect("Legacy no-stats item parsed");
    assert!(mobis.stats.is_empty());
    assert_eq!(
        mobis.plaintext,
        "Greatly enhances Move Speed when out of combat"
    );

    let gp_upgrade = items.get(&3901).expect("Gangplank upgrade parsed");
    assert_eq!(gp_upgrade.name, "Fire at Will");
    assert_eq!(gp_upgrade.plaintext, "Cannon Barrage fires faster.");

    let horn = items.get(&2051).expect("Guardian's Horn parsed");
    assert_eq!(horn.stats, vec!["150 Health"]);
    assert_eq!(
        horn.plaintext,
        "Recovery: Restores 20 Health every 5 seconds."
    );
}

#[test]
fn test_extract_item_plaintext_cleans_glued_sections_zero_cd_and_export_artifacts() {
    let knights_vow = "<mainText><stats><attention>200</attention> Health</stats><br><br><passive>Sacrifice</passive><br>Take 14% of the damage they receive.<active>Pledge</active> (0s)<br>Designate an ally as <attention>Worthy</attention>.</mainText>";
    assert_eq!(
        extract_item_plaintext("Partner with an ally", knights_vow, true),
        "Sacrifice: Take 14% of the damage they receive.\nPledge: Designate an ally as Worthy."
    );

    let hexplate = "<mainText><stats><attention>40</attention> Attack Damage</stats><br><br><passive>Overdrive</passive><br>After casting your Ultimate, gain <attackSpeed>% Attack Speed</attackSpeed> and <speed>% Move Speed</speed> for 8 seconds.</mainText>";
    assert_eq!(
        extract_item_plaintext("Increases maximum Mana", hexplate, true),
        "Overdrive: After casting your Ultimate, gain Attack Speed and Move Speed for 8 seconds."
    );

    let ghostblade = "<mainText><stats><attention>55</attention> Attack Damage</stats><br><br><active>Wraith Step</active><br>Gain <speed>Move Speed</speed> and <keyword>Ghosting</keyword> for  seconds.</mainText>";
    assert_eq!(
        extract_item_plaintext("", ghostblade, true),
        "Wraith Step: Gain Move Speed and Ghosting."
    );

    let demonic = "<mainText><stats></stats><passive>Azakana's Gaze:</passive> Dealing Ability damage burns enemies for {{ Item_Melee_Ranged_Split }} max Health magic damage for 4 seconds. <rules>Ignored.</rules><jadeRules>Also ignored.</jadeRules></mainText>";
    assert_eq!(
        extract_item_plaintext("", demonic, false),
        "Azakana's Gaze: Dealing Ability damage burns enemies for max Health magic damage for 4 seconds."
    );

    let night_harvester = "<mainText><stats></stats><passive>Soulrend:</passive> Grants 25% Move Speed for 1.5s (30(0s) per champion).</mainText>";
    assert_eq!(
        extract_item_plaintext("", night_harvester, false),
        "Soulrend: Grants 25% Move Speed for 1.5s (30s per champion)."
    );
}

#[test]
fn test_parse_ddragon_runes_and_summoners_extract_tooltip_fields() {
    let runes_json = json!([
        {
            "id": 8100,
            "key": "Domination",
            "name": "Dominação",
            "icon": "perk-images/Styles/7200_Domination.png",
            "slots": [
                {
                    "runes": [
                        {
                            "id": 8126,
                            "key": "CheapShot",
                            "name": "Golpe Desleal",
                            "icon": "perk-images/Styles/Domination/CheapShot/CheapShot.png",
                            "shortDesc": "Causa Dano Verdadeiro adicional a Campeões inimigos com <lol-uikit-tooltipped-keyword key='LinkTooltip_Description_ImpairAct'>mobilidade ou ações debilitadas</lol-uikit-tooltipped-keyword>."
                        }
                    ]
                }
            ]
        }
    ]);
    let runes = parse_ddragon_runes(&runes_json).expect("runes parsed");
    let tree = runes.get(&8100).expect("tree parsed");
    assert!(tree.short_desc.is_empty());
    let cheap_shot = runes.get(&8126).expect("rune parsed");
    assert_eq!(
        cheap_shot.short_desc,
        "Causa Dano Verdadeiro adicional a Campeões inimigos com mobilidade ou ações debilitadas."
    );

    let spells_json = json!({
        "data": {
            "SummonerFlash": {
                "key": "4",
                "name": "Flash",
                "description": "Teleporta você por uma curta distância em direção ao seu cursor.",
                "cooldown": [300],
                "cooldownBurn": "300",
                "image": { "full": "SummonerFlash.png" },
                "modes": ["CLASSIC", "ARAM"]
            },
            "SummonerArenaFlash": {
                "key": "2202",
                "name": "Flash",
                "description": "Teleporta seu Campeão.",
                "cooldown": [0.25],
                "cooldownBurn": "0.25",
                "image": { "full": "SummonerFlash.png" },
                "modes": ["CHERRY"]
            }
        }
    });
    let spells = parse_ddragon_summoners(&spells_json, "16.22.1").expect("spells parsed");
    let flash = spells.get(&4).expect("Flash parsed");
    assert_eq!(
        flash.description,
        "Teleporta você por uma curta distância em direção ao seu cursor."
    );
    assert_eq!(flash.cooldown_secs, Some(300));
    let arena_flash = spells.get(&2202).expect("Arena flash parsed");
    assert_eq!(arena_flash.cooldown_secs, None);
}

#[test]
fn test_extract_item_helpers_handle_empty_and_truncation() {
    assert!(extract_item_stats("<mainText><stats></stats></mainText>").is_empty());
    let long_desc = format!(
        "<mainText><stats></stats><passive>Long</passive><br>{}</mainText>",
        "word ".repeat(90)
    );
    let summary = extract_item_plaintext("", &long_desc, false);
    assert!(summary.ends_with('…'));
    assert!(summary.chars().count() <= 365);
    assert!(extract_item_plaintext("Stale hint", "<mainText><stats></stats></mainText>", true).is_empty());
    assert_eq!(
        extract_item_plaintext("  Fallback  ,  hint  !  ", "<mainText><stats></stats></mainText>", false),
        "Fallback, hint!"
    );
    assert_eq!(
        sanitize_ddragon_html("  Plain   text ,  with\t&amp;   entities  .\n\n  Next :  line  ; "),
        "Plain text, with & entities.\nNext: line;"
    );
}

#[test]
fn test_extract_item_plaintext_handles_pt_br_quirks_inline_tags_and_suffixes() {
    let malignance_pt = "<mainText><stats><attention>90</attention> de Poder de Habilidade</stats><br><br><passive>Escárnio</passive><br>Recebe 20 de Aceleração de Habilidade da Ultimate.<br><br><passive>Névoa Odiosa</passive><br>Causar dano com sua Ultimate queima o chão.</mainText>";
    let parsed_pt = extract_item_plaintext(
        "Faça uma Parceria com um aliado para proteger um ao outro",
        malignance_pt,
        true,
    );
    assert!(!parsed_pt.contains("Parceria"));
    assert_eq!(
        parsed_pt,
        "Escárnio: Recebe 20 de Aceleração de Habilidade da Ultimate.\nNévoa Odiosa: Causar dano com sua Ultimate queima o chão."
    );

    let runic_compass_pt = "<mainText><stats><attention>60</attention> de Vida</stats><br><br><passive>Partilha de Riquezas</passive> (0s, máx. de 0 cargas)<br>Ganhe ouro.<active>Ativo</active> (3 cargas)<br>Posiciona uma Sentinela.</mainText>";
    assert_eq!(
        extract_item_plaintext("", runic_compass_pt, true),
        "Partilha de Riquezas: Ganhe ouro.\nAtivo (3 cargas): Posiciona uma Sentinela."
    );

    let bounty_pt = "<mainText><stats></stats><passive>Aprimoramento</passive><br>Evolui em <rarityLegendary>Solstício</rarityLegendary>.<active>Ativo</active> (4 cargas)<br>Posiciona uma Sentinela.</mainText>";
    assert_eq!(
        extract_item_plaintext("", bounty_pt, false),
        "Aprimoramento: Evolui em Solstício.\nAtivo (4 cargas): Posiciona uma Sentinela."
    );

    // Inline `<passive>Hypershot</passive>` in prose must NOT get a colon or line break.
    let horizon = "<mainText><stats><attention>75</attention> Ability Power</stats><br><br><passive>Hypershot</passive><br>Dealing damage Reveals champions.<br><br><passive>Focus</passive><br>When <passive>Hypershot</passive> is triggered, Reveal nearby champions.</mainText>";
    assert_eq!(
        extract_item_plaintext("Immobilizing a champion causes lightning to strike them", horizon, true),
        "Hypershot: Dealing damage Reveals champions.\nFocus: When Hypershot is triggered, Reveal nearby champions."
    );

    let heartsteel_and_cloak = "<mainText><stats></stats><passive>Colossal Consumption</passive> (0s) per target<br>Deals 70 plus 6% max Health.<br><br><passive>Spark</passive> (5s) Cooldown<br>Burns enemies.</mainText>";
    assert_eq!(
        extract_item_plaintext("Restores Health on kill", heartsteel_and_cloak, false),
        "Colossal Consumption per target: Deals 70 plus 6% max Health.\nSpark (5s) Cooldown: Burns enemies."
    );

    // Preserves `50 %` -> `50%` while removing bare `%` and `<jadeRules>`, keeping `180s` label cooldown.
    let jade_and_pct = "<mainText><stats></stats><jadeUnique>Active</jadeUnique> 180s<br>Grants 50 % Move Speed and % Attack Speed.<jadeRules>(50% healing reduction.)</jadeRules></mainText>";
    assert_eq!(
        extract_item_plaintext("", jade_and_pct, false),
        "Active 180s: Grants 50% Move Speed and Attack Speed."
    );

    // Empty `<stats></stats>` with `<passive>` body (Arena Prismatic style) must still render body.
    let prismatic = "<mainText><stats></stats><br><br><passive>Supremacy</passive><br>Increases stats by 3% per round.</mainText>";
    assert_eq!(
        extract_item_plaintext("", prismatic, false),
        "Supremacy: Increases stats by 3% per round."
    );
}
