import { describe, expect, test } from "bun:test";
import type { Hero, Item } from "../optimizer/types";
import { surplusSpares } from "./cleanup";

/** A spare ring whose every score is `worth`, unless told otherwise. */
const piece = (id: string, worth: number, extra: Record<string, unknown> = {}): Item =>
  ({ id, gear: "Ring", set: "SpeedSet", rank: "Epic", level: 90, enhance: 15, main: { type: "HealthPercent", value: 65 }, substats: [], locked: false, reforgedWss: worth, dpsWss: worth, supportWss: worth, combatWss: worth, reforgedStats: { Speed: worth }, ...extra }) as unknown as Item;
const ids = (items: Item[], heroes: Hero[] = []) => [...surplusSpares(items, heroes, 3).keys()];
const better = [piece("a", 60), piece("b", 61), piece("c", 62)];

describe("cleanup advice", () => {
  test("a spare is surplus once enough others are better in every way of scoring", () => {
    expect(ids([piece("worst", 50), ...better])).toEqual(["worst"]);
    expect(surplusSpares([piece("worst", 50), ...better], [], 3).get("worst")).toEqual({ spares: 4, better: 3 });
    expect(ids([piece("worst", 50), ...better.slice(1)])).toEqual([]);
  });
  test("being near the top in one way keeps a piece: fast, or good for damage", () => {
    expect(ids([piece("fast", 50, { reforgedStats: { Speed: 99 } }), ...better])).toEqual([]);
    expect(ids([piece("hitter", 50, { dpsWss: 61 }), ...better])).toEqual([]);
  });
  test("worn pieces aren't spares: they neither count against a piece nor get flagged", () => {
    expect(ids([piece("worst", 50), better[0], better[1], piece("c", 62, { equippedById: "h1" })])).toEqual([]);
    expect(ids([piece("worst", 50, { equippedById: "h1" }), ...better])).toEqual([]);
  });
  test("only the same type, set and main stat compare", () => {
    expect(ids([piece("worst", 50), better[0], better[1], piece("c", 62, { set: "HitSet" })])).toEqual([]);
    expect(ids([piece("worst", 50), better[0], better[1], piece("c", 62, { main: { type: "AttackPercent", value: 65 } })])).toEqual([]);
  });
  test("locked pieces, pieces in saved builds and unfinished pieces are left alone", () => {
    expect(ids([piece("worst", 50, { locked: true }), ...better])).toEqual([]);
    expect(ids([piece("worst", 50, { enhance: 9 }), ...better])).toEqual([]);
    expect(ids([piece("worst", 50), ...better], [{ id: "h", name: "Aria", builds: [{ items: ["worst"] }] } as unknown as Hero])).toEqual([]);
  });
});
