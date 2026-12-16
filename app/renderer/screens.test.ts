// The rules behind the Gear, Heroes and Import screens.

import { describe, expect, test } from "bun:test";
import type { GameData, HeroInfo } from "../shared/api";
import { formFromItem, gearFormProblem, itemFromForm, matchesGear, noGearFilters } from "./gear/logic";
import { bonusFormFromHero, bonusRequest, exclusiveChoices, imprintChoices } from "./heroes/bonus";
import { convertScan, skillEnhancements } from "./importer/convert";
import { fillUnknownItems, heroUpdate, imprintValue } from "./importer/merge";
import type { Hero, Item } from "./optimizer/types";

const piece = (extra: Partial<Item> = {}): Item =>
  ({
    id: "a",
    gear: "Ring",
    set: "SpeedSet",
    rank: "Epic",
    level: 85,
    enhance: 15,
    main: { type: "HealthPercent", value: 60 },
    substats: [
      { type: "Speed", value: 12 },
      { type: "Attack", value: 40 },
      { type: "CriticalHitChancePercent", value: 8 },
      { type: "EffectivenessPercent", value: 10 },
    ],
    locked: false,
    ...extra,
  }) as Item;

describe("gear filters", () => {
  const with_ = (changes: object) => ({ ...noGearFilters(), ...changes });
  test("no filters shows everything", () => expect(matchesGear(piece(), noGearFilters())).toBe(true));
  test("type, set and main stat", () => {
    expect(matchesGear(piece(), with_({ slot: "Ring", set: "SpeedSet", main: "HealthPercent" }))).toBe(true);
    expect(matchesGear(piece(), with_({ slot: "Boots" }))).toBe(false);
    expect(matchesGear(piece(), with_({ set: "HitSet" }))).toBe(false);
  });
  test("a piece must have every chosen substat", () => {
    expect(matchesGear(piece(), with_({ substats: ["Speed", "Attack"] }))).toBe(true);
    expect(matchesGear(piece(), with_({ substats: ["Speed", "Defense"] }))).toBe(false);
  });
  test("enhance brackets cover three levels, and +15 only itself", () => {
    expect(matchesGear(piece({ enhance: 11 }), with_({ enhance: 9 }))).toBe(true);
    expect(matchesGear(piece({ enhance: 12 }), with_({ enhance: 9 }))).toBe(false);
    expect(matchesGear(piece({ enhance: 15 }), with_({ enhance: 15 }))).toBe(true);
  });
  test("level: exact, below 85, and unknown", () => {
    expect(matchesGear(piece({ level: 88 }), with_({ level: "88" }))).toBe(true);
    expect(matchesGear(piece({ level: 78 }), with_({ level: "<85" }))).toBe(true);
    expect(matchesGear(piece({ level: 85 }), with_({ level: "<85" }))).toBe(false);
    expect(matchesGear(piece({ level: 0 }), with_({ level: "0" }))).toBe(true);
  });
  test("equipped, locked and can-mod-to", () => {
    expect(matchesGear(piece({ equippedById: "h" }), with_({ status: "unequipped" }))).toBe(false);
    expect(matchesGear(piece({ locked: true }), with_({ status: "locked" }))).toBe(true);
    expect(matchesGear(piece({ allowedMods: "|Defense|Health|" }), with_({ modTo: "Health" }))).toBe(true);
    expect(matchesGear(piece({ allowedMods: "|Defense|" }), with_({ modTo: "Health" }))).toBe(false);
  });
  test("search matches words in any order", () => expect(matchesGear(piece({ equippedByName: "Ras" }), with_({ search: "ras ring" }))).toBe(true));
});

describe("gear form", () => {
  test("round trip keeps the piece and its id", () => {
    const item = itemFromForm(formFromItem(piece()), piece(), true);
    expect(item.id).toBe("a");
    expect(item.main).toMatchObject({ type: "HealthPercent", value: 60 });
    expect(item.substats.map((stat) => [stat.type, stat.value])).toEqual([
      ["Speed", 12],
      ["Attack", 40],
      ["CriticalHitChancePercent", 8],
      ["EffectivenessPercent", 10],
    ]);
    expect(item.augmentedStats?.Speed).toBe(12);
  });
  test("a duplicate gets a new id", () => expect(itemFromForm(formFromItem(piece()), piece(), false).id).not.toBe("a"));
  test("problems are caught before saving", () => {
    const form = formFromItem(piece());
    expect(gearFormProblem(form)).toBeNull();
    expect(gearFormProblem({ ...form, enhance: "16" })).toContain("0 to 15");
    expect(gearFormProblem({ ...form, substats: form.substats.slice(0, 3).concat({ type: "", value: "", modified: false }) })).toContain("four substats");
    expect(gearFormProblem({ ...form, main: { type: "Speed", value: "45" } })).toContain("main stat");
    expect(gearFormProblem({ ...form, set: "" })).toContain("set");
  });
});

const info = { name: "Test", code: "c1", attribute: "fire", role: "knight", rarity: 5, imprint: { type: "att_rate", grades: { A: 0.072, B: 0.054, S: 0.09, SS: 0.108, SSS: 0.126 } }, exclusiveEquipment: { type: "speed", value: 4 } } as unknown as HeroInfo;
const game = { heroes: { Test: info }, artifacts: { Sword: { attack: 20, health: 30, defense: 0, code: "ef1" } }, fresh: true } as unknown as GameData;
const hero = (extra: object = {}) => ({ id: "h1", name: "Test", stars: 6, equipment: {}, ...extra }) as unknown as Hero;

describe("bonus stats", () => {
  test("imprint grades are listed lowest first, in percent", () => {
    expect(imprintChoices(info).map((choice) => choice.value)).toEqual(["5.4", "7.2", "9", "10.8", "12.6"]);
    expect(imprintChoices(info)[0].label).toBe("B: 5.4 Attack %");
  });
  test("exclusive equipment runs from its base to double", () => expect(exclusiveChoices(info).map((choice) => choice.value)).toEqual(["4", "5", "6", "7", "8"]));
  test("the request adds imprint, artifact and exclusive equipment into the totals", () => {
    const form = { ...bonusFormFromHero(hero()), artifactName: "Sword", artifactLevel: "30", imprintNumber: "9", eeNumber: "6" };
    form.typed.speed = "5";
    const body = bonusRequest(form, "h1", info, game);
    expect(body).toMatchObject({ heroId: "h1", speed: 5, atk: 0, aeiAtkPercent: 9, aeiSpeed: 6, imprintNumber: "9", eeNumber: "6", artifactName: "Sword", artifactLevel: "30", stars: "6" });
    expect(body.aeiAtk).toBeGreaterThan(0);
    expect(body.aeiAtk).toBe(body.artifactAttack);
  });
  test("nothing set sends zeros and None", () => {
    expect(bonusRequest(bonusFormFromHero(hero()), "h1", info, game)).toMatchObject({ aeiAtkPercent: 0, aeiSpeed: 0, aeiAtk: 0, artifactName: "None", artifactLevel: "None", imprintNumber: "None", eeNumber: "None" });
  });
});

describe("scan conversion", () => {
  const reply = {
    status: "SUCCESS",
    data: [
      // Epic at +15: 4 starting lines, 5 rolls, then reforge ("u") and gem ("c") lines
      { id: 11, code: "ecw6r_u", f: "set_speed", g: 5, level: 85, type: "ring", p: 900, mainStatValue: 0.6, op: [["max_hp_rate", 0.12], ["speed", 4], ["att", 20], ["cri", 0.04], ["acc", 0.05], ["speed", 3], ["speed", 4], ["cri", 0.04], ["att", 20], ["acc", 0.05], ["speed", 1, "u"], ["acc", 0.02, "c", "x"]] },
      // Heroic at +3, named by the last letter of its code
      { id: 12, code: "ecb5b", f: "set_cri", g: 4, p: 0, mainStatValue: 30, op: [["speed", 7], ["att_rate", 0.05], ["def", 20], ["max_hp", 150], ["res", 0.06]] },
      { id: 13, code: "ef1", g: 4, p: 900, sk: 3, e: 10, op: [["att", 1]] },
      { id: 14, code: "exc1", g: 4, p: 900, op: [["speed", 6]] },
    ],
    units: [[{ id: 1 }], [{ id: 900, code: "c1", g: 6, z: 6, d: 2, opt: 21 }, { id: 901, name: "Nobody Known", g: 5 }, { code: "c1" }]],
  };
  const scan = convertScan(reply, game, 0);
  test("gear fields", () => {
    expect(scan.items.map((item) => [item.gear, item.set, item.rank, item.enhance, item.level])).toEqual([
      ["Ring", "SpeedSet", "Epic", 15, 85],
      ["Boots", "CriticalSet", "Heroic", 3, 0],
    ]);
    expect(scan.items[0].main).toEqual({ type: "HealthPercent", value: 60 });
    expect(scan.items[0].ingameId).toBe(11);
    expect(scan.items[0].ingameEquippedId).toBe("900");
    expect(scan.unreadable).toBe(1);
  });
  test("gear the service doesn't know yet gets its level and main stat from the game's own numbers", () => {
    const fresh = (piece: object) => convertScan({ status: "SUCCESS", data: [{ id: 1, f: "set_speed", g: 5, p: 0, ...piece }], units: [[]] }, game, 0).items[0];
    const rolls = [["speed", 4], ["cri", 0.04], ["acc", 0.05], ["res", 0.05]];
    const nine = [...rolls, ...rolls, ["speed", 2]];
    // +15 level 88 weapon and ring
    expect(fresh({ code: "eah34w", op: [["att", 103], ...nine] })).toMatchObject({ gear: "Weapon", level: 88, enhance: 15, main: { type: "Attack", value: 515 } });
    expect(fresh({ code: "ewc26r", op: [["att_rate", 0.13], ...nine] })).toMatchObject({ gear: "Ring", level: 88, main: { type: "AttackPercent", value: 65 } });
    // The same start is level 90 once reforged
    expect(fresh({ code: "ewc26r", op: [["att_rate", 0.13], ...nine, ["speed", 2, "u"]] }).level).toBe(90);
    // Level 85, not enhanced: the main stat is still what it started as
    expect(fresh({ code: "zz9h", op: [["max_hp", 540], ...rolls] })).toMatchObject({ gear: "Helmet", level: 85, enhance: 0, main: { type: "Health", value: 540 } });
    // A main stat from no known tier stays unknown instead of being guessed
    expect(fresh({ code: "zz9b", op: [["speed", 7], ...rolls] }).level).toBe(0);
  });
  test("substat lines of one stat add up; reforge and gem lines aren't rolls", () => {
    expect(scan.items[0].substats).toEqual([
      { type: "Speed", value: 12, rolls: 3, modified: undefined },
      { type: "Attack", value: 40, rolls: 2, modified: undefined },
      { type: "CriticalHitChancePercent", value: 8, rolls: 2, modified: undefined },
      { type: "EffectivenessPercent", value: 12, rolls: 2, modified: true },
    ]);
  });
  test("the enhance limit leaves pieces out", () => {
    const limited = convertScan(reply, game, 6);
    expect(limited.items.length).toBe(1);
    expect(limited.skipped).toBe(1);
  });
  test("heroes come from the longest list, named by code, with artifact and exclusive equipment", () => {
    expect(scan.heroes.map((entry) => entry.name)).toEqual(["Test", "Nobody Known"]);
    expect(scan.heroes[0]).toMatchObject({ stars: 6, ingameArtifact: { code: "ef1", limitBreaks: 3 }, ingameEe: { code: "exc1", type: "speed", value: 6 } });
    expect(scan.heroes[1]).toMatchObject({ ingameArtifact: null, ingameEe: null });
  });
  test("a failed reply is refused", () => expect(() => convertScan({ status: "ERROR" }, game, 0)).toThrow());

  test("a paired hero takes the game's artifact, imprint and exclusive equipment", () => {
    const update = heroUpdate(hero({ bonusSpeed: 3 }), scan.heroes[0], info, game)!;
    // Grade 2 of B, A, S... is A; three limit breaks is level 24
    expect(update.request).toMatchObject({ heroId: "h1", speed: 3, imprintNumber: "7.2", aeiAtkPercent: 7.2, eeNumber: "6", aeiSpeed: 6, artifactName: "Sword", artifactLevel: "24", stars: "6" });
  });
  test("no request when nothing changed", () => {
    const same = hero({ imprintNumber: "7.2", eeNumber: "6", artifactName: "Sword", artifactLevel: "24" });
    expect(heroUpdate(same, scan.heroes[0], info, game)).toBeNull();
  });
  test("an imprint in release mode gives the hero nothing", () => {
    const update = heroUpdate(hero({ imprintNumber: "7.2", eeNumber: "6", artifactName: "Sword", artifactLevel: "24" }), { ...scan.heroes[0], opt: 11 }, info, game)!;
    expect(update.request.imprintNumber).toBe("None");
  });
  test("skill enhancements are added up across skills", () => {
    expect([skillEnhancements([5, 5, 5]), skillEnhancements([null, 3]), skillEnhancements([7, 6, 2]), skillEnhancements(undefined)]).toEqual([15, 3, 15, 0]);
  });
  test("a paired hero takes the game's skill enhancements", () => {
    const same = hero({ imprintNumber: "7.2", eeNumber: "6", artifactName: "Sword", artifactLevel: "24" });
    const update = heroUpdate(same, { ...scan.heroes[0], skillEnhancements: 15 }, info, game)!;
    expect(update.request.skillEnhancements).toBe(15);
    expect(heroUpdate({ ...same, skillEnhancements: 15 }, { ...scan.heroes[0], skillEnhancements: 15 }, info, game)).toBeNull();
  });
});

describe("merge helpers", () => {
  test("imprint grade numbers count from the hero's lowest grade and stop at the top", () => {
    expect(imprintValue(info, 1)).toBe("5.4");
    expect(imprintValue(info, 5)).toBe("12.6");
    expect(imprintValue(info, 9)).toBe("12.6");
    expect(imprintValue(info, 0)).toBe("None");
    expect(imprintValue({ ...info, imprint: undefined }, 2)).toBeUndefined();
  });
  test("a piece fixed by hand keeps its level and main stat", () => {
    const scanned = [piece({ id: "x", ingameId: 5, level: 0, main: { type: "HealthPercent", value: 0 } })];
    expect(fillUnknownItems(scanned, [piece({ id: "old", ingameId: 5, level: 88, main: { type: "HealthPercent", value: 65 } })])).toBe(1);
    expect(scanned[0]).toMatchObject({ level: 88, main: { type: "HealthPercent", value: 65 } });
  });
  test("with a new game id, a piece is matched by stats only when one candidate fits", () => {
    const fresh = () => [piece({ id: "x", ingameId: 6, level: 0, main: { type: "HealthPercent", value: 0 } })];
    const fixed = (id: string) => piece({ id, ingameId: 99, level: 88, main: { type: "HealthPercent", value: 65 } });
    const one = fresh();
    expect(fillUnknownItems(one, [fixed("old")])).toBe(1);
    const two = fresh();
    expect(fillUnknownItems(two, [fixed("old"), { ...fixed("other"), ingameId: 98 }])).toBe(0);
    expect(two[0].level).toBe(0);
  });
});
