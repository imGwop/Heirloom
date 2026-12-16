// A hero's bonus stats: artifact, imprint, exclusive equipment and anything typed in by hand. Ported from the old
// app's bonus stats dialog, so heroes saved there read and save the same way.

import type { GameData, HeroInfo } from "../../shared/api";
import { artifactStats } from "../optimizer/filters";
import type { Hero } from "../optimizer/types";

const FLAT = ["max_hp", "speed", "att", "def"];
const GAME_STAT_NAME: Record<string, string> = {
  att_rate: "Attack %",
  max_hp_rate: "Health %",
  def_rate: "Defense %",
  att: "Attack",
  max_hp: "Health",
  def: "Defense",
  speed: "Speed",
  res: "Effect Resist %",
  cri: "Crit Chance %",
  cri_dmg: "Crit Damage %",
  acc: "Effectiveness %",
  coop: "Dual Attack %",
};
// Where each game stat lands in the request's "artifact, exclusive equipment, imprint" totals
const AEI_FIELD: Record<string, string> = {
  att_rate: "aeiAtkPercent",
  max_hp_rate: "aeiHpPercent",
  def_rate: "aeiDefPercent",
  att: "aeiAtk",
  max_hp: "aeiHp",
  def: "aeiDef",
  speed: "aeiSpeed",
  res: "aeiRes",
  cri: "aeiCr",
  cri_dmg: "aeiCd",
  acc: "aeiEff",
};
const GRADES = ["D", "C", "B", "A", "S", "SS", "SSS"];
const round10ths = (value: number) => Math.round(value * 10) / 10;

/** The typed-in fields: request name, hero field it is saved under, label, and whether it takes decimals. */
export const BONUS_FIELDS = [
  { key: "atk", saved: "bonusAtk", label: "Attack", decimal: false },
  { key: "atkPercent", saved: "bonusAtkPercent", label: "Attack %", decimal: true },
  { key: "def", saved: "bonusDef", label: "Defense", decimal: false },
  { key: "defPercent", saved: "bonusDefPercent", label: "Defense %", decimal: true },
  { key: "hp", saved: "bonusHp", label: "Health", decimal: false },
  { key: "hpPercent", saved: "bonusHpPercent", label: "Health %", decimal: true },
  { key: "speed", saved: "bonusSpeed", label: "Speed", decimal: false },
  { key: "cr", saved: "bonusCr", label: "Crit Chance %", decimal: true },
  { key: "cd", saved: "bonusCd", label: "Crit Damage %", decimal: true },
  { key: "eff", saved: "bonusEff", label: "Effectiveness %", decimal: true },
  { key: "res", saved: "bonusRes", label: "Effect Resist %", decimal: true },
  { key: "finalAtkMultiplier", saved: "finalAtkMultiplier", label: "Final attack %", decimal: true },
  { key: "finalDefMultiplier", saved: "finalDefMultiplier", label: "Final defense %", decimal: true },
  { key: "finalHpMultiplier", saved: "finalHpMultiplier", label: "Final health %", decimal: true },
] as const;
type BonusKey = (typeof BONUS_FIELDS)[number]["key"];

/** More than any hero can have; the game's highest total is lower. */
export const MAX_SKILL_ENHANCEMENTS = 30;

export interface BonusForm {
  /** "None" when unset, as the engine stores it. */
  artifactName: string;
  artifactLevel: string;
  imprintNumber: string;
  eeNumber: string;
  stars: string;
  /** The +N beside the hero's portrait in game: their skill enhancements, which raise combat power. */
  skillEnhancements: string;
  typed: Record<BonusKey, string>;
  /** The version of each skill that S1, S2 and S3 are rated for: an option's name, or "" for the first. */
  skills: Record<SkillKey, string>;
}

export const SKILL_KEYS = ["S1", "S2", "S3"] as const;
export type SkillKey = (typeof SKILL_KEYS)[number];

/** The versions of one skill to choose from, the first being what is rated when nothing was chosen. */
export function skillChoices(info: HeroInfo | undefined, skill: SkillKey): Choice[] {
  return (info?.skills?.[skill] ?? [])
    .filter((option) => option?.name && !String(option.name).endsWith(" n/a"))
    .map((option) => ({ value: String(option.name), label: String(option.name) + (option.note ? ` (${option.note})` : "") }));
}

/** The body that saves the form's skill choices. A skill left on its first version is saved as that version, and
 *  a skill with nothing to choose is left out, which the engine reads as its first version. */
export function skillOptionsRequest(form: BonusForm, heroId: string, info: HeroInfo | undefined): Record<string, unknown> {
  const skillOptions: Record<string, { skillEffect: string }> = {};
  for (const skill of SKILL_KEYS) {
    const choices = skillChoices(info, skill);
    const chosen = choices.find((choice) => choice.value === form.skills[skill]) ?? choices[0];
    if (chosen) skillOptions[skill] = { skillEffect: chosen.value };
  }
  return { heroId, skillOptions };
}

export function bonusFormFromHero(hero: Hero): BonusForm {
  const typed = {} as Record<BonusKey, string>;
  for (const field of BONUS_FIELDS) typed[field.key] = hero[field.saved] ? String(hero[field.saved]) : "";
  return {
    artifactName: hero.artifactName || "None",
    artifactLevel: hero.artifactLevel && hero.artifactLevel !== "None" ? String(hero.artifactLevel) : "30",
    imprintNumber: hero.imprintNumber ? String(hero.imprintNumber) : "None",
    eeNumber: hero.eeNumber ? String(hero.eeNumber) : "None",
    stars: hero.stars === 5 ? "5" : "6",
    skillEnhancements: hero.skillEnhancements ? String(hero.skillEnhancements) : "",
    typed,
    skills: { S1: hero.skillOptions?.S1?.skillEffect ?? "", S2: hero.skillOptions?.S2?.skillEffect ?? "", S3: hero.skillOptions?.S3?.skillEffect ?? "" },
  };
}

export interface Choice {
  value: string;
  label: string;
}

/** Imprint grades the hero can have, lowest first. */
export function imprintChoices(info: HeroInfo | undefined): Choice[] {
  if (!info?.imprint) return [];
  const { type, grades } = info.imprint;
  const flat = FLAT.includes(type);
  return Object.keys(grades)
    .sort((a, b) => GRADES.indexOf(a) - GRADES.indexOf(b))
    .map((grade) => {
      const value = flat ? grades[grade] : round10ths(grades[grade] * 100);
      return { value: String(value), label: `${grade}: ${value} ${GAME_STAT_NAME[type] ?? type}` };
    });
}

/** Exclusive equipment values, from its base amount to double that. */
export function exclusiveChoices(info: HeroInfo | undefined): Choice[] {
  const ee = info?.exclusiveEquipment;
  if (!ee) return [];
  const base = FLAT.includes(ee.type) ? ee.value : Math.round(ee.value * 100);
  const choices: Choice[] = [];
  for (let value = base; value <= base * 2; value++) choices.push({ value: String(value), label: `${value} ${GAME_STAT_NAME[ee.type] ?? ee.type}` });
  return choices;
}

/** The request that saves the form for a hero. */
export function bonusRequest(form: BonusForm, heroId: string, info: HeroInfo | undefined, game: GameData): Record<string, unknown> {
  const body: Record<string, unknown> = { heroId };
  for (const field of BONUS_FIELDS) {
    const parsed = field.decimal ? Number.parseFloat(form.typed[field.key]) : Number.parseInt(form.typed[field.key], 10);
    body[field.key] = Number.isNaN(parsed) ? 0 : parsed;
  }
  const totals: Record<string, number> = {};
  for (const field of Object.values(AEI_FIELD)) totals[field] = 0;

  if (form.imprintNumber !== "None" && info?.imprint && AEI_FIELD[info.imprint.type]) totals[AEI_FIELD[info.imprint.type]] += Number.parseFloat(form.imprintNumber) || 0;
  if (form.artifactName !== "None") {
    const stats = artifactStats(game, form.artifactName, form.artifactLevel);
    totals.aeiHp += stats.health;
    totals.aeiAtk += stats.attack;
    totals.aeiDef += stats.defense;
    Object.assign(body, { artifactHealth: stats.health, artifactAttack: stats.attack, artifactDefense: stats.defense });
  }
  if (form.eeNumber !== "None" && info?.exclusiveEquipment && AEI_FIELD[info.exclusiveEquipment.type]) totals[AEI_FIELD[info.exclusiveEquipment.type]] += Number.parseInt(form.eeNumber, 10) || 0;

  return {
    ...body,
    ...totals,
    artifactName: form.artifactName,
    artifactLevel: form.artifactName === "None" ? "None" : form.artifactLevel,
    imprintNumber: form.imprintNumber,
    eeNumber: form.eeNumber,
    stars: form.stars,
    skillEnhancements: Math.min(Math.max(Number.parseInt(form.skillEnhancements, 10) || 0, 0), MAX_SKILL_ENHANCEMENTS),
  };
}
