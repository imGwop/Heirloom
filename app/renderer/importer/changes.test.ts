import { describe, expect, test } from "bun:test";
import type { Hero, Item } from "../optimizer/types";
import { importChanges, nothingChanged, pairItems } from "./changes";

const piece = (id: string, extra: Partial<Item> = {}): Item =>
  ({ id, ingameId: "g-" + id, gear: "Ring", set: "SpeedSet", rank: "Epic", level: 85, enhance: 15, main: { type: "HealthPercent", value: 60 }, substats: [{ type: "Speed", value: 12 }], locked: false, wss: 60, reforgedWss: 70, ...extra }) as Item;
const hero = (id: string, name: string) => ({ id, name }) as Hero;

describe("what an import changed", () => {
  test("pieces pair by the game's id even when the app's id changes", () => {
    const { pairs, added, removed } = pairItems([piece("a")], [piece("z", { ingameId: "g-a" })]);
    expect([pairs.length, added.length, removed.length]).toEqual([1, 0, 0]);
  });
  test("a piece added by hand pairs by its own id, or by being identical", () => {
    const manual = piece("m", { ingameId: undefined });
    expect(pairItems([manual], [piece("m", { ingameId: "g-new" })]).pairs.length).toBe(1);
    expect(pairItems([manual], [piece("other", { ingameId: "g-new" })]).pairs.length).toBe(1);
    expect(pairItems([manual], [piece("other", { ingameId: "g-new", enhance: 12 })]).pairs.length).toBe(0);
  });

  const before = { items: [piece("kept", { equippedById: "h1" }), piece("sold"), piece("raised", { enhance: 9 }), piece("forged"), piece("boots", { gear: "Boots", equippedById: "h1" })], heroes: [hero("h1", "Aria"), hero("h2", "Zio")] };
  const after = {
    items: [piece("kept", { equippedById: "h2", equippedByName: "Zio" }), piece("raised"), piece("forged", { level: 90 }), piece("boots", { gear: "Boots", equippedById: "h1" }), piece("fresh", { reforgedWss: 80, equippedById: "h1" })],
    heroes: [hero("h1", "Aria"), hero("h2", "Zio"), hero("h3", "New")],
  };
  const changes = importChanges(before, after, 5);

  test("new, gone and upgraded pieces", () => {
    expect(changes.added).toMatchObject({ count: 1, list: [{ score: 80 }] });
    expect(changes.removed.count).toBe(1);
    expect(changes.upgraded.count).toBe(2);
    expect(changes.upgraded.list.map((entry) => [entry.before.enhance, entry.after.enhance, entry.before.level, entry.after.level])).toEqual(expect.arrayContaining([[9, 15, 85, 85], [15, 15, 85, 90]]));
  });
  test("heroes whose gear changed, by slot; new heroes aren't listed", () => {
    expect(changes.heroes).toEqual([{ name: "Aria", slots: ["Ring"] }, { name: "Zio", slots: ["Ring"] }]);
  });
  test("an import that changes nothing says so", () => {
    const same = importChanges(before, before, 5);
    expect(nothingChanged(same)).toBe(true);
    expect(nothingChanged(changes)).toBe(false);
    expect(same.first).toBe(false);
    expect(importChanges({ items: [], heroes: [] }, after, 5).first).toBe(true);
  });
});
