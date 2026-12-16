import { expect, test } from "bun:test";
import type { Item } from "../optimizer/types";
import { changedNothing, recordEquip, undoSteps } from "./equipUndo";

const piece = (id: string, gear: string, equippedById: string | null = null, locked = false) => ({ id, gear, equippedById, locked }) as unknown as Item;
const worn = (item: Item, heroId: string | null, locked = item.locked) => ({ ...item, equippedById: heroId, locked }) as unknown as Item;
/** The gear after equipping `ids` on `heroId`, as the engine does it: the old piece in each slot comes off. */
function equip(items: Item[], heroId: string, ids: string[]): Item[] {
  let next = items;
  for (const id of ids) {
    const moving = next.find((item) => item.id === id)!;
    next = next.map((item) => (item.id === id ? worn(item, heroId) : item.equippedById === heroId && item.gear === moving.gear ? worn(item, null, false) : item));
  }
  return next;
}

const gear = [piece("w1", "Weapon", "ras", true), piece("h1", "Helmet", "ras"), piece("b1", "Boots", "ras"), piece("w2", "Weapon"), piece("h2", "Helmet", "mercedes"), piece("r9", "Ring")];

test("undoing gives each piece back to who wore it and takes off what nobody wore", () => {
  const record = recordEquip(gear, "ras", "Ras", ["w2", "h2", "b1"]);
  const after = equip(gear, "ras", ["w2", "h2", "b1"]);
  expect(undoSteps(record, after)).toEqual({
    unequip: ["w2"],
    equip: [
      { heroId: "mercedes", ids: ["h2"] },
      { heroId: "ras", ids: ["w1", "h1"] },
    ],
    lock: ["w1"],
  });
});

test("an equip of what the hero already wears is nothing to undo", () => {
  expect(changedNothing(recordEquip(gear, "ras", "Ras", ["w1", "h1"]))).toBe(true);
  expect(changedNothing(recordEquip(gear, "ras", "Ras", ["w2"]))).toBe(false);
});

test("gear changed since the equip can't be undone", () => {
  const record = recordEquip(gear, "ras", "Ras", ["w2", "h2"]);
  const after = equip(gear, "ras", ["w2", "h2"]);
  // a piece sold
  expect(undoSteps(record, after.filter((item) => item.id !== "w1"))).toBeNull();
  // a new piece taken off again
  expect(undoSteps(record, after.map((item) => (item.id === "w2" ? worn(item, null) : item)))).toBeNull();
  // an old piece given to someone else
  expect(undoSteps(record, after.map((item) => (item.id === "h1" ? worn(item, "mercedes") : item)))).toBeNull();
  // pieces the equip never touched don't matter
  expect(undoSteps(record, after.map((item) => (item.id === "r9" ? worn(item, "mercedes") : item)))).not.toBeNull();
});

test("ids that match no piece are left out of the record", () => {
  expect(recordEquip(gear, "ras", "Ras", ["w2", "ghost"]).equipped).toEqual(["w2"]);
});
