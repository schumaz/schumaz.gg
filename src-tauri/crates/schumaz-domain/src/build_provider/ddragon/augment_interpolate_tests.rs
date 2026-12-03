use super::augment_interpolate::interpolate_arena_desc_for_locale;
use super::augments::{
    parse_cdragon_cherry_augments, supplement_arena_augment_descriptions_for_locale,
};
use crate::models::AppLocale;
use serde_json::json;

#[test]
fn test_interpolator_uses_rank_1_and_max_level_progression_skipping_index_0() {
    let arena_json = json!({
        "augments": [
            {
                "id": 30,
                "name": "Eureca",
                "desc": "Recebe <scaleAbilityHaste>Aceleração de Habilidade</scaleAbilityHaste> equivalente a <scaleAP>@APToHasteConversion*100@% do Poder de Habilidade</scaleAP>.",
                "dataValues": {
                    "APToHasteConversion": [0.2, 0.2, 0.3, 0.45, 0.45],
                    "MaxLevel": [3, 3, 3, 3, 3]
                }
            },
            {
                "id": 44,
                "name": "Geladinho",
                "desc": "Seus efeitos de Lentidão reduzem a Velocidade de Movimento em mais @ExtraSlowAmount@.",
                "dataValues": {
                    "ExtraSlowAmount": [0.0, 75.0, 150.0, 225.0],
                    "MaxLevel": [2, 2, 2, 2]
                }
            },
            {
                "id": 19,
                "name": "Veloz",
                "desc": "Suas habilidades de avanço recebem @Haste@ de Aceleração de Habilidade.",
                "dataValues": {
                    "Haste": [75.0, 200.0, 325.0],
                    "MaxLevel": [1, 1, 1]
                }
            },
            {
                "id": 97,
                "name": "Pensamentos Mágicos",
                "desc": "Recebe @AP@ de Poder de Habilidade.",
                "dataValues": {
                    "AP": [60.0, 60.0, 120.0, 180.0],
                    "MaxLevel": [3, 3, 3, 3]
                }
            },
            {
                "id": 347,
                "name": "Putrificador Quimtec",
                "desc": "Aplica @GrievousAmount*100@% por @GrievousDuration@s.",
                "dataValues": {
                    "GrievousAmount": [0.4, 0.4, 0.4, 0.4],
                    "GrievousDuration": [3.0, 3.0, 3.0, 3.0],
                    "MaxLevel": [3, 3, 3, 3]
                }
            }
        ]
    });

    let mut map = parse_cdragon_cherry_augments(&json!([]));
    supplement_arena_augment_descriptions_for_locale(&mut map, &arena_json, AppLocale::PtBr);

    assert_eq!(
        map[&30].desc,
        "Recebe Aceleração de Habilidade equivalente a 20/30/45% do Poder de Habilidade."
    );
    assert_eq!(
        map[&44].desc,
        "Seus efeitos de Lentidão reduzem a Velocidade de Movimento em mais 75/150."
    );
    assert_eq!(
        map[&19].desc,
        "Suas habilidades de avanço recebem 200 de Aceleração de Habilidade."
    );
    assert_eq!(map[&97].desc, "Recebe 60/120/180 de Poder de Habilidade.");
    assert_eq!(map[&347].desc, "Aplica 40% por 3s.");
}

#[test]
fn test_interpolator_resolves_spell_prefixed_tokens_and_two_decimal_precision() {
    let homeguard = json!({
        "DisableCooldown": [6.0, 6.0, 6.0],
        "MaxLevel": [1, 1, 1],
        "MovementSpeed": [1.0, 1.0, 1.0]
    });
    let hg_desc = interpolate_arena_desc_for_locale(
        "Recebe @spell.Augment_Homeguard:MovementSpeed*100@% de Velocidade de Movimento. Desativa por @spell.Augment_Homeguard:DisableCooldown@s.",
        homeguard.as_object(),
        None,
        AppLocale::PtBr,
    );
    assert_eq!(
        hg_desc,
        "Recebe 100% de Velocidade de Movimento. Desativa por 6s."
    );

    let shadow_runner = json!({
        "BuffDuration": [2.0, 2.0, 3.0],
        "MSAmount": [200.0, 200.0, 400.0],
        "MaxLevel": [2, 2, 2]
    });
    let sr_desc = interpolate_arena_desc_for_locale(
        "Recebe @spell.Augment_ShadowRunner:MSAmount@ por @spell.Augment_ShadowRunner:BuffDuration@s.",
        shadow_runner.as_object(),
        None,
        AppLocale::PtBr,
    );
    assert_eq!(sr_desc, "Recebe 200/400 por 2/3s.");

    let mystic = json!({
        "CooldownRefund": [1.25, 1.25],
        "Secondary": [0.75, 0.75],
        "OneDecimal": [1.2, 1.2]
    });
    let mp_desc = interpolate_arena_desc_for_locale(
        "Reduz em @CooldownRefund@s, @Secondary@s e @OneDecimal@s.",
        mystic.as_object(),
        None,
        AppLocale::PtBr,
    );
    assert_eq!(mp_desc, "Reduz em 1.25s, 0.75s e 1.2s.");
}

#[test]
fn test_interpolator_resolves_game_calculation_base_values_and_level_ranges() {
    let arena_json = json!({
        "augments": [
            {
                "id": 48,
                "name": "Manopla Adornada",
                "desc": "Recebe @CritGranted@ de Chance de Acerto Crítico.",
                "dataValues": { "CritChance": [0.25, 0.25], "MaxLevel": [3, 3] },
                "calculations": {
                    "CritGranted": {
                        "__type": "GameCalculation",
                        "mDisplayAsPercent": true,
                        "mFormulaParts": [
                            { "__type": "NamedDataValueCalculationPart", "mDataValue": "CritChance" }
                        ]
                    }
                }
            },
            {
                "id": 118,
                "name": "Cura Crítica",
                "desc": "Curas podem causar mais @CriticalHealCalc@ como Acerto Crítico.",
                "dataValues": { "CritHeal": [0.35, 0.35, 0.55], "MaxLevel": [2, 2, 2] },
                "calculations": {
                    "CriticalHealCalc": {
                        "__type": "GameCalculation",
                        "mDisplayAsPercent": true,
                        "mFormulaParts": [
                            { "__type": "NamedDataValueCalculationPart", "mDataValue": "CritHeal" }
                        ]
                    }
                }
            },
            {
                "id": 369,
                "name": "Sede de Poder",
                "desc": "Sacrifício total aumentará para -@MaxHealthReduction@% de Vida máxima.",
                "dataValues": { "HealthReductionPercent": [10.0, 10.0] },
                "calculations": {
                    "MaxHealthReduction": {
                        "__type": "GameCalculation",
                        "mFormulaParts": [{
                            "__type": "SumOfSubPartsCalculationPart",
                            "mSubparts": [
                                { "__type": "NamedDataValueCalculationPart", "mDataValue": "HealthReductionPercent" }
                            ]
                        }]
                    }
                }
            },
            {
                "id": 322,
                "name": "Poder Aprimorado",
                "desc": "Aumenta o dano em @DamageAmp@%.",
                "dataValues": { "BaseDamageAmp": [0.2, 0.2, 0.4, 0.6], "MaxLevel": [3, 3, 3, 3] },
                "calculations": {
                    "DamageAmp": {
                        "__type": "GameCalculation",
                        "mDisplayAsPercent": true,
                        "mFormulaParts": [
                            { "__type": "NamedDataValueCalculationPart", "mDataValue": "BaseDamageAmp" }
                        ]
                    }
                }
            },
            {
                "id": 18,
                "name": "Coragem do Colosso",
                "desc": "Recebe @TotalShield@ de Escudo.",
                "dataValues": { "HealthScalar": [0.03, 0.03] },
                "calculations": {
                    "TotalShield": {
                        "__type": "GameCalculation",
                        "mFormulaParts": [
                            { "__type": "ByCharLevelInterpolationCalculationPart", "mStartValue": 100.0, "mEndValue": 300.0 }
                        ]
                    }
                }
            }
        ]
    });

    let mut map = parse_cdragon_cherry_augments(&json!([]));
    supplement_arena_augment_descriptions_for_locale(&mut map, &arena_json, AppLocale::PtBr);

    assert_eq!(map[&48].desc, "Recebe 25% de Chance de Acerto Crítico.");
    assert_eq!(
        map[&118].desc,
        "Curas podem causar mais 35/55% como Acerto Crítico."
    );
    assert_eq!(
        map[&369].desc,
        "Sacrifício total aumentará para -10% de Vida máxima."
    );
    assert_eq!(map[&322].desc, "Aumenta o dano em 20/40/60%.");
    assert_eq!(map[&18].desc, "Recebe 100–300 de Escudo.");
}
