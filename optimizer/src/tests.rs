//! Tests that drive the engine the way the app does: an operation name and a JSON body in, JSON out.

use serde_json::{json, Value};

use crate::ops::Engine;

fn run(engine: &Engine, op: &str, body: Value) -> Value {
    engine
        .run(op, body)
        .unwrap_or_else(|error| panic!("{op} failed: {error}"))
}

/// A piece whose current and reforged stats are the same.
fn piece(id: &str, gear: &str, set: &str, stats: Value) -> Value {
    json!({
        "id": id, "gear": gear, "set": set, "rank": "Epic", "level": 85, "enhance": 15,
        "main": { "type": stats["mainType"], "value": stats["mainValue"] },
        "augmentedStats": stats, "reforgedStats": stats
    })
}

/// The six pieces worked through by hand in the calculation tests: four Speed and two Critical.
fn six_pieces() -> Vec<Value> {
    vec![
        piece(
            "w",
            "Weapon",
            "SpeedSet",
            json!({ "mainType": "Attack", "mainValue": 525, "AttackPercent": 20, "Speed": 10,
            "CriticalHitChancePercent": 10, "CriticalHitDamagePercent": 20 }),
        ),
        piece(
            "h",
            "Helmet",
            "SpeedSet",
            json!({ "mainType": "Health", "mainValue": 2835, "HealthPercent": 10, "Speed": 5 }),
        ),
        piece(
            "a",
            "Armor",
            "SpeedSet",
            json!({ "mainType": "Defense", "mainValue": 310, "DefensePercent": 10 }),
        ),
        piece(
            "n",
            "Necklace",
            "CriticalSet",
            json!({ "mainType": "CriticalHitDamagePercent", "mainValue": 70,
            "CriticalHitChancePercent": 12 }),
        ),
        piece(
            "r",
            "Ring",
            "CriticalSet",
            json!({ "mainType": "AttackPercent", "mainValue": 65 }),
        ),
        piece(
            "b",
            "Boots",
            "SpeedSet",
            json!({ "mainType": "Speed", "mainValue": 45, "Speed": 12 }),
        ),
    ]
}

fn game_data() -> Value {
    json!({ "baseStatsByName": {
        "Ras": {
            "lv50FiveStarFullyAwakened": { "atk": 800, "hp": 4000, "def": 500, "spd": 100, "cr": 15, "cd": 150 },
            "lv60SixStarFullyAwakened": { "atk": 1000, "hp": 5000, "def": 600, "spd": 100, "cr": 15, "cd": 150, "dac": 5 },
            "skills": {
                "S1": [{ "name": "S1 crit", "rate": 1, "pow": 1, "targets": 1, "ignored": true }],
                "S2": [{ "name": "S2 heal", "selfHpScaling": 0.1, "targets": 3 }],
                "S3": [{ "name": "S3", "targets": null }]
            }
        },
        "Mercedes": {
            "lv60SixStarFullyAwakened": { "atk": 1187, "hp": 4491, "def": 627, "spd": 104, "cr": 15, "cd": 150,
                "bonusStats": { "bonusMaxAtkPercent": 10 } }
        }
    } })
}

/// An engine with game data, the six pieces, and the heroes "ras" and "mer".
fn engine() -> Engine {
    let engine = Engine::new();
    run(&engine, "/heroes/setBaseStats", game_data());
    run(&engine, "/items/setItems", json!({ "items": six_pieces() }));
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

fn items(engine: &Engine) -> Vec<Value> {
    run(engine, "/items/getAllItems", Value::Null)["items"]
        .as_array()
        .unwrap()
        .clone()
}

fn item(engine: &Engine, id: &str) -> Value {
    items(engine)
        .into_iter()
        .find(|item| item["id"] == id)
        .unwrap_or_else(|| panic!("no item {id}"))
}

fn heroes(engine: &Engine, reforged: bool) -> Vec<Value> {
    run(engine, "/heroes/getAllHeroes", json!({ "useReforgeStats": reforged }))["heroes"]
        .as_array()
        .unwrap()
        .clone()
}

fn hero(engine: &Engine, id: &str) -> Value {
    heroes(engine, false)
        .into_iter()
        .find(|hero| hero["id"] == id)
        .unwrap_or_else(|| panic!("no hero {id}"))
}

fn equip_all(engine: &Engine, hero_id: &str) -> Value {
    run(
        engine,
        "/heroes/equipItemsOnHero",
        json!({ "heroId": hero_id, "itemIds": ["w", "h", "a", "n", "r", "b"] }),
    )["hero"]
        .clone()
}

fn ids(list: &[Value]) -> Vec<&str> {
    list.iter().map(|entry| entry["id"].as_str().unwrap()).collect()
}

#[test]
fn unknown_operations_and_bad_bodies_are_refused() {
    let engine = engine();
    assert_eq!(
        engine.run("/items/nope", json!({})),
        Err("Unknown operation: /items/nope".to_string())
    );
    assert!(engine.run("/optimization/getModItems", Value::Null).is_err());
    assert!(engine.run("/items/setItems", Value::Null).is_err());
    assert!(engine.run("/items/setItems", json!({})).is_err());
    assert!(engine.run("/items/setItems", json!({ "items": "all" })).is_err());
    assert!(engine.run("/items/lockItems", json!({})).is_err());
    assert!(engine.run("/heroes/addHeroes", json!({})).is_err());
    assert!(engine
        .run("/heroes/equipItemsOnHero", json!({ "heroId": "ras" }))
        .is_err());
    assert!(engine.run("/items/mergeItems", json!({ "enhanceLimit": 0 })).is_err());
    assert_eq!(run(&engine, "/system/interrupt", Value::Null), Value::Null);
    assert_eq!(items(&engine).len(), 6);
}

#[test]
fn settings_reach_the_engine() {
    let engine = Engine::new();
    assert_eq!(engine.settings().target_defense, 1500);
    let reply = run(
        &engine,
        "/system/setSettings",
        json!({
            "settingUnlockOnUnequip": true, "settingRageSet": true, "settingPenSet": false, "settingFervorSet": true,
            "settingPenDefense": 2000, "settingMaxResults": 100, "settingGpu": false
        }),
    );
    assert_eq!(reply, Value::Null);
    let settings = engine.settings();
    assert!(settings.unlock_on_unequip && !settings.penetration_set && !settings.gpu);
    assert_eq!((settings.target_defense, settings.max_results), (2000, 10_000));
}

#[test]
fn setting_items_scores_them_and_drops_those_without_a_set() {
    let engine = Engine::new();
    let mut odd = piece("x", "Ring", "MadeUpSet", json!({ "mainType": "Speed", "mainValue": 1 }));
    odd["equippedById"] = json!("someone");
    let mut kept = piece(
        "k",
        "Weapon",
        "AttackSet",
        json!({
            "mainType": "Attack", "mainValue": 525, "AttackPercent": 10, "Speed": 4, "CriticalHitChancePercent": 5,
            "Attack": 40, "Health": 200
        }),
    );
    kept["reforgedStats"] = json!({ "mainType": "Attack", "mainValue": 525, "DefensePercent": 8,
        "EffectivenessPercent": 9, "CriticalHitDamagePercent": 7, "Defense": 31 });
    kept["equippedById"] = json!("nobody-checks");
    kept["locked"] = json!(true);
    kept["unknownField"] = json!(1);
    assert_eq!(
        run(&engine, "/items/setItems", json!({ "items": [odd, kept, null] })),
        Value::Null
    );

    let stored = items(&engine);
    assert_eq!(ids(&stored), vec!["k"]);
    let kept = &stored[0];
    assert_eq!(
        (kept["wss"].clone(), kept["reforgedWss"].clone()),
        (json!(33), json!(30))
    );
    assert_eq!(
        (
            kept["dpsWss"].clone(),
            kept["supportWss"].clone(),
            kept["combatWss"].clone()
        ),
        (json!(8), json!(13), json!(21))
    );
    assert_eq!(kept["equippedById"], json!("nobody-checks"));
    assert_eq!(kept["locked"], json!(true));
    assert_eq!(kept["duplicateId"], json!(""));
    assert!(kept.get("unknownField").is_none());

    // A piece with a set but no stats stops the request, and the list stays as it was
    let bare = json!({ "id": "bare", "gear": "Ring", "set": "HitSet" });
    assert!(engine
        .run("/items/setItems", json!({ "items": [bare.clone()] }))
        .is_err());
    assert!(engine.run("/items/addItems", json!({ "items": [bare] })).is_err());
    assert_eq!(ids(&items(&engine)), vec!["k"]);

    // A piece without reforged stats is scored from its current ones
    let mut plain = piece(
        "p",
        "Ring",
        "HitSet",
        json!({ "mainType": "Speed", "mainValue": 1, "Speed": 4 }),
    );
    plain.as_object_mut().unwrap().remove("reforgedStats");
    run(&engine, "/items/addItems", json!({ "items": [plain] }));
    let plain = item(&engine, "p");
    assert_eq!(
        (
            plain["wss"].clone(),
            plain["reforgedWss"].clone(),
            plain["dpsWss"].clone()
        ),
        (json!(8), json!(8), json!(8))
    );
    assert_eq!(ids(&items(&engine)), vec!["k", "p"]);
}

#[test]
fn twins_are_marked_as_duplicates() {
    let engine = Engine::new();
    let stats = json!({ "mainType": "Speed", "mainValue": 45, "Speed": 12 });
    let mut twin = piece("two", "Boots", "SpeedSet", stats.clone());
    // The enhance level is not part of what makes twins
    twin["enhance"] = json!(9);
    let other = piece(
        "three",
        "Boots",
        "SpeedSet",
        json!({ "mainType": "Speed", "mainValue": 45, "Speed": 13 }),
    );
    let pair = json!({ "mainType": "Health", "mainValue": 9 });
    run(
        &engine,
        "/items/setItems",
        json!({ "items": [
        piece("one", "Boots", "SpeedSet", stats), twin, other,
        piece("four", "Helmet", "HitSet", pair.clone()), piece("five", "Helmet", "HitSet", pair)
    ] }),
    );
    let stored = items(&engine);
    let tag = |id: &str| {
        stored.iter().find(|item| item["id"] == id).unwrap()["duplicateId"]
            .as_str()
            .unwrap()
            .to_string()
    };
    assert!(tag("one").starts_with("DUPLICATE"));
    assert_eq!(tag("one"), tag("two"));
    assert_eq!(tag("three"), "");
    assert!(tag("four").starts_with("DUPLICATE"));
    assert_eq!(tag("four"), tag("five"));
    assert_ne!(tag("one"), tag("four"));

    run(&engine, "/items/deleteItems", json!({ "ids": ["two", "missing"] }));
    assert_eq!(item(&engine, "one")["duplicateId"], json!(""));
}

#[test]
fn locking_stops_at_an_unknown_id() {
    let engine = engine();
    assert_eq!(
        run(&engine, "/items/lockItems", json!({ "ids": ["w", "h"] })),
        Value::Null
    );
    assert_eq!(item(&engine, "w")["locked"], json!(true));
    assert_eq!(item(&engine, "a")["locked"], json!(false));

    assert!(engine
        .run("/items/unlockItems", json!({ "ids": ["w", "nope", "h"] }))
        .is_err());
    assert_eq!(item(&engine, "w")["locked"], json!(false));
    assert_eq!(item(&engine, "h")["locked"], json!(true));
}

#[test]
fn editing_overwrites_the_editable_fields_only() {
    let engine = engine();
    run(
        &engine,
        "/heroes/equipItemsOnHero",
        json!({ "heroId": "ras", "itemIds": ["b"] }),
    );
    run(
        &engine,
        "/items/editItems",
        json!({ "items": [
        { "id": "ghost", "gear": "Ring" },
        { "id": "b", "gear": "Ring", "set": "HitSet", "name": "renamed", "priority": 9, "enhance": 3,
          "augmentedStats": { "mainType": "Speed", "mainValue": 40, "Speed": 20 } }
    ] }),
    );
    let edited = item(&engine, "b");
    assert_eq!(
        (edited["gear"].clone(), edited["set"].clone(), edited["enhance"].clone()),
        (json!("Ring"), json!("HitSet"), json!(3))
    );
    assert_eq!(
        (edited["wss"].clone(), edited["reforgedWss"].clone()),
        (json!(40), json!(40))
    );
    // Left out of the edit, so gone
    assert!(
        edited.get("reforgedStats").is_none() && edited.get("level").is_none() && edited.get("equippedById").is_none()
    );
    // Not editable
    assert!(edited.get("name").is_none());
    assert_eq!(edited["priority"], json!(0));
    // The hero still has the piece under its old slot
    let ras = hero(&engine, "ras");
    assert_eq!(ras["equipment"]["Boots"]["gear"], json!("Ring"));

    // Taking the stats away fails, but the other fields were already written
    assert!(engine
        .run(
            "/items/editItems",
            json!({ "items": [{ "id": "w", "set": "RageSet" }] })
        )
        .is_err());
    assert_eq!(item(&engine, "w")["set"], json!("RageSet"));
}

#[test]
fn equipping_links_piece_and_hero_and_reads_the_hero() {
    let engine = engine();
    let reply = run(
        &engine,
        "/heroes/equipItemsOnHero",
        json!({ "heroId": "ras", "itemIds": ["w", "h"] }),
    );
    assert!(reply.get("baseStats").is_none());
    let ras = &reply["hero"];
    assert_eq!(ras["equipment"]["Weapon"]["id"], json!("w"));
    assert_eq!(ras["equipment"]["Weapon"]["equippedByName"], json!("Ras"));
    // Fewer than six pieces: every stat reads 0
    assert_eq!(
        (ras["atk"].clone(), ras["spd"].clone(), ras["cp"].clone()),
        (json!(0), json!(0), json!(0))
    );
    let weapon = item(&engine, "w");
    assert_eq!(
        (weapon["equippedById"].clone(), weapon["equippedByName"].clone()),
        (json!("ras"), json!("Ras"))
    );
    assert_eq!(weapon["locked"], json!(false));

    // No such hero: nothing happens. No such item: the pieces before it stay on.
    assert_eq!(
        run(
            &engine,
            "/heroes/equipItemsOnHero",
            json!({ "heroId": "nobody", "itemIds": ["a"] })
        ),
        Value::Null
    );
    assert!(item(&engine, "a").get("equippedById").is_none());
    assert!(engine
        .run(
            "/heroes/equipItemsOnHero",
            json!({ "heroId": "ras", "itemIds": ["a", "nope", "n"] })
        )
        .is_err());
    assert_eq!(item(&engine, "a")["equippedById"], json!("ras"));
    assert!(item(&engine, "n").get("equippedById").is_none());
}

#[test]
fn moving_a_piece_takes_it_off_the_previous_wearer() {
    let engine = engine();
    run(
        &engine,
        "/heroes/equipItemsOnHero",
        json!({ "heroId": "ras", "itemIds": ["w"] }),
    );
    let reply = run(
        &engine,
        "/heroes/equipItemsOnHero",
        json!({ "heroId": "mer", "itemIds": ["w"] }),
    );
    assert_eq!(reply["hero"]["equipment"]["Weapon"]["equippedById"], json!("mer"));
    assert_eq!(item(&engine, "w")["equippedByName"], json!("Mercedes"));
    assert_eq!(hero(&engine, "ras")["equipment"], json!({}));

    // A piece that claims a wearer who does not exist cannot be moved
    run(
        &engine,
        "/items/editItems",
        json!({ "items": [{ "id": "h", "equippedById": "ghost", "gear": "Helmet", "set": "SpeedSet",
        "augmentedStats": { "mainType": "Health" } }] }),
    );
    assert!(engine
        .run("/heroes/equipItemsOnHero", json!({ "heroId": "ras", "itemIds": ["h"] }))
        .is_err());
}

#[test]
fn replacing_a_piece_unequips_the_old_one_and_may_unlock_it() {
    let engine = engine();
    let second = piece(
        "w2",
        "Weapon",
        "RageSet",
        json!({ "mainType": "Attack", "mainValue": 500 }),
    );
    let third = piece(
        "w3",
        "Weapon",
        "RageSet",
        json!({ "mainType": "Attack", "mainValue": 400 }),
    );
    run(&engine, "/items/addItems", json!({ "items": [second, third] }));
    run(
        &engine,
        "/heroes/equipItemsOnHero",
        json!({ "heroId": "ras", "itemIds": ["w"] }),
    );
    run(&engine, "/items/lockItems", json!({ "ids": ["w", "w2"] }));

    // Without the setting the replaced piece keeps its lock
    let reply = run(
        &engine,
        "/heroes/equipItemsOnHero",
        json!({ "heroId": "ras", "itemIds": ["w2"] }),
    );
    assert_eq!(reply["hero"]["equipment"]["Weapon"]["id"], json!("w2"));
    let old = item(&engine, "w");
    assert!(old.get("equippedById").is_none() && old.get("equippedByName").is_none());
    assert_eq!(old["locked"], json!(true));
    assert_eq!(item(&engine, "w2")["equippedById"], json!("ras"));
    // Equipping never locks or unlocks the piece put on
    assert_eq!(item(&engine, "w2")["locked"], json!(true));

    run(
        &engine,
        "/system/setSettings",
        json!({ "settingUnlockOnUnequip": true, "settingRageSet": true,
        "settingPenSet": true, "settingFervorSet": true, "settingGpu": false }),
    );
    // Several pieces for one slot: the last stays, and each one replaced is unequipped and unlocked
    let reply = run(
        &engine,
        "/heroes/equipItemsOnHero",
        json!({ "heroId": "ras", "itemIds": ["w3", "w", "w3"] }),
    );
    assert_eq!(reply["hero"]["equipment"]["Weapon"]["id"], json!("w3"));
    assert_eq!(item(&engine, "w2")["locked"], json!(false));
    assert_eq!(item(&engine, "w")["locked"], json!(false));
    assert!(item(&engine, "w2").get("equippedById").is_none());
    assert_eq!(item(&engine, "w3")["equippedById"], json!("ras"));

    // Equipping the piece already worn changes nothing
    let reply = run(
        &engine,
        "/heroes/equipItemsOnHero",
        json!({ "heroId": "ras", "itemIds": ["w3"] }),
    );
    assert_eq!(reply["hero"]["equipment"]["Weapon"]["id"], json!("w3"));
    assert_eq!(item(&engine, "w3")["equippedById"], json!("ras"));
}

#[test]
fn unequipping_clears_the_link_and_stops_at_an_unknown_id() {
    let engine = engine();
    equip_all(&engine, "ras");
    run(&engine, "/items/lockItems", json!({ "ids": ["w", "h", "a"] }));
    assert_eq!(
        run(&engine, "/heroes/unequipItems", json!({ "ids": ["w"] })),
        Value::Null
    );
    let weapon = item(&engine, "w");
    assert!(weapon.get("equippedById").is_none() && weapon.get("equippedByName").is_none());
    assert_eq!(weapon["locked"], json!(true));
    assert!(hero(&engine, "ras")["equipment"].get("Weapon").is_none());

    run(
        &engine,
        "/system/setSettings",
        json!({ "settingUnlockOnUnequip": true }),
    );
    assert!(engine
        .run("/heroes/unequipItems", json!({ "ids": ["h", "nope", "a"] }))
        .is_err());
    assert_eq!(item(&engine, "h")["locked"], json!(false));
    assert_eq!(item(&engine, "a")["equippedById"], json!("ras"));
    // A piece nobody wears is still unlocked
    run(&engine, "/heroes/unequipItems", json!({ "ids": ["w"] }));
    assert_eq!(item(&engine, "w")["locked"], json!(false));

    // Whatever sits in the wearer's slot goes, even when it is another piece
    let other = piece(
        "b2",
        "Boots",
        "SpeedSet",
        json!({ "mainType": "Speed", "mainValue": 40 }),
    );
    run(&engine, "/items/addItems", json!({ "items": [other] }));
    run(
        &engine,
        "/items/editItems",
        json!({ "items": [{ "id": "b2", "gear": "Boots", "set": "SpeedSet", "equippedById": "ras",
        "augmentedStats": { "mainType": "Speed", "mainValue": 40 } }] }),
    );
    run(&engine, "/heroes/unequipItems", json!({ "ids": ["b2"] }));
    assert!(hero(&engine, "ras")["equipment"].get("Boots").is_none());
    assert_eq!(item(&engine, "b")["equippedById"], json!("ras"));
}

#[test]
fn a_fully_geared_hero_reads_the_hand_calculated_numbers() {
    let engine = engine();
    run(
        &engine,
        "/heroes/setBonusStats",
        json!({ "heroId": "ras", "atk": 100, "aeiAtkPercent": 10, "stars": "6" }),
    );
    let ras = equip_all(&engine, "ras");
    let expect = [
        ("atk", 2575),
        ("hp", 8335),
        ("def", 970),
        ("cr", 49),
        ("cd", 240),
        ("eff", 0),
        ("res", 0),
        ("spd", 197),
        ("dac", 0),
        ("cp", 63295),
        ("ehp", 35284),
        ("hpps", 1641),
        ("ehpps", 6950),
        ("dmg", 4341),
        ("dmgps", 855),
        ("mcdmg", 6180),
        ("mcdmgps", 1217),
        ("dmgh", 2000),
        ("dmgd", 2328),
        ("s1", 1927),
        ("s2", 833),
        ("s3", 0),
        // Gear scores: 79 + 20 + 10 + 19 + 0 + 24; bonus-stat score as in the calculation test
        ("score", 152),
        ("bs", 567),
        ("upgrades", 0),
        ("conversions", 0),
        ("priority", 0),
        ("index", 1),
    ];
    for (field, value) in expect {
        assert_eq!(ras[field], json!(value), "{field}");
    }
    assert!(ras.get("sets").is_none());
    assert_eq!(
        ras["skills"]["S1"][0],
        json!({
            "name": "S1 crit", "rate": 1, "pow": 1, "targets": 1, "selfHpScaling": 0, "selfAtkScaling": 0,
            "selfDefScaling": 0, "selfSpdScaling": 0, "increasedValue": 0, "extraSelfHpScaling": 0,
            "extraSelfDefScaling": 0, "extraSelfAtkScaling": 0, "cdmgIncrease": 0, "penetration": 0
        })
    );

    // Five stars uses the other base record: attack 800 x 1.1 + 100 + 525 + 20% and 65% of 800
    run(
        &engine,
        "/heroes/setBonusStats",
        json!({ "heroId": "ras", "atk": 100, "aeiAtkPercent": 10, "stars": "5" }),
    );
    let reply = run(
        &engine,
        "/heroes/getHeroById",
        json!({ "id": "ras", "useReforgeStats": true }),
    );
    assert_eq!(reply["hero"]["atk"], json!(2185));
    assert_eq!(reply["baseStats"]["atk"], json!(800));

    // The target defense setting reaches the skill rating: 2575 x 1.871 x 2.4 / (3000 / 300 + 1)
    run(
        &engine,
        "/heroes/setBonusStats",
        json!({ "heroId": "ras", "atk": 100, "aeiAtkPercent": 10 }),
    );
    run(&engine, "/system/setSettings", json!({ "settingPenDefense": 3000 }));
    assert_eq!(hero(&engine, "ras")["s1"], json!(1051));
}

#[test]
fn stored_damage_multipliers_take_over_from_skills() {
    let engine = engine();
    run(
        &engine,
        "/heroes/setHeroes",
        json!({ "heroes": [
        { "id": "ras", "name": "Ras", "stars": 6, "sets": [1, 2, 3], "dac": 9,
          "damageMultipliers": { "targets": [1, null, 1], "rate": [2, 1, 0], "crit": [1, 1, 0], "hitMulti": [0, 0, 1],
              "selfHpScaling": [0, 0, 0], "selfAtkScaling": [0, 0, 0], "selfDefScaling": [0, 0, 0], "selfSpdScaling": [0, 0, 0],
              "increasedValue": [0, 0, 0], "cdmgIncrease": [0, 0, 0], "support": [0, 0, 0],
              "extraSelfHpScaling": [0, 0, 0], "extraSelfAtkScaling": [0, 0, 0], "extraSelfDefScaling": [0, 0, 0] } }
    ] }),
    );
    // Stored as sent until the first read
    let ras = equip_all(&engine, "ras");
    // attack 1000 + 725 + 650 = 2375; S1: 2375 x 2 x 1.871 x 2.4 / 6 = 3554.9; S3 has no rate
    assert_eq!(
        (
            ras["atk"].clone(),
            ras["s1"].clone(),
            ras["s2"].clone(),
            ras["s3"].clone()
        ),
        (json!(2375), json!(3554), json!(0), json!(0))
    );
    assert!(ras.get("sets").is_none());
    assert_eq!(ras["dac"], json!(0));
    assert_eq!(ras["damageMultipliers"]["pow"], json!([1, 1, 1]));
    assert_eq!(ras["damageMultipliers"]["targets"], json!([1, null, 1]));
}

#[test]
fn a_hero_added_later_has_their_skills_at_once() {
    let engine = engine();
    run(
        &engine,
        "/heroes/addHeroes",
        json!({ "heroes": [{ "id": "new", "name": "Ras", "stars": 6, "path": "x" }] }),
    );
    let all = heroes(&engine, false);
    assert_eq!(ids(&all), vec!["ras", "mer", "new"]);
    assert_eq!(all[2]["index"], json!(3));
    assert!(all[2].get("path").is_none());
    assert_eq!(all[2]["equipment"], json!({}));
    assert_eq!(all[2]["builds"], json!([]));

    let geared = equip_all(&engine, "new");
    assert_eq!(
        (geared["atk"].clone(), geared["s1"].clone()),
        (json!(2375), json!(1777))
    );

    // A hero the game data lacks is not added, and neither are the ones sent with them
    let failed = engine.run(
        "/heroes/addHeroes",
        json!({ "heroes": [{ "id": "x", "name": "Ras" }, { "id": "y", "name": "Stranger" }] }),
    );
    assert!(failed.is_err());
    assert_eq!(ids(&heroes(&engine, false)), vec!["ras", "mer", "new"]);
}

#[test]
fn the_skill_variant_to_rate_can_be_chosen() {
    let engine = engine();
    let mut data = game_data();
    data["baseStatsByName"]["Ras"]["skills"]["S1"] = json!([
        { "name": "S1 crit", "rate": 1, "pow": 1, "targets": 1 },
        { "name": "S1 soulburn", "rate": 2, "pow": 1, "targets": 1 }
    ]);
    run(&engine, "/heroes/setBaseStats", data);
    let saved = heroes(&engine, true);
    run(&engine, "/heroes/setHeroes", json!({ "heroes": saved }));
    let before = equip_all(&engine, "ras")["s1"].as_i64().unwrap();
    assert_eq!(before, 1777);

    run(
        &engine,
        "/heroes/setSkillOptions",
        json!({ "heroId": "ras", "skillOptions": { "S1": { "skillEffect": "S1 soulburn" } } }),
    );
    let ras = hero(&engine, "ras");
    assert_eq!(ras["skillOptions"]["S1"]["skillEffect"], json!("S1 soulburn"));
    // Twice the rate, and no longer a crit
    assert_ne!(ras["s1"].as_i64().unwrap(), before);
    // A hero the engine does not hold is passed over
    run(
        &engine,
        "/heroes/setSkillOptions",
        json!({ "heroId": "nobody", "skillOptions": {} }),
    );
}

#[test]
fn setting_heroes_needs_game_data_for_each() {
    let engine = engine();
    let failed = engine.run(
        "/heroes/setHeroes",
        json!({ "heroes": [{ "id": "x", "name": "Ras" }, { "id": "y", "name": "Stranger" }] }),
    );
    assert!(failed.is_err());
    assert_eq!(ids(&heroes(&engine, false)), vec!["ras", "mer"]);

    // Skills sent with a hero are replaced by the game data's; a hero the data gives none ends up with none
    run(
        &engine,
        "/heroes/setHeroes",
        json!({ "heroes": [
        { "id": "m", "name": "Mercedes", "skills": { "S1": [{ "name": "made up" }] }, "index": 40 },
        { "id": "r", "name": "Ras" }
    ] }),
    );
    let all = heroes(&engine, false);
    assert!(all[0].get("skills").is_none());
    assert_eq!((all[0]["index"].clone(), all[1]["index"].clone()), (json!(1), json!(2)));
    assert_eq!(all[1]["skills"]["S2"][0]["name"], json!("S2 heal"));

    assert_eq!(run(&engine, "/heroes/setHeroes", json!({})), Value::Null);
    assert!(heroes(&engine, false).is_empty());
}

#[test]
fn asking_for_one_hero_returns_their_base_stats_too() {
    let engine = engine();
    assert_eq!(
        run(&engine, "/heroes/getHeroById", json!({ "id": "nobody" })),
        Value::Null
    );
    assert_eq!(run(&engine, "/heroes/getHeroById", json!({})), Value::Null);

    let reply = run(
        &engine,
        "/heroes/getHeroById",
        json!({ "id": "mer", "useReforgeStats": false }),
    );
    assert_eq!(reply["hero"]["name"], json!("Mercedes"));
    let base = reply["baseStats"].as_object().unwrap();
    assert_eq!(base["name"], json!("Mercedes"));
    assert_eq!(
        (
            base["atk"].clone(),
            base["hp"].clone(),
            base["spd"].clone(),
            base["cp"].clone()
        ),
        (json!(1187), json!(4491), json!(104), json!(0))
    );
    assert_eq!(base["bonusStats"]["bonusMaxAtkPercent"], json!(10));
    assert_eq!(base["bonusStats"]["overrideAtk"], json!(0));
    assert!(base.get("items").is_none() && base.get("id").is_none());
    // Twenty-eight numbers, the bonus block and the name
    assert_eq!(base.len(), 30);

    // A hero the game data no longer knows cannot be shown
    run(
        &engine,
        "/heroes/setBaseStats",
        json!({ "baseStatsByName": { "Ras": game_data()["baseStatsByName"]["Ras"] } }),
    );
    assert_eq!(run(&engine, "/heroes/getHeroById", json!({ "id": "mer" })), Value::Null);
    // ... but reads fine in the full list while not fully geared
    assert_eq!(heroes(&engine, false).len(), 2);
    equip_all(&engine, "ras");
    assert!(engine
        .run(
            "/heroes/equipItemsOnHero",
            json!({ "heroId": "mer", "itemIds": ["w", "h", "a", "n", "r", "b"] })
        )
        .is_err());
    assert!(engine.run("/heroes/getAllHeroes", json!({})).is_err());
}

#[test]
fn the_game_data_multiplier_applies_to_the_final_stat() {
    let engine = engine();
    let mer = equip_all(&engine, "mer");
    // (1187 + 525 + 20% and 65% of 1187) x 1.1 = 2993.05
    assert_eq!(mer["atk"], json!(2993));
}

#[test]
fn bonus_stats_overwrite_everything_they_cover() {
    let engine = engine();
    run(
        &engine,
        "/heroes/setBonusStats",
        json!({
            "heroId": "ras", "atk": 10, "hpPercent": 2.5, "speed": 3, "cr": 1.5, "aeiHp": 10.8, "aeiSpeed": 2,
            "finalDefMultiplier": 5, "artifactName": "Sword", "artifactLevel": "30", "imprintNumber": "7.2",
            "eeNumber": "8", "stars": "5", "artifactAttack": 99
        }),
    );
    let ras = hero(&engine, "ras");
    assert_eq!(
        (
            ras["bonusAtk"].clone(),
            ras["bonusHpPercent"].clone(),
            ras["bonusSpeed"].clone()
        ),
        (json!(10), json!(2.5), json!(3))
    );
    assert_eq!(ras["aeiHp"].to_string(), "10.8");
    assert_eq!(
        (
            ras["stars"].clone(),
            ras["artifactName"].clone(),
            ras["imprintNumber"].clone()
        ),
        (json!(5), json!("Sword"), json!("7.2"))
    );
    // No such artifact in the table: its stats read 0 whatever was sent
    assert_eq!(ras["artifactAttack"], json!(0));

    run(&engine, "/heroes/setBonusStats", json!({ "heroId": "ras", "def": 4 }));
    let ras = hero(&engine, "ras");
    assert_eq!(
        (
            ras["bonusAtk"].clone(),
            ras["bonusDef"].clone(),
            ras["aeiHp"].clone(),
            ras["stars"].clone()
        ),
        (json!(0), json!(4), json!(0), json!(0))
    );
    assert!(ras.get("artifactName").is_none() && ras.get("eeNumber").is_none());
    assert_eq!(
        run(
            &engine,
            "/heroes/setBonusStats",
            json!({ "heroId": "nobody", "atk": 1 })
        ),
        Value::Null
    );
    assert!(engine
        .run("/heroes/setBonusStats", json!({ "heroId": "ras", "atk": 1.5 }))
        .is_err());
}

#[test]
fn artifact_stats_are_worked_out_at_every_read() {
    let engine = engine();
    run(
        &engine,
        "/heroes/setArtifactStats",
        json!({ "artifactStatsByName": {
        "Sword": { "attack": 10, "health": 20, "defense": 0, "rarity": 5 },
        "Broken": { "attack": 10 }
    } }),
    );
    run(
        &engine,
        "/heroes/setBonusStats",
        json!({ "heroId": "ras", "artifactName": "Sword", "artifactLevel": "15", "artifactAttack": 1 }),
    );
    let ras = hero(&engine, "ras");
    assert_eq!(
        (
            ras["artifactAttack"].clone(),
            ras["artifactHealth"].clone(),
            ras["artifactDefense"].clone()
        ),
        (json!(70), json!(140), json!(0))
    );

    // The artifact's own stats are taken back out of the bonus-stat score. Without an artifact it would be
    // 66.7 + 137.5 + 61.67 + 35.2 + 102.6 + 144 = 547.67; the artifact takes off 140 / 5000 and 70 / 1000, as
    // percent: 2.8 + 7
    assert_eq!(equip_all(&engine, "ras")["bs"], json!(537));

    run(
        &engine,
        "/heroes/setBonusStats",
        json!({ "heroId": "ras", "artifactName": "Sword", "artifactLevel": "None" }),
    );
    assert_eq!(hero(&engine, "ras")["artifactAttack"], json!(10));
    run(
        &engine,
        "/heroes/setBonusStats",
        json!({ "heroId": "ras", "artifactName": "Broken", "artifactLevel": "3" }),
    );
    assert!(engine.run("/heroes/getAllHeroes", json!({})).is_err());
}

#[test]
fn stat_targets_are_kept_for_the_app_and_can_be_cleared() {
    let engine = engine();
    run(&engine, "/heroes/setStatTargets", json!({ "heroId": "ras", "statTargets": { "spd": 280, "cr": 100 } }));
    assert_eq!(hero(&engine, "ras")["statTargets"], json!({ "spd": 280, "cr": 100 }));
    run(&engine, "/heroes/setStatTargets", json!({ "heroId": "nobody", "statTargets": { "spd": 1 } }));
    run(&engine, "/heroes/setStatTargets", json!({ "heroId": "ras" }));
    assert!(hero(&engine, "ras").get("statTargets").is_none());
}

#[test]
fn mod_preferences_and_search_filters_are_kept_for_the_app() {
    let engine = engine();
    run(
        &engine,
        "/heroes/setModStats",
        json!({
            "heroId": "ras", "modGrade": "greater", "keepStatOptions": "neither", "rollQuality": 62.5, "limitRolls": 2,
            "keepStats": ["Speed", "Bogus"], "ignoreStats": [], "extra": 1
        }),
    );
    let ras = hero(&engine, "ras");
    assert_eq!(
        (
            ras["modGrade"].clone(),
            ras["rollQuality"].clone(),
            ras["limitRolls"].clone()
        ),
        (json!("greater"), json!(62.5), json!(2))
    );
    assert_eq!(
        (ras["keepStats"].clone(), ras["ignoreStats"].clone()),
        (json!(["Speed", null]), json!([]))
    );
    assert!(ras.get("discardStats").is_none());
    run(&engine, "/heroes/setModStats", json!({ "heroId": "ras" }));
    assert!(hero(&engine, "ras").get("modGrade").is_none());

    run(
        &engine,
        "/heroes/saveOptimizationRequest",
        json!({
            "hero": { "id": "ras", "name": "Somebody else", "bonusAtk": 999 }, "items": null, "inputSpdMinLimit": 200,
            "inputSetsOne": ["SpeedSet"], "inputPredictReforges": true, "enhanceLimit": 12, "setPermutationBits": [1]
        }),
    );
    let ras = hero(&engine, "ras");
    let saved = &ras["optimizationRequest"];
    assert_eq!(
        (saved["inputSpdMinLimit"].clone(), saved["inputSpdMaxLimit"].clone()),
        (json!(200), json!(2147483647))
    );
    assert_eq!(
        (saved["inputSetsOne"].clone(), saved["inputPredictReforges"].clone()),
        (json!(["SpeedSet"]), json!(true))
    );
    for dropped in ["hero", "items", "setPermutationBits", "damageMultipliers"] {
        assert!(saved.get(dropped).is_none(), "{dropped}");
    }
    assert_eq!((ras["name"].clone(), ras["bonusAtk"].clone()), (json!("Ras"), json!(0)));

    // No hero in the request, or an unknown one: nothing happens
    run(
        &engine,
        "/heroes/saveOptimizationRequest",
        json!({ "inputSpdMinLimit": 1 }),
    );
    run(
        &engine,
        "/heroes/saveOptimizationRequest",
        json!({ "hero": { "id": "nobody" }, "inputSpdMinLimit": 1 }),
    );
    assert_eq!(
        hero(&engine, "ras")["optimizationRequest"]["inputSpdMinLimit"],
        json!(200)
    );
    assert!(hero(&engine, "mer").get("optimizationRequest").is_none());
}

#[test]
fn saved_builds_are_told_apart_by_items_and_mods() {
    let engine = engine();
    let six = json!(["w", "h", "a", "n", "r", "b"]);
    let modded = json!([null, null, null, null, null,
        { "originalType": "Speed", "type": "CriticalHitChancePercent", "originalValue": 12, "value": 9, "index": 0 }]);
    run(
        &engine,
        "/heroes/addBuild",
        json!({ "heroId": "ras", "build": { "items": six, "name": "first", "atk": 1, "dac": 7, "sets": [9] } }),
    );
    // The same six pieces again: not added. With a mod: a different build.
    run(
        &engine,
        "/heroes/addBuild",
        json!({ "heroId": "ras", "build": { "items": six, "name": "again" } }),
    );
    run(
        &engine,
        "/heroes/addBuild",
        json!({ "heroId": "ras", "build": { "items": six, "mods": modded, "name": "modded" } }),
    );
    // Not six items, no hero, no build: ignored
    run(
        &engine,
        "/heroes/addBuild",
        json!({ "heroId": "ras", "build": { "items": ["w"], "name": "short" } }),
    );
    run(
        &engine,
        "/heroes/addBuild",
        json!({ "heroId": "nobody", "build": { "items": six } }),
    );
    run(&engine, "/heroes/addBuild", json!({ "heroId": "ras" }));
    run(&engine, "/heroes/addBuild", json!({ "build": { "items": six } }));

    let builds = hero(&engine, "ras")["builds"].as_array().unwrap().clone();
    assert_eq!(
        builds.iter().map(|build| build["name"].clone()).collect::<Vec<_>>(),
        vec![json!("first"), json!("modded")]
    );
    // Rated at the read: Ras with these six and no bonuses has attack 2375 and speed 197
    assert_eq!(
        (
            builds[0]["atk"].clone(),
            builds[0]["spd"].clone(),
            builds[0]["score"].clone()
        ),
        (json!(2375), json!(197), json!(152))
    );
    assert_eq!(
        (
            builds[0]["dac"].clone(),
            builds[0]["sets"].clone(),
            builds[0]["eq"].clone()
        ),
        (json!(7), json!([9]), json!(0))
    );
    // Current stats were asked for, so the mod changes nothing
    assert_eq!(
        (builds[1]["spd"].clone(), builds[1]["cr"].clone()),
        (json!(197), json!(49))
    );

    // With reforged stats the mod swaps 12 speed for 9 crit chance, on the modded build only
    let builds = heroes(&engine, true)[0]["builds"].as_array().unwrap().clone();
    assert_eq!(
        (builds[0]["spd"].clone(), builds[0]["cr"].clone()),
        (json!(197), json!(49))
    );
    assert_eq!(
        (
            builds[1]["spd"].clone(),
            builds[1]["cr"].clone(),
            builds[1]["score"].clone()
        ),
        (json!(185), json!(58), json!(152))
    );
    // The stored piece itself is untouched
    assert_eq!(item(&engine, "b")["reforgedStats"]["Speed"], json!(12));

    run(
        &engine,
        "/heroes/editBuild",
        json!({ "heroId": "ras", "build": { "items": six, "mods": modded, "name": "renamed", "atk": 5 } }),
    );
    run(
        &engine,
        "/heroes/editBuild",
        json!({ "heroId": "ras", "build": { "items": ["b", "r", "n", "a", "h", "w"], "name": "no match" } }),
    );
    let builds = hero(&engine, "ras")["builds"].as_array().unwrap().clone();
    assert_eq!(
        builds.iter().map(|build| build["name"].clone()).collect::<Vec<_>>(),
        vec![json!("first"), json!("renamed")]
    );
    run(
        &engine,
        "/heroes/editBuild",
        json!({ "heroId": "ras", "build": { "items": six } }),
    );
    assert!(hero(&engine, "ras")["builds"][0].get("name").is_none());

    run(
        &engine,
        "/heroes/removeBuild",
        json!({ "heroId": "ras", "build": { "items": six } }),
    );
    run(&engine, "/heroes/removeBuild", json!({ "heroId": "ras" }));
    let builds = hero(&engine, "ras")["builds"].as_array().unwrap().clone();
    assert_eq!(builds.len(), 1);
    assert_eq!(builds[0]["name"], json!("renamed"));
}

#[test]
fn builds_lose_their_place_when_a_piece_is_gone() {
    let engine = engine();
    let spare = piece(
        "b2",
        "Boots",
        "SpeedSet",
        json!({ "mainType": "Speed", "mainValue": 40 }),
    );
    run(&engine, "/items/addItems", json!({ "items": [spare] }));
    run(
        &engine,
        "/heroes/addBuild",
        json!({ "heroId": "ras", "build": { "items": ["w", "h", "a", "n", "r", "b"], "name": "keeps" } }),
    );
    run(
        &engine,
        "/heroes/addBuild",
        json!({ "heroId": "ras", "build": { "items": ["w", "h", "a", "n", "r", "b2"], "name": "goes" } }),
    );
    run(
        &engine,
        "/heroes/addBuild",
        json!({ "heroId": "ras", "build": { "items": ["w", "h", "a", "n", "r", "crafted-Boots"], "name": "crafted" } }),
    );
    assert_eq!(hero(&engine, "ras")["builds"].as_array().unwrap().len(), 2);

    equip_all(&engine, "ras");
    run(
        &engine,
        "/heroes/equipItemsOnHero",
        json!({ "heroId": "mer", "itemIds": ["b2"] }),
    );
    run(&engine, "/items/deleteItems", json!({ "ids": ["b2"] }));
    assert_eq!(ids(&items(&engine)), vec!["w", "h", "a", "n", "r", "b"]);
    let all = heroes(&engine, false);
    assert_eq!(all[0]["builds"].as_array().unwrap().len(), 1);
    assert_eq!(all[0]["builds"][0]["name"], json!("keeps"));
    assert_eq!(all[1]["equipment"], json!({}));

    // Deleting a worn piece empties the slot, so the hero reads all zeros again
    run(&engine, "/items/deleteItems", json!({ "ids": ["r"] }));
    let ras = hero(&engine, "ras");
    assert!(ras["equipment"].get("Ring").is_none());
    assert_eq!((ras["atk"].clone(), ras["builds"].clone()), (json!(0), json!([])));
}

#[test]
fn equipment_follows_the_item_list_by_id() {
    let engine = engine();
    equip_all(&engine, "ras");
    // The list is replaced: one piece comes back changed, one does not come back
    let mut pieces = six_pieces();
    pieces.remove(5);
    pieces[0]["augmentedStats"]["Attack"] = json!(100);
    pieces[0]["reforgedStats"]["Attack"] = json!(100);
    run(&engine, "/items/setItems", json!({ "items": pieces }));

    let ras = hero(&engine, "ras");
    // The weapon is the list's new version (and no longer says who wears it); the boots are as last seen
    assert_eq!(ras["equipment"]["Weapon"]["augmentedStats"]["Attack"], json!(100));
    assert!(ras["equipment"]["Weapon"].get("equippedById").is_none());
    assert_eq!(ras["equipment"]["Boots"]["equippedById"], json!("ras"));
    assert_eq!((ras["atk"].clone(), ras["spd"].clone()), (json!(2475), json!(197)));

    // A stray equipment key counts as a seventh piece, and the hero reads all zeros
    let mut saved = heroes(&engine, true);
    saved[0]["equipment"]["Cape"] = json!({ "id": "cape" });
    run(&engine, "/heroes/setHeroes", json!({ "heroes": saved }));
    let ras = hero(&engine, "ras");
    assert_eq!(ras["atk"], json!(0));
    assert_eq!(ras["equipment"]["null"]["id"], json!("cape"));
}

#[test]
fn removing_a_hero_frees_their_gear_and_renumbers_the_rest() {
    let engine = engine();
    equip_all(&engine, "ras");
    run(&engine, "/items/lockItems", json!({ "ids": ["w"] }));
    assert_eq!(
        run(&engine, "/heroes/removeHeroById", json!({ "id": "nobody" })),
        Value::Null
    );

    let reply = run(&engine, "/heroes/removeHeroById", json!({ "id": "ras" }));
    let left = reply["heroes"].as_array().unwrap();
    assert_eq!(ids(left), vec!["mer"]);
    assert_eq!(left[0]["index"], json!(1));
    let weapon = item(&engine, "w");
    assert!(weapon.get("equippedById").is_none() && weapon.get("equippedByName").is_none());
    assert_eq!(weapon["locked"], json!(true));

    // With the setting on, the gear is unlocked as it comes off
    run(
        &engine,
        "/system/setSettings",
        json!({ "settingUnlockOnUnequip": true }),
    );
    run(
        &engine,
        "/heroes/equipItemsOnHero",
        json!({ "heroId": "mer", "itemIds": ["w", "h"] }),
    );
    // A worn piece that has left the gear list stops the removal
    run(&engine, "/items/setItems", json!({ "items": six_pieces()[..1] }));
    run(&engine, "/items/lockItems", json!({ "ids": ["w"] }));
    assert!(engine.run("/heroes/removeHeroById", json!({ "id": "mer" })).is_err());
    assert_eq!(ids(&heroes(&engine, false)), vec!["mer"]);
    assert_eq!(item(&engine, "w")["locked"], json!(false));
}

#[test]
fn a_removal_stopped_by_an_unknown_hero_leaves_the_hero_without_gear() {
    let engine = engine();
    equip_all(&engine, "ras");
    // A hero the game data knew when they were added, and has since dropped
    let mut wider = game_data();
    wider["baseStatsByName"]["Nobody"] = wider["baseStatsByName"]["Mercedes"].clone();
    run(&engine, "/heroes/setBaseStats", wider);
    run(
        &engine,
        "/heroes/addHeroes",
        json!({ "heroes": [{ "id": "early", "name": "Ras" }, { "id": "stranger", "name": "Nobody" }, { "id": "late", "name": "Ras" }] }),
    );
    run(&engine, "/heroes/setBaseStats", game_data());
    assert_eq!(
        ids(&heroes(&engine, false)),
        vec!["ras", "mer", "early", "stranger", "late"]
    );

    // The others are numbered afresh before the hero leaves, and that stops at the one the game data lacks
    assert!(engine.run("/heroes/removeHeroById", json!({ "id": "mer" })).is_err());
    let after = heroes(&engine, false);
    assert_eq!(ids(&after), vec!["ras", "mer", "early", "stranger", "late"]);
    let numbers: Vec<&Value> = after.iter().map(|hero| &hero["index"]).collect();
    assert_eq!(numbers, vec![&json!(1), &json!(2), &json!(2), &json!(4), &json!(5)]);

    // By then the hero's gear is off, on the pieces and on the hero
    assert!(engine.run("/heroes/removeHeroById", json!({ "id": "ras" })).is_err());
    let ras = hero(&engine, "ras");
    assert_eq!(ras["equipment"], json!({}));
    assert_eq!(ras["atk"], json!(0));
    assert!(item(&engine, "w").get("equippedById").is_none());
}

/// Existing gear for the merge tests: a worn, locked weapon the game knows as 100, a locked helmet the game
/// has not been matched to yet, and an armor piece.
fn merge_setup() -> Engine {
    let engine = Engine::new();
    run(&engine, "/heroes/setBaseStats", game_data());
    let mut pieces = six_pieces();
    pieces.truncate(3);
    pieces[0]["ingameId"] = json!(100);
    pieces[0]["enhance"] = json!(12);
    pieces[0]["priority"] = json!(4);
    run(&engine, "/items/setItems", json!({ "items": pieces }));
    run(
        &engine,
        "/heroes/setHeroes",
        json!({ "heroes": [{ "id": "ras", "name": "Ras", "stars": 6 }] }),
    );
    run(
        &engine,
        "/heroes/equipItemsOnHero",
        json!({ "heroId": "ras", "itemIds": ["w", "a"] }),
    );
    run(&engine, "/items/lockItems", json!({ "ids": ["w", "h"] }));
    // The helmet claims a wearer who does not have it
    let mut helmet = six_pieces()[1].clone();
    helmet["equippedById"] = json!("ras");
    helmet["equippedByName"] = json!("Ras");
    helmet["locked"] = json!(true);
    run(&engine, "/items/editItems", json!({ "items": [helmet] }));
    engine
}

#[test]
fn merging_keeps_what_the_engine_knew_about_matched_pieces() {
    let engine = merge_setup();
    run(
        &engine,
        "/heroes/addBuild",
        json!({ "heroId": "ras", "build": { "items": ["w", "h", "a", "w", "h", "a"], "name": "old" } }),
    );
    run(
        &engine,
        "/heroes/addBuild",
        json!({ "heroId": "ras", "build": { "items": ["w", "h", "w", "h", "w", "h"], "name": "stays" } }),
    );

    // The weapon again, by game id: more enhanced, new stats, level and main stat unread
    let mut weapon = piece(
        "n1",
        "Weapon",
        "SpeedSet",
        json!({ "mainType": "Attack", "mainValue": 525, "AttackPercent": 24, "Speed": 14 }),
    );
    weapon["ingameId"] = json!("100");
    weapon["level"] = json!(0);
    weapon["main"] = json!({ "type": "Attack", "value": 0 });
    weapon["name"] = json!("Sharp Sword");
    weapon["locked"] = json!(false);
    // The helmet again, recognised by its stats
    let mut helmet = six_pieces()[1].clone();
    helmet["id"] = json!("n2");
    helmet["ingameId"] = json!("200");
    helmet["enhance"] = json!(9);
    // A new piece, and one below the enhance limit
    let mut boots = six_pieces()[5].clone();
    boots["id"] = json!("n3");
    boots["locked"] = json!(true);
    boots["equippedById"] = json!("ras");
    let mut low = six_pieces()[4].clone();
    low["id"] = json!("n4");
    low["enhance"] = json!(3);
    assert_eq!(
        run(
            &engine,
            "/items/mergeItems",
            json!({ "items": [weapon, helmet, boots, low], "enhanceLimit": 6 })
        ),
        Value::Null
    );

    let merged = items(&engine);
    // The armor matched nothing incoming and is gone; the low piece never took part
    assert_eq!(ids(&merged), vec!["w", "h", "n3"]);
    let weapon = &merged[0];
    assert_eq!(
        (
            weapon["enhance"].clone(),
            weapon["level"].clone(),
            weapon["name"].clone()
        ),
        (json!(15), json!(85), json!("Sharp Sword"))
    );
    assert_eq!(weapon["main"], json!({ "type": "Attack", "value": 525 }));
    assert_eq!(weapon["augmentedStats"]["AttackPercent"], json!(24));
    assert_eq!(
        (
            weapon["locked"].clone(),
            weapon["equippedById"].clone(),
            weapon["priority"].clone()
        ),
        (json!(true), json!("ras"), json!(4))
    );
    // 24 + 28
    assert_eq!(weapon["wss"], json!(52));
    let helmet = &merged[1];
    assert_eq!(
        (
            helmet["ingameId"].clone(),
            helmet["enhance"].clone(),
            helmet["locked"].clone()
        ),
        (json!("200"), json!(9), json!(true))
    );
    // Ras does not really wear the helmet, nor the new boots, so those labels are cleared
    assert!(helmet.get("equippedById").is_none() && helmet.get("equippedByName").is_none());
    let boots = &merged[2];
    assert!(boots.get("equippedById").is_none());
    assert_eq!(boots["locked"], json!(true));

    let ras = hero(&engine, "ras");
    assert_eq!(
        ras["equipment"].as_object().unwrap().keys().collect::<Vec<_>>(),
        vec!["Weapon"]
    );
    assert_eq!(ras["equipment"]["Weapon"]["enhance"], json!(15));
    assert_eq!(ras["builds"].as_array().unwrap().len(), 1);
    assert_eq!(ras["builds"][0]["name"], json!("stays"));
}

#[test]
fn merging_takes_a_read_level_and_main_stat_when_there_is_one() {
    let engine = merge_setup();
    let mut weapon = piece(
        "n1",
        "Weapon",
        "SpeedSet",
        json!({ "mainType": "Attack", "mainValue": 540 }),
    );
    weapon["ingameId"] = json!(100);
    weapon["level"] = json!(88);
    weapon["main"] = json!({ "type": "Attack", "value": 540, "rolls": 2 });
    run(
        &engine,
        "/items/mergeItems",
        json!({ "items": [weapon], "enhanceLimit": 0 }),
    );
    let merged = items(&engine);
    assert_eq!(ids(&merged), vec!["w"]);
    assert_eq!(
        (merged[0]["level"].clone(), merged[0]["main"].clone()),
        (json!(88), json!({ "type": "Attack", "value": 540, "rolls": 2 }))
    );

    // An incoming piece must say how far it is enhanced; a game-id match needs a level and a main stat
    assert!(engine
        .run(
            "/items/mergeItems",
            json!({ "items": [{ "id": "x", "set": "HitSet" }], "enhanceLimit": 0 })
        )
        .is_err());
    assert!(engine
        .run(
            "/items/mergeItems",
            json!({ "items": [{ "id": "x", "ingameId": "100", "enhance": 15 }], "enhanceLimit": 0 })
        )
        .is_err());
    assert_eq!(ids(&items(&engine)), vec!["w"]);
}

#[test]
fn a_merge_that_fails_keeps_what_it_had_already_changed() {
    let engine = merge_setup();
    // Known by its game id, changed, but with no level: everything but the level and main stat is copied
    let mut weapon = piece(
        "n1",
        "Weapon",
        "SpeedSet",
        json!({ "mainType": "Attack", "mainValue": 540, "Speed": 7 }),
    );
    weapon["ingameId"] = json!(100);
    weapon["name"] = json!("Renamed");
    weapon["ingameEquippedId"] = json!("900");
    weapon.as_object_mut().unwrap().remove("level");
    assert!(engine
        .run(
            "/items/mergeItems",
            json!({ "items": [weapon.clone()], "enhanceLimit": 0 })
        )
        .is_err());
    let kept = item(&engine, "w");
    assert_eq!(ids(&items(&engine)), vec!["w", "h", "a"]);
    assert_eq!(
        (kept["name"].clone(), kept["enhance"].clone()),
        (json!("Renamed"), json!(15))
    );
    assert_eq!(kept["augmentedStats"]["Speed"], json!(7));
    assert_eq!(kept["ingameEquippedId"], json!("900"));
    assert_eq!(
        (kept["level"].clone(), kept["main"]["value"].clone()),
        (json!(85), json!(525))
    );
    // The list was not replaced, so the piece was not scored again either: 20 + 10 × 2 + 20 × 8/7 + 10 × 1.6
    assert_eq!(kept["wss"], json!(79));

    // A later piece with no stats stops the merge when the result is scored: the list stays, but the known
    // piece before it has its new stats and the score that goes with them
    weapon["level"] = json!(85);
    weapon["augmentedStats"]["Speed"] = json!(20);
    let mut broken = piece("n2", "Ring", "HitSet", json!({ "mainType": "Attack", "mainValue": 1 }));
    broken.as_object_mut().unwrap().remove("augmentedStats");
    assert!(engine
        .run(
            "/items/mergeItems",
            json!({ "items": [weapon, broken], "enhanceLimit": 0 })
        )
        .is_err());
    assert_eq!(ids(&items(&engine)), vec!["w", "h", "a"]);
    assert_eq!(item(&engine, "w")["wss"], json!(40));
}

#[test]
fn merging_nothing_needs_no_enhance_limit() {
    let engine = merge_setup();
    // The limit is only missed once there is a piece to hold against it
    assert!(engine
        .run("/items/mergeItems", json!({ "items": [six_pieces()[0].clone()] }))
        .is_err());
    assert_eq!(items(&engine).len(), 3);
    assert_eq!(run(&engine, "/items/mergeItems", json!({ "items": [] })), Value::Null);
    assert!(items(&engine).is_empty());
}

#[test]
fn an_import_that_names_a_game_id_twice_lists_the_piece_once() {
    let engine = merge_setup();
    let mut first = six_pieces()[0].clone();
    first["id"] = json!("n1");
    first["ingameId"] = json!(100);
    first["enhance"] = json!(3);
    let mut second = first.clone();
    second["id"] = json!("n2");
    second["enhance"] = json!(6);
    run(
        &engine,
        "/items/mergeItems",
        json!({ "items": [first, second, six_pieces()[1]], "enhanceLimit": 0 }),
    );
    let listed = items(&engine);
    // One weapon, where it was first named and as it was last described
    assert_eq!(ids(&listed), vec!["w", "h"]);
    assert_eq!(listed[0]["enhance"], json!(6));
}

#[test]
fn an_incoming_twin_of_a_known_piece_is_a_piece_of_its_own() {
    // The weapon is known by its game id. Its twin, new to the engine, has the stats the weapon had before
    // this merge: it must not be taken for the weapon, whichever of the two the import names first.
    for twin_first in [false, true] {
        let engine = merge_setup();
        let mut by_id = piece(
            "n1",
            "Weapon",
            "SpeedSet",
            json!({ "mainType": "Attack", "mainValue": 525, "Speed": 20 }),
        );
        by_id["ingameId"] = json!("100");
        let mut twin = six_pieces()[0].clone();
        twin["id"] = json!("n2");
        twin["ingameId"] = json!("200");
        twin["enhance"] = json!(12);
        let incoming = if twin_first {
            json!([twin, by_id])
        } else {
            json!([by_id, twin])
        };
        run(
            &engine,
            "/items/mergeItems",
            json!({ "items": incoming, "enhanceLimit": 0 }),
        );
        let merged = items(&engine);
        let (weapon, twin) = if twin_first {
            (&merged[1], &merged[0])
        } else {
            (&merged[0], &merged[1])
        };
        // The weapon keeps its id and lock and takes the new stats; the twin is new, with its own stats
        assert_eq!(
            (weapon["id"].clone(), twin["id"].clone()),
            (json!("w"), json!("n2")),
            "{twin_first}"
        );
        assert_eq!(weapon["augmentedStats"]["Speed"], json!(20));
        assert_eq!(weapon["locked"], json!(true));
        assert_eq!(twin["augmentedStats"]["AttackPercent"], json!(20));
        assert_ne!(twin.get("locked"), Some(&json!(true)));
        // They no longer look alike, so neither is marked as a duplicate
        assert_eq!(weapon["duplicateId"], json!(""));
    }
}

#[test]
fn a_save_loads_back_to_the_same_state() {
    let engine = engine();
    run(
        &engine,
        "/heroes/setArtifactStats",
        json!({ "artifactStatsByName": { "Sword": { "attack": 10.8, "health": 20, "defense": 1 } } }),
    );
    run(
        &engine,
        "/heroes/setBonusStats",
        json!({ "heroId": "ras", "atk": 100, "aeiAtkPercent": 10.8, "cr": 0.1,
        "artifactName": "Sword", "artifactLevel": "30", "stars": "6" }),
    );
    equip_all(&engine, "ras");
    run(&engine, "/items/lockItems", json!({ "ids": ["w"] }));
    run(
        &engine,
        "/heroes/addBuild",
        json!({ "heroId": "ras", "build": { "items": ["w", "h", "a", "n", "r", "b"], "name": "saved" } }),
    );
    run(
        &engine,
        "/heroes/saveOptimizationRequest",
        json!({ "hero": { "id": "ras" }, "inputSetsOne": ["SpeedSet"] }),
    );
    // The app saves after every change, so by now every piece has had its duplicate marker worked out
    items(&engine);
    let saved_heroes = heroes(&engine, true);
    let saved_items = items(&engine);
    // Floats are written at their shortest
    let text = serde_json::to_string(&saved_heroes[0]).unwrap();
    assert!(
        text.contains("\"aeiAtkPercent\":10.8,") && text.contains("\"bonusCr\":0.1,"),
        "{text}"
    );

    let fresh = Engine::new();
    run(
        &fresh,
        "/heroes/setArtifactStats",
        json!({ "artifactStatsByName": { "Sword": { "attack": 10.8, "health": 20, "defense": 1 } } }),
    );
    run(&fresh, "/heroes/setBaseStats", game_data());
    // Heroes first or items first makes no difference
    run(&fresh, "/heroes/setHeroes", json!({ "heroes": saved_heroes }));
    run(&fresh, "/items/setItems", json!({ "items": saved_items }));
    assert_eq!(heroes(&fresh, true), saved_heroes);
    assert_eq!(items(&fresh), saved_items);
}

#[test]
fn a_search_can_take_what_it_needs_and_let_go() {
    let engine = engine();
    let base = engine.roster().base_for(Some("Ras"), 5).unwrap();
    assert_eq!(base.atk, 800);
    assert!(engine.roster().base_for(Some("Stranger"), 6).is_err());
    assert!(engine.roster().base_for(None, 6).is_err());
    // The lock is free again
    assert_eq!(engine.roster().heroes.len(), 2);
}
