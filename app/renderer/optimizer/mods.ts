// "Use substat mods": for each +15 piece, adds copies with one substat swapped for a wanted one, as a modification
// gem would do in the game. Ported from the old app's modificationFilter.js so the same settings give the same pool.

import modValues from "./modValues.json";
import { similarity } from "./similarity";
import type { Hero, Item, ItemMod } from "./types";

export const MOD_STATS = [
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

export interface ModSettings {
  /** Wanted substats: what a gem may put on a piece. */
  keepStats: string[];
  /** Substats left alone: never replaced and never added. */
  ignoreStats: string[];
  /** Unwanted substats: what a gem may replace. */
  discardStats: string[];
  modGrade: "greater" | "lesser";
  /** "replace" lets a wanted substat be swapped for another wanted one (or a better roll of itself). */
  keepStatOptions: "neverReplace" | "replace";
  /** Where in the gem's value range the new substat lands, 0 (lowest) to 100 (highest). */
  rollQuality: number;
  /** Only substats with at most this many rolls are replaced. */
  limitRolls: number;
}

type Table = Record<string, Record<string, Record<string, number[][]>>>;
const VALUES = modValues as Table;

/** A hero's saved mod settings, with the old app's defaults for anything not yet chosen. */
export function modSettings(hero: Hero | null | undefined): ModSettings {
  const known = (list: unknown) => (Array.isArray(list) ? list.filter((stat): stat is string => (MOD_STATS as readonly string[]).includes(stat)) : []);
  const keepStats = known(hero?.keepStats);
  const discardStats = known(hero?.discardStats).filter((stat) => !keepStats.includes(stat));
  return {
    keepStats,
    discardStats,
    ignoreStats: MOD_STATS.filter((stat) => !keepStats.includes(stat) && !discardStats.includes(stat)),
    modGrade: hero?.modGrade === "lesser" ? "lesser" : "greater",
    keepStatOptions: hero?.keepStatOptions === "replace" ? "replace" : "neverReplace",
    rollQuality: hero?.rollQuality === undefined || hero?.rollQuality === null ? 50 : Number(hero.rollQuality),
    limitRolls: Number(hero?.limitRolls) || 2,
  };
}

/** The label a saved build with modded pieces gets, as in the old app. */
export const modBuildName = (settings: ModSettings) => `MOD: ${settings.modGrade === "greater" ? "Greater" : "Lesser"} ${settings.rollQuality}%`;

// Gaveleet's gear is level 85 but can't be reforged
const isGaveleets = (item: Item) => !!item.name && item.level === 85 && similarity("Gaveleet's", item.name) > 0.45;
const isReforgeable = (item: Item) => item.level === 85 && !isGaveleets(item);

/** The value a gem gives: its range for the substat's roll count, at the chosen quality. */
export function modValue(item: Item, stat: string, rolls: number | undefined, settings: ModSettings): number | null {
  const table = isReforgeable(item) || item.level === 90 ? "reforged" : "unreforged";
  const range = VALUES[table]?.[settings.modGrade]?.[stat]?.[rolls ? rolls - 1 : 0];
  if (!range) return null;
  return Math.round(range[0] + (range[1] - range[0]) * (settings.rollQuality / 100));
}

/**
 * The pool with substat mods: every piece as it is, plus a copy for each swap the settings allow. A piece that
 * already has a modded substat can only have that one changed again, as in the game.
 */
export function applyMods(items: Item[], settings: ModSettings): Item[] {
  const { keepStats, ignoreStats, discardStats } = settings;
  const pool: Item[] = [];

  for (const original of items) {
    const item: Item = { ...original, modId: original.id, upgradeable: 0 };
    pool.push(item);
    if (item.disableMods || item.enhance !== 15) continue;

    // A level 85 piece at +15 is searched with its reforged values, so swaps are compared against those
    const reforgedNow = isReforgeable(item);
    const existing = item.substats.map((substat) => substat.type);
    const modded = item.substats.reduce((found, substat, index) => (substat.modified ? index : found), -1);

    item.substats.forEach((substat, index) => {
      if (ignoreStats.includes(substat.type)) return;
      if (modded > -1 && modded !== index) return;
      if (!substat.modified && !discardStats.includes(substat.type) && !keepStats.includes(substat.type)) return;
      if ((substat.rolls ?? 0) > settings.limitRolls) return;
      const current = reforgedNow && substat.reforgedValue ? substat.reforgedValue : substat.value;

      for (const wanted of keepStats) {
        if (wanted === item.main.type) continue;
        if (item.gear === "Weapon" && wanted.includes("Defense")) continue;
        if (item.gear === "Armor" && wanted.includes("Attack")) continue;
        // A piece can't have the same substat twice
        if (existing.includes(wanted) && substat.type !== wanted) continue;
        if (ignoreStats.includes(wanted)) continue;
        if (keepStats.includes(substat.type) && settings.keepStatOptions === "neverReplace") continue;

        const value = modValue(item, wanted, substat.rolls, settings);
        if (value === null) continue;
        if (substat.type === wanted && current >= value) continue;

        const mod: ItemMod = { originalType: substat.type, originalValue: current, type: wanted, value, index };
        pool.push({
          ...item,
          substats: item.substats.map((entry, at) => (at === index ? { ...entry, type: wanted, value, reforgedValue: value, modified: true } : entry)),
          augmentedStats: { ...item.augmentedStats, [substat.type]: 0, [wanted]: value },
          reforgedStats: { ...item.reforgedStats, [substat.type]: 0, [wanted]: value },
          upgradeable: 1,
          modId: crypto.randomUUID(),
          mod,
        });
      }
    });
  }
  return pool;
}

/** A piece as a build uses it: with the build's mod on it, if it has one. */
export function withMod(item: Item, mod: ItemMod | null | undefined): Item {
  if (!mod) return item;
  return {
    ...item,
    substats: item.substats.map((entry, at) => (at === mod.index ? { ...entry, type: mod.type, value: mod.value, reforgedValue: mod.value, modified: true, swappedFrom: { type: mod.originalType, value: mod.originalValue } } : entry)),
  };
}
