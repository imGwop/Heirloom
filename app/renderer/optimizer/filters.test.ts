import { describe, expect, test } from "bun:test";
import { artifactStats, craftPermutations, defaultFilters, filterItems, filtersFromSaved, permutations, setFormat, toParams } from "./filters";
import { chipsFromSlots, completedSets, stepTwoPiece, toggleFourPiece, type SetSlots } from "./sets";
import { applyMods, modSettings, withMod, type ModSettings } from "./mods";
import type { Hero, Item } from "./types";

const emptyStats = { Attack: 0, AttackPercent: 0, Health: 0, HealthPercent: 0, Defense: 0, DefensePercent: 0, Speed: 0, CriticalHitChancePercent: 0, CriticalHitDamagePercent: 0, EffectivenessPercent: 0, EffectResistancePercent: 0 };

function item(id: string, gear: Item["gear"], set: string, extra: Partial<Item> = {}, speed = 0): Item {
  const stats = { ...emptyStats, Speed: speed, mainType: "Attack", mainValue: 500 };
  return { id, gear, set, rank: "Epic", enhance: 15, level: 85, main: { type: "Attack", value: 500 }, substats: [], augmentedStats: stats, reforgedStats: stats, locked: false, wss: 60, reforgedWss: 60, ...extra };
}

const hero = { id: "hero-1", name: "Test", equipment: {} } as unknown as Hero;
const base = { atk: 1000, hp: 5000, def: 500 };

describe("setFormat", () => {
  test("no sets", () => expect(setFormat([[], [], []])).toBe(0));
  test("4-piece with a second set", () => expect(setFormat([["SpeedSet"], ["CriticalSet"], []])).toBe(1));
  test("4-piece alone", () => expect(setFormat([["SpeedSet"], [], []])).toBe(2));
  test("one, two and three 2-piece sets", () => {
    expect(setFormat([["HealthSet"], [], []])).toBe(3);
    expect(setFormat([["HealthSet"], ["HitSet"], []])).toBe(4);
    expect(setFormat([["HealthSet"], ["HitSet"], ["ResistSet"]])).toBe(5);
  });
  test("gaps and mixed first slot are refused", () => {
    expect(() => setFormat([[], ["HitSet"], []])).toThrow();
    expect(() => setFormat([["SpeedSet", "HitSet"], [], []])).toThrow();
    expect(() => setFormat([["HealthSet"], [], ["HitSet"]])).toThrow();
  });
});

test("artifact stats keep the tenths the game hides", () => {
  const game = { heroes: {}, artifacts: { "3F": { attack: 9, health: 76, defense: 0 } }, fresh: false };
  expect(artifactStats(game, "3F", "30")).toEqual({ attack: 117, health: 988, defense: 0 });
  expect(artifactStats(game, "3F", "15")).toEqual({ attack: 63, health: 532, defense: 0 });
  expect(artifactStats(game, "3F", "None")).toEqual({ attack: 0, health: 0, defense: 0 });
});

test("saved filters survive a round trip, and the engine's filled-in limits read as empty", () => {
  const saved = { inputPredictReforges: true, inputAllowLockedItems: true, inputSetsOne: ["SpeedSet"], inputSetsTwo: [], inputSetsThree: [], inputExcludeSet: ["RageSet"], inputNecklaceStat: ["CriticalHitChancePercent"], inputAtkMinLimit: 2800, inputAtkMaxLimit: 2147483647, inputSpdMinLimit: 0, inputMinCpLimit: 60000, inputMaxDmgHLimit: 9000, inputSpdPriority: 3, inputFilterPriority: 40, enhanceLimit: ["12"] };
  const filters = filtersFromSaved(saved);
  expect(filters.stats.atk).toEqual({ min: 2800, max: undefined });
  expect(filters.stats.spd).toEqual({ min: undefined, max: undefined });
  const params = toParams(filters);
  expect(params.inputAtkMinLimit).toBe(2800);
  expect(params.inputMinCpLimit).toBe(60000);
  expect(params.inputMaxDmgHLimit).toBe(9000);
  expect(params.inputSpdPriority).toBe(3);
  expect(params.inputFilterPriority).toBe(40);
  expect(params.enhanceLimit).toEqual(["12"]);
  expect(params.inputSetsOne).toEqual(["SpeedSet"]);
  expect(params.inputExcludeSet).toEqual(["RageSet"]);
  expect(params.setFormat).toBe(2);
  expect(params.inputOrderedHeroPriority).toBe(false);
});

describe("filterItems", () => {
  const items = [
    item("free", "Weapon", "SpeedSet"),
    item("other-hero", "Weapon", "SpeedSet", { equippedById: "hero-2" }),
    item("own", "Weapon", "AttackSet", { equippedById: "hero-1", locked: true }),
    item("locked", "Weapon", "SpeedSet", { locked: true }),
    item("low", "Weapon", "SpeedSet", { enhance: 9 }),
    item("unread", "Weapon", "SpeedSet", { reforgedWss: 0 }),
  ];
  const ids = (filters = defaultFilters()) => filterItems(items, filters, hero, base).map((entry) => entry.id);

  test("by default leaves out other heroes' gear, locked gear and unreadable pieces, but keeps the hero's own", () => expect(ids()).toEqual(["free", "own", "low"]));
  test("allowing equipped and locked gear", () => expect(ids({ ...defaultFilters(), allowEquipped: true, allowLocked: true })).toEqual(["free", "other-hero", "own", "locked", "low"]));
  test("enhance limit", () => expect(ids({ ...defaultFilters(), enhanceLimit: 12 })).toEqual(["free", "own"]));
  test("excluded sets", () => expect(ids({ ...defaultFilters(), excludeSets: ["AttackSet"] })).toEqual(["free", "low"]));
  test("each piece carries its own id as mod id", () => expect(filterItems(items, defaultFilters(), hero, base)[0].modId).toBe("free"));

  test("top percent keeps the best share of all gear in the slot by priority", () => {
    const boots = [1, 2, 3, 4].map((speed) => item("b" + speed, "Boots", "SpeedSet", {}, speed * 4));
    const filters = { ...defaultFilters(), topPercent: 50, priority: { ...defaultFilters().priority, spd: 3 } };
    expect(filterItems(boots, filters, hero, base).map((entry) => entry.id)).toEqual(["b4", "b3"]);
  });
});

test("permutations multiplies the pieces per slot, and is 0 when a slot is empty", () => {
  const all = (["Weapon", "Helmet", "Armor", "Necklace", "Ring", "Boots"] as const).flatMap((gear) => [item(gear + "1", gear, "SpeedSet"), item(gear + "2", gear, "SpeedSet")]);
  expect(permutations(all)).toBe(64);
  expect(permutations(all.filter((entry) => entry.gear !== "Ring"))).toBe(0);
});

describe("set chips", () => {
  const none: SetSlots = [[], [], []];
  test("a 4-piece set takes the first slot and replaces another", () => {
    const speed = toggleFourPiece(none, "SpeedSet");
    expect(speed).toEqual([["SpeedSet"], [], []]);
    expect(toggleFourPiece(speed, "AttackSet")).toEqual([["AttackSet"], [], []]);
    expect(toggleFourPiece(speed, "SpeedSet")).toEqual(none);
  });
  test("next to a 4-piece set, 2-piece sets are alternatives in the second slot", () => {
    let slots = toggleFourPiece(none, "SpeedSet");
    slots = stepTwoPiece(slots, "HealthSet", 1)!;
    slots = stepTwoPiece(slots, "ImmunitySet", 1)!;
    expect(slots).toEqual([["SpeedSet"], ["HealthSet", "ImmunitySet"], []]);
    expect(stepTwoPiece(slots, "HealthSet", 1)).toEqual([["SpeedSet"], ["ImmunitySet"], []]);
  });
  test("without a 4-piece set, each copy takes its own slot and only three fit", () => {
    let slots = stepTwoPiece(none, "HealthSet", 1)!;
    slots = stepTwoPiece(slots, "HealthSet", 1)!;
    slots = stepTwoPiece(slots, "ImmunitySet", 1)!;
    expect(slots).toEqual([["HealthSet"], ["HealthSet"], ["ImmunitySet"]]);
    expect(chipsFromSlots(slots)).toEqual({ four: null, twos: { HealthSet: 2, ImmunitySet: 1 } });
    expect(stepTwoPiece(slots, "HitSet", 1)).toBeNull();
    expect(stepTwoPiece(slots, "ImmunitySet", 1)).toEqual([["HealthSet"], ["HealthSet"], []]);
  });
  test("removing a 4-piece set keeps only the 2-piece sets that fit", () => {
    const slots: SetSlots = [["SpeedSet"], ["HealthSet", "DefenseSet", "CriticalSet", "HitSet"], []];
    expect(toggleFourPiece(slots, "SpeedSet")).toEqual([["HealthSet"], ["DefenseSet"], ["CriticalSet"]]);
  });
  test("a result row's piece counts become its completed sets, 4-piece first", () => {
    const counts = new Array(24).fill(0);
    counts[0] = 2; // Health
    counts[3] = 4; // Speed
    expect(completedSets(counts)).toEqual(["SpeedSet", "HealthSet"]);
    counts[3] = 0;
    counts[0] = 6;
    expect(completedSets(counts)).toEqual(["HealthSet", "HealthSet", "HealthSet"]);
  });
});

describe("hero library", () => {
  const { parseBuilds, statImportance, percentileOf, roundFilterValue, applyLibrary, topShare } = require("./library") as typeof import("./library");
  const game = {
    heroes: { Test: { name: "Test", code: "c1", attribute: "fire", role: "mage", rarity: 5, skills: { S1: [], S2: [], S3: [] }, libraryBase: { atk: 1000, def: 600, hp: 5000, spd: 110, chc: 15, chd: 150, eff: 0, efr: 0 } } },
    artifacts: {},
    fresh: false,
  };
  // Speed set: 110 base + 27 from the set. The fast build puts 100 more speed in gear.
  const row = (spd: number, gs: number, atk = 2000) => ({ atk, def: 910, hp: 7835, spd, chc: 15, chd: 150, eff: 0, efr: 0, gs, artifactCode: "x", sets: { set_speed: 4, set_cri: 2 } });
  const builds = parseBuilds([row(237, 400), row(217, 380), row(227, 420), row(207, 300)], game, "Test");

  test("rows become builds sorted by gear score, with their sets and gear investment", () => {
    expect(builds.map((build) => build.gs)).toEqual([420, 400, 380, 300]);
    expect(builds[0].sets).toEqual(["SpeedSet", "CriticalSet"]);
    expect(builds[0].investment!.spd).toBe((227 - 110 - 27) * 2);
    expect(builds[0].investment!.def).toBe(0);
    expect(topShare(builds, 50).length).toBe(2);
  });
  test("speed and attack come out as the key stats", () => {
    const importance = statImportance(builds)!;
    expect(importance.filter((entry) => entry.key).map((entry) => entry.stat).sort()).toEqual(["atk", "spd"]);
    expect(importance.find((entry) => entry.stat === "spd")!.priority).toBe(3);
  });
  test("percentiles and rounding", () => {
    expect(percentileOf(builds, "spd", 25)).toBe(217);
    expect(roundFilterValue(217, "spd")).toBe(215);
    expect(roundFilterValue(23456, "hp")).toBe(23000);
    expect(roundFilterValue(104, "cr")).toBe(100);
  });
  test("applying sets key-stat minimums, clears the others, and takes the picked sets", () => {
    const filters = { ...defaultFilters(), stats: { ...defaultFilters().stats, hp: { min: 9999 } } };
    const applied = applyLibrary(filters, builds, 25, "SpeedSet,CriticalSet")!;
    expect(applied.stats.spd.min).toBe(215);
    expect(applied.stats.hp.min).toBeUndefined();
    expect(applied.sets).toEqual([["SpeedSet"], ["CriticalSet"], []]);
    expect(applied.priority.spd).toBe(3);
  });
});

test("epic gear only leaves out other ranks", () => {
  const pool = [item("epic", "Weapon", "SpeedSet"), item("heroic", "Weapon", "SpeedSet", { rank: "Heroic" })];
  expect(filterItems(pool, { ...defaultFilters(), epicOnly: true }, hero, base).map((entry) => entry.id)).toEqual(["epic"]);
  expect(toParams({ ...defaultFilters(), epicOnly: true, craftPiece: true })).toMatchObject({ inputEpicGearOnly: true, inputCraftPiece: true });
});

test("a craft search checks each slot crafted once with the other five from owned gear", () => {
  const slots = ["Weapon", "Helmet", "Armor", "Necklace", "Ring", "Boots"] as const;
  const pool = slots.flatMap((gear) => [item(gear + "1", gear, "SpeedSet"), item(gear + "2", gear, "SpeedSet")]);
  expect(craftPermutations(pool, hero, false)).toBe(6 * 32);
  const wearingAllButRing = { ...hero, equipment: Object.fromEntries(slots.filter((slot) => slot !== "Ring").map((slot) => [slot, pool[0]])) } as unknown as Hero;
  expect(craftPermutations(pool, wearingAllButRing, true)).toBe(32);
});

describe("substat mods", () => {
  const settings: ModSettings = { keepStats: ["Speed"], ignoreStats: ["Health"], discardStats: ["Defense", "EffectResistancePercent"], modGrade: "greater", keepStatOptions: "neverReplace", rollQuality: 50, limitRolls: 2 };
  const piece = (extra: Partial<Item> = {}) =>
    item("ring", "Ring", "SpeedSet", {
      level: 90,
      substats: [
        { type: "Defense", value: 40, rolls: 1 },
        { type: "Health", value: 200, rolls: 1 },
        { type: "EffectResistancePercent", value: 20, rolls: 3 },
        { type: "CriticalHitChancePercent", value: 4, rolls: 1 },
      ],
      ...extra,
    });

  test("swaps an unwanted low-roll substat for a wanted one and keeps the original piece", () => {
    const pool = applyMods([piece()], settings);
    expect(pool.map((entry) => entry.upgradeable)).toEqual([0, 1]);
    expect(pool[0].modId).toBe("ring");
    expect(pool[1].modId).not.toBe("ring");
    // Only Defense qualifies: Health is left alone, Resist has too many rolls, Crit chance isn't listed as unwanted
    expect(pool[1].mod).toEqual({ originalType: "Defense", originalValue: 40, type: "Speed", value: 3, index: 0 });
    expect(pool[1].reforgedStats.Speed).toBe(3);
    expect(pool[1].reforgedStats.Defense).toBe(0);
    expect(withMod(piece(), pool[1].mod).substats[0]).toMatchObject({ type: "Speed", value: 3, swappedFrom: { type: "Defense", value: 40 } });
  });

  test("leaves pieces that aren't +15, already have the stat, or have it as their main stat", () => {
    expect(applyMods([piece({ enhance: 12 })], settings)).toHaveLength(1);
    expect(applyMods([piece({ main: { type: "Speed", value: 45 } })], settings)).toHaveLength(1);
    const withSpeed = piece();
    withSpeed.substats[3] = { type: "Speed", value: 2, rolls: 1 };
    expect(applyMods([withSpeed], settings)).toHaveLength(1);
    // Allowed to replace wanted with wanted: the low speed roll itself can be rerolled higher
    expect(applyMods([withSpeed], { ...settings, keepStatOptions: "replace" }).map((entry) => entry.mod?.index)).toEqual([undefined, 3]);
  });

  test("a weapon never gets defense and armor never gets attack", () => {
    const wanted = { ...settings, keepStats: ["DefensePercent", "AttackPercent"], discardStats: ["EffectResistancePercent"], limitRolls: 3 };
    expect(applyMods([piece({ gear: "Weapon" })], wanted).map((entry) => entry.mod?.type)).toEqual([undefined, "AttackPercent"]);
    expect(applyMods([piece({ gear: "Armor" })], wanted).map((entry) => entry.mod?.type)).toEqual([undefined, "DefensePercent"]);
  });

  test("a hero with nothing saved gets the old defaults", () => {
    expect(modSettings(hero)).toMatchObject({ keepStats: [], discardStats: [], modGrade: "greater", rollQuality: 50, limitRolls: 2, keepStatOptions: "neverReplace" });
    expect(modSettings(hero).ignoreStats).toHaveLength(11);
    expect(filtersFromSaved({ inputSubstatMods: true, inputPredictReforges: false })).toMatchObject({ substatMods: true, useReforgedStats: true });
  });
});
