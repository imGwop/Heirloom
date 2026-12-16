import { expect, test } from "bun:test";
import type { Hero } from "../optimizer/types";
import { checkTargets, describeTargets, heroTargets, targetsFromForm } from "./targets";

const hero = (fields: Record<string, unknown>) => ({ id: "h", name: "Hero", spd: 256, cr: 91, hp: 20000, ...fields }) as unknown as Hero;

test("goals that aren't positive numbers for a known stat are dropped", () => {
  expect(heroTargets(hero({ statTargets: { spd: 280, cr: "100", hp: 0, def: -5, luck: 9, atk: "many" } }))).toEqual({ spd: 280, cr: 100 });
  expect(heroTargets(hero({}))).toEqual({});
  expect(heroTargets(hero({ statTargets: "fast" }))).toEqual({});
  expect(heroTargets(null)).toEqual({});
});

test("each goal is checked against what the hero has, and equal counts as met", () => {
  const checks = checkTargets(hero({ statTargets: { spd: 256, cr: 100, res: 50 } }));
  expect(checks.map((check) => [check.key, check.have, check.want, check.met])).toEqual([
    ["spd", 256, 256, true],
    ["cr", 91, 100, false],
    ["res", 0, 50, false],
  ]);
});

test("the form's blanks and zeroes mean no goal", () => {
  expect(targetsFromForm({ spd: "280", cr: " ", hp: "0", atk: "3999.6", def: "abc" })).toEqual({ spd: 280, atk: 4000 });
});

test("the summary names what is short", () => {
  expect(describeTargets([])).toBe("");
  expect(describeTargets(checkTargets(hero({ statTargets: { spd: 200 } })))).toBe("Target met");
  expect(describeTargets(checkTargets(hero({ statTargets: { spd: 200, hp: 15000 } })))).toBe("All 2 targets met");
  expect(describeTargets(checkTargets(hero({ statTargets: { spd: 280, cr: 100, hp: 15000 } })))).toBe("2 targets short: Speed 256 of 280, Crit chance 91% of 100%");
});
