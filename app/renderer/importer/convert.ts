// Turns the decoding service's reply into gear and heroes. Ported from the old app's scanner, field for field, so a
// piece imported here is the same piece the old app would have made and merges onto it cleanly.

import type { GameData } from "../../shared/api";
import type { Item } from "../optimizer/types";

const RANK_BY_GRADE = ["Unknown", "Normal", "Good", "Rare", "Heroic", "Epic"];
const GEAR_BY_TYPE: Record<string, string> = { weapon: "Weapon", helm: "Helmet", armor: "Armor", neck: "Necklace", ring: "Ring", boot: "Boots" };
const GEAR_BY_LETTER: Record<string, string> = { w: "Weapon", h: "Helmet", a: "Armor", n: "Necklace", r: "Ring", b: "Boots" };
const SET_BY_CODE: Record<string, string> = {
  set_acc: "HitSet",
  set_att: "AttackSet",
  set_coop: "UnitySet",
  set_counter: "CounterSet",
  set_cri_dmg: "DestructionSet",
  set_cri: "CriticalSet",
  set_def: "DefenseSet",
  set_immune: "ImmunitySet",
  set_max_hp: "HealthSet",
  set_penetrate: "PenetrationSet",
  set_rage: "RageSet",
  set_res: "ResistSet",
  set_revenge: "RevengeSet",
  set_scar: "InjurySet",
  set_speed: "SpeedSet",
  set_vampire: "LifestealSet",
  set_shield: "ProtectionSet",
  set_torrent: "TorrentSet",
  set_revenant: "ReversalSet",
  set_riposte: "RiposteSet",
  set_chase: "PursuitSet",
  set_opener: "WarfareSet",
  set_weak: "WeakeningSet",
  set_might: "FervorSet",
};
const STAT_BY_CODE: Record<string, string> = {
  att_rate: "AttackPercent",
  max_hp_rate: "HealthPercent",
  def_rate: "DefensePercent",
  att: "Attack",
  max_hp: "Health",
  def: "Defense",
  speed: "Speed",
  res: "EffectResistancePercent",
  cri: "CriticalHitChancePercent",
  cri_dmg: "CriticalHitDamagePercent",
  acc: "EffectivenessPercent",
  coop: "DualAttackChancePercent",
};
// Substat lines a piece of each rank has at +15, and how many of them it starts with beyond +0
const LINES_BY_RANK: Record<string, number> = { Normal: 5, Good: 6, Rare: 7, Heroic: 8, Epic: 9 };
const OFFSET_BY_RANK: Record<string, number> = { Normal: 0, Good: 1, Rare: 2, Heroic: 3, Epic: 4 };

const FLAT = ["max_hp", "speed", "att", "def"];
const round10ths = (value: number) => Math.round(value * 10) / 10;
/** A game stat value in the app's units: flat stats as they are, rates as percentages. */
export const gameStatValue = (type: string, value: number) => (FLAT.includes(type) ? value : round10ths(value * 100));

/**
 * The game lists a hero's enhancement level skill by skill, leaving out (or blanking) the skills with none: [5, 5, 5],
 * [null, 3], or nothing at all for a hero with no enhancements.
 */
export function skillEnhancements(levels: unknown): number {
  if (!Array.isArray(levels)) return 0;
  return levels.reduce<number>((sum, level) => sum + (typeof level === "number" && level > 0 ? Math.floor(level) : 0), 0);
}

/** A hero as the game reports it, with the fields the merge reads. */
export interface ScannedHero {
  /** The game's id for this copy of the hero. Gear worn in game points at it. */
  id: number | string;
  name: string;
  code?: string;
  stars: number;
  awaken?: number;
  /** The +N beside the hero's portrait in game: every skill's enhancement level added up. */
  skillEnhancements?: number;
  /** Imprint grade number, counting up from the hero's lowest grade. */
  d?: number;
  /** Its tens digit says whether the imprint is in concentration mode. */
  opt?: number | null;
  ingameArtifact: { code: string; limitBreaks: number; exp: number; stars: number } | null;
  ingameEe: { code: string; type: string; value: number } | null;
  [field: string]: any;
}

export interface Scan {
  items: Item[];
  heroes: ScannedHero[];
  /** Pieces the service couldn't identify fully: they come in at level 0 and need fixing by hand. */
  unreadable: number;
  /** Pieces left out for being under the enhance limit. */
  skipped: number;
}

// The decoding service only knows the level and main stat of gear it has in its own list, so a newly released gear
// line arrives with neither. Both can be worked out from what the game itself sent.

// How much the main stat has grown at each enhance level, from +0 to +15
const MAIN_GROWTH = [1, 1.2, 1.4, 1.6, 1.8, 2, 2.2, 2.4, 2.6, 2.8, 3, 3.3, 3.6, 3.9, 4.25, 5];
// The main stat a piece starts with gives away its tier: [level 85, level 88, level 90]. Where 88 and 90 start
// the same, only reforged gear is level 90, and reforged gear carries "u" lines.
const MAIN_START: Record<string, [number, number, number]> = {
  att: [100, 103, 105],
  max_hp: [540, 553, 567],
  def: [60, 62, 62],
  speed: [8, 9, 9],
  att_rate: [0.12, 0.13, 0.13],
  max_hp_rate: [0.12, 0.13, 0.13],
  def_rate: [0.12, 0.13, 0.13],
  cri: [0.11, 0.12, 0.12],
  cri_dmg: [0.13, 0.14, 0.14],
  acc: [0.12, 0.13, 0.13],
  res: [0.12, 0.13, 0.13],
};
// Main stats that only one slot can have, and flat ones that are usually the left-side slot's
const GEAR_BY_MAIN: Record<string, string> = { speed: "Boots", cri: "Necklace", cri_dmg: "Necklace", acc: "Ring", res: "Ring" };
const GEAR_BY_FLAT_MAIN: Record<string, string> = { att: "Weapon", max_hp: "Helmet", def: "Armor" };

/** The level of a piece the service didn't recognise, or 0 when its main stat doesn't match a known tier. */
export function levelFromMain(mainCode: string, start: number, reforged: boolean): number {
  const tiers = MAIN_START[mainCode];
  if (!tiers) return 0;
  const [at85, at88, at90] = tiers;
  if (start === at90 && (reforged || at90 !== at88)) return 90;
  if (start === at88) return 88;
  if (start === at85) return 85;
  return 0;
}

function convertItem(raw: any): Item {
  const item = { ...raw };
  if (!item.type) {
    // Codes name the slot with a letter after a digit ("ecw6r_u", "eot3r_u4", "econf_1h_a") or at the very end
    // ("ere_sp_n"). Failing that, the main stat: some only one slot can have, and a flat one is most likely the
    // left-side slot it always appears on.
    const code = String(item.code ?? "");
    const main = item.op?.[0]?.[0];
    const letter = code.match(/\d([whanrb])\d?(?:_|$)/)?.[1] ?? code.match(/_([whanrb])$/)?.[1];
    item.gear = GEAR_BY_LETTER[letter ?? ""] ?? GEAR_BY_MAIN[main] ?? GEAR_BY_LETTER[code[code.length - 1]] ?? GEAR_BY_FLAT_MAIN[main];
  } else item.gear = GEAR_BY_TYPE[item.type];
  item.rank = RANK_BY_GRADE[item.g];
  item.set = SET_BY_CODE[item.f];
  if (!item.name) item.name = "Unknown";
  if (!item.level) item.level = 0;

  const lines: any[] = item.op ?? [];
  item.enhance = Math.max((Math.min(lines.length - 1, LINES_BY_RANK[item.rank]) - OFFSET_BY_RANK[item.rank]) * 3, 0);

  const mainCode = lines[0]?.[0];
  const mainStart = Number(lines[0]?.[1]);
  if (!item.level && mainStart) item.level = levelFromMain(mainCode, mainStart, lines.some((line) => line[2] === "u"));
  // Only when the service gave no value: the game's own number times the growth for this enhance level
  if (!item.mainStatValue && mainStart) item.mainStatValue = mainStart * MAIN_GROWTH[item.enhance];
  let mainValue = gameStatValue(mainCode, item.mainStatValue);
  if (mainValue === undefined || mainValue === null || Number.isNaN(mainValue)) mainValue = 0;
  item.main = { type: STAT_BY_CODE[mainCode], value: mainValue };

  // Each enhancement adds a line; lines of the same stat add up. A "u" line is a reforge bonus and a "c" line a
  // modification gem, neither of which is a roll.
  const totals = new Map<string, { value: number; rolls: number; modified?: boolean }>();
  for (const [code, amount, note] of lines.slice(1)) {
    const type = STAT_BY_CODE[code];
    const value = gameStatValue(code, amount);
    const total = totals.get(type);
    if (!total) totals.set(type, { value, rolls: 1 });
    else {
      total.value += value;
      if (note === "c") total.modified = true;
      else if (note !== "u") total.rolls += 1;
    }
  }
  item.substats = [...totals].map(([type, total]) => ({ type, value: total.value, rolls: total.rolls, modified: total.modified }));

  item.ingameId = item.id;
  item.ingameEquippedId = "" + item.p;
  return item as Item;
}

/** Gear and heroes from the decoding service's reply. Throws when the reply isn't a successful scan. */
export function convertScan(response: any, game: GameData, enhanceLimit: number): Scan {
  if (!response || response.status !== "SUCCESS") throw new Error("The game data was captured but couldn't be read. Load the game again and retry.");
  const equips: any[] = response.data ?? [];
  const all = equips.filter((equip) => !!equip.f).map(convertItem);
  const items = all.filter((item) => item.enhance >= enhanceLimit);

  // Several hero lists can come back; the longest is the full roster
  const lists: any[][] = response.units ?? [];
  const units = lists.reduce<any[]>((longest, list) => (list.length > longest.length ? list : longest), []);
  // The service names heroes from its own list, which lags behind new ones: those are named here by game code
  const nameByCode = new Map(Object.values(game.heroes).map((hero) => [hero.code, hero.name]));
  // Artifacts ("ef...") and exclusive equipment ("exc...") are in the equipment list with no set, by wearer
  const wornBy = new Map<string, any[]>();
  for (const equip of equips) {
    if (equip.f || !equip.p || !equip.code) continue;
    wornBy.set(String(equip.p), [...(wornBy.get(String(equip.p)) ?? []), equip]);
  }
  const heroes: ScannedHero[] = [];
  for (const raw of units) {
    if (!raw) continue;
    const name = raw.name || nameByCode.get(raw.code);
    if (!name || !raw.id) continue;
    const worn = wornBy.get(String(raw.id)) ?? [];
    const artifact = worn.find((equip) => String(equip.code).startsWith("ef"));
    const ee = worn.find((equip) => String(equip.code).startsWith("exc"));
    heroes.push({
      ...raw,
      name,
      stars: raw.g,
      awaken: raw.z,
      skillEnhancements: skillEnhancements(raw.s),
      ingameArtifact: artifact ? { code: artifact.code, limitBreaks: artifact.sk || 0, exp: artifact.e || 0, stars: artifact.g } : null,
      ingameEe: ee?.op?.[0] ? { code: ee.code, type: ee.op[0][0], value: ee.op[0][1] } : null,
    });
  }
  return { items, heroes, unreadable: items.filter((item) => item.level === 0).length, skipped: all.length - items.length };
}
