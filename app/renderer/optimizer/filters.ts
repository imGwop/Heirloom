// Turns the filter strip into a search the engine understands. Ported from the old app's optimizer tab, so a
// hero's saved filters load and search the same way, minus the options Heirloom dropped (hero priority order,
// the PvE crit damage cap, skill options).

import type { GameData } from "../../shared/api";
import { applyMods, modSettings } from "./mods";
import { FOUR_PIECE_SETS, TWO_PIECE_SETS } from "./sets";
import type { Hero, Item } from "./types";

export const STATS = ["atk", "hp", "def", "spd", "cr", "cd", "eff", "res"] as const;
export type StatKey = (typeof STATS)[number];

export const RATINGS = ["cp", "hpps", "ehp", "ehpps", "dmg", "dmgps", "mcdmg", "mcdmgps", "dmgh", "dmgd", "s1", "s2", "s3", "score", "bs", "upgrades", "conversions", "eq"] as const;
export type RatingFilterKey = (typeof RATINGS)[number];

export interface Range {
  min?: number;
  max?: number;
}

export interface Filters {
  useReforgedStats: boolean;
  allowLocked: boolean;
  allowEquipped: boolean;
  keepCurrent: boolean;
  /** Also try each +15 piece with one substat swapped by a modification gem. Always searched with reforged stats. */
  substatMods: boolean;
  /** Only Epic (red) gear. Not saved with the hero: it stays as set when switching heroes. */
  epicOnly: boolean;
  /** Search builds of five owned pieces plus one piece still to craft. Not saved with the hero either. */
  craftPiece: boolean;
  /** Lowest enhance level to consider: 0, 3, 6, 9, 12 or 15. */
  enhanceLimit: number;
  /** Heroes whose equipped gear is left alone. */
  excludeEquippedBy: string[];
  /** Three set slots filled top to bottom: a 4-piece then a 2-piece, or up to three 2-piece. */
  sets: [string[], string[], string[]];
  excludeSets: string[];
  necklace: string[];
  ring: string[];
  boots: string[];
  stats: Record<StatKey, Range>;
  ratings: Record<RatingFilterKey, Range>;
  /** Gear score a single piece must fall within. */
  itemGs: Range;
  /** Substat priority per stat, -1 (avoid) to 3 (best). */
  priority: Record<StatKey, number>;
  /** Keep only this top share (1-100) of each slot's gear by priority score. 100 turns the filter off. */
  topPercent: number;
}

const ranges = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map((key) => [key, {}])) as Record<K, Range>;

export function defaultFilters(): Filters {
  return {
    useReforgedStats: true,
    allowLocked: false,
    allowEquipped: false,
    keepCurrent: false,
    substatMods: false,
    epicOnly: false,
    craftPiece: false,
    enhanceLimit: 0,
    excludeEquippedBy: [],
    sets: [[], [], []],
    excludeSets: [],
    necklace: [],
    ring: [],
    boots: [],
    stats: ranges(STATS),
    ratings: ranges(RATINGS),
    itemGs: {},
    priority: { atk: 0, hp: 0, def: 0, spd: 0, cr: 0, cd: 0, eff: 0, res: 0 },
    topPercent: 100,
  };
}

const capital = (key: string) => key[0].toUpperCase() + key.slice(1);
// The engine's names for rating limits, where they aren't just the capitalised key
const RATING_FIELD: Partial<Record<RatingFilterKey, string>> = { dmgh: "DmgH", dmgd: "DmgD", bs: "BS", eq: "Equipped" };
const ratingField = (key: RatingFilterKey) => RATING_FIELD[key] ?? capital(key);

// The engine fills an empty limit with 0 or the largest int, and saved filters carry those back
const INT_MAX = 2147483647;
const limit = (value: unknown, empty: number) => (typeof value === "number" && value !== empty ? value : undefined);

/** The filters a hero was last searched with, from its saved search. */
export function filtersFromSaved(saved: Record<string, any> | undefined): Filters {
  const filters = defaultFilters();
  if (!saved) return filters;
  filters.substatMods = !!saved.inputSubstatMods;
  filters.useReforgedStats = filters.substatMods || (saved.inputPredictReforges ?? true);
  filters.allowLocked = !!saved.inputAllowLockedItems;
  filters.allowEquipped = !!saved.inputAllowEquippedItems;
  filters.keepCurrent = !!saved.inputKeepCurrentItems;
  filters.enhanceLimit = Number(saved.enhanceLimit?.[0] ?? 0) || 0;
  filters.excludeEquippedBy = saved.excludeFilter ?? [];
  filters.sets = [saved.inputSetsOne ?? [], saved.inputSetsTwo ?? [], saved.inputSetsThree ?? []];
  filters.excludeSets = saved.inputExcludeSet ?? [];
  filters.necklace = saved.inputNecklaceStat ?? [];
  filters.ring = saved.inputRingStat ?? [];
  filters.boots = saved.inputBootsStat ?? [];
  for (const stat of STATS) {
    filters.stats[stat] = { min: limit(saved[`input${capital(stat)}MinLimit`], 0), max: limit(saved[`input${capital(stat)}MaxLimit`], INT_MAX) };
    filters.priority[stat] = Number(saved[`input${capital(stat)}Priority`] ?? 0) || 0;
  }
  for (const rating of RATINGS) {
    filters.ratings[rating] = { min: limit(saved[`inputMin${ratingField(rating)}Limit`], 0), max: limit(saved[`inputMax${ratingField(rating)}Limit`], INT_MAX) };
  }
  filters.itemGs = { min: limit(saved.inputMinItemGSLimit, 0), max: limit(saved.inputMaxItemGSLimit, INT_MAX) };
  filters.topPercent = Number(saved.inputFilterPriority ?? 100) || 100;
  return filters;
}

const hasFourPiece = (sets: string[]) => sets.some((set) => FOUR_PIECE_SETS.includes(set));
const hasTwoPiece = (sets: string[]) => sets.some((set) => TWO_PIECE_SETS.includes(set));

/**
 * Which shape of set requirement the engine should check, 0 to 5. Throws with a message for the player when the
 * three set slots don't form a valid combination.
 */
export function setFormat(sets: [string[], string[], string[]]): number {
  const topToBottom = "Fill in the set filters from top to bottom.";
  if (sets[0].length === 0) {
    if (sets[1].length > 0 || sets[2].length > 0) throw new Error(topToBottom);
    return 0;
  }
  if (hasFourPiece(sets[0])) {
    if (hasTwoPiece(sets[0])) throw new Error("The first set filter must be either all 4-piece or all 2-piece sets.");
    if (hasTwoPiece(sets[2])) throw new Error(topToBottom);
    return sets[1].length > 0 ? 1 : 2;
  }
  if (sets[1].length > 0) return sets[2].length > 0 ? 5 : 4;
  if (sets[2].length > 0) throw new Error(topToBottom);
  return 3;
}

/** The filter fields of a search request. */
export function toParams(filters: Filters): Record<string, any> {
  const params: Record<string, any> = {
    inputSubstatMods: filters.substatMods,
    inputAllowLockedItems: filters.allowLocked,
    inputAllowEquippedItems: filters.allowEquipped,
    inputOrderedHeroPriority: false,
    inputKeepCurrentItems: filters.keepCurrent,
    inputEpicGearOnly: filters.epicOnly,
    inputCraftPiece: filters.craftPiece,
    inputOnlyMaxedGear: false,
    inputUsePvECritDamageCap: false,
    inputPredictReforges: filters.useReforgedStats || filters.substatMods,
    inputSets: filters.sets,
    inputSetsOne: filters.sets[0],
    inputSetsTwo: filters.sets[1],
    inputSetsThree: filters.sets[2],
    inputExcludeSet: filters.excludeSets,
    inputNecklaceStat: filters.necklace,
    inputRingStat: filters.ring,
    inputBootsStat: filters.boots,
    excludeFilter: filters.excludeEquippedBy,
    enhanceLimit: filters.enhanceLimit ? [String(filters.enhanceLimit)] : [],
    inputFilterPriority: filters.topPercent,
    setFormat: setFormat(filters.sets),
  };
  for (const stat of STATS) {
    params[`input${capital(stat)}MinLimit`] = filters.stats[stat].min;
    params[`input${capital(stat)}MaxLimit`] = filters.stats[stat].max;
    params[`input${capital(stat)}Priority`] = filters.priority[stat];
  }
  for (const rating of RATINGS) {
    params[`inputMin${ratingField(rating)}Limit`] = filters.ratings[rating].min;
    params[`inputMax${ratingField(rating)}Limit`] = filters.ratings[rating].max;
  }
  params.inputMinItemGSLimit = filters.itemGs.min;
  params.inputMaxItemGSLimit = filters.itemGs.max;
  return params;
}

interface BaseStats {
  atk: number;
  hp: number;
  def: number;
  [stat: string]: any;
}

const mainValue = (stats: Item["augmentedStats"], type: string) => (stats.mainType === type ? stats.mainValue : 0);
const stat = (stats: Item["augmentedStats"], type: string) => (stats[type] as number) + mainValue(stats, type);

/** How well a piece suits the substat priorities: its stats in "rolls", weighted by each stat's priority. */
export function priorityScore(item: Item, filters: Filters, base: BaseStats): number {
  const stats = filters.useReforgedStats ? item.reforgedStats : item.augmentedStats;
  const rolls: Record<StatKey, number> = {
    atk: (stat(stats, "AttackPercent") + (stat(stats, "Attack") / base.atk) * 100) / 8,
    hp: (stat(stats, "HealthPercent") + (stat(stats, "Health") / base.hp) * 100) / 8,
    def: (stat(stats, "DefensePercent") + (stat(stats, "Defense") / base.def) * 100) / 8,
    spd: stat(stats, "Speed") / 4,
    cr: stat(stats, "CriticalHitChancePercent") / 5,
    cd: stat(stats, "CriticalHitDamagePercent") / 7,
    eff: stat(stats, "EffectivenessPercent") / 8,
    res: stat(stats, "EffectResistancePercent") / 8,
  };
  const score = STATS.reduce((sum, key) => sum + rolls[key] * filters.priority[key], 0);
  return Number.isNaN(score) ? 0 : score;
}

/** The gear a search may use: the player's gear narrowed by the gear pool, set and main stat filters. */
export function filterItems(allItems: Item[], filters: Filters, hero: Hero, base: BaseStats): Item[] {
  let items = allItems;
  if (filters.enhanceLimit) items = items.filter((item) => item.enhance >= filters.enhanceLimit);
  if (filters.excludeSets.length) items = items.filter((item) => !filters.excludeSets.includes(item.set));
  if (filters.excludeEquippedBy.length) items = items.filter((item) => !filters.excludeEquippedBy.includes(item.equippedById ?? "") || item.equippedById === hero.id);

  // When the sets fill all six slots, no piece of another set can be part of a build
  const [one, two, three] = filters.sets;
  const fourAndTwo = hasFourPiece(one) && (hasTwoPiece(two) || hasTwoPiece(three));
  const threeTwos = hasTwoPiece(one) && hasTwoPiece(two) && hasTwoPiece(three);
  if (fourAndTwo || threeTwos) {
    const possible = filters.sets.flat();
    items = items.filter((item) => possible.includes(item.set));
  }

  if (!filters.allowEquipped) items = items.filter((item) => !item.equippedById || item.equippedById === hero.id);
  if (!filters.allowLocked) items = items.filter((item) => !item.locked || item.equippedById === hero.id);

  if (filters.epicOnly) items = items.filter((item) => item.rank === "Epic");

  if (filters.keepCurrent) {
    // A slot the hero already fills may only use the piece that's in it
    for (const equipped of Object.values(hero.equipment ?? {})) {
      if (equipped) items = items.filter((item) => item.gear !== equipped.gear || item.equippedById === equipped.equippedById);
    }
    if (!hero.equipment) items = [];
  }

  const mainStats: [string, string[]][] = [["Necklace", filters.necklace], ["Ring", filters.ring], ["Boots", filters.boots]];
  for (const [slot, allowed] of mainStats) {
    if (allowed.length) items = items.filter((item) => item.gear !== slot || allowed.includes(item.main.type));
  }

  // The limits are exclusive, as in the old app. With none set this still drops pieces with no gear score:
  // ones the import couldn't read, such as new event gear.
  const minGs = filters.itemGs.min ?? 0;
  const maxGs = filters.itemGs.max ?? 99999999;
  items = items.filter((item) => item.reforgedWss > minGs && item.reforgedWss < maxGs);

  // Each piece goes to the engine with a mod id: its own id, or a fresh one for each substat-mod copy
  items = filters.substatMods ? applyMods(items, modSettings(hero)) : items.map((item) => ({ ...item, modId: item.id }));
  items = items.map((item) => {
    const score = priorityScore(item, filters, base);
    return { ...item, score, priority: Math.round(score) };
  });

  if (filters.topPercent !== 100) {
    const kept: Item[] = [];
    for (const slot of new Set(items.map((item) => item.gear))) {
      const ofSlot = items.filter((item) => item.gear === slot).sort((a, b) => b.score! - a.score!);
      // The share is of all the player's gear in that slot, not just the filtered pool
      const total = allItems.filter((item) => item.gear === slot).length;
      kept.push(...ofSlot.slice(0, Math.ceil((filters.topPercent / 100) * total)));
    }
    items = kept;
  }
  return items;
}

/** How many combinations a search over these pieces has to check. */
export function permutations(items: Item[]): number {
  const perSlot: Record<string, number> = {};
  for (const item of items) perSlot[item.gear] = (perSlot[item.gear] ?? 0) + 1;
  return ["Weapon", "Helmet", "Armor", "Necklace", "Ring", "Boots"].reduce((product, slot) => product * (perSlot[slot] ?? 0), 1);
}

/**
 * How many combinations a "Craft missing piece" search checks: each slot crafted once, with every combination of
 * owned gear in the other five. With "Keep current", only slots the hero has nothing in are crafted.
 */
export function craftPermutations(items: Item[], hero: Hero, keepCurrent: boolean): number {
  const slots = ["Weapon", "Helmet", "Armor", "Necklace", "Ring", "Boots"] as const;
  const counts = slots.map((slot) => items.filter((item) => item.gear === slot).length);
  return slots.reduce((total, crafted, index) => {
    if (keepCurrent && hero.equipment?.[crafted]) return total;
    return total + counts.reduce((product, count, other) => (other === index ? product : product * count), 1);
  }, 0);
}

const round10ths = (value: number) => Math.round(value * 10) / 10;

/**
 * An artifact's stats at a level. The game shows whole numbers but keeps tenths, and using the shown value puts
 * HP and attack off by one.
 */
export function artifactStats(game: GameData, name: string | undefined, level: string | undefined) {
  const artifact = name ? game.artifacts[name] : undefined;
  const parsed = Number.parseInt(level ?? "", 10);
  if (!artifact || Number.isNaN(parsed)) return { attack: 0, health: 0, defense: 0 };
  const at = (base: number) => round10ths((base * 13 - base) * (parsed / 30) + base);
  return { attack: at(artifact.attack), health: at(artifact.health), defense: at(artifact.defense) };
}

const SKILLS = ["S1", "S2", "S3"] as const;
const SKILL_FIELDS = [
  "selfSpdScaling", "selfHpScaling", "selfAtkScaling", "selfDefScaling", "extraSelfHpScaling", "extraSelfAtkScaling", "extraSelfDefScaling", "constantValue",
  "selfAtkConstantValue", "increasedValue", "defDiffPen", "defDiffPenMax", "atkDiffPen", "atkDiffPenMax", "spdDiffPen", "spdDiffPenMax", "penetration",
  "atkIncrease", "cdmgIncrease", "rate", "pow", "targets",
];

function hitMultiplier(effect: string): number {
  if (effect.includes("crit")) return 0;
  if (effect.includes("crushing")) return 1.3;
  if (effect.includes("normal")) return 1;
  if (effect.includes("miss")) return 0.75;
  return 0;
}

/** The numbers the engine needs to rate each skill's damage, for the hit type chosen per skill. */
export function damageMultipliers(game: GameData, hero: Hero): Record<string, any[]> {
  const info = game.heroes[hero.name];
  const chosen = SKILLS.map((skill) => {
    const options = info.skills[skill];
    return options.find((option) => option.name === hero.skillOptions?.[skill]?.skillEffect) ?? options[0];
  });
  const result: Record<string, any[]> = {};
  for (const field of SKILL_FIELDS) result[field] = chosen.map((option) => option[field] || 0);
  result.note = chosen.map((option) => option.note || "");
  result.crit = chosen.map((option) => (String(option.name).includes("crit") ? 1 : 0));
  result.support = chosen.map((option) => (/heal|barrier/.test(String(option.name)) ? 1 : 0));
  // The old app based this on the hero's saved choice, which is empty until a skill option was picked
  result.hitMulti = SKILLS.map((skill) => hitMultiplier(hero.skillOptions?.[skill]?.skillEffect ?? ""));
  return result;
}

/** The complete search request for a hero: who, with what gear, under which filters. */
export function buildRequest(game: GameData, hero: Hero, base: BaseStats, items: Item[] | null, filters: Filters): Record<string, any> {
  const artifact = artifactStats(game, hero.artifactName && hero.artifactName !== "None" ? hero.artifactName : undefined, hero.artifactLevel);
  const searchHero = { ...hero, artifactAttack: artifact.attack, artifactHealth: artifact.health, artifactDefense: artifact.defense };
  return {
    base,
    requestType: "OptimizationRequest",
    items,
    bonusHp: hero.bonusHp,
    bonusAtk: hero.bonusAtk,
    hero: searchHero,
    damageMultipliers: damageMultipliers(game, hero),
    ...toParams(filters),
    ...base,
  };
}
