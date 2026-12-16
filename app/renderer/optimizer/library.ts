// The Hero Library: what other players build on a hero, and turning that into filters. Ported from the old app.

import type { GameData } from "../../shared/api";
import { artifactStats, STATS, type Filters, type StatKey } from "./filters";
import { ENGINE_SET_ORDER, isFourPiece, type SetSlots } from "./sets";

type LibraryField = "atk" | "def" | "hp" | "spd" | "chc" | "chd" | "eff" | "efr";
const FIELD: Record<StatKey, LibraryField> = { atk: "atk", def: "def", hp: "hp", spd: "spd", cr: "chc", cd: "chd", eff: "eff", res: "efr" };

export interface LibraryBuild extends Record<LibraryField, number> {
  gs: number;
  artifactCode: string;
  sets: string[];
  setsKey: string;
  /** How much gear went into each stat, in gear score units. Null when the hero's base stats are unknown. */
  investment: Record<LibraryField, number> | null;
}

export interface StatImportance {
  stat: StatKey;
  value: number;
  /** A stat this hero is built around: it gets a minimum when applied. */
  key: boolean;
  priority: number;
}

const SET_BY_CODE: Record<string, string> = {
  set_acc: "HitSet", set_att: "AttackSet", set_coop: "UnitySet", set_counter: "CounterSet", set_cri_dmg: "DestructionSet", set_cri: "CriticalSet",
  set_def: "DefenseSet", set_immune: "ImmunitySet", set_max_hp: "HealthSet", set_penetrate: "PenetrationSet", set_rage: "RageSet", set_res: "ResistSet",
  set_revenge: "RevengeSet", set_scar: "InjurySet", set_speed: "SpeedSet", set_vampire: "LifestealSet", set_shield: "ProtectionSet", set_torrent: "TorrentSet",
  set_revenant: "ReversalSet", set_riposte: "RiposteSet", set_chase: "PursuitSet", set_opener: "WarfareSet", set_weak: "WeakeningSet", set_might: "FervorSet",
};

// Main stats every maxed weapon, helmet and armor has: not a choice, so not counted as investment
const FLAT_WEAPON_ATK = 525;
const FLAT_HELMET_HP = 2835;
const FLAT_ARMOR_DEF = 310;
const MIN_KEY_STATS = 3;
const MAX_KEY_STATS = 4;
// Beyond the first three, a stat needs this share of all investment to be a key stat
const KEY_STAT_MIN_SHARE = 0.12;
// Effectiveness and resistance are thresholds: with this much invested they are deliberate, whatever outranks them
const THRESHOLD_STAT_KEY_MIN = 25;
/** The loosest Top % to use for each percentile. Looser targets keep more gear in play. */
export const TOP_PERCENT_BY_PERCENTILE: Record<number, number> = { 50: 30, 25: 40, 10: 50, 5: 60 };
/** Applying lowers Top % until the search is no bigger than this. */
export const MAX_APPLY_PERMUTATIONS = 2e9;

const piecesOf = (set: string) => (isFourPiece(set) ? 4 : 2);

function fullSets(librarySets: Record<string, string | number>): string[] {
  const sets: string[] = [];
  for (const [code, count] of Object.entries(librarySets)) {
    const set = SET_BY_CODE[code];
    if (!set || !ENGINE_SET_ORDER.includes(set)) continue;
    for (let n = 0; n < Math.floor(Number(count) / piecesOf(set)); n++) sets.push(set);
  }
  return sets.sort((a, b) => piecesOf(b) - piecesOf(a) || a.localeCompare(b));
}

export function artifactName(game: GameData, code: string): string | undefined {
  return Object.keys(game.artifacts).find((name) => game.artifacts[name].code === code);
}

/** The library's rows as builds, best gear score first. */
export function parseBuilds(rows: any[], game: GameData, heroName: string): LibraryBuild[] {
  const base = game.heroes[heroName]?.libraryBase;
  return rows
    .map((row) => {
      const sets = fullSets(row.sets ?? {});
      const build: LibraryBuild = {
        atk: parseInt(row.atk), def: parseInt(row.def), hp: parseInt(row.hp), spd: parseInt(row.spd),
        chc: parseInt(row.chc), chd: parseInt(row.chd), eff: parseInt(row.eff), efr: parseInt(row.efr),
        artifactCode: row.artifactCode,
        sets,
        setsKey: sets.join(","),
        gs: 0,
        investment: null,
      };
      // As the Hero Library page does: gear score spent on crit over the cap doesn't count
      build.gs = Math.ceil(parseInt(row.gs) - Math.max(0, build.chc - 100) * 1.6 - Math.max(0, build.chd - 350) * 1.14);
      if (base) {
        const count = (set: string) => sets.filter((entry) => entry === set).length;
        const artifact = artifactStats(game, artifactName(game, row.artifactCode), "30");
        const hp = build.hp - base.hp - FLAT_HELMET_HP - artifact.health - base.hp * (count("HealthSet") * 0.2 - count("TorrentSet") * 0.1);
        const atk = build.atk - base.atk - FLAT_WEAPON_ATK - artifact.attack - base.atk * count("AttackSet") * 0.45;
        const def = build.def - base.def - FLAT_ARMOR_DEF - artifact.defense - base.def * count("DefenseSet") * 0.2;
        const spd = build.spd - base.spd - count("SpeedSet") * Math.floor(0.25 * base.spd) - count("RevengeSet") * Math.floor(0.12 * base.spd) - count("ReversalSet") * Math.floor(0.15 * base.spd);
        build.investment = {
          atk: Math.max(0, (atk / base.atk) * 100),
          hp: Math.max(0, (hp / base.hp) * 100),
          def: Math.max(0, (def / base.def) * 100),
          spd: Math.max(0, spd * 2),
          chc: Math.max(0, (Math.min(100, build.chc) - base.chc - count("CriticalSet") * 12) * 1.6),
          chd: Math.max(0, (Math.min(350, build.chd) - base.chd - count("DestructionSet") * 60) * 1.14),
          eff: Math.max(0, build.eff - base.eff - count("HitSet") * 20),
          efr: Math.max(0, build.efr - base.efr - count("ResistSet") * 20),
        };
      }
      return build;
    })
    .filter((build) => !Number.isNaN(build.gs))
    .sort((a, b) => b.gs - a.gs);
}

/** The top share (1-100) of builds by gear score. */
export const topShare = (builds: LibraryBuild[], percent: number) => builds.slice(0, Math.max(1, Math.ceil((builds.length * percent) / 100)));

/** Average investment per stat, the key stats, and a substat priority for each. Null without base stats. */
export function statImportance(builds: LibraryBuild[]): StatImportance[] | null {
  const known = builds.filter((build) => build.investment);
  if (known.length === 0) return null;
  const importance: StatImportance[] = STATS.map((stat) => ({ stat, value: known.reduce((sum, build) => sum + build.investment![FIELD[stat]], 0) / known.length, key: false, priority: 0 }));
  const total = importance.reduce((sum, entry) => sum + entry.value, 0) || 1;
  const max = Math.max(...importance.map((entry) => entry.value)) || 1;
  [...importance]
    .sort((a, b) => b.value - a.value)
    .forEach((entry, rank) => {
      entry.key = entry.value > 0 && rank < MAX_KEY_STATS && (rank < MIN_KEY_STATS || entry.value / total >= KEY_STAT_MIN_SHARE);
      if ((entry.stat === "eff" || entry.stat === "res") && entry.value >= THRESHOLD_STAT_KEY_MIN) entry.key = true;
      const ratio = entry.value / max;
      entry.priority = ratio >= 0.6 ? 3 : ratio >= 0.35 ? 2 : ratio >= 0.15 ? 1 : 0;
    });
  return importance;
}

/** The value a given percent of builds fall below, for one stat. */
export function percentileOf(builds: LibraryBuild[], stat: StatKey, percent: number): number {
  const values = builds.map((build) => build[FIELD[stat]]).sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.floor((values.length * percent) / 100))];
}

/** A minimum rounded to a clean number: speed to 5s; crit chance, effectiveness and resistance to 10s. */
export function roundFilterValue(value: number, stat: StatKey): number {
  const step = stat === "spd" ? 5 : stat === "cr" || stat === "eff" || stat === "res" ? 10 : value >= 10000 ? 1000 : value >= 1000 ? 100 : value >= 100 ? 10 : 5;
  const rounded = Math.round(value / step) * step;
  return stat === "cr" ? Math.min(100, rounded) : rounded;
}

/**
 * The filters with the library's advice applied: a minimum for each key stat (the others cleared), substat
 * priorities, and the set combo when one is picked. Top % is left for the caller, which knows the gear.
 */
export function applyLibrary(filters: Filters, builds: LibraryBuild[], percent: number, setsKey: string | null): Filters | null {
  const importance = statImportance(builds);
  if (!importance) return null;
  const next: Filters = { ...filters, stats: { ...filters.stats }, priority: { ...filters.priority } };
  for (const entry of importance) {
    const value = entry.key ? roundFilterValue(percentileOf(builds, entry.stat, percent), entry.stat) : 0;
    next.stats[entry.stat] = { ...filters.stats[entry.stat], min: value > 0 ? value : undefined };
    next.priority[entry.stat] = entry.priority;
  }
  if (setsKey !== null) {
    const sets = setsKey.split(",").filter(Boolean);
    next.sets = [0, 1, 2].map((index) => (sets[index] ? [sets[index]] : [])) as SetSlots;
  }
  return next;
}

/** The most common values of something across builds, with the share of builds each has. */
export function mostCommon(builds: LibraryBuild[], keyOf: (build: LibraryBuild) => string, limit: number, keep: string | null): { key: string; share: number }[] {
  const counts = new Map<string, number>();
  for (const build of builds) counts.set(keyOf(build), (counts.get(keyOf(build)) ?? 0) + 1);
  const keys = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([key]) => key);
  // The picked one stays on show even when it drops out of the top few
  if (keep !== null && !keys.includes(keep)) keys.push(keep);
  return keys.map((key) => ({ key, share: (counts.get(key) ?? 0) / Math.max(1, builds.length) }));
}
