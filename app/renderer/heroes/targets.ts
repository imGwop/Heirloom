// Stat goals a player sets for a hero ("at least 280 speed"), and how far what the hero wears is from them.

import type { Hero } from "../optimizer/types";

export const TARGET_STATS = [
  { key: "atk", name: "Attack", unit: "" },
  { key: "def", name: "Defense", unit: "" },
  { key: "hp", name: "Health", unit: "" },
  { key: "spd", name: "Speed", unit: "" },
  { key: "cr", name: "Crit chance", unit: "%" },
  { key: "cd", name: "Crit damage", unit: "%" },
  { key: "eff", name: "Effectiveness", unit: "%" },
  { key: "res", name: "Effect resistance", unit: "%" },
] as const;

export type TargetKey = (typeof TARGET_STATS)[number]["key"];
/** The least the hero should have of each stat. A stat left out has no goal. */
export type StatTargets = Partial<Record<TargetKey, number>>;

export interface TargetCheck {
  key: TargetKey;
  name: string;
  unit: string;
  want: number;
  have: number;
  met: boolean;
}

/** A hero's saved goals, with anything that isn't a positive number for a known stat dropped. */
export function heroTargets(hero: { statTargets?: unknown } | null | undefined): StatTargets {
  const kept = hero?.statTargets;
  const targets: StatTargets = {};
  if (!kept || typeof kept !== "object") return targets;
  for (const { key } of TARGET_STATS) {
    const want = Number((kept as Record<string, unknown>)[key]);
    if (Number.isFinite(want) && want > 0) targets[key] = want;
  }
  return targets;
}

/** Each goal beside what the hero has now, in the order the stats are listed. */
export function checkTargets(hero: Hero): TargetCheck[] {
  const targets = heroTargets(hero);
  return TARGET_STATS.filter(({ key }) => targets[key] !== undefined).map(({ key, name, unit }) => {
    const have = Number(hero[key]) || 0;
    return { key, name, unit, want: targets[key]!, have, met: have >= targets[key]! };
  });
}

/** What the editor's text boxes hold, as goals: blanks and zeroes mean no goal. */
export function targetsFromForm(form: Partial<Record<TargetKey, string>>): StatTargets {
  const targets: StatTargets = {};
  for (const { key } of TARGET_STATS) {
    const want = Number(form[key]);
    if (form[key]?.trim() && Number.isFinite(want) && want > 0) targets[key] = Math.round(want);
  }
  return targets;
}

/** "2 targets short: Speed 256 of 280, Crit chance 91% of 100%", or "All 3 targets met". Nothing with no goals. */
export function describeTargets(checks: TargetCheck[]): string {
  if (checks.length === 0) return "";
  const short = checks.filter((check) => !check.met);
  if (short.length === 0) return checks.length === 1 ? "Target met" : `All ${checks.length} targets met`;
  return `${short.length} ${short.length === 1 ? "target" : "targets"} short: ` + short.map((check) => `${check.name} ${check.have.toLocaleString()}${check.unit} of ${check.want.toLocaleString()}${check.unit}`).join(", ");
}
