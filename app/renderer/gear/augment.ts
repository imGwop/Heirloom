// Fills in everything the engine and the tables need on a piece of gear beyond what the game or the edit form
// gives: reforged values, stat totals, which substat mods it could take, and an id. Ported from the old app's
// itemAugmenter.js.

import type { Item, ItemStats } from "../optimizer/types";
import { classifyMaterial, isReforgeable, predictReforge } from "./reforge";

export const GEAR_STATS = [
  "Attack",
  "AttackPercent",
  "Defense",
  "DefensePercent",
  "Health",
  "HealthPercent",
  "Speed",
  "CriticalHitChancePercent",
  "CriticalHitDamagePercent",
  "EffectivenessPercent",
  "EffectResistancePercent",
] as const;

const emptyStats = (item: Item, mainValue: number): ItemStats => ({
  AttackPercent: 0,
  HealthPercent: 0,
  DefensePercent: 0,
  Attack: 0,
  Health: 0,
  Defense: 0,
  Speed: 0,
  CriticalHitChancePercent: 0,
  CriticalHitDamagePercent: 0,
  EffectivenessPercent: 0,
  EffectResistancePercent: 0,
  mainType: item.main.type,
  mainValue,
});

// A piece with fewer substats than its enhance level gives was read wrongly; level 0 marks it as needing a fix
function flagUnreadable(item: Item) {
  const count = item.substats.length;
  const short = (item.enhance >= 12 && count < 4) || (item.enhance >= 9 && count < 3) || (item.enhance >= 6 && count < 2) || (item.enhance >= 3 && count < 1) || (item.enhance === 0 && item.rank !== "Normal" && count === 0);
  if (short) item.level = 0;
}

/** Completes pieces in place, giving new ones an id. */
export function augment(items: Item[]): void {
  for (const item of items) {
    flagUnreadable(item);
    predictReforge(item);
    classifyMaterial(item);

    item.augmentedStats = emptyStats(item, item.main.value);
    const allowed: string[] = GEAR_STATS.filter((stat) => stat !== item.main.type);
    const drop = (stat: string) => {
      // As the old code did it: removing a stat that is already gone takes the last one instead
      allowed.splice(allowed.indexOf(stat), 1);
    };
    for (const substat of item.substats) {
      item.augmentedStats[substat.type] = substat.value;
      if (!substat.modified) drop(substat.type);
    }
    if (item.gear === "Weapon") (drop("Defense"), drop("DefensePercent"));
    if (item.gear === "Armor") (drop("Attack"), drop("AttackPercent"));
    item.allowedMods = "|" + allowed.join("|") + "|";

    const reforgeable = isReforgeable(item);
    // A level 90 value that couldn't be worked out (not a number, when the piece reports a roll count the game has
    // no figure for) falls back to the current value: sent as it is, the engine would read it as 0
    const reforged = (stat: { value: number; reforgedValue?: number }) => (reforgeable && Number.isFinite(stat.reforgedValue) ? (stat.reforgedValue as number) : stat.value);
    item.reforgedStats = emptyStats(item, reforged(item.main));
    for (const substat of item.substats) item.reforgedStats[substat.type] = reforged(substat);
    item.reforgeable = reforgeable ? 1 : 0;
    item.upgradeable = reforgeable || item.enhance < 15 ? 1 : 0;

    if (!item.id) item.id = crypto.randomUUID();
  }
}
