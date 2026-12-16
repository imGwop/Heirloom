// The Gear screen's rules: which pieces a set of filters shows, and how the edit form becomes a piece of gear.

import { ENGINE_SET_ORDER } from "../optimizer/sets";
import { SLOTS, type Item, type Slot } from "../optimizer/types";
import { augment, GEAR_STATS } from "./augment";
import { isReforgeableNow, predictReforge } from "./reforge";

export const RANKS = ["Epic", "Heroic", "Rare", "Good", "Normal"];
export const SETS = [...ENGINE_SET_ORDER];
export const LEVEL_FILTERS = ["90", "88", "85", "<85", "0"] as const;
export const ENHANCE_FILTERS = [0, 3, 6, 9, 12, 15];
export const SHORT_STAT: Record<string, string> = {
  AttackPercent: "Atk%",
  Attack: "Atk",
  Speed: "Spd",
  CriticalHitChancePercent: "Cr",
  CriticalHitDamagePercent: "Cd",
  HealthPercent: "Hp%",
  Health: "Hp",
  DefensePercent: "Def%",
  Defense: "Def",
  EffectivenessPercent: "Eff",
  EffectResistancePercent: "Res",
};
/** Stat columns in the order the gear table shows them. */
export const STAT_COLUMNS = Object.keys(SHORT_STAT);

export interface GearFilters {
  search: string;
  slot: Slot | null;
  set: string | null;
  main: string | null;
  /** A piece must have every one of these substats. */
  substats: string[];
  level: (typeof LEVEL_FILTERS)[number] | null;
  /** Start of an enhance bracket: 0 means +0 to +2, 3 means +3 to +5, and so on. */
  enhance: number | null;
  /** "surplus" is the cleanup advice: the spares least worth keeping (gear/cleanup.ts). */
  status: "equipped" | "unequipped" | "locked" | "surplus" | null;
  /** Only pieces that could gain this substat from a modification gem. */
  modTo: string | null;
}

export const noGearFilters = (): GearFilters => ({ search: "", slot: null, set: null, main: null, substats: [], level: null, enhance: null, status: null, modTo: null });

export function matchesGear(item: Item, filters: GearFilters, surplus?: { has(id: string): boolean }): boolean {
  if (filters.slot && item.gear !== filters.slot) return false;
  if (filters.set && item.set !== filters.set) return false;
  if (filters.main && item.main?.type !== filters.main) return false;
  if (filters.substats.length && !filters.substats.every((stat) => item.substats.some((substat) => substat.type === stat))) return false;
  if (filters.level) {
    if (filters.level === "<85" ? !(item.level < 85) : item.level !== Number(filters.level)) return false;
  }
  if (filters.enhance !== null && !(item.enhance >= filters.enhance && item.enhance < filters.enhance + 3)) return false;
  if (filters.status === "equipped" && !item.equippedById) return false;
  if (filters.status === "unequipped" && item.equippedById) return false;
  if (filters.status === "locked" && !item.locked) return false;
  if (filters.status === "surplus" && !surplus?.has(item.id)) return false;
  if (filters.modTo && !String(item.allowedMods ?? "").includes(`|${filters.modTo}|`)) return false;
  if (filters.search && !matchesSearch(item, filters.search)) return false;
  return true;
}

// How each stat can be typed. The full name finds both the flat and the percent stat; the short names from the
// column headers, and the name with a %, find exactly one.
const STAT_WORDS: Record<string, string> = {
  Attack: "attack atk",
  AttackPercent: "attack attack% atk%",
  Defense: "defense def",
  DefensePercent: "defense defense% def%",
  Health: "health hp",
  HealthPercent: "health health% hp%",
  Speed: "speed spd",
  CriticalHitChancePercent: "crit critical chance critchance cr cc",
  CriticalHitDamagePercent: "crit critical damage critdamage cd",
  EffectivenessPercent: "effectiveness eff",
  EffectResistancePercent: "effect resist resistance effectresist res er",
};

// A short stat name means that stat only: "def" is flat defense, not the start of "defense %"
const SHORT_NAMES = new Set(["atk", "def", "hp", "spd", "cr", "cc", "cd", "eff", "res", "er"]);

/** Everything about a piece that the search box can find, as lower-case words. */
export function searchWords(item: Item): string[] {
  const stats = [item.main?.type, ...item.substats.map((substat) => substat.type)].filter(Boolean) as string[];
  const names = [item.name, item.equippedByName].filter(Boolean).join(" ");
  return [
    item.gear,
    String(item.set ?? "").replace(/Set$/, ""),
    item.rank,
    names,
    // "ae-KARINA" is also findable as "karina"
    names.replace(/[^\p{L}\p{N}]+/gu, " "),
    item.locked ? "locked" : "unlocked",
    item.equippedById ? "equipped" : "unequipped",
    `+${item.enhance}`,
    `${item.level}`,
    `lv${item.level}`,
    ...stats.map((stat) => STAT_WORDS[stat] ?? stat),
  ]
    .join(" ")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Every word typed has to be found on the piece. A word matches when it is one of the piece's words or the start
 * of one ("spe" finds speed, "ras" finds Ras). Short stat names, one or two letters, and anything with a number,
 * % or + have to match exactly: "def", "+15", "90", "atk%".
 */
export function matchesSearch(item: Item, search: string): boolean {
  const words = searchWords(item);
  return search
    .toLowerCase()
    // "attack %" and "+ 15" mean the same as "attack%" and "+15"
    .replace(/\s+%/g, "%")
    .replace(/\+\s+/g, "+")
    .split(/[\s,]+/)
    .filter(Boolean)
    .every((typed) => words.includes(typed) || (!/[%+\d]/.test(typed) && !SHORT_NAMES.has(typed) && typed.length > 2 && words.some((word) => !/[%+]/.test(word) && word.startsWith(typed))));
}

export interface GearForm {
  gear: Slot | "";
  set: string;
  rank: string;
  level: string;
  enhance: string;
  material: string;
  locked: boolean;
  disableMods: boolean;
  /** Hero id, or "" for nobody. */
  equippedById: string;
  main: { type: string; value: string };
  substats: { type: string; value: string; modified: boolean }[];
}

const FIXED_MAIN: Partial<Record<Slot, string>> = { Weapon: "Attack", Helmet: "Health", Armor: "Defense" };
/** Weapons, helmets and armor always have the same main stat. */
export const fixedMain = (slot: Slot | "") => (slot ? FIXED_MAIN[slot] : undefined);

/** The form for a piece. `reforge` fills in what the piece becomes at level 90. */
export function formFromItem(item: Item | null, reforge = false): GearForm {
  const blank = () => ({ type: "", value: "", modified: false });
  if (!item) {
    return { gear: "", set: "", rank: "Epic", level: "85", enhance: "15", material: "", locked: false, disableMods: false, equippedById: "", main: { type: "", value: "" }, substats: [blank(), blank(), blank(), blank()] };
  }
  if (reforge) {
    // The engine doesn't keep the level 90 values, so they are worked out here, on a copy
    item = structuredClone(item);
    predictReforge(item);
  }
  const value = (stat: { value: number; reforgedValue?: number }) => String(reforge && Number.isFinite(stat.reforgedValue) ? stat.reforgedValue : stat.value);
  return {
    gear: item.gear,
    set: item.set,
    rank: item.rank,
    level: reforge ? "90" : String(item.level ?? 0),
    enhance: String(item.enhance ?? 0),
    material: item.material === "Hunt" || item.material === "Conversion" ? item.material : "",
    locked: !!item.locked,
    disableMods: !!item.disableMods,
    equippedById: item.equippedById ?? "",
    main: { type: item.main.type, value: value(item.main) },
    substats: [0, 1, 2, 3].map((index) => (item.substats[index] ? { type: item.substats[index].type, value: value(item.substats[index]), modified: !!item.substats[index].modified } : blank())),
  };
}

const whole = (text: string) => Number.parseInt(text, 10) || 0;

/** What's wrong with the form, in words for the player, or null when it can be saved. */
export function gearFormProblem(form: GearForm): string | null {
  if (!form.gear) return "Choose the gear type.";
  if (!form.set) return "Choose the set.";
  if (!form.rank) return "Choose the rank.";
  if (!form.main.type || !whole(form.main.value)) return "Give the main stat and its value.";
  const enhance = Number.parseInt(form.enhance, 10);
  if (Number.isNaN(enhance) || enhance < 0 || enhance > 15) return "Enhance must be from 0 to 15.";
  const filled = form.substats.filter((substat) => substat.type);
  if (enhance === 15 && filled.length < 4) return "A +15 piece has four substats.";
  const types = filled.map((substat) => substat.type);
  if (new Set(types).size !== types.length) return "Each substat can appear only once.";
  if (types.includes(form.main.type)) return "A substat can't be the same as the main stat.";
  return null;
}

/** The piece the form describes, completed for the engine. Editing keeps the original's id and name. */
export function itemFromForm(form: GearForm, original: Item | null, keepId: boolean): Item {
  const item = {
    ...(keepId && original ? { id: original.id } : {}),
    name: original?.name,
    gear: form.gear,
    set: form.set,
    rank: form.rank,
    material: form.material || undefined,
    level: whole(form.level),
    enhance: whole(form.enhance),
    locked: form.locked,
    disableMods: form.disableMods,
    main: { type: form.main.type, value: whole(form.main.value) },
    substats: form.substats.filter((substat) => substat.type).map((substat) => ({ type: substat.type, value: whole(substat.value), ...(substat.modified ? { modified: true } : {}) })),
  } as unknown as Item;
  augment([item]);
  return item;
}

/** A copy of a piece with each stat's level 90 value filled in (`reforgedValue`), which the engine doesn't keep. */
export function withReforgedValues(item: Item): Item {
  const copy = structuredClone(item);
  predictReforge(copy);
  return copy;
}

/** Whether Reforge applies: level 85 gear at +15, other than Gaveleet's. */
export const canReforge = (item: Item) => isReforgeableNow(item);

export { GEAR_STATS, SLOTS };
