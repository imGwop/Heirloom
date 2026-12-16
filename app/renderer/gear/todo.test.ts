import { describe, expect, test } from "bun:test";
import type { Item } from "../optimizer/types";
import { describeWork, gearWorkByHero, pieceWork } from "./todo";

const piece = (id: string, extra: Partial<Item> = {}): Item => ({ id, gear: "Ring", set: "SpeedSet", rank: "Epic", level: 85, enhance: 15, main: { type: "HealthPercent", value: 60 }, substats: [], locked: false, equippedById: "h1", ...extra }) as Item;

describe("gear left to enhance or reforge", () => {
  test("a finished piece has nothing to do", () => {
    expect(pieceWork(piece("a", { level: 90 }))).toBeNull();
    expect(pieceWork(piece("a", { level: 88 }))).toBeNull();
  });
  test("level 85 at +15 is ready to reforge", () => expect(pieceWork(piece("a"))).toBe("reforge"));
  test("below +15 comes first, whatever the level", () => {
    expect(pieceWork(piece("a", { enhance: 9 }))).toBe("enhance");
    expect(pieceWork(piece("a", { level: 88, enhance: 12 }))).toBe("enhance");
  });
  test("Gaveleet's gear can't be reforged", () => expect(pieceWork(piece("a", { name: "Gaveleet's Ring" }))).toBeNull());

  test("only equipped pieces count, per hero", () => {
    const work = gearWorkByHero([piece("boots"), piece("ring"), piece("weapon", { enhance: 6 }), piece("done", { level: 90 }), piece("other", { equippedById: "h2", level: 88, enhance: 0 }), piece("spare", { equippedById: undefined }), piece("fine", { equippedById: "h3", level: 90 })]);
    expect(Object.fromEntries(work)).toEqual({ h1: { enhance: 1, reforge: 2 }, h2: { enhance: 1, reforge: 0 } });
  });
  test("described in words", () => {
    expect(describeWork({ enhance: 1, reforge: 2 })).toBe("2 to reforge, 1 to enhance");
    expect(describeWork({ enhance: 3, reforge: 0 })).toBe("3 to enhance");
    expect(describeWork(undefined)).toBe("");
  });
});
