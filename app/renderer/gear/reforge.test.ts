import { describe, expect, test } from "bun:test";
import type { Item } from "../optimizer/types";
import fixtures from "./reforge.fixtures.json";
import { classifyMaterial, isGaveleets, isReforgeable, isReforgeableNow, predictReforge, type ReforgeStat } from "./reforge";

type Sub = [type: string, value: number, rolls?: number | null];

function piece(fields: Record<string, unknown> = {}, substats: Sub[] | null = []): Item {
  return {
    gear: "Weapon",
    set: "SpeedSet",
    rank: "Epic",
    level: 85,
    enhance: 15,
    main: { type: "Attack", value: 500 },
    ...(substats ? { substats: substats.map(([type, value, rolls]) => (rolls === undefined ? { type, value } : { type, value, rolls })) } : {}),
    ...fields,
  } as unknown as Item;
}

const subs = (item: Item) => item.substats as ReforgeStat[];
const rolls = (item: Item) => subs(item).map((substat) => substat.rolls);
const reforged = (item: Item) => subs(item).map((substat) => substat.reforgedValue);
const predicted = (item: Item) => (predictReforge(item), item);

describe("eligibility", () => {
  test("Gaveleet's is a loose name match on level 85 gear", () => {
    expect(isGaveleets(piece({ name: "Gaveleet's Sword" }))).toBe(true);
    expect(isGaveleets(piece({ name: "Gaveleets Helm" }))).toBe(true);
    expect(isGaveleets(piece({ name: "Bracelet of Gavel" }))).toBe(true);
    expect(isGaveleets(piece({ name: "Unknown" }))).toBe(false);
    expect(isGaveleets(piece({ name: "Gaveleet's Sword", level: 90 }))).toBe(false);
    expect(isGaveleets(piece({ name: "" }))).toBe(false);
    expect(isGaveleets(piece())).toBe(false);
    expect(isGaveleets(undefined)).toBe(false);
    expect(isGaveleets(null)).toBe(false);
  });

  test("reforgeable is level 85 other than Gaveleet's, at any enhance level", () => {
    expect(isReforgeable(piece({ enhance: 0 }))).toBe(true);
    expect(isReforgeable(piece({ name: "Dark Steel Saber" }))).toBe(true);
    expect(isReforgeable(piece({ name: "Gaveleet's Sword" }))).toBe(false);
    for (const level of [0, 70, 84, 88, 90]) expect(isReforgeable(piece({ level }))).toBe(false);
  });

  test("reforgeable now also needs +15", () => {
    expect(isReforgeableNow(piece())).toBe(true);
    expect(isReforgeableNow(piece({ enhance: 14 }))).toBe(false);
    expect(isReforgeableNow(piece({ level: 90 }))).toBe(false);
    expect(isReforgeableNow(piece({ name: "Gaveleet's Sword" }))).toBe(false);
  });
});

describe("predictReforge", () => {
  test("the specification's worked example", () => {
    const item = predicted(piece({}, [["Speed", 12], ["AttackPercent", 16], ["CriticalHitChancePercent", 8], ["Health", 180]]));
    expect(subs(item).map(({ max, min, multi }) => [max, min, multi])).toEqual([[6, 3, 3], [4, 2, 6], [2, 2, 4], [1, 1, 174]]);
    expect(rolls(item)).toEqual([4, 2, 2, 1]);
    expect(subs(item).map((substat) => substat.bonus)).toEqual([true, undefined, undefined, undefined]);
    expect(reforged(item)).toEqual([15, 19, 10, 236]);
    expect(item.main.reforgedValue).toBe(525);
    // Left as worked out for the one roll handed out
    expect(subs(item)[0].scaledDiff).toBe(1);
    expect(subs(item)[0].minExpectedValue).toBe(9);
    expect(subs(item)[1].scaledDiff).toBeCloseTo(4 / 6);
    expect(subs(item)[2].scaledDiff).toBe(0);
  });

  test("main stat becomes the level 90 +15 value on a reforgeable piece, whatever its enhance level", () => {
    const at90 = { Attack: 525, Health: 2835, Defense: 310, CriticalHitDamagePercent: 70, CriticalHitChancePercent: 60, HealthPercent: 65, DefensePercent: 65, AttackPercent: 65, EffectivenessPercent: 65, EffectResistancePercent: 65, Speed: 45 };
    for (const [type, value] of Object.entries(at90)) expect(predicted(piece({ enhance: 3, main: { type, value: 7 } })).main.reforgedValue).toBe(value);
    for (const fields of [{ level: 90 }, { level: 88 }, { level: 0 }, { name: "Gaveleet's Sword" }]) expect(predicted(piece(fields)).main.reforgedValue).toBe(500);
  });

  test("an unknown main stat on a reforgeable piece is given no value", () => {
    const item = piece({ main: { type: "Luck", value: 7, reforgedValue: 1 } });
    predictReforge(item);
    expect("reforgedValue" in item.main).toBe(true);
    expect(item.main.reforgedValue).toBeUndefined();
  });

  test("does nothing when already predicted or without a substat list", () => {
    const done = piece({ alreadyPredictedReforge: true }, [["Speed", 12]]);
    predictReforge(done);
    expect(done).toEqual(piece({ alreadyPredictedReforge: true }, [["Speed", 12]]));
    const bare = piece({}, null);
    predictReforge(bare);
    expect(bare).toEqual(piece({}, null));
  });

  test("roll estimates by stat and level", () => {
    const estimate = (type: string, value: number, level = 85) => {
      const [substat] = subs(predicted(piece({ level, rank: "Unranked" }, [[type, value]])));
      return [substat.max, substat.min, substat.multi];
    };
    for (const type of ["AttackPercent", "DefensePercent", "HealthPercent", "EffectivenessPercent", "EffectResistancePercent"]) {
      expect(estimate(type, 17)).toEqual([4, 3, 6]);
      expect(estimate(type, 19, 88)).toEqual([3, 3, 7]);
    }
    expect(estimate("CriticalHitChancePercent", 11)).toEqual([3, 3, 4]);
    expect(estimate("CriticalHitChancePercent", 13, 88)).toEqual([4, 3, 4.5]);
    expect(estimate("CriticalHitDamagePercent", 15)).toEqual([3, 3, 5.5]);
    expect(estimate("CriticalHitDamagePercent", 17, 88)).toEqual([4, 3, 6]);
    expect(estimate("Attack", 78)).toEqual([2, 2, 39]);
    expect(estimate("Attack", 19)).toEqual([0, 0, 39]);
    expect(estimate("Attack", 90, 88)).toEqual([2, 2, 45]);
    expect(estimate("Defense", 62)).toEqual([2, 2, 31]);
    expect(estimate("Defense", 72, 88)).toEqual([2, 2, 36]);
    // Exact halves round up
    expect(estimate("Health", 87)).toEqual([1, 1, 174]);
    expect(estimate("Health", 406, 88)).toEqual([2, 2, 203]);
    // Speed's most-rolls figure is rounded, not rounded down
    expect(estimate("Speed", 5)).toEqual([3, 2, 3]);
    expect(estimate("Speed", 11, 88)).toEqual([6, 3, 3.5]);
    // Level 90 and every other level use the level 85 figures
    expect(estimate("AttackPercent", 17, 90)).toEqual([4, 3, 6]);
    expect(estimate("AttackPercent", 17, 0)).toEqual([4, 3, 6]);
    expect(estimate("AttackPercent", 17, 70)).toEqual([4, 3, 6]);
  });

  test("substats added by enhancing are capped at one roll, two at +15", () => {
    // A value big enough that every uncapped position could be 9 rolls
    const caps = (rank: string, enhance: number) => subs(predicted(piece({ rank, enhance }, [["AttackPercent", 36, 1], ["HealthPercent", 36, 1], ["DefensePercent", 36, 1], ["EffectivenessPercent", 36, 1]]))).map((substat) => (substat.max === 9 ? null : substat.max));
    const table: [string, number[], (number | null)[]][] = [
      ["Epic", [0, 9, 12, 15], [null, null, null, null]],
      ["Heroic", [15], [null, null, null, 2]],
      ["Heroic", [12, 14], [null, null, null, 1]],
      ["Heroic", [0, 11], [null, null, null, null]],
      ["Rare", [15], [null, null, 2, 2]],
      ["Rare", [12, 14], [null, null, 1, 1]],
      ["Rare", [9, 11], [null, null, 1, null]],
      ["Rare", [0, 8], [null, null, null, null]],
      ["Good", [15], [null, 2, 2, 2]],
      ["Good", [12, 14], [null, 1, 1, 1]],
      ["Good", [9, 11], [null, 1, 1, null]],
      ["Good", [6, 8], [null, 1, null, null]],
      ["Good", [0, 5], [null, null, null, null]],
      ["Normal", [15], [2, 2, 2, 2]],
      ["Normal", [12, 14], [1, 1, 1, 1]],
      ["Normal", [9, 11], [1, 1, 1, null]],
      ["Normal", [6, 8], [1, 1, null, null]],
      ["Normal", [3, 5], [1, null, null, null]],
      ["Normal", [0, 2], [null, null, null, null]],
      ["Unranked", [0, 15], [null, null, null, null]],
    ];
    for (const [rank, enhances, expected] of table) for (const enhance of enhances) expect([rank, enhance, caps(rank, enhance)]).toEqual([rank, enhance, expected]);
    // The cap never raises a maximum
    expect(subs(predicted(piece({ rank: "Normal" }, [["Attack", 39]])))[0].max).toBe(1);
  });

  test("expected roll total by rank and enhance level", () => {
    // One big substat with no rolls reported takes every roll the piece should have had
    const total = (rank: string, enhance: number | undefined) => rolls(predicted(piece({ rank, enhance, level: 90 }, [["Health", 9999, 0]])))[0];
    const at15 = { Epic: 9, Heroic: 8, Rare: 7, Good: 6, Normal: 5 };
    const less: [number | undefined, number][] = [[15, 0], [14, 1], [12, 1], [11, 2], [9, 2], [8, 3], [6, 3], [5, 4], [3, 4], [2, 5], [0, 5], [undefined, 5]];
    for (const [rank, most] of Object.entries(at15)) for (const [enhance, fewer] of less) expect([rank, enhance, total(rank, enhance)]).toEqual([rank, enhance, most - fewer]);
    expect(total("Unranked", 15)).toBe(0);
  });

  test("rolls that are given are kept, even when too many or zero", () => {
    expect(rolls(predicted(piece({}, [["Speed", 12, 5], ["AttackPercent", 16, 3], ["CriticalHitChancePercent", 8, 2], ["Health", 180, 1]])))).toEqual([5, 3, 2, 1]);
    const partial = predicted(piece({}, [["Speed", 12, 4], ["AttackPercent", 16], ["CriticalHitChancePercent", 8, null], ["Health", 180, 0]]));
    // 4 + 2 + 2 + 0 leaves one roll, which goes to health: 180 above the 0 its roll count explains is the furthest
    expect(rolls(partial)).toEqual([4, 2, 2, 1]);
  });

  test("a full substat still takes rolls nobody else can", () => {
    const item = predicted(piece({}, [["Speed", 2], ["AttackPercent", 4], ["CriticalHitChancePercent", 3], ["Health", 174]]));
    expect(rolls(item)).toEqual([1, 1, 1, 6]);
    expect(subs(item)[3].max).toBe(1);
    expect(reforged(item)).toEqual([2, 5, 4, 174 + 6 * 56]);
  });

  test("ties go to the later substat", () => {
    const item = predicted(piece({ enhance: 12 }, [["AttackPercent", 20, 2], ["HealthPercent", 20, 2], ["DefensePercent", 20, 2], ["Attack", 39, 1]]));
    expect(rolls(item)).toEqual([2, 2, 3, 1]);
  });

  test("reforge increases by roll count", () => {
    const increase = (type: string, count: number) => reforged(predicted(piece({ rank: "Unranked" }, [[type, 100, count]])))[0]! - 100;
    const table: Record<string, number[]> = {
      AttackPercent: [NaN, 1, 3, 4, 5, 7, 8, NaN],
      EffectResistancePercent: [NaN, 1, 3, 4, 5, 7, 8, NaN],
      CriticalHitChancePercent: [0, 1, 2, 3, 4, 5, 6, 7],
      CriticalHitDamagePercent: [NaN, 1, 2, 3, 4, 6, 7, NaN],
      Attack: [0, 11, 22, 33, 44, 55, 66, 77],
      Defense: [0, 9, 18, 27, 36, 45, 54, 63],
      Health: [0, 56, 112, 168, 224, 280, 336, 392],
      Speed: [NaN, 0, 1, 2, 3, 4, 4, NaN],
    };
    for (const [type, increases] of Object.entries(table)) increases.forEach((expected, count) => expect([type, count, increase(type, count)]).toEqual([type, count, expected]));
  });

  test("a value of 0 without rolls is 0 rolls", () => {
    const item = predicted(piece({ rank: "Unranked" }, [["Speed", 0], ["CriticalHitChancePercent", 0], ["Attack", 0], ["CriticalHitDamagePercent", 0]]));
    expect(rolls(item)).toEqual([0, 0, 0, 0]);
    expect(reforged(item)).toEqual([NaN, 0, 0, NaN]);
  });

  test("pieces that can't be reforged keep their values but still get rolls", () => {
    for (const fields of [{ level: 90 }, { level: 88 }, { level: 0 }, { level: 70 }, { name: "Gaveleet's Sword" }]) {
      const item = predicted(piece(fields, [["Speed", 12], ["AttackPercent", 16], ["CriticalHitChancePercent", 8], ["Luck", 180, 1]]));
      expect(reforged(item)).toEqual([12, 16, 8, 180]);
      expect(rolls(item).reduce((sum, count) => sum! + count!, 0)).toBe(9);
    }
  });

  test("an unknown stat without rolls stops rolls being handed out", () => {
    const item = predicted(piece({}, [["Speed", 12], ["AttackPercent", 16], ["CriticalHitChancePercent", 8], ["Luck", 180]]));
    expect(rolls(item)).toEqual([3, 2, 2, undefined]);
    expect(reforged(item)).toEqual([14, 19, 10, undefined]);
    expect(subs(item)[3].max).toBeUndefined();
    // A cap on its position leaves NaN
    expect(subs(predicted(piece({ rank: "Heroic" }, [["Speed", 12], ["AttackPercent", 16], ["CriticalHitChancePercent", 8], ["Luck", 180]])))[3].max).toBeNaN();
  });

  test("an unknown rank hands out nothing", () => {
    const item = predicted(piece({ rank: undefined }, [["Speed", 12], ["AttackPercent", 16]]));
    expect(rolls(item)).toEqual([3, 2]);
    expect(reforged(item)).toEqual([14, 19]);
  });

  test("a second call changes nothing more", () => {
    const item = predicted(piece({}, [["Speed", 12], ["AttackPercent", 16], ["CriticalHitChancePercent", 8], ["Health", 180]]));
    const again = predicted(structuredClone(item));
    expect(rolls(again)).toEqual(rolls(item));
    expect(reforged(again)).toEqual(reforged(item));
    expect(subs(again)[0].bonus).toBe(true);
    expect(subs(again)[0].scaledDiff).toBe(0);
    expect(subs(again)[0].minExpectedValue).toBe(9);
  });

  // The old code failed with a type error in these two cases; the new code finishes
  test("a capped position the piece doesn't have is skipped", () => {
    const item = predicted(piece({ rank: "Heroic", enhance: 12, level: 0 }, [["Speed", 8], ["AttackPercent", 16], ["Health", 180]]));
    expect(item.main.reforgedValue).toBe(500);
    // Expects 7 rolls and has 2 + 2 + 1: speed and attack tie, so attack (the later) takes one, then speed
    expect(rolls(item)).toEqual([3, 3, 1]);
    expect(reforged(item)).toEqual([8, 16, 180]);
    const rare = predicted(piece({ rank: "Rare", enhance: 15 }, [["Speed", 8], ["Attack", 39], ["AttackPercent", 36]]));
    expect(subs(rare).map((substat) => substat.max)).toEqual([4, 1, 2]);
  });

  test("missing rolls on a piece with no substats are not handed out", () => {
    const item = predicted(piece({ enhance: 0, level: 0 }, []));
    expect(item.main.reforgedValue).toBe(500);
    expect(item.substats).toEqual([]);
    expect(predicted(piece({ rank: "Normal", enhance: 0 }, [])).main.reforgedValue).toBe(525);
  });
});

describe("classifyMaterial", () => {
  const classified = (fields: Record<string, unknown>) => {
    const item = piece(fields);
    classifyMaterial(item);
    return [item.material, item.mconfidence, item.convertable];
  };
  const groups: Record<string, string[]> = {
    A: ["HealthSet", "DefenseSet", "AttackSet", "ProtectionSet"],
    B: ["SpeedSet", "CriticalSet", "HitSet"],
    C: ["DestructionSet", "LifestealSet", "CounterSet", "ResistSet"],
    D: ["UnitySet", "RageSet", "ImmunitySet"],
    E: ["RevengeSet", "InjurySet", "PenetrationSet", "TorrentSet"],
    F1: ["ReversalSet", "RiposteSet"],
    F2: ["WarfareSet", "PursuitSet", "WeakeningSet", "FervorSet"],
  };
  const slots = ["Weapon", "Helmet", "Armor", "Necklace", "Ring", "Boots"];
  const at85: Record<string, string[]> = {
    A: ["Dark Steel Saber", "Dark Steel Helm", "Dark Steel Armor", "Dark Steel Warmer", "Dark Steel Gauntlet", "Dark Steel Boots"],
    B: ["Abyss Drake Bonesword", "Abyss Drake Mask", "Abyss Drake Hide Tunic", "Abyss Blade Necklace", "Awakened Dragon Gem", "Abyss Drake Boots"],
    C: ["Hellish Essence Orb", "Hellish Essence Crown", "Hellish Essence Robe", "Obsidian Amulet", "Obsidian Ring", "Hellish Essence Treads"],
    D: ["Indomitable Spider Mace", "Indomitable Spider Helm", "Indomitable Spider Breastplate", "Indomitable Spider Pendant", "Indomitable Spider Ring", "Indomitable Spider Boots"],
    E: ["Demons Cursed Double Edged Sword", "Demon's Cursed Horned Helm", "Demons Cursed Heavy Armor", "Demons Cursed Necklace", "Demons Cursed Ring", "Demons Cursed Fine Boots"],
    F1: ["Bow of Agony", "Helmet of Agony", "Armor of Agony", "Shackles of Agony", "Ring of Agony", "Boots of Agony"],
    F2: ["Bow of Agony", "Helmet of Agony", "Armor of Agony", "Restraints of Agony", "Ring of Agony", "Boots of Agony"],
  };
  const at90: Record<string, string[]> = {
    A: ["Dark Saber", "Dark Helm", "Dark Armor", "Dark Warmer", "Dark Gauntlet", "Dark Boots"],
    B: ["Ancient Drake Bonesword", "Ancient Drake Mask", "Ancient Drake Leather Tunic", "Dark Abyss Necklace", "Dark Red Dragon Gem", "Ancient Drake Boots"],
    C: ["Twilight Essence Orb", "Twilight Essence Crown", "Twilight Essence Robe", "Bloodstone Amulet", "Bloodstone Ring", "Twilight Essence Treads"],
    D: ["Origin Spider Queen's Mace", "Queen Origin Spider's Helm", "Origin Spider Queen's Breastplate", "Origin Spider Queen's Pendant", "Origin Spider Queen's Ring", "Origin Spider Queen's Boots"],
    E: ["Dark Soul's Double-Edged Sword", "Dark Soul's Horned Helm", "Dark Soul's Heavy Armor", "Dark Soul's Necklace", "Dark Soul's Ring", "Dark Soul's Fine Boots"],
    F1: ["Bow of Grudges", "Helmet of Grudges", "Armor of Grudges", "Shackles of Grudges", "Ring of Grudges", "Boots of Grudges"],
    F2: ["Bow of Grudges", "Helmet of Grudges", "Armor of Grudges", "Cross of Grudges", "Curse of Grudges", "Boots of Grudges"],
  };
  const conversion = ["Corinoa", "Elsquare", "Corimescent", "Corselium", "Seekers Ring", "Practical Boots"];
  // Level 90 rings of these sets are compared with the necklace's name
  const ringAsNecklace = ["InjurySet", "PenetrationSet", "TorrentSet"];

  test("every hunt name, with the level 85 names for every level but 90", () => {
    for (const [group, sets] of Object.entries(groups)) {
      for (const set of sets) {
        slots.forEach((gear, index) => {
          for (const level of [85, 88, 70, 0]) expect([set, gear, level, ...classified({ gear, set, level, name: at85[group][index] })]).toEqual([set, gear, level, "Hunt", "100", 0]);
          const odd = gear === "Ring" && ringAsNecklace.includes(set);
          expect([set, gear, 90, ...classified({ gear, set, level: 90, name: at90[group][index] })]).toEqual([set, gear, 90, odd ? "Unknown" : "Hunt", odd ? undefined : "100", 0]);
          // The other level's name is not a match
          expect(classified({ gear, set, level: 90, name: at85[group][index] })[0]).toBe("Unknown");
          expect(classified({ gear, set, level: 85, name: at90[group][index] })[0]).toBe("Unknown");
        });
      }
    }
    for (const set of ringAsNecklace) expect(classified({ gear: "Ring", set, level: 90, name: "Dark Soul's Necklace" })).toEqual(["Hunt", "100", 0]);
  });

  test("conversion names at any level", () => {
    slots.forEach((gear, index) => {
      for (const level of [85, 90, 88]) expect(classified({ gear, set: "RageSet", level, name: conversion[index] })).toEqual(["Conversion", "100", 1]);
    });
  });

  test("near matches count above 0.85, with the match as the confidence", () => {
    expect(classified({ name: "Abyss Drake Bonesword" })).toEqual(["Hunt", "100", 0]);
    // 17 shared letter pairs: 2 * 17 / (18 + 19 - 2)
    expect(classified({ name: "Abyss Drake Boneswor" })).toEqual(["Hunt", "97", 0]);
    expect(classified({ name: "abyss drake bonesword" })).toEqual(["Unknown", undefined, 0]);
    expect(classified({ gear: "Ring", name: "Seeker's Ring" })).toEqual(["Conversion", "86", 1]);
    expect(classified({ gear: "Ring", name: "Seeker Ring" })).toEqual(["Unknown", undefined, 0]);
    expect(classified({ gear: "Ring", name: "Seekers  Ring" })).toEqual(["Conversion", "100", 1]);
  });

  test("an unrecognised name overwrites the material but not the confidence", () => {
    expect(classified({ name: "Unknown", material: "Hunt", mconfidence: "100", convertable: 1 })).toEqual(["Unknown", "100", 0]);
  });

  test("without a slot, set or name of two letters only convertable is reset", () => {
    const kept = ["Conversion", "92", 0];
    for (const fields of [{ gear: undefined }, { gear: "" }, { set: undefined }, { set: "" }, { name: undefined }, { name: "" }, { name: "X" }]) {
      expect(classified({ name: "Corinoa", material: "Conversion", mconfidence: "92", convertable: 1, ...fields })).toEqual(kept);
    }
  });

  // The old code failed with a type error here; the new code leaves the material as it was
  test("a slot or set outside the tables is left alone", () => {
    expect(classified({ set: "MysterySet", name: "Corinoa", material: "Hunt", mconfidence: "92", convertable: 1 })).toEqual(["Hunt", "92", 0]);
    expect(classified({ gear: "Belt", name: "Corinoa" })).toEqual([undefined, undefined, 0]);
    expect(classified({ set: "constructor", name: "Corinoa" })).toEqual([undefined, undefined, 0]);
  });
});

// Synthetic pieces with what the old reforge.js produced for them (see the fixture's "reforge" and "material"
// entries; null where the old code failed with a type error). NaN and undefined are stored as those words.
describe("matches the old helper on recorded synthetic pieces", () => {
  interface Recorded {
    input: unknown;
    flags: { gaveleets: boolean; reforgeable: boolean; reforgeableNow: boolean };
    reforge: unknown;
    material: unknown;
  }
  const recorded = fixtures as Recorded[];
  const encode = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, entry) => (typeof entry === "number" && Number.isNaN(entry) ? "NaN" : entry === undefined ? "undefined" : entry)));
  const decode = (value: unknown): Item => JSON.parse(JSON.stringify(value), (_key, entry) => (entry === "NaN" ? NaN : entry)) as Item;
  // JSON.parse can't revive to undefined (it deletes the key), so those are put back by hand
  const restore = (value: any): any => {
    if (value === "undefined") return undefined;
    if (Array.isArray(value)) return value.map(restore);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, restore(entry)]));
    return value;
  };
  const input = (entry: Recorded) => restore(decode(entry.input)) as Item;

  test("the fixture is what it should be", () => {
    expect(recorded.length).toBeGreaterThanOrEqual(140);
    expect(recorded.every((entry) => String((entry.input as Item).id).startsWith("synthetic-"))).toBe(true);
    expect(recorded.filter((entry) => entry.reforge).length).toBeGreaterThan(130);
  });

  test("eligibility", () => {
    for (const entry of recorded) {
      const item = input(entry);
      expect({ id: item.id, gaveleets: isGaveleets(item), reforgeable: isReforgeable(item), reforgeableNow: isReforgeableNow(item) }).toEqual({ id: item.id, ...entry.flags });
    }
  });

  test("predicted values and every working field", () => {
    for (const entry of recorded) {
      const item = input(entry);
      predictReforge(item);
      if (entry.reforge) expect(encode(item)).toEqual(entry.reforge);
    }
  });

  test("material", () => {
    for (const entry of recorded) {
      const item = input(entry);
      classifyMaterial(item);
      if (entry.material) expect({ id: item.id, ...encode({ material: item.material, mconfidence: item.mconfidence, convertable: item.convertable }) }).toEqual({ id: item.id, ...(entry.material as object) });
    }
  });
});
