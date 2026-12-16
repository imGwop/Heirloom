//! Tests of the search, driven the way the app drives it. Pools are small enough that every candidate can be
//! worked out here, one by one, and compared with what the engine returns.

use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use crate::calc::{self, BaseStats, HeroConstants, PieceStats, SetCounts};
use crate::model::{BaseEntry, DamageMultipliers, GearSet, Hero, StatsBlock, SET_COUNT};
use crate::ops::Engine;

const SLOTS: [&str; 6] = ["Weapon", "Helmet", "Armor", "Necklace", "Ring", "Boots"];

/// Row column, minimum field, maximum field.
const LIMITS: [(&str, &str, &str); 27] = [
    ("atk", "inputAtkMinLimit", "inputAtkMaxLimit"),
    ("hp", "inputHpMinLimit", "inputHpMaxLimit"),
    ("def", "inputDefMinLimit", "inputDefMaxLimit"),
    ("spd", "inputSpdMinLimit", "inputSpdMaxLimit"),
    ("cr", "inputCrMinLimit", "inputCrMaxLimit"),
    ("cd", "inputCdMinLimit", "inputCdMaxLimit"),
    ("eff", "inputEffMinLimit", "inputEffMaxLimit"),
    ("res", "inputResMinLimit", "inputResMaxLimit"),
    ("cp", "inputMinCpLimit", "inputMaxCpLimit"),
    ("hpps", "inputMinHppsLimit", "inputMaxHppsLimit"),
    ("ehp", "inputMinEhpLimit", "inputMaxEhpLimit"),
    ("ehpps", "inputMinEhppsLimit", "inputMaxEhppsLimit"),
    ("dmg", "inputMinDmgLimit", "inputMaxDmgLimit"),
    ("dmgps", "inputMinDmgpsLimit", "inputMaxDmgpsLimit"),
    ("mcdmg", "inputMinMcdmgLimit", "inputMaxMcdmgLimit"),
    ("mcdmgps", "inputMinMcdmgpsLimit", "inputMaxMcdmgpsLimit"),
    ("dmgh", "inputMinDmgHLimit", "inputMaxDmgHLimit"),
    ("dmgd", "inputMinDmgDLimit", "inputMaxDmgDLimit"),
    ("s1", "inputMinS1Limit", "inputMaxS1Limit"),
    ("s2", "inputMinS2Limit", "inputMaxS2Limit"),
    ("s3", "inputMinS3Limit", "inputMaxS3Limit"),
    ("score", "inputMinScoreLimit", "inputMaxScoreLimit"),
    ("bs", "inputMinBSLimit", "inputMaxBSLimit"),
    ("priority", "inputMinPriorityLimit", "inputMaxPriorityLimit"),
    ("upgrades", "inputMinUpgradesLimit", "inputMaxUpgradesLimit"),
    ("conversions", "inputMinConversionsLimit", "inputMaxConversionsLimit"),
    ("eq", "inputMinEquippedLimit", "inputMaxEquippedLimit"),
];

fn run(engine: &Engine, op: &str, body: Value) -> Value {
    engine
        .run(op, body)
        .unwrap_or_else(|error| panic!("{op} failed: {error}"))
}

fn game_data() -> Value {
    json!({ "baseStatsByName": {
        "Ras": {
            "lv50FiveStarFullyAwakened": { "atk": 800, "hp": 4000, "def": 500, "spd": 100, "cr": 15, "cd": 150 },
            "lv60SixStarFullyAwakened": { "atk": 1000, "hp": 5000, "def": 600, "spd": 100, "cr": 15, "cd": 150, "dac": 5 }
        },
        "Mercedes": {
            "lv60SixStarFullyAwakened": { "atk": 1187, "hp": 4491, "def": 627, "spd": 104, "cr": 15, "cd": 150, "eff": 18,
                "bonusStats": { "bonusMaxAtkPercent": 10, "overrideAdditionalSpd": 3, "overrideHp": 5016 } }
        }
    } })
}

fn engine_with_threads(threads: usize) -> Engine {
    let engine = Engine::with_search_threads(threads);
    run(&engine, "/heroes/setBaseStats", game_data());
    run(
        &engine,
        "/heroes/setHeroes",
        json!({ "heroes": [
        { "id": "ras", "name": "Ras", "stars": 6 },
        { "id": "mer", "name": "Mercedes", "stars": 6 }
    ] }),
    );
    engine
}

fn engine() -> Engine {
    engine_with_threads(4)
}

fn ras() -> Value {
    json!({ "id": "ras", "name": "Ras", "stars": 6 })
}

/// Mercedes with every kind of bonus typed in.
fn mercedes() -> Value {
    json!({
        "id": "mer", "name": "Mercedes", "stars": 6,
        "bonusAtk": 120, "bonusDef": 30, "bonusHp": 400, "bonusAtkPercent": 10.5, "bonusDefPercent": 4, "bonusHpPercent": 7.5,
        "bonusSpeed": 6, "bonusCr": 8.4, "bonusCd": 12.5, "bonusEff": 10, "bonusRes": 5.5,
        "aeiAtk": 210.5, "aeiDef": 12, "aeiHp": 330, "aeiAtkPercent": 13, "aeiDefPercent": 2, "aeiHpPercent": 6,
        "aeiSpeed": 4, "aeiCr": 3.3, "aeiCd": 7, "aeiEff": 2, "aeiRes": 1,
        "finalAtkMultiplier": 5, "finalDefMultiplier": 2.5, "finalHpMultiplier": 1,
        "artifactAttack": 140, "artifactHealth": 600, "artifactDefense": 0
    })
}

fn multipliers() -> Value {
    json!({
        "rate": [1.0, 0.8, 1.2], "pow": [1.0, 0.95, 1.1], "targets": [1, 3, null],
        "selfHpScaling": [0, 0.12, 0], "selfAtkScaling": [0, 0, 0.3], "selfDefScaling": [0.4, 0, 0], "selfSpdScaling": [0.00075, 0, 0],
        "increasedValue": [0, 0.2, 0], "cdmgIncrease": [0, 0.15, 0], "penetration": [0.3, 0, 0.5],
        "crit": [1, 0, 1], "support": [0, 1, 0], "hitMulti": [0, 1.3, 0],
        "extraSelfHpScaling": [0, 0.05, 0], "extraSelfAtkScaling": [0.1, 0, 0], "extraSelfDefScaling": [0, 0, 0]
    })
}

/// A small repeatable source of numbers.
struct Dice(u64);

impl Dice {
    fn roll(&mut self, sides: u64) -> i64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((self.0 >> 33) % sides) as i64
    }

    fn pick<'a>(&mut self, from: &[&'a str]) -> &'a str {
        from[self.roll(from.len() as u64) as usize]
    }
}

/// A made-up item. `sets` is what its set is drawn from.
fn item(dice: &mut Dice, slot: usize, number: usize, sets: &[&str]) -> Value {
    let mains: &[&str] = match slot {
        0 => &["Attack"],
        1 => &["Health"],
        2 => &["Defense"],
        3 => &[
            "AttackPercent",
            "CriticalHitChancePercent",
            "CriticalHitDamagePercent",
            "HealthPercent",
        ],
        4 => &["AttackPercent", "EffectivenessPercent", "DefensePercent", "Health"],
        _ => &["Speed", "AttackPercent", "HealthPercent"],
    };
    let main = dice.pick(mains);
    let main_value = match main {
        "Attack" => 525,
        "Health" => 2835,
        "Defense" => 310,
        "CriticalHitChancePercent" => 60,
        "CriticalHitDamagePercent" => 70,
        "Speed" => 45,
        _ => 65,
    };
    let substats = |dice: &mut Dice, bump: i64| {
        json!({
            "mainType": main, "mainValue": main_value,
            "Attack": dice.roll(3) * 23, "AttackPercent": dice.roll(4) * 6 + bump,
            "Health": dice.roll(3) * 157, "HealthPercent": dice.roll(3) * 7,
            "Defense": dice.roll(2) * 31, "DefensePercent": dice.roll(3) * 5,
            "CriticalHitChancePercent": dice.roll(4) * 4, "CriticalHitDamagePercent": dice.roll(4) * 6 + bump,
            "EffectivenessPercent": dice.roll(3) * 8, "EffectResistancePercent": dice.roll(3) * 7,
            "Speed": dice.roll(5) * 3
        })
    };
    let id = format!("{}{number}", &SLOTS[slot][..1].to_lowercase());
    let augmented = substats(dice, 0);
    let reforged = substats(dice, 3);
    let wearer = [Value::Null, json!("ras"), json!("someone"), json!("  ")][dice.roll(4) as usize].clone();
    json!({
        "id": id, "modId": id, "gear": SLOTS[slot], "set": dice.pick(sets),
        "augmentedStats": augmented, "reforgedStats": reforged, "equippedById": wearer,
        "upgradeable": dice.roll(2), "convertable": dice.roll(2), "priority": dice.roll(40),
        "wss": 999, "reforgedWss": 999, "rank": "Epic", "enhance": 15
    })
}

const MIXED_SETS: [&str; 8] = [
    "SpeedSet",
    "SpeedSet",
    "CriticalSet",
    "HitSet",
    "AttackSet",
    "HealthSet",
    "TorrentSet",
    "PenetrationSet",
];
const FEW_SETS: [&str; 5] = ["SpeedSet", "SpeedSet", "CriticalSet", "CriticalSet", "HitSet"];

/// `per_slot` made-up items for every slot.
fn pool(seed: u64, per_slot: usize, sets: &[&str]) -> Vec<Value> {
    let mut dice = Dice(seed);
    let mut items = Vec::new();
    // Slot by slot would do; mixing the slots makes sure the engine does its own sorting
    for number in 0..per_slot {
        for slot in (0..6).rev() {
            items.push(item(&mut dice, slot, number, sets));
        }
    }
    items
}

/// A search request for a hero over a pool, with `extra` fields on top.
fn request(hero: Value, items: &[Value], extra: Value) -> Value {
    let mut request = json!({
        "hero": hero, "items": items, "inputPredictReforges": true, "damageMultipliers": multipliers(),
        "inputSetsOne": [], "inputSetsTwo": [], "inputSetsThree": [], "setFormat": 0
    });
    for (key, value) in extra.as_object().unwrap() {
        request[key.as_str()] = value.clone();
    }
    request
}

/// Runs a search into a new execution. Returns the reply and the execution's id.
fn search(engine: &Engine, request: &Value) -> (Value, String) {
    let id = run(engine, "/optimization/prepareExecution", Value::Null)
        .as_str()
        .unwrap()
        .to_string();
    let mut request = request.clone();
    request["executionId"] = json!(id);
    (run(engine, "/optimization/optimizationRequest", request), id)
}

fn read(engine: &Engine, execution: &str, start: i64, end: i64, sort: Option<(&str, &str)>) -> Value {
    let (column, order) = sort.map_or((Value::Null, Value::Null), |(column, order)| {
        (json!(column), json!(order))
    });
    run(
        engine,
        "/optimization/getResultRows",
        json!({
            "executionId": execution, "startRow": start, "endRow": end, "sortColumn": column, "sortOrder": order,
            "optimizationRequest": {}
        }),
    )
}

fn rows(engine: &Engine, execution: &str) -> Vec<Value> {
    read(engine, execution, 0, i32::MAX as i64, None)["heroStats"]
        .as_array()
        .unwrap()
        .clone()
}

/// The items of each slot in the order the search goes through them: by set number, the sets asked for
/// first moved to the front, nothing else reordered.
fn ordered_slots(request: &Value) -> [Vec<Value>; 6] {
    let set_number = |item: &Value| GearSet::from_name(item["set"].as_str().unwrap()).unwrap().index();
    let mut items = request["items"].as_array().unwrap().clone();
    items.sort_by_key(set_number);
    let first: Vec<usize> = request["inputSetsOne"].as_array().map_or(Vec::new(), |sets| {
        sets.iter()
            .filter_map(|set| GearSet::from_name(set.as_str()?))
            .map(|set| set.index())
            .collect()
    });
    let (front, back): (Vec<Value>, Vec<Value>) = items.into_iter().partition(|item| first.contains(&set_number(item)));
    let mut slots: [Vec<Value>; 6] = Default::default();
    for item in front.into_iter().chain(back) {
        if let Some(slot) = SLOTS.iter().position(|slot| item["gear"] == *slot) {
            slots[slot].push(item);
        }
    }
    slots
}

/// The set requirement, straight from the table in the specification.
fn sets_allowed(request: &Value, counts: &SetCounts) -> bool {
    let list = |key: &str| -> Vec<usize> {
        request[key].as_array().map_or(Vec::new(), |sets| {
            sets.iter()
                .filter_map(|set| GearSet::from_name(set.as_str()?))
                .map(|set| set.index())
                .collect()
        })
    };
    let (one, two, three) = (list("inputSetsOne"), list("inputSetsTwo"), list("inputSetsThree"));
    match request["setFormat"].as_i64().unwrap_or(0) {
        0 => true,
        1 => one
            .iter()
            .any(|a| two.iter().any(|b| a != b && counts[*a] == 4 && counts[*b] == 2)),
        2 => one.iter().any(|a| counts[*a] >= 4),
        3 => one.iter().any(|a| counts[*a] >= 2),
        4 => one.iter().any(|a| {
            two.iter().any(|b| {
                if a == b {
                    counts[*a] >= 4
                } else {
                    counts[*a] >= 2 && counts[*b] >= 2
                }
            })
        }),
        5 => one.iter().any(|a| {
            two.iter().any(|b| {
                three.iter().any(|c| {
                    let mut wanted = [0; SET_COUNT];
                    for set in [a, b, c] {
                        wanted[*set] += 2;
                    }
                    wanted == *counts
                })
            })
        }),
        other => panic!("format {other}"),
    }
}

fn limits_allow(request: &Value, row: &Value) -> bool {
    LIMITS.iter().all(|(column, min, max)| {
        let value = row[*column].as_i64().unwrap();
        let mut least = request[*min].as_i64().unwrap_or(0);
        // The two columns that can be negative have no minimum unless one was asked for
        if least == 0 && matches!(*column, "bs" | "priority") {
            least = i64::MIN;
        }
        least <= value && value <= request[*max].as_i64().unwrap_or(i32::MAX as i64)
    })
}

/// What the stat calculation needs to know about the hero of a request.
fn constants(engine: &Engine, request: &Value) -> HeroConstants {
    let hero = Hero::from_json(&request["hero"]).unwrap();
    let entry = BaseEntry::from_json(&game_data()["baseStatsByName"][hero.name.as_deref().unwrap()]).unwrap();
    let base = BaseStats::resolve(&entry, hero.stars).unwrap();
    let skills = match request.get("damageMultipliers") {
        Some(multipliers) => {
            calc::skill_terms_from_multipliers(&DamageMultipliers::from_json(multipliers).unwrap()).unwrap()
        }
        None => [None; 3],
    };
    let cap = if request["inputUsePvECritDamageCap"] == true {
        calc::CRIT_DAMAGE_CAP_PVE
    } else {
        calc::CRIT_DAMAGE_CAP
    };
    HeroConstants::new(&base, &hero, skills, &engine.settings(), cap)
}

fn piece_of(item: &Value, reforged: bool, base: &BaseStats) -> PieceStats {
    let augmented = StatsBlock::from_json(&item["augmentedStats"]).unwrap();
    let reforged_block = item
        .get("reforgedStats")
        .map(|block| StatsBlock::from_json(block).unwrap());
    let scores = calc::gear_scores(&augmented, reforged_block.as_ref());
    if reforged {
        PieceStats::new(reforged_block.as_ref().unwrap(), scores.reforged, base).unwrap()
    } else {
        PieceStats::new(&augmented, scores.plain, base).unwrap()
    }
}

fn eq_flag(item: &Value, hero_id: &Value) -> i64 {
    match item["equippedById"].as_str() {
        Some(wearer) if !wearer.trim().is_empty() && item["equippedById"] != *hero_id => 1,
        _ => item["alreadyEquipped"].as_i64().unwrap_or(0),
    }
}

/// The row of six items (given in slot order), without `id` or `property`.
fn row_of(hero: &HeroConstants, request: &Value, six: [&Value; 6]) -> Value {
    let reforged = request["inputPredictReforges"] == true;
    let mut pieces = [PieceStats::default(); 6];
    let mut counts: SetCounts = [0; SET_COUNT];
    for (slot, item) in six.iter().enumerate() {
        pieces[slot] = piece_of(item, reforged, &hero.base);
        counts[GearSet::from_name(item["set"].as_str().unwrap()).unwrap().index()] += 1;
    }
    let stats = calc::evaluate(hero, &pieces, &counts);
    let sum = |key: &str| six.iter().map(|item| item[key].as_i64().unwrap_or(0)).sum::<i64>();
    let mut row = json!({
        "atk": stats.atk, "hp": stats.hp, "def": stats.def, "cr": stats.cr, "cd": stats.cd, "eff": stats.eff,
        "res": stats.res, "spd": stats.spd, "dac": 0, "cp": stats.cp, "ehp": stats.ehp, "hpps": stats.hpps,
        "ehpps": stats.ehpps, "dmg": stats.dmg, "dmgps": stats.dmgps, "mcdmg": stats.mcdmg, "mcdmgps": stats.mcdmgps,
        "dmgh": stats.dmgh, "dmgd": stats.dmgd, "s1": stats.s1, "s2": stats.s2, "s3": stats.s3,
        "upgrades": sum("upgradeable"), "conversions": sum("convertable"),
        "eq": six.iter().map(|item| eq_flag(item, &request["hero"]["id"])).sum::<i64>(),
        "score": stats.score, "bs": stats.bs, "priority": sum("priority"),
        "sets": counts.to_vec(),
        "items": six.iter().map(|item| item["id"].clone()).collect::<Vec<_>>(),
        "modIds": six.iter().map(|item| item["modId"].clone()).collect::<Vec<_>>(),
        "mods": six.iter().map(|item| item.get("mod").cloned().unwrap_or(Value::Null)).collect::<Vec<_>>(),
    });
    if let Some(bonus) = hero.base.bonus {
        row["bonusStats"] = bonus.to_json();
    }
    row
}

/// Every candidate of a request, one by one and in candidate order, keeping those that pass.
fn brute_force(engine: &Engine, request: &Value) -> Vec<Value> {
    let hero = constants(engine, request);
    let slots = ordered_slots(request);
    let mut passing = Vec::new();
    for w in &slots[0] {
        for h in &slots[1] {
            for a in &slots[2] {
                for n in &slots[3] {
                    for r in &slots[4] {
                        for b in &slots[5] {
                            let row = row_of(&hero, request, [w, h, a, n, r, b]);
                            let counts: Vec<i32> = row["sets"]
                                .as_array()
                                .unwrap()
                                .iter()
                                .map(|count| count.as_i64().unwrap() as i32)
                                .collect();
                            if limits_allow(request, &row) && sets_allowed(request, &counts.try_into().unwrap()) {
                                passing.push(row);
                            }
                        }
                    }
                }
            }
        }
    }
    passing
}

/// Gives rows the `id` and `property` the engine gives them when first read in search order.
fn numbered(mut rows: Vec<Value>) -> Vec<Value> {
    for (position, row) in rows.iter_mut().enumerate() {
        row["id"] = json!(position.to_string());
        row["property"] = json!("none");
    }
    rows
}

fn total(request: &Value) -> i64 {
    ordered_slots(request).iter().map(|slot| slot.len() as i64).product()
}

/// Searches, and checks the reply and every row against the one-by-one calculation.
fn check(engine: &Engine, request: &Value) -> Vec<Value> {
    let expected = numbered(brute_force(engine, request));
    let (reply, execution) = search(engine, request);
    assert_eq!(reply, json!({ "searched": total(request), "results": expected.len() }));
    let found = rows(engine, &execution);
    assert_eq!(found.len(), expected.len());
    for (found, expected) in found.iter().zip(&expected) {
        assert_eq!(found, expected);
    }
    run(engine, "/optimization/deleteExecution", json!({ "id": execution }));
    found
}

#[test]
fn every_candidate_and_every_number_matches_the_one_by_one_calculation() {
    let engine = engine();
    let items = pool(1, 3, &MIXED_SETS);
    // Default limits: everything passes except builds with a negative column
    let found = check(&engine, &request(ras(), &items, json!({})));
    assert!(found.len() > 600, "{}", found.len());
    assert!(found
        .iter()
        .any(|row| row["s1"].as_i64().unwrap() > 0 && row["s2"].as_i64().unwrap() > 0));
    assert!(found.iter().all(|row| row["s3"] == 0));
    assert!(found[0].get("bonusStats").is_none());

    // A hero with game-data overrides, typed-in bonuses and an artifact; current stats instead of reforged
    let found = check(
        &engine,
        &request(
            mercedes(),
            &items,
            json!({ "inputPredictReforges": false, "inputUsePvECritDamageCap": true }),
        ),
    );
    assert_eq!(found[0]["bonusStats"]["bonusMaxAtkPercent"], 10);
    assert_eq!(found[0]["bonusStats"]["overrideHp"], 5016);
    assert_eq!(found[0]["bonusStats"]["overrideDef"], 0);
    check(&engine, &request(mercedes(), &items, json!({})));

    // Without damage multipliers and without skills, nothing is rated
    let mut bare = request(ras(), &items, json!({}));
    bare.as_object_mut().unwrap().remove("damageMultipliers");
    let found = check(&engine, &bare);
    assert!(found
        .iter()
        .all(|row| row["s1"] == 0 && row["s2"] == 0 && row["s3"] == 0));
}

#[test]
fn the_engines_own_settings_shape_the_ratings() {
    let engine = engine();
    run(
        &engine,
        "/system/setSettings",
        json!({ "settingRageSet": false, "settingPenSet": false, "settingFervorSet": true, "settingPenDefense": 900 }),
    );
    check(
        &engine,
        &request(
            ras(),
            &pool(2, 3, &["RageSet", "PenetrationSet", "FervorSet", "PenetrationSet"]),
            json!({}),
        ),
    );
}

#[test]
fn each_set_format_allows_what_the_table_says() {
    let engine = engine();
    let items = pool(3, 4, &FEW_SETS);
    let cases = [
        json!({ "setFormat": 0 }),
        json!({ "setFormat": 1, "inputSetsOne": ["SpeedSet"], "inputSetsTwo": ["CriticalSet", "HitSet"] }),
        json!({ "setFormat": 2, "inputSetsOne": ["SpeedSet"] }),
        json!({ "setFormat": 3, "inputSetsOne": ["HitSet", "CriticalSet"] }),
        json!({ "setFormat": 3, "inputSetsOne": ["HitSet"] }),
        json!({ "setFormat": 4, "inputSetsOne": ["CriticalSet"], "inputSetsTwo": ["HitSet", "CriticalSet"] }),
        json!({ "setFormat": 5, "inputSetsOne": ["CriticalSet"], "inputSetsTwo": ["HitSet", "CriticalSet"], "inputSetsThree": ["CriticalSet", "HitSet"] }),
    ];
    let mut sizes = Vec::new();
    for case in cases {
        sizes.push(check(&engine, &request(ras(), &items, case)).len());
    }
    // Every format let something through and kept something out
    assert!(sizes[1..].iter().all(|size| *size > 0 && *size < sizes[0]), "{sizes:?}");

    // A list the format needs but does not have: nothing is allowed, and that is not an error
    let (reply, _) = search(
        &engine,
        &request(ras(), &items, json!({ "setFormat": 1, "inputSetsOne": ["SpeedSet"] })),
    );
    assert_eq!(reply, json!({ "searched": 4096, "results": 0 }));
    let (reply, _) = search(
        &engine,
        &request(ras(), &items, json!({ "setFormat": 3, "inputSetsOne": null })),
    );
    assert_eq!(reply, json!({ "searched": 4096, "results": 0 }));
    // Shapes that cannot fill the slots, and formats that do not exist, are refused
    for bad in [
        json!({ "setFormat": 6 }),
        json!({ "setFormat": 2, "inputSetsOne": ["HitSet"] }),
    ] {
        let id = run(&engine, "/optimization/prepareExecution", Value::Null);
        let mut request = request(ras(), &items, bad);
        request["executionId"] = id;
        assert!(engine.run("/optimization/optimizationRequest", request).is_err());
    }
}

#[test]
fn every_limit_includes_its_own_value() {
    let engine = engine();
    let items = pool(4, 3, &MIXED_SETS);
    let everything = brute_force(&engine, &request(ras(), &items, json!({})));
    for (column, min, max) in LIMITS {
        // A value some builds have and others exceed or fall short of
        let mut values: Vec<i64> = everything.iter().map(|row| row[column].as_i64().unwrap()).collect();
        values.sort_unstable();
        let middle = values[values.len() / 2];
        let at_least = values.iter().filter(|value| **value >= middle).count();
        let at_most = values.iter().filter(|value| **value <= middle).count();
        let exactly = values.iter().filter(|value| **value == middle).count();
        assert!(exactly > 0);

        let kept = |limits: Value| check(&engine, &request(ras(), &items, limits)).len();
        assert_eq!(kept(json!({ min: middle })), at_least, "{column} from {middle}");
        assert_eq!(
            kept(json!({ min: middle + 1 })),
            at_least - exactly,
            "{column} above {middle}"
        );
        assert_eq!(kept(json!({ max: middle })), at_most, "{column} up to {middle}");
        assert_eq!(
            kept(json!({ max: middle - 1 })),
            at_most - exactly,
            "{column} below {middle}"
        );
        assert_eq!(
            kept(json!({ min: middle, max: middle })),
            exactly,
            "{column} at {middle}"
        );
    }
}

#[test]
fn limits_work_together_with_sets_and_with_skipping() {
    let engine = engine();
    let items = pool(5, 4, &FEW_SETS);
    let found = check(
        &engine,
        &request(
            mercedes(),
            &items,
            json!({
                "inputSpdMinLimit": 150, "inputCrMinLimit": 45, "inputAtkMaxLimit": 6000, "inputHpMinLimit": 9000,
                "inputMaxEquippedLimit": 3, "inputMinUpgradesLimit": 1, "inputMinCpLimit": 50000,
                "setFormat": 4, "inputSetsOne": ["CriticalSet", "HitSet"], "inputSetsTwo": ["CriticalSet"]
            }),
        ),
    );
    assert!(!found.is_empty() && found.len() < 1000, "{}", found.len());
    // Limits no build can meet
    let (reply, _) = search(&engine, &request(ras(), &items, json!({ "inputSpdMinLimit": 400 })));
    assert_eq!(reply, json!({ "searched": 4096, "results": 0 }));
    let (reply, _) = search(&engine, &request(ras(), &items, json!({ "inputHpMaxLimit": 100 })));
    assert_eq!(reply, json!({ "searched": 4096, "results": 0 }));
}

#[test]
fn a_negative_priority_or_bonus_score_passes_an_unset_minimum() {
    let engine = engine();
    let mut items = pool(6, 2, &MIXED_SETS);
    items[0]["priority"] = json!(-500);
    let found = check(&engine, &request(ras(), &items, json!({})));
    assert_eq!(found.len(), 64);
    assert!(found.iter().any(|row| row["priority"].as_i64().unwrap() < 0));
    // A minimum that was really asked for still holds
    let found = check(&engine, &request(ras(), &items, json!({ "inputMinPriorityLimit": 1 })));
    assert!(!found.is_empty() && found.len() < 64);
    assert!(found.iter().all(|row| row["priority"].as_i64().unwrap() >= 1));
}

#[test]
fn the_pool_is_taken_as_sent() {
    let engine = engine();
    let mut items = pool(7, 2, &MIXED_SETS);
    // No slot: left out. Locked, low level, a mod: all still searched, and the mod travels with the row.
    items
        .push(json!({ "id": "stray", "modId": "stray", "set": "SpeedSet", "augmentedStats": { "mainType": "Speed" } }));
    items[3]["locked"] = json!(true);
    items[3]["enhance"] = json!(0);
    items[5]["modId"] = json!("copy-of-5");
    items[5]["mod"] =
        json!({ "originalType": "Health", "type": "Speed", "originalValue": 157, "value": 4, "index": 2 });
    items[5]["alreadyEquipped"] = json!(1);
    items[5]["equippedById"] = Value::Null;
    let found = check(&engine, &request(ras(), &items, json!({})));
    let modded = found
        .iter()
        .find(|row| row["modIds"].as_array().unwrap().contains(&json!("copy-of-5")))
        .unwrap();
    let slot = modded["modIds"]
        .as_array()
        .unwrap()
        .iter()
        .position(|id| id == "copy-of-5")
        .unwrap();
    assert_eq!(
        modded["mods"][slot],
        json!({ "originalType": "Health", "type": "Speed", "originalValue": 157, "value": 4, "index": 2 })
    );

    // An empty slot, or no items at all, is a search of nothing
    let weaponless: Vec<Value> = items.iter().filter(|item| item["gear"] != "Weapon").cloned().collect();
    let (reply, execution) = search(&engine, &request(ras(), &weaponless, json!({})));
    assert_eq!(reply, json!({ "searched": 0, "results": 0 }));
    assert_eq!(
        read(&engine, &execution, 0, 10, None),
        json!({ "heroStats": [], "maximum": 0 })
    );
    let (reply, _) = search(&engine, &request(ras(), &[], json!({})));
    assert_eq!(reply, json!({ "searched": 0, "results": 0 }));
}

/// The order "keep the best N" ranks by: the column, then the text of the six mod ids.
fn best_first(rows: &mut [Value], column: &str, ascending: bool) {
    let tie_key = |row: &Value| {
        let ids: Vec<&str> = row["modIds"]
            .as_array()
            .unwrap()
            .iter()
            .map(|id| id.as_str().unwrap())
            .collect();
        format!("[{}]", ids.join(", "))
    };
    rows.sort_by(|a, b| {
        let (left, right) = (a[column].as_i64().unwrap(), b[column].as_i64().unwrap());
        let by_value = if ascending { left.cmp(&right) } else { right.cmp(&left) };
        by_value.then_with(|| tie_key(a).cmp(&tie_key(b)))
    });
}

fn check_best(engine: &Engine, items: &[Value], count: usize, column: &str, order: Option<&str>) {
    let request = request(
        ras(),
        items,
        json!({
            "inputBestN": count, "inputBestNColumn": column, "inputBestNOrder": order, "inputSpdMinLimit": 110
        }),
    );
    let mut expected = brute_force(engine, &request);
    let passing = expected.len();
    best_first(&mut expected, column, order == Some("asc"));
    expected.truncate(count);
    let expected = numbered(expected);
    let (reply, execution) = search(engine, &request);
    assert_eq!(reply, json!({ "searched": total(&request), "results": passing }));
    assert_eq!(rows(engine, &execution), expected, "best {count} by {column} {order:?}");
}

#[test]
fn keeping_the_best_breaks_ties_by_mod_ids() {
    let engine = engine();
    let mut items = pool(8, 3, &MIXED_SETS);
    // Columns with few distinct values, so most of the ranking is tie-breaking
    for (column, order) in [
        ("eq", None),
        ("eq", Some("asc")),
        ("upgrades", Some("desc")),
        ("spd", Some("asc")),
        ("cp", None),
        ("dac", None),
    ] {
        for count in [1, 7, 50, 100_000] {
            check_best(&engine, &items, count, column, order);
        }
    }
    // An order that is not "asc" means larger is better
    check_best(&engine, &items, 20, "spd", Some("sideways"));

    // The text of the six ids is what is compared, separators included: "n!, " sorts before "n, " though
    // "n" sorts before "n!". Two items sharing a mod id fall back on candidate order.
    items[2]["modId"] = json!("n!");
    items[8]["modId"] = json!("n");
    items[3]["modId"] = json!("a-same");
    items[9]["modId"] = json!("a-same");
    for count in [3, 40, 400] {
        check_best(&engine, &items, count, "eq", None);
        check_best(&engine, &items, count, "upgrades", Some("asc"));
    }
    // A mod id that, with its separator, begins another one
    items[1]["modId"] = json!("r, x");
    items[7]["modId"] = json!("r");
    for count in [3, 40, 400] {
        check_best(&engine, &items, count, "eq", None);
        check_best(&engine, &items, count, "upgrades", Some("asc"));
    }

    // Without a count or a known column, everything is kept in candidate order
    for extra in [
        json!({ "inputBestN": 0, "inputBestNColumn": "spd" }),
        json!({ "inputBestN": 5, "inputBestNColumn": "speed" }),
        json!({ "inputBestNColumn": "spd" }),
    ] {
        check(&engine, &request(ras(), &items, extra));
    }
}

fn set_cap(engine: &Engine, cap: i64) {
    run(
        engine,
        "/system/setSettings",
        json!({ "settingRageSet": true, "settingPenSet": true, "settingFervorSet": true, "settingMaxResults": cap }),
    );
}

#[test]
fn the_cap_keeps_the_first_passing_builds_in_candidate_order() {
    let engine = engine();
    set_cap(&engine, 10_000);
    let items = pool(9, 5, &MIXED_SETS);
    let request = request(ras(), &items, json!({ "inputSpdMinLimit": 105 }));
    let mut expected = brute_force(&engine, &request);
    assert!(expected.len() > 11_000, "{}", expected.len());
    expected.truncate(10_000);
    let expected = numbered(expected);
    let (reply, execution) = search(&engine, &request);
    assert_eq!(reply["results"], 10_001);
    assert!(reply["searched"].as_i64().unwrap() <= 15_625);
    let page = read(&engine, &execution, 0, i32::MAX as i64, None);
    assert_eq!(page["maximum"], 10_000);
    assert_eq!(page["heroStats"].as_array().unwrap(), &expected);

    // Keeping the best N never stops early, and N cannot exceed the cap
    let mut ranked = request.clone();
    ranked["inputBestN"] = json!(20_000);
    ranked["inputBestNColumn"] = json!("cp");
    let passing = brute_force(&engine, &ranked).len();
    let (reply, execution) = search(&engine, &ranked);
    assert_eq!(reply, json!({ "searched": 15_625, "results": passing }));
    assert_eq!(read(&engine, &execution, 0, 1, None)["maximum"], 10_000);

    // Under the cap, the count is exact
    let few = request_with(&request, json!({ "inputSpdMinLimit": 200 }));
    check(&engine, &few);
}

fn request_with(request: &Value, extra: Value) -> Value {
    let mut request = request.clone();
    for (key, value) in extra.as_object().unwrap() {
        request[key.as_str()] = value.clone();
    }
    request
}

/// More than five million rows pass; only five million can be read. Slow without optimization.
#[test]
#[ignore]
fn no_more_than_five_million_rows_can_be_read() {
    let engine = engine_with_threads(8);
    set_cap(&engine, 6_000_000);
    let items = pool(10, 14, &MIXED_SETS);
    let (reply, execution) = search(&engine, &request(ras(), &items, json!({})));
    assert_eq!(reply["results"], 6_000_001);
    let page = read(&engine, &execution, 4_999_999, 5_000_010, None);
    assert_eq!(page["maximum"], 5_000_000);
    assert_eq!(page["heroStats"].as_array().unwrap().len(), 1);
    assert_eq!(page["heroStats"][0]["id"], "4999999");
}

#[test]
fn sorting_is_stable_and_stays() {
    let engine = engine();
    let items = pool(11, 3, &MIXED_SETS);
    let request = request(ras(), &items, json!({}));
    let (_, execution) = search(&engine, &request);
    let mut expected = numbered(brute_force(&engine, &request));
    let count = expected.len();
    let all = |sort: Option<(&str, &str)>| {
        read(&engine, &execution, 0, i32::MAX as i64, sort)["heroStats"]
            .as_array()
            .unwrap()
            .clone()
    };
    let value = |row: &Value, column: &str| row[column].as_i64().unwrap();

    // Each sort starts from the order the last one left; rows that tie keep that order, descending too
    for (column, order) in [
        ("eq", "desc"),
        ("upgrades", "asc"),
        ("spd", "desc"),
        ("cp", "asc"),
        ("eq", "asc"),
        ("dac", "desc"),
    ] {
        expected.sort_by(|a, b| {
            if order == "asc" {
                value(a, column).cmp(&value(b, column))
            } else {
                value(b, column).cmp(&value(a, column))
            }
        });
        assert_eq!(all(Some((column, order))), expected, "{column} {order}");
        // Asking again, or for nothing, changes nothing
        assert_eq!(all(Some((column, order))), expected);
        assert_eq!(all(None), expected);
    }
    // A sort needs both a known column and a known order
    for sort in [("speed", "asc"), ("spd", "up")] {
        assert_eq!(all(Some(sort)), expected);
    }
    // The pair asked for last is remembered, not the order the rows are in
    expected.sort_by(|a, b| value(a, "eq").cmp(&value(b, "eq")));
    assert_eq!(all(Some(("eq", "asc"))), expected);

    // Pages: the end is not included, and positions outside the list are trimmed
    let page = |start: i64, end: i64| read(&engine, &execution, start, end, None);
    assert_eq!(page(2, 5), json!({ "heroStats": expected[2..5], "maximum": count }));
    assert_eq!(page(-3, 2), json!({ "heroStats": expected[0..2], "maximum": count }));
    assert_eq!(
        page(count as i64 - 1, count as i64 + 50),
        json!({ "heroStats": expected[count - 1..], "maximum": count })
    );
    assert_eq!(page(5, 5), json!({ "heroStats": [], "maximum": count }));
    assert_eq!(page(9, 4), json!({ "heroStats": [], "maximum": count }));
    assert_eq!(
        page(count as i64 + 5, count as i64 + 9),
        json!({ "heroStats": [], "maximum": count })
    );

    // The remembered sort outlives a new search into the same execution
    let mut again = request.clone();
    again["executionId"] = json!(execution);
    run(&engine, "/optimization/optimizationRequest", again);
    let fresh = numbered(brute_force(&engine, &request));
    assert_eq!(all(Some(("eq", "asc"))), fresh);
}

#[test]
fn reading_needs_an_execution_and_a_request() {
    let engine = engine();
    assert_eq!(
        run(
            &engine,
            "/optimization/getResultRows",
            json!({ "startRow": 0, "endRow": 10 })
        ),
        json!({ "heroStats": [], "maximum": 0 })
    );
    assert_eq!(
        run(
            &engine,
            "/optimization/getResultRows",
            json!({ "executionId": "nowhere", "optimizationRequest": {} })
        ),
        Value::Null
    );
    let id = run(&engine, "/optimization/prepareExecution", Value::Null);
    let text = id.as_str().unwrap();
    assert_eq!(text.len(), 36);
    assert!(text.chars().enumerate().all(|(place, letter)| match place {
        8 | 13 | 18 | 23 => letter == '-',
        _ => letter.is_ascii_hexdigit() && !letter.is_ascii_uppercase(),
    }));
    assert_ne!(run(&engine, "/optimization/prepareExecution", Value::Null), id);
    // Prepared but never searched: nothing to read
    assert_eq!(
        read(&engine, text, 0, 10, Some(("spd", "desc"))),
        json!({ "heroStats": [], "maximum": 0 })
    );
    assert!(engine
        .run("/optimization/getResultRows", json!({ "executionId": id }))
        .is_err());
    assert!(engine
        .run(
            "/optimization/getResultRows",
            json!({ "executionId": id, "startRow": 1.5, "optimizationRequest": {} })
        )
        .is_err());
    assert!(engine.run("/optimization/noSuchThing", json!({})).is_err());

    run(&engine, "/optimization/deleteExecution", json!({ "id": id }));
    assert_eq!(read(&engine, text, 0, 10, None), Value::Null);
    run(&engine, "/optimization/deleteExecution", json!({ "id": id }));
    run(&engine, "/optimization/deleteExecution", json!({}));
}

#[test]
fn rows_matching_a_saved_build_are_starred() {
    let engine = engine();
    let mut items = pool(12, 2, &MIXED_SETS);
    let swap = json!({ "originalType": "Health", "type": "Speed", "originalValue": 157, "value": 4, "index": 2 });
    let mut copy = items[0].clone();
    copy["modId"] = json!("b0-with-mod");
    copy["mod"] = swap.clone();
    items.push(copy);
    let request = request(ras(), &items, json!({ "inputMinPriorityLimit": -1 }));
    let (_, execution) = search(&engine, &request);
    let found = rows(&engine, &execution);
    assert_eq!(found.len(), 96);
    assert!(found.iter().all(|row| row["property"] == "none"));

    // One saved build without mods, one with the mod on the boots, one that is not six items
    let plain = found
        .iter()
        .find(|row| row["mods"][5].is_null() && row["items"][5] == "b0")
        .unwrap();
    let modded = found
        .iter()
        .find(|row| !row["mods"][5].is_null() && row["items"][0] != plain["items"][0])
        .unwrap();
    run(
        &engine,
        "/heroes/addBuild",
        json!({ "heroId": "ras", "build": { "items": plain["items"], "mods": [null, null, null, null, null, null] } }),
    );
    run(
        &engine,
        "/heroes/addBuild",
        json!({ "heroId": "ras", "build": { "items": modded["items"], "mods": [null, null, null, null, null, swap] } }),
    );
    let starred = |hero: Value| -> Vec<Value> {
        run(
            &engine,
            "/optimization/getResultRows",
            json!({
                "executionId": execution, "startRow": 0, "endRow": 1000, "optimizationRequest": { "heroId": hero }
            }),
        )["heroStats"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|row| row["property"] == "star")
            .map(|row| row["id"].clone())
            .collect()
    };
    assert_eq!(starred(json!("ras")), vec![plain["id"].clone(), modded["id"].clone()]);
    // The same items with and without the mod are different builds
    let unmodded_twin = found
        .iter()
        .find(|row| row["items"] == modded["items"] && row["mods"][5].is_null())
        .unwrap();
    assert_ne!(unmodded_twin["id"], modded["id"]);
    // Another hero, an unknown hero, no hero: no stars, and the earlier stars are gone from the rows
    assert!(starred(json!("mer")).is_empty());
    assert!(starred(json!("stranger")).is_empty());
    assert!(starred(Value::Null).is_empty());
    assert!(rows(&engine, &execution).iter().all(|row| row["property"] == "none"));

    // A mark set by hand shows until the row is next read
    let third = found[3]["id"].as_str().unwrap().parse::<i64>().unwrap();
    run(
        &engine,
        "/optimization/editResultRows",
        json!({ "executionId": execution, "index": third, "property": "star" }),
    );
    run(
        &engine,
        "/optimization/editResultRows",
        json!({ "executionId": execution, "index": 100_000, "property": "star" }),
    );
    run(
        &engine,
        "/optimization/editResultRows",
        json!({ "executionId": "nowhere", "index": 0, "property": "star" }),
    );
    assert!(rows(&engine, &execution).iter().all(|row| row["property"] == "none"));
}

#[test]
fn a_search_is_remembered_on_the_hero() {
    let engine = engine();
    let items = pool(13, 2, &MIXED_SETS);
    let request = request(
        ras(),
        &items,
        json!({ "inputSpdMinLimit": 120, "inputCraftPiece": false, "enhanceLimit": 12 }),
    );
    let stored = |engine: &Engine| {
        run(engine, "/heroes/getAllHeroes", json!({}))["heroes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|hero| hero["id"] == "ras")
            .unwrap()
            .clone()
    };
    assert!(stored(&engine).get("optimizationRequest").is_none());

    // Even a search into no execution is remembered, and answered with nothing
    assert_eq!(
        run(&engine, "/optimization/optimizationRequest", request.clone()),
        Value::Null
    );
    assert_eq!(
        run(
            &engine,
            "/optimization/optimizationRequest",
            request_with(&request, json!({ "executionId": "nowhere" }))
        ),
        Value::Null
    );
    let hero = stored(&engine);
    let saved = &hero["optimizationRequest"];
    assert_eq!(saved["inputSpdMinLimit"], 120);
    assert_eq!(saved["inputAtkMinLimit"], 0);
    assert_eq!(saved["inputAtkMaxLimit"], i32::MAX);
    assert_eq!(saved["executionId"], "nowhere");
    for dropped in ["hero", "items", "inputCraftPiece"] {
        assert!(saved.get(dropped).is_none(), "{dropped}");
    }
    assert_eq!(hero["damageMultipliers"]["pow"], json!([1, 0.95, 1.1]));
    assert_eq!(
        run(&engine, "/optimization/getProgress", Value::Null),
        json!({ "searched": 0, "results": 0 })
    );

    // A request without multipliers takes the hero's away
    let mut bare = request.clone();
    bare.as_object_mut().unwrap().remove("damageMultipliers");
    search(&engine, &bare);
    assert!(stored(&engine).get("damageMultipliers").is_none());
}

#[test]
fn requests_that_cannot_be_searched_are_refused() {
    let engine = engine();
    let items = pool(14, 2, &MIXED_SETS);
    let good = request(ras(), &items, json!({}));
    let refused = |request: Value| {
        let id = run(&engine, "/optimization/prepareExecution", Value::Null);
        let mut request = request;
        request["executionId"] = id.clone();
        let outcome = engine.run("/optimization/optimizationRequest", request);
        if outcome.is_err() {
            // Nothing was stored
            assert_eq!(read(&engine, id.as_str().unwrap(), 0, 10, None)["maximum"], 0);
        }
        outcome.is_err()
    };
    let without = |key: &str| {
        let mut request = good.clone();
        request.as_object_mut().unwrap().remove(key);
        request
    };
    let with_item = |change: fn(&mut Map<String, Value>)| {
        let mut request = good.clone();
        change(request["items"][4].as_object_mut().unwrap());
        request
    };
    assert!(!refused(good.clone()));
    assert!(refused(without("hero")));
    assert!(refused(without("items")));
    assert!(refused(without("inputPredictReforges")));
    assert!(refused(request_with(&good, json!({ "inputPredictReforges": null }))));
    assert!(refused(request_with(
        &good,
        json!({ "hero": { "id": "ras", "name": "Nobody", "stars": 6 } })
    )));
    // Quirk: the hero has to be one the engine holds
    assert!(refused(request_with(
        &good,
        json!({ "hero": { "id": "passer-by", "name": "Ras", "stars": 6 } })
    )));
    assert!(refused(request_with(
        &good,
        json!({ "hero": { "name": "Ras", "stars": 6 } })
    )));
    assert!(refused(request_with(&good, json!({ "inputSpdMinLimit": 120.5 }))));
    assert!(refused(request_with(
        &good,
        json!({ "inputSpdMinLimit": 3_000_000_000i64 })
    )));
    assert!(refused(request_with(&good, json!({ "setFormat": -1 }))));
    assert!(refused(with_item(|item| {
        item.remove("set");
    })));
    assert!(refused(with_item(|item| {
        item.insert("set".to_string(), json!("ShinySet"));
    })));
    assert!(refused(with_item(|item| {
        item.remove("modId");
    })));
    assert!(refused(with_item(|item| {
        item.remove("reforgedStats");
    })));
    assert!(refused(with_item(|item| {
        item.remove("augmentedStats");
    })));
    assert!(refused(with_item(|item| {
        item["reforgedStats"].as_object_mut().unwrap().remove("mainType");
    })));
    assert!(engine.run("/optimization/optimizationRequest", Value::Null).is_err());

    // With current stats, reforged ones are not needed; the reforged gear score then comes from the current
    let mut current = request_with(&good, json!({ "inputPredictReforges": false }));
    for item in current["items"].as_array_mut().unwrap() {
        item.as_object_mut().unwrap().remove("reforgedStats");
    }
    check(&engine, &current);
    // The five-star record is used for a five-star hero
    let five = check(
        &engine,
        &request_with(&good, json!({ "hero": { "id": "ras", "name": "Ras", "stars": 5 } })),
    );
    let six = check(&engine, &good);
    assert!(five[0]["hp"].as_i64().unwrap() < six[0]["hp"].as_i64().unwrap());
}

#[test]
fn progress_can_be_watched_and_a_search_interrupted() {
    let engine = engine();
    assert_eq!(
        run(&engine, "/optimization/getProgress", Value::Null),
        json!({ "searched": 0, "results": 0 })
    );
    assert_eq!(
        run(&engine, "/optimization/inProgress", Value::Null),
        json!({ "inProgress": false })
    );
    // An interrupt with nothing running must not stop the search that comes next
    run(&engine, "/system/interrupt", Value::Null);
    let small = request(ras(), &pool(15, 3, &MIXED_SETS), json!({}));
    check(&engine, &small);
    assert_eq!(run(&engine, "/optimization/getProgress", Value::Null)["searched"], 729);
    assert_eq!(
        run(&engine, "/optimization/inProgress", Value::Null),
        json!({ "inProgress": false })
    );

    // Far too many candidates to finish: 40 per slot
    let big = request(ras(), &pool(16, 40, &MIXED_SETS), json!({ "inputSpdMinLimit": 150 }));
    let all = 40i64.pow(6);
    for ranked in [false, true] {
        let mut big = big.clone();
        if ranked {
            big = request_with(&big, json!({ "inputBestN": 50, "inputBestNColumn": "cp" }));
        }
        let (reply, execution) = std::thread::scope(|scope| {
            let searching = scope.spawn(|| search(&engine, &big));
            let started = Instant::now();
            // The counters still show the last search until this one is under way
            let mut seen = 0;
            while seen == 0 {
                assert!(
                    started.elapsed() < Duration::from_secs(60),
                    "the search never got going"
                );
                std::thread::sleep(Duration::from_millis(5));
                if run(&engine, "/optimization/inProgress", Value::Null) == json!({ "inProgress": true }) {
                    seen = run(&engine, "/optimization/getProgress", Value::Null)["searched"]
                        .as_i64()
                        .unwrap();
                }
            }
            assert_eq!(
                run(&engine, "/optimization/inProgress", Value::Null),
                json!({ "inProgress": true })
            );
            assert!(seen < all);
            run(&engine, "/system/interrupt", Value::Null);
            assert_eq!(
                run(&engine, "/optimization/inProgress", Value::Null),
                json!({ "inProgress": false })
            );
            let stopped = Instant::now();
            let outcome = searching.join().unwrap();
            assert!(stopped.elapsed() < Duration::from_secs(20), "the search did not stop");
            outcome
        });
        // It ends like any other search, with what it had found
        let searched = reply["searched"].as_i64().unwrap();
        let results = reply["results"].as_i64().unwrap();
        assert!(searched > 0 && searched < all, "{searched}");
        assert_eq!(run(&engine, "/optimization/getProgress", Value::Null), reply);
        assert_eq!(
            run(&engine, "/optimization/inProgress", Value::Null),
            json!({ "inProgress": false })
        );
        let page = read(&engine, &execution, 0, 200, None);
        let found = page["heroStats"].as_array().unwrap();
        if ranked {
            assert_eq!(page["maximum"].as_i64().unwrap(), results.min(50));
            assert!(found
                .windows(2)
                .all(|pair| pair[0]["cp"].as_i64() >= pair[1]["cp"].as_i64()));
        } else {
            assert_eq!(page["maximum"].as_i64().unwrap(), results);
        }
        // Every row is a real passing build
        let hero = constants(&engine, &big);
        let slots = ordered_slots(&big);
        for (position, row) in found.iter().enumerate() {
            let six: Vec<&Value> = (0..6)
                .map(|slot| {
                    slots[slot]
                        .iter()
                        .find(|item| item["modId"] == row["modIds"][slot])
                        .unwrap()
                })
                .collect();
            let mut expected = row_of(&hero, &big, six.try_into().unwrap());
            assert!(limits_allow(&big, &expected));
            expected["id"] = json!(position.to_string());
            expected["property"] = json!("none");
            assert_eq!(*row, expected);
        }
    }
    // And the next search runs to its end
    check(&engine, &small);
}

#[test]
fn the_outcome_is_the_same_on_one_thread_and_on_many() {
    let items = pool(17, 5, &FEW_SETS);
    let requests = [
        request(mercedes(), &items, json!({})),
        request(
            mercedes(),
            &items,
            json!({ "inputSpdMinLimit": 180, "inputMaxDmgLimit": 9000, "setFormat": 3, "inputSetsOne": ["CriticalSet"] }),
        ),
        request(
            mercedes(),
            &items,
            json!({ "inputBestN": 300, "inputBestNColumn": "eq", "inputBestNOrder": "asc" }),
        ),
        request(
            mercedes(),
            &items[..18],
            json!({ "inputCraftPiece": true, "inputSpdMinLimit": 190, "inputCrMinLimit": 70, "inputAtkMinLimit": 3000 }),
        ),
    ];
    let outcome = |threads: usize, cap: i64| -> Vec<(Value, Value)> {
        let engine = engine_with_threads(threads);
        set_cap(&engine, cap);
        requests
            .iter()
            .map(|request| {
                let (reply, execution) = search(&engine, request);
                (
                    reply,
                    read(&engine, &execution, 0, i32::MAX as i64, Some(("cp", "desc"))),
                )
            })
            .collect()
    };
    for cap in [10_000, 5_000_000] {
        let alone = outcome(1, cap);
        assert!(alone.iter().all(|(_, page)| page["maximum"].as_i64().unwrap() > 0));
        for threads in [2, 5, 16] {
            let together = outcome(threads, cap);
            for (number, (one, many)) in alone.iter().zip(&together).enumerate() {
                // At the cap the search stops early, and how far it got depends on timing
                if one.0["results"].as_i64().unwrap() <= cap {
                    assert_eq!(one.0, many.0, "request {number} on {threads} threads");
                } else {
                    assert_eq!(one.0["results"], many.0["results"]);
                }
                assert!(one.1 == many.1, "request {number} on {threads} threads");
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------------------
// Craft missing piece

/// One plain item: no substats but those given.
fn plain(id: &str, gear: &str, set: &str, main: (&str, i64), substats: Value) -> Value {
    let mut stats = json!({ "mainType": main.0, "mainValue": main.1 });
    for (key, value) in substats.as_object().unwrap() {
        stats[key.as_str()] = value.clone();
    }
    json!({ "id": id, "modId": id, "gear": gear, "set": set, "augmentedStats": stats, "reforgedStats": stats, "priority": 3, "upgradeable": 1 })
}

/// Five owned pieces, no boots: 7 speed, 30 crit chance and 200 attack between them, in broken sets.
fn five_without_boots() -> Vec<Value> {
    vec![
        plain("w", "Weapon", "SpeedSet", ("Attack", 200), json!({ "Speed": 4 })),
        plain("h", "Helmet", "HitSet", ("Health", 1000), json!({ "Speed": 3 })),
        plain("a", "Armor", "RageSet", ("Defense", 100), json!({})),
        plain("n", "Necklace", "UnitySet", ("CriticalHitChancePercent", 30), json!({})),
        plain("r", "Ring", "AttackSet", ("EffectivenessPercent", 10), json!({})),
    ]
}

fn craft_rows(engine: &Engine, items: &[Value], extra: Value) -> (Value, Vec<Value>) {
    let mut request = request(ras(), items, extra);
    request["inputCraftPiece"] = json!(true);
    let (reply, execution) = search(engine, &request);
    (reply, rows(engine, &execution))
}

#[test]
fn the_crafted_piece_is_the_easiest_that_reaches_the_minimums() {
    let engine = engine();
    let items = five_without_boots();

    // Speed 107 before boots. Asking for 150: only a Speed main stat (45) gets there, with no substats.
    let (reply, found) = craft_rows(&engine, &items, json!({ "inputSpdMinLimit": 150 }));
    assert_eq!(reply, json!({ "searched": 1, "results": 1 }));
    let row = &found[0];
    assert_eq!(
        row["craft"],
        json!({ "gear": "Boots", "mainType": "Speed", "mainValue": 45, "substats": [], "rolls": 0 })
    );
    assert_eq!(
        (row["spd"].as_i64(), row["atk"].as_i64(), row["cr"].as_i64()),
        (Some(152), Some(1200), Some(45))
    );
    assert_eq!(row["items"], json!(["w", "h", "a", "n", "r", "crafted-Boots"]));
    assert_eq!(row["modIds"], json!(["w", "h", "a", "n", "r", "crafted-Boots"]));
    assert_eq!(row["mods"], json!([null, null, null, null, null, null]));
    assert_eq!(row["id"], "0");
    // No set requirement: the piece has no set and the counts add up to five
    assert_eq!(
        row["sets"]
            .as_array()
            .unwrap()
            .iter()
            .map(|count| count.as_i64().unwrap())
            .sum::<i64>(),
        5
    );
    // The sums cover the five owned pieces only; the piece has no gear score
    assert_eq!(
        (
            row["priority"].as_i64(),
            row["upgrades"].as_i64(),
            row["score"].as_i64()
        ),
        (Some(15), Some(5), Some(14))
    );

    // 153 is beyond a Speed main stat (a piece cannot repeat its main stat as a substat) and beyond six
    // rolls of speed under any other main stat
    let (reply, found) = craft_rows(&engine, &items, json!({ "inputSpdMinLimit": 153 }));
    assert_eq!((reply, found.len()), (json!({ "searched": 1, "results": 0 }), 0));

    // Without Speed as a main stat, 115 takes three rolls of speed (11) under the first main stat allowed
    let (_, found) = craft_rows(
        &engine,
        &items,
        json!({ "inputSpdMinLimit": 115, "inputBootsStat": ["HealthPercent", "AttackPercent"] }),
    );
    assert_eq!(
        found[0]["craft"],
        json!({
            "gear": "Boots", "mainType": "AttackPercent", "mainValue": 65,
            "substats": [{ "type": "Speed", "value": 11, "rolls": 3 }], "rolls": 2
        })
    );
    assert_eq!(
        (found[0]["spd"].as_i64(), found[0]["atk"].as_i64()),
        (Some(118), Some(1850))
    );
    // A main stat that helps is taken even when it is not first
    let (_, found) = craft_rows(
        &engine,
        &items,
        json!({ "inputSpdMinLimit": 115, "inputHpMinLimit": 9000, "inputBootsStat": ["AttackPercent", "HealthPercent"] }),
    );
    assert_eq!(found[0]["craft"]["mainType"], "HealthPercent");
    assert_eq!(found[0]["hp"], 9250);
    // A choice of main stats that leaves none: nothing can be crafted
    let (reply, _) = craft_rows(
        &engine,
        &items,
        json!({ "inputSpdMinLimit": 115, "inputBootsStat": ["EffectivenessPercent"] }),
    );
    assert_eq!(reply, json!({ "searched": 1, "results": 0 }));

    // Nothing asked for: the first main stat and no substats
    let (_, found) = craft_rows(&engine, &items, json!({}));
    assert_eq!(
        found[0]["craft"],
        json!({ "gear": "Boots", "mainType": "AttackPercent", "mainValue": 65, "substats": [], "rolls": 0 })
    );

    // The whole build must still pass every limit, maximums included
    let (reply, _) = craft_rows(
        &engine,
        &items,
        json!({ "inputSpdMinLimit": 150, "inputSpdMaxLimit": 151 }),
    );
    assert_eq!(reply, json!({ "searched": 1, "results": 0 }));
    let (reply, _) = craft_rows(
        &engine,
        &items,
        json!({ "inputSpdMinLimit": 150, "inputMinCpLimit": 1_000_000 }),
    );
    assert_eq!(reply, json!({ "searched": 1, "results": 0 }));
}

#[test]
fn substats_are_chosen_by_fewest_rolls() {
    let engine = engine();
    // Everything but the weapon is owned; attack is 1000 + 200 before it
    let items = vec![
        plain("h", "Helmet", "HitSet", ("Health", 1000), json!({ "Attack": 200 })),
        plain("a", "Armor", "RageSet", ("Defense", 100), json!({})),
        plain("n", "Necklace", "UnitySet", ("HealthPercent", 10), json!({})),
        plain("r", "Ring", "AttackSet", ("EffectivenessPercent", 10), json!({})),
        plain("b", "Boots", "SpeedSet", ("Speed", 40), json!({})),
    ];
    // 2000 attack: the main stat gives 525, leaving 275.01. Attack% alone takes 4 rolls (29% = 290), flat
    // attack alone 6 (300), both together 5 at best: the single line of 4 rolls is easiest.
    let (reply, found) = craft_rows(&engine, &items, json!({ "inputAtkMinLimit": 2000 }));
    assert_eq!(reply, json!({ "searched": 1, "results": 1 }));
    assert_eq!(
        found[0]["craft"],
        json!({
            "gear": "Weapon", "mainType": "Attack", "mainValue": 525,
            "substats": [{ "type": "AttackPercent", "value": 29, "rolls": 4 }], "rolls": 3
        })
    );
    assert_eq!(found[0]["atk"], 2015);
    assert_eq!(found[0]["items"][0], "crafted-Weapon");

    // With 25 crit chance on top (15 before): three rolls of crit chance. Seven rolls on two lines leave
    // just enough for the two other lines' first rolls.
    let (_, found) = craft_rows(
        &engine,
        &items,
        json!({ "inputAtkMinLimit": 2000, "inputCrMinLimit": 25 }),
    );
    assert_eq!(
        found[0]["craft"]["substats"],
        json!([
            { "type": "AttackPercent", "value": 29, "rolls": 4 }, { "type": "CriticalHitChancePercent", "value": 15, "rolls": 3 }
        ])
    );
    assert_eq!(found[0]["craft"]["rolls"], 5);
    assert_eq!(
        (found[0]["atk"].as_i64(), found[0]["cr"].as_i64()),
        (Some(2015), Some(30))
    );
    // 30 crit chance would take four rolls: more than nine in all, however the attack is supplied
    let (reply, _) = craft_rows(
        &engine,
        &items,
        json!({ "inputAtkMinLimit": 2000, "inputCrMinLimit": 30 }),
    );
    assert_eq!(reply, json!({ "searched": 1, "results": 0 }));

    // 2100 attack leaves 375.01: six rolls of attack% (44% = 440). A weapon's main stat is flat attack, so
    // flat attack cannot be a substat too, and 2170 is out of reach.
    let (_, found) = craft_rows(&engine, &items, json!({ "inputAtkMinLimit": 2100 }));
    assert_eq!(
        found[0]["craft"]["substats"],
        json!([{ "type": "AttackPercent", "value": 44, "rolls": 6 }])
    );
    assert_eq!(
        (found[0]["craft"]["rolls"].as_i64(), found[0]["atk"].as_i64()),
        (Some(5), Some(1200 + 525 + 440))
    );
    let (reply, _) = craft_rows(&engine, &items, json!({ "inputAtkMinLimit": 2170 }));
    assert_eq!(reply, json!({ "searched": 1, "results": 0 }));

    // Health is 6500 before the weapon. 8000 leaves 1500.01: health% alone takes 5 rolls (37% = 1850, score
    // 33); together, 3 rolls of percent (1100) and 2 of flat (460) do it in 5 (score 26), and of the pairs
    // with 5 rolls that is the one with the fewest on the percent line.
    let (_, found) = craft_rows(&engine, &items, json!({ "inputHpMinLimit": 8000 }));
    assert_eq!(
        found[0]["craft"]["substats"],
        json!([
            { "type": "HealthPercent", "value": 22, "rolls": 3 }, { "type": "Health", "value": 460, "rolls": 2 }
        ])
    );
    assert_eq!(
        (found[0]["craft"]["rolls"].as_i64(), found[0]["hp"].as_i64()),
        (Some(3), Some(6500 + 1100 + 460))
    );
    // 8900 leaves 2400.01: only six rolls of percent (2200) with one of flat (230) fit in the nine rolls
    let (_, found) = craft_rows(&engine, &items, json!({ "inputHpMinLimit": 8900 }));
    assert_eq!(
        found[0]["craft"]["substats"],
        json!([
            { "type": "HealthPercent", "value": 44, "rolls": 6 }, { "type": "Health", "value": 230, "rolls": 1 }
        ])
    );
    assert_eq!(
        (found[0]["craft"]["rolls"].as_i64(), found[0]["hp"].as_i64()),
        (Some(5), Some(6500 + 2200 + 230))
    );
    // 9000 leaves 2500.01: the best pair takes eight rolls, and two more lines need their first roll
    let (reply, _) = craft_rows(&engine, &items, json!({ "inputHpMinLimit": 9000 }));
    assert_eq!(reply, json!({ "searched": 1, "results": 0 }));

    // A weapon cannot have defense substats, so a defense minimum out of reach stays out of reach. A piece
    // is asked to bring a stat a hundredth over its minimum, so a minimum already met exactly counts as
    // out of reach too.
    for (minimum, possible) in [(750, 0), (700, 0), (699, 1)] {
        let (reply, _) = craft_rows(&engine, &items, json!({ "inputDefMinLimit": minimum }));
        assert_eq!(
            reply,
            json!({ "searched": 1, "results": possible }),
            "defense {minimum}"
        );
    }
}

#[test]
fn the_crafted_piece_takes_a_set_that_fits_the_requirement() {
    let engine = engine();
    let mut items = vec![
        plain("h", "Helmet", "SpeedSet", ("Health", 1000), json!({})),
        plain("a", "Armor", "SpeedSet", ("Defense", 100), json!({})),
        plain("n", "Necklace", "SpeedSet", ("HealthPercent", 10), json!({})),
        plain("r", "Ring", "HitSet", ("EffectivenessPercent", 10), json!({})),
        plain("b", "Boots", "HitSet", ("Speed", 40), json!({})),
    ];
    // Three Speed pieces owned: the weapon must be the fourth. The set's 25 speed and the Hit pair's 20
    // effectiveness then count toward the minimums.
    let wanted = json!({ "setFormat": 1, "inputSetsOne": ["AttackSet", "SpeedSet"], "inputSetsTwo": ["HitSet"], "inputSpdMinLimit": 164, "inputEffMinLimit": 29 });
    let (reply, found) = craft_rows(&engine, &items, wanted.clone());
    assert_eq!(reply, json!({ "searched": 1, "results": 1 }));
    assert_eq!(
        found[0]["craft"],
        json!({ "gear": "Weapon", "set": "SpeedSet", "mainType": "Attack", "mainValue": 525, "substats": [], "rolls": 0 })
    );
    assert_eq!(
        (found[0]["spd"].as_i64(), found[0]["eff"].as_i64()),
        (Some(165), Some(30))
    );
    assert_eq!(found[0]["sets"][3], 4);
    assert_eq!(
        found[0]["sets"]
            .as_array()
            .unwrap()
            .iter()
            .map(|count| count.as_i64().unwrap())
            .sum::<i64>(),
        6
    );
    // The piece is asked for a hundredth more than the minimum: at 165 it takes a roll of speed
    let (_, found) = craft_rows(
        &engine,
        &items,
        request_with(&wanted, json!({ "inputSpdMinLimit": 165 })),
    );
    assert_eq!(
        found[0]["craft"]["substats"],
        json!([{ "type": "Speed", "value": 3, "rolls": 1 }])
    );
    assert_eq!(
        (found[0]["craft"]["rolls"].as_i64(), found[0]["spd"].as_i64()),
        (Some(0), Some(168))
    );

    // With only two Speed pieces owned, no set for the weapon makes four and two
    items[2]["set"] = json!("RageSet");
    let (reply, _) = craft_rows(&engine, &items, wanted.clone());
    assert_eq!(reply, json!({ "searched": 1, "results": 0 }));
    // "Two of Hit and anything else" is met by the owned pieces whatever set the weapon takes: the first
    // listed is used
    let (_, found) = craft_rows(
        &engine,
        &items,
        json!({ "setFormat": 3, "inputSetsOne": ["CriticalSet", "HitSet"] }),
    );
    assert_eq!(found[0]["craft"]["set"], "CriticalSet");
    let (_, found) = craft_rows(
        &engine,
        &items,
        json!({ "setFormat": 4, "inputSetsOne": ["HitSet"], "inputSetsTwo": ["SpeedSet", "RageSet"] }),
    );
    assert_eq!(found[0]["craft"]["set"], "HitSet");
}

/// The lowest "ease" of any piece that covers the needs, trying every main stat, every choice of up to four
/// substats and every way of sharing out the rolls.
fn easiest_possible(slot: usize, mains: &[&str], need: &[f32; 8], base: &BaseStats) -> Option<i32> {
    const SUBSTATS: [(&str, usize, [i32; 6]); 11] = [
        ("AttackPercent", 0, [7, 15, 22, 29, 37, 44]),
        ("Attack", 0, [50, 100, 150, 200, 250, 300]),
        ("HealthPercent", 1, [7, 15, 22, 29, 37, 44]),
        ("Health", 1, [230, 460, 690, 920, 1150, 1380]),
        ("DefensePercent", 2, [7, 15, 22, 29, 37, 44]),
        ("Defense", 2, [40, 80, 120, 160, 200, 240]),
        ("CriticalHitChancePercent", 3, [5, 10, 15, 20, 25, 30]),
        ("CriticalHitDamagePercent", 4, [6, 13, 19, 26, 33, 40]),
        ("EffectivenessPercent", 5, [7, 15, 22, 29, 37, 44]),
        ("EffectResistancePercent", 6, [7, 15, 22, 29, 37, 44]),
        ("Speed", 7, [3, 7, 11, 15, 19, 22]),
    ];
    let bases = [base.atk as f32, base.hp as f32, base.def as f32];
    let amount = |name: &str, stat: usize, value: i32| {
        if name.ends_with("Percent") && stat < 3 {
            value as f32 / 100.0 * bases[stat]
        } else {
            value as f32
        }
    };
    let main_value = |name: &str| match name {
        "Attack" => 525,
        "Health" => 2835,
        "Defense" => 310,
        "CriticalHitChancePercent" => 60,
        "CriticalHitDamagePercent" => 70,
        "Speed" => 45,
        _ => 65,
    };
    let mut easiest: Option<i32> = None;
    for main in mains {
        let fed = SUBSTATS.iter().find(|(name, ..)| name == main).unwrap().1;
        let mut left = *need;
        left[fed] = (left[fed] - amount(main, fed, main_value(main))).max(0.0);
        let allowed: Vec<usize> = (0..11)
            .filter(|substat| {
                let name = SUBSTATS[*substat].0;
                name != *main
                    && !(slot == 0 && name.starts_with("Defense"))
                    && !(slot == 2 && name.starts_with("Attack"))
            })
            .collect();
        // Each allowed substat gets 0 rolls (absent) or 1 to 6, within four lines and five rolls past the first
        fn share(
            place: usize,
            lines: usize,
            spare: usize,
            rolls: &mut Vec<usize>,
            judge: &mut dyn FnMut(&[usize], usize, usize),
        ) {
            if place == rolls.len() {
                return judge(rolls, lines, 5 - spare);
            }
            rolls[place] = 0;
            share(place + 1, lines, spare, rolls, judge);
            if lines < 4 {
                for count in 1..=(spare + 1).min(6) {
                    rolls[place] = count;
                    share(place + 1, lines + 1, spare + 1 - count, rolls, judge);
                }
                rolls[place] = 0;
            }
        }
        let mut judge = |rolls: &[usize], lines: usize, enhancements: usize| {
            let mut percent = [None; 8];
            let mut flat = [None; 8];
            for (substat, count) in allowed.iter().zip(rolls).filter(|(_, count)| **count > 0) {
                let (name, stat, values) = SUBSTATS[*substat];
                let supplied = Some(amount(name, stat, values[*count - 1]));
                if name.ends_with("Percent") && stat < 3 {
                    percent[stat] = supplied;
                } else {
                    flat[stat] = supplied;
                }
            }
            let covered = (0..8).all(|stat| {
                left[stat] <= 0.0
                    || match (percent[stat], flat[stat]) {
                        (None, None) => false,
                        (Some(only), None) | (None, Some(only)) => only >= left[stat],
                        (Some(percent), Some(flat)) => percent >= left[stat] || flat >= left[stat] - percent,
                    }
            });
            if covered {
                let ease = (enhancements * 8 + lines) as i32;
                easiest = Some(easiest.map_or(ease, |best| best.min(ease)));
            }
        };
        share(0, 0, 5, &mut vec![0usize; allowed.len()], &mut judge);
    }
    easiest
}

#[test]
fn every_craft_candidate_is_searched_and_every_piece_checks_out() {
    let engine = engine();
    let items = pool(18, 2, &MIXED_SETS);
    let extra = json!({
        "inputAtkMinLimit": 2600, "inputSpdMinLimit": 150, "inputCrMinLimit": 55, "inputHpMinLimit": 10500,
        "inputBestN": 3, "inputBestNColumn": "cp"
    });
    let request = request_with(
        &request(ras(), &items, extra.clone()),
        json!({ "inputCraftPiece": true }),
    );
    let (reply, found) = craft_rows(&engine, &items, extra);
    // Six slots to craft, 2^5 choices of the others each; "keep the best" does not apply
    assert_eq!(reply["searched"], 192);
    assert_eq!(reply["results"], found.len());
    assert!(found.len() > 20, "{}", found.len());

    let hero = constants(&engine, &request);
    let slots = ordered_slots(&request);
    let minimums = [
        "inputAtkMinLimit",
        "inputHpMinLimit",
        "inputDefMinLimit",
        "inputCrMinLimit",
        "inputCdMinLimit",
        "inputEffMinLimit",
        "inputResMinLimit",
        "inputSpdMinLimit",
    ]
    .map(|key| request[key].as_i64().unwrap_or(0) as f32);
    let offsets = [
        hero.start_atk,
        hero.start_hp,
        hero.start_def,
        hero.base.cr as f32,
        hero.base.cd as f32,
        hero.base.eff as f32,
        hero.base.res as f32,
        hero.base.spd as f32,
    ];
    let mut order = Vec::new();
    for (position, row) in found.iter().enumerate() {
        assert_eq!(row["id"], position.to_string());
        let craft = &row["craft"];
        let slot = SLOTS.iter().position(|name| craft["gear"] == *name).unwrap();
        assert!(craft.get("set").is_none());
        assert_eq!(row["items"][slot], format!("crafted-{}", SLOTS[slot]));

        // The row is the five owned pieces plus exactly what the craft object lists
        let mut pieces = [PieceStats::default(); 6];
        let mut counts: SetCounts = [0; SET_COUNT];
        let mut owned_sum = [0f32; 8];
        let mut candidate = 0;
        for owned in (0..6).filter(|owned| *owned != slot) {
            let place = slots[owned]
                .iter()
                .position(|item| item["modId"] == row["modIds"][owned])
                .unwrap();
            candidate = candidate * 2 + place;
            let item = &slots[owned][place];
            pieces[owned] = piece_of(item, true, &hero.base);
            counts[GearSet::from_name(item["set"].as_str().unwrap()).unwrap().index()] += 1;
            let piece = &pieces[owned];
            for (stat, value) in [
                piece.atk, piece.hp, piece.def, piece.cr, piece.cd, piece.eff, piece.res, piece.spd,
            ]
            .into_iter()
            .enumerate()
            {
                owned_sum[stat] += value;
            }
        }
        let mut block = json!({ "mainType": craft["mainType"], "mainValue": craft["mainValue"] });
        let mut all_rolls = 0;
        for substat in craft["substats"].as_array().unwrap() {
            block[substat["type"].as_str().unwrap()] = substat["value"].clone();
            all_rolls += substat["rolls"].as_i64().unwrap();
        }
        let lines = craft["substats"].as_array().unwrap().len() as i64;
        assert_eq!(craft["rolls"], all_rolls - lines);
        pieces[slot] = PieceStats::new(&StatsBlock::from_json(&block).unwrap(), 0, &hero.base).unwrap();
        let stats = calc::evaluate(&hero, &pieces, &counts);
        assert_eq!(
            (
                row["atk"].as_i64(),
                row["hp"].as_i64(),
                row["spd"].as_i64(),
                row["cr"].as_i64(),
                row["cp"].as_i64(),
                row["bs"].as_i64(),
                row["s1"].as_i64()
            ),
            (
                Some(stats.atk as i64),
                Some(stats.hp as i64),
                Some(stats.spd as i64),
                Some(stats.cr as i64),
                Some(stats.cp as i64),
                Some(stats.bs as i64),
                Some(stats.s1 as i64)
            )
        );
        assert!(limits_allow(&request, row));
        assert_eq!(
            row["sets"]
                .as_array()
                .unwrap()
                .iter()
                .map(|count| count.as_i64().unwrap() as i32)
                .collect::<Vec<_>>(),
            counts.to_vec()
        );

        // No easier piece would have done
        let terms = calc::set_bonuses(&hero, &counts);
        let bonus = [
            terms.attack,
            terms.health + terms.warfare + terms.torrent,
            terms.defense,
            terms.crit_chance as f32,
            terms.crit_damage as f32,
            terms.effectiveness as f32,
            terms.effect_resistance as f32,
            terms.speed + terms.revenge + terms.reversal + terms.weakening,
        ];
        let need: [f32; 8] = std::array::from_fn(|stat| {
            if minimums[stat] > 0.0 {
                (minimums[stat] - offsets[stat] - owned_sum[stat] - bonus[stat] + 0.01).max(0.0)
            } else {
                0.0
            }
        });
        let mains: &[&str] = match slot {
            0 => &["Attack"],
            1 => &["Health"],
            2 => &["Defense"],
            3 => &[
                "AttackPercent",
                "HealthPercent",
                "DefensePercent",
                "CriticalHitChancePercent",
                "CriticalHitDamagePercent",
                "Attack",
                "Health",
                "Defense",
            ],
            4 => &[
                "AttackPercent",
                "HealthPercent",
                "DefensePercent",
                "EffectivenessPercent",
                "EffectResistancePercent",
                "Attack",
                "Health",
                "Defense",
            ],
            _ => &[
                "AttackPercent",
                "HealthPercent",
                "DefensePercent",
                "Speed",
                "Attack",
                "Health",
                "Defense",
            ],
        };
        let ease = (all_rolls - lines) * 8 + lines;
        if position % 5 == 0 {
            assert_eq!(
                easiest_possible(slot, mains, &need, &hero.base),
                Some(ease as i32),
                "row {position}"
            );
        }
        order.push((craft["rolls"].as_i64().unwrap(), slot, candidate));
    }
    // Fewest enhancement rolls first; among equals, crafted slot by slot and then candidate order
    let mut sorted = order.clone();
    sorted.sort();
    assert_eq!(order, sorted);
    assert!(order.first().unwrap().0 < order.last().unwrap().0);
}

#[test]
fn worn_pieces_are_not_crafted_when_keeping_the_current_gear() {
    let engine = engine();
    let items = pool(19, 2, &MIXED_SETS);
    let mut hero = ras();
    hero["equipment"] =
        json!({ "Weapon": { "id": "w0" }, "Helmet": { "id": "h0" }, "Armor": { "id": "a0" }, "Ring": null });
    let request = request(
        hero,
        &items,
        json!({ "inputCraftPiece": true, "inputMinPriorityLimit": -1 }),
    );
    let (reply, execution) = search(&engine, &request);
    assert_eq!(reply["searched"], 192);
    assert_eq!(rows(&engine, &execution).len(), 192);

    let (reply, execution) = search(
        &engine,
        &request_with(&request, json!({ "inputKeepCurrentItems": true })),
    );
    assert_eq!(reply["searched"], 96);
    let found = rows(&engine, &execution);
    let crafted: Vec<&str> = found.iter().map(|row| row["craft"]["gear"].as_str().unwrap()).collect();
    assert_eq!(crafted.iter().filter(|gear| **gear == "Necklace").count(), 32);
    assert!(crafted.iter().all(|gear| ["Necklace", "Ring", "Boots"].contains(gear)));
    // All take no rolls, so the order is slot by slot, the earliest owned slot changing slowest
    assert_eq!(crafted[0], "Necklace");
    assert_eq!(crafted[95], "Boots");
    let slots = ordered_slots(&request);
    assert_eq!(
        found[1]["items"],
        json!([
            slots[0][0]["id"],
            slots[1][0]["id"],
            slots[2][0]["id"],
            "crafted-Necklace",
            slots[4][0]["id"],
            slots[5][1]["id"]
        ])
    );
    assert_eq!(
        found[95]["items"],
        json!([
            slots[0][1]["id"],
            slots[1][1]["id"],
            slots[2][1]["id"],
            slots[3][1]["id"],
            slots[4][1]["id"],
            "crafted-Boots"
        ])
    );

    // Craft rows sort and page like any others
    let sorted = read(&engine, &execution, 0, 96, Some(("cp", "desc")));
    let by_cp: Vec<i64> = sorted["heroStats"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["cp"].as_i64().unwrap())
        .collect();
    assert!(by_cp.windows(2).all(|pair| pair[0] >= pair[1]) && by_cp[0] > by_cp[95]);
    assert_eq!(sorted["maximum"], 96);
}

// ---------------------------------------------------------------------------------------------------------
// Speed

/// A search of 24 items per slot, about 191 million candidates. Run with
/// `cargo test --release benchmark -- --ignored --nocapture`.
#[test]
#[ignore]
fn benchmark() {
    let threads = std::thread::available_parallelism().map_or(1, |cores| cores.get());
    let items = pool(20, 24, &MIXED_SETS);
    let cases = [
        ("no limits (stops at the cap)", json!({})),
        (
            "combat power 190,000+ (every candidate rated)",
            json!({ "inputMinCpLimit": 190_000 }),
        ),
        (
            "speed 210+, crit 95+ (groups skipped)",
            json!({ "inputSpdMinLimit": 210, "inputCrMinLimit": 95 }),
        ),
        (
            "best 1000 by damage (every candidate rated)",
            json!({ "inputBestN": 1000, "inputBestNColumn": "dmg" }),
        ),
        (
            "4 Speed + 2 Critical, speed 200+",
            json!({ "setFormat": 1, "inputSetsOne": ["SpeedSet"], "inputSetsTwo": ["CriticalSet"], "inputSpdMinLimit": 200 }),
        ),
    ];
    for worker_threads in [threads.saturating_sub(1).max(1), 1] {
        let engine = engine_with_threads(worker_threads);
        println!("{worker_threads} search thread(s)");
        for (name, extra) in &cases {
            let request = request(mercedes(), &items, extra.clone());
            let started = Instant::now();
            let (reply, execution) = search(&engine, &request);
            let seconds = started.elapsed().as_secs_f64();
            let searched = reply["searched"].as_i64().unwrap();
            let kept = read(&engine, &execution, 0, 1, None)["maximum"].as_i64().unwrap();
            let sorting = Instant::now();
            read(&engine, &execution, 0, 100, Some(("cp", "desc")));
            println!(
                "  {name}: {searched} candidates in {seconds:.2} s = {:.0} million/s; {} passed, {kept} rows kept; sorted by cp in {:.2} s",
                searched as f64 / seconds / 1e6,
                reply["results"],
                sorting.elapsed().as_secs_f64()
            );
            run(&engine, "/optimization/deleteExecution", json!({ "id": execution }));
        }
    }
}

#[test]
fn a_stop_sent_before_the_search_begins_still_stops_it() {
    let engine = engine();
    let big = request(ras(), &pool(16, 40, &MIXED_SETS), json!({}));
    let execution = run(&engine, "/optimization/prepareExecution", Value::Null);
    run(&engine, "/system/interrupt", json!({ "executionId": execution }));
    let started = Instant::now();
    let reply = run(
        &engine,
        "/optimization/optimizationRequest",
        request_with(&big, json!({ "executionId": execution })),
    );
    assert!(started.elapsed() < Duration::from_secs(20), "the search did not stop");
    assert!(reply["searched"].as_i64().unwrap() < 40i64.pow(6));
    // The stop was for that search alone: the next one into the same execution runs to its end
    let small = request(ras(), &pool(15, 3, &MIXED_SETS), json!({}));
    let reply = run(
        &engine,
        "/optimization/optimizationRequest",
        request_with(&small, json!({ "executionId": execution })),
    );
    assert_eq!(reply["searched"], 729);
    // A stop for an execution that does not exist, or with nothing running, does nothing
    run(&engine, "/system/interrupt", json!({ "executionId": "nowhere" }));
    run(&engine, "/system/interrupt", json!({}));
    assert_eq!(search(&engine, &small).0["searched"], 729);
}

#[test]
fn a_second_search_ends_the_first_and_counts_only_its_own() {
    let engine = engine();
    let small = request(ras(), &pool(15, 3, &MIXED_SETS), json!({}));
    let alone = search(&engine, &small).0;
    // Far too many candidates to finish
    let big = request(ras(), &pool(16, 40, &MIXED_SETS), json!({}));
    let all = 40i64.pow(6);
    std::thread::scope(|scope| {
        let first = scope.spawn(|| search(&engine, &big));
        let started = Instant::now();
        while run(&engine, "/optimization/inProgress", Value::Null) != json!({ "inProgress": true }) {
            assert!(
                started.elapsed() < Duration::from_secs(60),
                "the search never got going"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
        let second = search(&engine, &small).0;
        // The first was stopped to make way, and its counts are not in the second's
        assert_eq!(second, alone);
        let first = first.join().unwrap().0;
        assert!(first["searched"].as_i64().unwrap() < all);
    });
    assert_eq!(
        run(&engine, "/optimization/inProgress", Value::Null),
        json!({ "inProgress": false })
    );
}

#[test]
fn a_broad_search_keeps_the_first_rows_whatever_the_threads() {
    // Every candidate passes and one unit alone holds far more than the cap, so each thread drops rows once
    // the units before its own hold enough. What is left must be the first rows in candidate order.
    let broad = request(ras(), &pool(17, 40, &MIXED_SETS), json!({}));
    let mut pages: Vec<Value> = Vec::new();
    for threads in [1, 3, 16] {
        let engine = engine_with_threads(threads);
        run(&engine, "/system/setSettings", json!({ "settingMaxResults": 20_000 }));
        let (reply, execution) = search(&engine, &broad);
        assert_eq!(reply["results"], 20_001, "{threads} threads");
        let page = read(&engine, &execution, 0, 20_000, None);
        assert_eq!(page["maximum"], 20_000);
        pages.push(page);
    }
    assert!(pages[0] == pages[1] && pages[0] == pages[2]);
    // With one thread nothing is dropped early: these are the first 20,000 candidates that pass
    let rows = pages[0]["heroStats"].as_array().unwrap();
    assert!(rows
        .iter()
        .enumerate()
        .all(|(place, row)| row["id"] == place.to_string()));
}
