import { expect, test } from "bun:test";
import type { Item } from "../optimizer/types";
import { matchesSearch } from "./logic";

const piece = (over: Partial<Item>): Item =>
  ({
    gear: "Boots",
    set: "SpeedSet",
    rank: "Epic",
    name: "Unknown",
    level: 90,
    enhance: 15,
    locked: false,
    main: { type: "Speed", value: 45 },
    substats: [
      { type: "AttackPercent", value: 18 },
      { type: "CriticalHitChancePercent", value: 12 },
      { type: "Health", value: 200 },
      { type: "EffectResistancePercent", value: 9 },
    ],
    ...over,
  }) as Item;

const boots = piece({ equippedByName: "Ras", equippedById: "1" });

test("names as shown on screen", () => {
  for (const search of ["speed boots", "crit chance", "effect resist", "Attack %", "epic", "ras"]) expect(matchesSearch(boots, search)).toBe(true);
});

test("short names from the column headers", () => {
  for (const search of ["spd", "atk%", "cr", "hp", "res"]) expect(matchesSearch(boots, search)).toBe(true);
});

test("flat and percent stats are told apart", () => {
  expect(matchesSearch(boots, "atk")).toBe(false);
  expect(matchesSearch(boots, "hp%")).toBe(false);
  expect(matchesSearch(boots, "attack%")).toBe(true);
  expect(matchesSearch(boots, "health%")).toBe(false);
  // The full name finds either kind
  expect(matchesSearch(boots, "attack")).toBe(true);
  expect(matchesSearch(boots, "health")).toBe(true);
});

test("enhance and level", () => {
  expect(matchesSearch(boots, "+15")).toBe(true);
  expect(matchesSearch(boots, "+ 15")).toBe(true);
  expect(matchesSearch(boots, "90")).toBe(true);
  expect(matchesSearch(boots, "lv90")).toBe(true);
  expect(matchesSearch(boots, "+12")).toBe(false);
  expect(matchesSearch(boots, "85")).toBe(false);
});

test("every word has to match, and commas separate words too", () => {
  expect(matchesSearch(boots, "speed, boots, +15")).toBe(true);
  expect(matchesSearch(boots, "speed ring")).toBe(false);
  expect(matchesSearch(boots, "crit damage")).toBe(false);
  expect(matchesSearch(boots, "cd")).toBe(false);
});

test("the start of a word is enough, a short stat name is not a fragment", () => {
  expect(matchesSearch(boots, "spe")).toBe(true);
  expect(matchesSearch(piece({ equippedByName: "ae-KARINA" }), "karina")).toBe(true);
  expect(matchesSearch(boots, "effectiveness")).toBe(false);
  expect(matchesSearch(boots, "eff")).toBe(false); // the short name for Effectiveness, which these boots lack
  expect(matchesSearch(boots, "effect")).toBe(true);
  expect(matchesSearch(boots, "def")).toBe(false);
  expect(matchesSearch(piece({ main: { type: "CriticalHitDamagePercent", value: 70 }, substats: [] }), "cr")).toBe(false);
});

test("status words", () => {
  expect(matchesSearch(boots, "equipped")).toBe(true);
  expect(matchesSearch(boots, "unequipped")).toBe(false);
  expect(matchesSearch(piece({ locked: true }), "locked")).toBe(true);
  expect(matchesSearch(boots, "locked")).toBe(false);
});
