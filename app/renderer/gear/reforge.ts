// Reforging: level 85 gear can be upgraded in the game to level 90, which raises the main stat to a fixed value and
// each substat by an amount that depends on how often the substat was rolled while enhancing. This module predicts
// those level 90 values, infers roll counts the piece doesn't carry, and tells hunt gear from conversion gear by
// name. Written from optimizer/SPEC-reforge.md; behaviours kept only because results depend on them are marked
// "Quirk".

import { similarity } from "../optimizer/similarity";
import type { Item, Slot, Stat } from "../optimizer/types";

/** A stat entry with the working values the roll inference leaves on substats. Only `rolls` is ever stored. */
export interface ReforgeStat extends Stat {
  /** Fewest and most rolls the value could come from, and the typical size of one roll. */
  min?: number;
  max?: number;
  multi?: number;
  scaledDiff?: number;
  minExpectedValue?: number;
  /** Set when the inference gave this substat a roll the piece didn't report. */
  bonus?: true;
}

// ---------------------------------------------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------------------------------------------

type FlatClass = "attack" | "defense" | "health";
type StatClass = "percent" | "critChance" | "critDamage" | "speed" | FlatClass;

const STAT_CLASS: ReadonlyMap<string, StatClass> = new Map<string, StatClass>([
  ["AttackPercent", "percent"],
  ["DefensePercent", "percent"],
  ["HealthPercent", "percent"],
  ["EffectivenessPercent", "percent"],
  ["EffectResistancePercent", "percent"],
  ["CriticalHitChancePercent", "critChance"],
  ["CriticalHitDamagePercent", "critDamage"],
  ["Attack", "attack"],
  ["Defense", "defense"],
  ["Health", "health"],
  ["Speed", "speed"],
]);

/** What every main stat becomes on a level 90 piece at +15. */
const MAIN_VALUE_AT_90: ReadonlyMap<string, number> = new Map([
  ["Attack", 525],
  ["Health", 2835],
  ["Defense", 310],
  ["CriticalHitDamagePercent", 70],
  ["CriticalHitChancePercent", 60],
  ["HealthPercent", 65],
  ["DefensePercent", 65],
  ["AttackPercent", 65],
  ["EffectivenessPercent", 65],
  ["EffectResistancePercent", 65],
  ["Speed", 45],
]);

// ---------------------------------------------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------------------------------------------

const REFORGE_FROM_LEVEL = 85;
const MAX_ENHANCE = 15;

/**
 * Gaveleet's gear is the one level 85 family the game doesn't let you reforge.
 * Quirk: the name test is a loose letter-pair match, so other level 85 names close enough to "Gaveleet's" count too.
 */
export function isGaveleets(item: Item | null | undefined): boolean {
  if (!item?.name) return false;
  return similarity("Gaveleet's", item.name) > 0.45 && item.level === REFORGE_FROM_LEVEL;
}

/**
 * Whether the piece could ever be reforged: level 85 gear other than Gaveleet's.
 * Quirk: the enhance level doesn't matter here, although the game only reforges at +15.
 */
export function isReforgeable(item: Item): boolean {
  return item.level === REFORGE_FROM_LEVEL && !isGaveleets(item);
}

/** Whether the game would reforge the piece as it is: level 85 at +15, other than Gaveleet's. */
export function isReforgeableNow(item: Item): boolean {
  return item.level === REFORGE_FROM_LEVEL && item.enhance === MAX_ENHANCE && !isGaveleets(item);
}

// ---------------------------------------------------------------------------------------------------------------
// Roll estimates from a substat's value
// ---------------------------------------------------------------------------------------------------------------

/** How big one roll of a substat can be. Flat stats are judged by their typical roll alone. */
type RollSize = { smallest: number; largest: number; typical: number } | { typical: number };

interface RollSizes {
  /** Level 85 gear. Quirk: also used for level 90 pieces (whose values already include the reforge) and all others. */
  standard: RollSize;
  level88: RollSize;
}

const ROLL_SIZES: Readonly<Record<StatClass, RollSizes>> = {
  percent: { standard: { smallest: 4, largest: 8, typical: 6 }, level88: { smallest: 5, largest: 9, typical: 7 } },
  critChance: { standard: { smallest: 3, largest: 5, typical: 4 }, level88: { smallest: 3, largest: 6, typical: 4.5 } },
  critDamage: { standard: { smallest: 4, largest: 7, typical: 5.5 }, level88: { smallest: 4, largest: 8, typical: 6 } },
  // Speed's "smallest" is the divisor the roll count is estimated with, not a real roll size (see estimateRolls)
  speed: { standard: { smallest: 2, largest: 4, typical: 3 }, level88: { smallest: 2, largest: 5, typical: 3.5 } },
  // Quirk: the same flat figures for every rank, although lower ranks roll smaller flat values in the game
  attack: { standard: { typical: 39 }, level88: { typical: 45 } },
  defense: { standard: { typical: 31 }, level88: { typical: 36 } },
  health: { standard: { typical: 174 }, level88: { typical: 203 } },
};

function estimateRolls(kind: StatClass, value: number, level: number): { min: number; max: number; multi: number } {
  const sizes = ROLL_SIZES[kind];
  const size = level === 88 ? sizes.level88 : sizes.standard;
  if (!("smallest" in size)) {
    // Flat rolls vary too much to bound, so the value is simply divided by a typical roll (which can give 0)
    const rolls = Math.round(value / size.typical);
    return { min: rolls, max: rolls, multi: size.typical };
  }
  // Most rolls if every roll was the smallest possible, fewest if every roll was the largest.
  // Quirk: speed rounds its upper bound instead of rounding down, so speed 5 could be 3 rolls.
  const most = kind === "speed" ? Math.round(value / size.smallest) : Math.floor(value / size.smallest);
  return { min: Math.ceil(value / size.largest), max: most, multi: size.typical };
}

// ---------------------------------------------------------------------------------------------------------------
// Rolls a piece has received, by rank and enhance level
// ---------------------------------------------------------------------------------------------------------------

/** Substats a piece starts with, by rank. The missing ones are added by enhancing. */
const STARTING_SUBSTATS: Readonly<Record<string, number>> = { Epic: 4, Heroic: 3, Rare: 2, Good: 1, Normal: 0 };

const startingSubstats = (item: Item): number | undefined => (Object.hasOwn(STARTING_SUBSTATS, item.rank) ? STARTING_SUBSTATS[item.rank] : undefined);

/** Every third enhance level is a step that rolls a substat or adds one. A missing enhance level counts as +0. */
function enhanceSteps(enhance: number): number {
  if (enhance === MAX_ENHANCE) return 5;
  if (enhance >= 12) return 4;
  if (enhance >= 9) return 3;
  if (enhance >= 6) return 2;
  if (enhance >= 3) return 1;
  return 0;
}

/**
 * Rolls over all substats that a piece of this rank and enhance level has had, counting each substat's appearance
 * as its first roll: 4 + 5 on an Epic at +15, 3 on a Heroic at +0, 0 on a Normal at +0. Undefined for a rank the
 * game doesn't have.
 */
function expectedRollTotal(item: Item): number | undefined {
  const starting = startingSubstats(item);
  return starting === undefined ? undefined : starting + enhanceSteps(item.enhance);
}

/**
 * A substat added by enhancing can't have been rolled often: the first step adds the first substat, the second
 * step the second and so on while any are missing, and only the fifth step (+15) is left to roll one of them. So
 * a late substat has 1 roll, or at most 2 at +15.
 * Quirk: only exactly +15 allows the second roll, and a late substat counts as present from the enhance step that
 * adds it, whatever the list really holds.
 */
function cappedPositions(item: Item): { from: number; to: number; cap: number } | undefined {
  const from = startingSubstats(item);
  if (from === undefined) return undefined;
  const to = Math.min(4, enhanceSteps(item.enhance));
  return to > from ? { from, to, cap: item.enhance === MAX_ENHANCE ? 2 : 1 } : undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// What reforging adds to a substat
// ---------------------------------------------------------------------------------------------------------------

/** Increase by roll count (index) for the stats the game has a table for. A piece can't have 0 or more than 6. */
const REFORGE_INCREASE: Readonly<Record<"percent" | "critDamage" | "speed", readonly number[]>> = {
  percent: [NaN, 1, 3, 4, 5, 7, 8],
  critDamage: [NaN, 1, 2, 3, 4, 6, 7],
  speed: [NaN, 0, 1, 2, 3, 4, 4],
};

/** Flat stats (and crit chance) gain the same amount for every roll. */
const REFORGE_INCREASE_PER_ROLL: Readonly<Record<FlatClass | "critChance", number>> = { attack: 11, defense: 9, health: 56, critChance: 1 };

function reforgeIncrease(kind: StatClass, rolls: number): number {
  if (kind === "attack" || kind === "defense" || kind === "health" || kind === "critChance") return REFORGE_INCREASE_PER_ROLL[kind] * rolls;
  // Quirk: outside 1 to 6 rolls there is no figure and the reforged value becomes NaN rather than staying as it is
  return REFORGE_INCREASE[kind][rolls] ?? NaN;
}

// ---------------------------------------------------------------------------------------------------------------
// Predicting a piece's level 90 values
// ---------------------------------------------------------------------------------------------------------------

/**
 * Hands out the rolls the piece must have had but its substats don't account for, one at a time, each to the
 * substat whose value is furthest above what its current roll count typically gives (measured in typical rolls).
 */
function distributeMissingRolls(substats: ReforgeStat[], missing: number): void {
  for (let given = 0; given < missing; given++) {
    for (const substat of substats) {
      // The explicit casts keep absent values behaving as "not a number", as an unknown stat needs
      const rolls = substat.rolls as number;
      const multi = substat.multi as number;
      if (rolls + 1 > (substat.max as number)) {
        // Quirk: a substat that can't take another roll scores 0, not "never"; when the others score below 0, or
        // all are full, it still gets the roll and ends above its maximum.
        substat.minExpectedValue = 0;
        substat.scaledDiff = 0;
      } else {
        substat.minExpectedValue = rolls * multi;
        substat.scaledDiff = (substat.value - substat.minExpectedValue) / multi;
      }
    }
    // Quirk: ties go to the later substat
    let best = substats[0];
    for (const substat of substats) if (!((best.scaledDiff as number) > (substat.scaledDiff as number))) best = substat;
    best.rolls = (best.rolls as number) + 1;
    best.bonus = true;
  }
}

/**
 * Fills `reforgedValue` on the main stat and every substat, inferring substat roll counts that are missing.
 * Changes the piece in place. Pieces that can't be reforged get their current values as "reforged" values.
 */
export function predictReforge(item: Item): void {
  const reforgeable = isReforgeable(item);
  // Quirk: the full +15 level 90 value whatever the piece's enhance level; undefined for an unknown main stat,
  // which callers replace with the current value.
  const mainValue = reforgeable ? MAIN_VALUE_AT_90.get(item.main.type) : item.main.value;

  // Quirk: a piece without a substat list gets no reforged main value either
  if (item.alreadyPredictedReforge || !item.substats) return;
  item.main.reforgedValue = mainValue;

  const substats: ReforgeStat[] = item.substats;
  const kinds = substats.map((substat) => STAT_CLASS.get(substat.type));

  substats.forEach((substat, index) => {
    const kind = kinds[index];
    // An unknown stat gets no estimates and keeps whatever it carried
    if (kind) Object.assign(substat, estimateRolls(kind, substat.value, item.level));
  });

  const capped = cappedPositions(item);
  if (capped) {
    // The old code failed with a type error when rank and enhance level name a position the piece has no substat
    // at (a misread piece: Heroic at +12 with three substats). Here only the substats that exist are capped and
    // the rest of the prediction goes on, so such a piece still gets its values.
    for (const substat of substats.slice(capped.from, capped.to)) {
      // Quirk: an unknown stat has no maximum, and capping it leaves NaN
      substat.max = Math.min(substat.max as number, capped.cap);
    }
  }

  let total = 0;
  for (const substat of substats) {
    substat.scaledDiff = 0;
    // A reported roll count is trusted, even 0 or one the value contradicts; otherwise assume the fewest rolls
    if (substat.rolls == null) substat.rolls = substat.min;
    total += substat.rolls as number;
  }

  const expected = expectedRollTotal(item);
  // Surplus rolls are never taken away. An unknown rank, or an unknown stat without a roll count (which makes the
  // total NaN), means nothing is handed out.
  // The old code failed with a type error when rolls were missing on a piece with no substats (a misread piece:
  // Epic at +0 with an empty list). There is nothing to give them to, so the step is skipped.
  if (expected !== undefined && expected - total > 0 && substats.length > 0) distributeMissingRolls(substats, expected - total);

  substats.forEach((substat, index) => {
    const kind = kinds[index];
    if (!reforgeable) substat.reforgedValue = substat.value;
    // An unknown stat on a reforgeable piece keeps whatever reforged value it carried
    else if (kind) substat.reforgedValue = substat.value + reforgeIncrease(kind, substat.rolls as number);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Hunt gear or conversion gear, by name
// ---------------------------------------------------------------------------------------------------------------

/** Each hunt drops its own gear family in a handful of sets. */
type Hunt = "wyvern" | "golem" | "banshee" | "azimanak" | "caides" | "rift";

const HUNT_OF_SET: ReadonlyMap<string, Hunt> = new Map<string, Hunt>([
  ["HealthSet", "golem"],
  ["DefenseSet", "golem"],
  ["AttackSet", "golem"],
  ["ProtectionSet", "golem"],
  ["SpeedSet", "wyvern"],
  ["CriticalSet", "wyvern"],
  ["HitSet", "wyvern"],
  ["DestructionSet", "banshee"],
  ["LifestealSet", "banshee"],
  ["CounterSet", "banshee"],
  ["ResistSet", "banshee"],
  ["UnitySet", "azimanak"],
  ["RageSet", "azimanak"],
  ["ImmunitySet", "azimanak"],
  ["RevengeSet", "caides"],
  ["InjurySet", "caides"],
  ["PenetrationSet", "caides"],
  ["TorrentSet", "caides"],
  ["ReversalSet", "rift"],
  ["RiposteSet", "rift"],
  ["WarfareSet", "rift"],
  ["PursuitSet", "rift"],
  ["WeakeningSet", "rift"],
  ["FervorSet", "rift"],
]);

type GearNames = Readonly<Record<Slot, string>>;

// Names are spelled as the game data the app receives spells them (some without their apostrophe or hyphen), and
// matching is case-sensitive, so they must stay character for character.
const HUNT_NAMES_AT_85: Readonly<Record<Hunt, GearNames>> = {
  golem: { Weapon: "Dark Steel Saber", Helmet: "Dark Steel Helm", Armor: "Dark Steel Armor", Necklace: "Dark Steel Warmer", Ring: "Dark Steel Gauntlet", Boots: "Dark Steel Boots" },
  wyvern: { Weapon: "Abyss Drake Bonesword", Helmet: "Abyss Drake Mask", Armor: "Abyss Drake Hide Tunic", Necklace: "Abyss Blade Necklace", Ring: "Awakened Dragon Gem", Boots: "Abyss Drake Boots" },
  banshee: { Weapon: "Hellish Essence Orb", Helmet: "Hellish Essence Crown", Armor: "Hellish Essence Robe", Necklace: "Obsidian Amulet", Ring: "Obsidian Ring", Boots: "Hellish Essence Treads" },
  azimanak: { Weapon: "Indomitable Spider Mace", Helmet: "Indomitable Spider Helm", Armor: "Indomitable Spider Breastplate", Necklace: "Indomitable Spider Pendant", Ring: "Indomitable Spider Ring", Boots: "Indomitable Spider Boots" },
  caides: { Weapon: "Demons Cursed Double Edged Sword", Helmet: "Demon's Cursed Horned Helm", Armor: "Demons Cursed Heavy Armor", Necklace: "Demons Cursed Necklace", Ring: "Demons Cursed Ring", Boots: "Demons Cursed Fine Boots" },
  rift: { Weapon: "Bow of Agony", Helmet: "Helmet of Agony", Armor: "Armor of Agony", Necklace: "Shackles of Agony", Ring: "Ring of Agony", Boots: "Boots of Agony" },
};

const HUNT_NAMES_AT_90: Readonly<Record<Hunt, GearNames>> = {
  golem: { Weapon: "Dark Saber", Helmet: "Dark Helm", Armor: "Dark Armor", Necklace: "Dark Warmer", Ring: "Dark Gauntlet", Boots: "Dark Boots" },
  wyvern: { Weapon: "Ancient Drake Bonesword", Helmet: "Ancient Drake Mask", Armor: "Ancient Drake Leather Tunic", Necklace: "Dark Abyss Necklace", Ring: "Dark Red Dragon Gem", Boots: "Ancient Drake Boots" },
  banshee: { Weapon: "Twilight Essence Orb", Helmet: "Twilight Essence Crown", Armor: "Twilight Essence Robe", Necklace: "Bloodstone Amulet", Ring: "Bloodstone Ring", Boots: "Twilight Essence Treads" },
  azimanak: { Weapon: "Origin Spider Queen's Mace", Helmet: "Queen Origin Spider's Helm", Armor: "Origin Spider Queen's Breastplate", Necklace: "Origin Spider Queen's Pendant", Ring: "Origin Spider Queen's Ring", Boots: "Origin Spider Queen's Boots" },
  caides: { Weapon: "Dark Soul's Double-Edged Sword", Helmet: "Dark Soul's Horned Helm", Armor: "Dark Soul's Heavy Armor", Necklace: "Dark Soul's Necklace", Ring: "Dark Soul's Ring", Boots: "Dark Soul's Fine Boots" },
  rift: { Weapon: "Bow of Grudges", Helmet: "Helmet of Grudges", Armor: "Armor of Grudges", Necklace: "Shackles of Grudges", Ring: "Ring of Grudges", Boots: "Boots of Grudges" },
};

/** The four newer rift sets come with accessories of their own. */
const NEWER_RIFT_SETS: ReadonlySet<string> = new Set(["WarfareSet", "PursuitSet", "WeakeningSet", "FervorSet"]);
const NEWER_RIFT_NAMES_AT_85: Partial<GearNames> = { Necklace: "Restraints of Agony" };
const NEWER_RIFT_NAMES_AT_90: Partial<GearNames> = { Necklace: "Cross of Grudges", Ring: "Curse of Grudges" };

// Quirk: level 90 rings of these three sets are compared with the necklace's name, so a real "Dark Soul's Ring" in
// one of them is never recognised as hunt gear.
const RING_MATCHED_AS_NECKLACE: ReadonlySet<string> = new Set(["InjurySet", "PenetrationSet", "TorrentSet"]);

/** Conversion gear has one name per slot, the same at level 85 and 90. */
const CONVERSION_NAMES: GearNames = { Weapon: "Corinoa", Helmet: "Elsquare", Armor: "Corimescent", Necklace: "Corselium", Ring: "Seekers Ring", Boots: "Practical Boots" };

const isSlot = (gear: string): gear is Slot => Object.hasOwn(CONVERSION_NAMES, gear);

/** The name hunt gear of this slot and set carries, or undefined for a slot or set the tables don't know. */
function huntGearName(gear: string, set: string, level: number): string | undefined {
  const hunt = HUNT_OF_SET.get(set);
  if (!hunt || !isSlot(gear)) return undefined;
  // Quirk: only level 90 gets the level 90 names; level 88 and lower hunt gear is compared with level 85 names
  const reforged = level === 90;
  if (reforged && gear === "Ring" && RING_MATCHED_AS_NECKLACE.has(set)) return HUNT_NAMES_AT_90.caides.Necklace;
  const newer = NEWER_RIFT_SETS.has(set) ? (reforged ? NEWER_RIFT_NAMES_AT_90 : NEWER_RIFT_NAMES_AT_85)[gear] : undefined;
  return newer ?? (reforged ? HUNT_NAMES_AT_90 : HUNT_NAMES_AT_85)[hunt][gear];
}

/** A name counts as a match only above this similarity. */
const NAME_MATCH = 0.85;

/**
 * Works out from the piece's name whether it is hunt or conversion gear, which decides the materials a reforge
 * costs. Sets `material`, `mconfidence` (the match as a whole percentage) and `convertable` in place.
 */
export function classifyMaterial(item: Item): void {
  item.convertable = 0;
  // Without a slot, set or usable name there is nothing to judge by, and a material chosen in the edit form stays
  if (!item.gear || !item.set) return;
  if (!item.name || item.name.length < 2) return;

  const huntName = huntGearName(item.gear, item.set, item.level);
  // The old code failed with a type error for a slot or set outside its tables (a set newer than the app, or a
  // corrupt piece). Such a piece is treated like one that can't be judged: its material stays as it was.
  if (huntName === undefined) return;

  const asHunt = similarity(item.name, huntName);
  const asConversion = similarity(item.name, CONVERSION_NAMES[item.gear]);
  // Quirk: from here on a material the player chose in the edit form is overwritten
  if (asConversion > asHunt && asConversion > NAME_MATCH) {
    item.material = "Conversion";
    item.mconfidence = String(Math.round(100 * asConversion));
    item.convertable = 1;
  } else if (asHunt > asConversion && asHunt > NAME_MATCH) {
    item.material = "Hunt";
    item.mconfidence = String(Math.round(100 * asHunt));
  } else {
    // Quirk: an earlier confidence stays next to the new "Unknown"
    item.material = "Unknown";
  }
}
