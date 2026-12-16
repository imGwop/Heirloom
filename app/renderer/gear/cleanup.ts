// Cleanup advice: the spare pieces least worth keeping, because enough other spares of the same kind are better
// whichever way a piece is scored.

import type { Hero, Item } from "../optimizer/types";

/** How many better spares it takes before a piece is called surplus: enough to gear several more heroes first. */
export const BETTER_SPARES_NEEDED = 5;

const MAX_ENHANCE = 15;
const known = (item: Item) => !!item.level && !!item.main?.type;

/** The ways a piece can be worth keeping. A piece is surplus only when it is far down the list in all of them. */
const WORTH: ((item: Item) => number)[] = [
  (item) => Number(item.reforgedWss) || 0,
  (item) => Number(item.dpsWss) || 0,
  (item) => Number(item.supportWss) || 0,
  (item) => Number(item.combatWss) || 0,
  (item) => Number((item.reforgedStats ?? item.augmentedStats)?.Speed) || 0,
];

export interface Surplus {
  /** How many spares of the same kind there are, this piece included. */
  spares: number;
  /** At least this many of them are better in every way of scoring. */
  better: number;
}

/**
 * The surplus spares, by piece id.
 *
 * A piece is only judged when it is finished (+15), not worn, not locked and in no saved build. It is compared with
 * the other unworn pieces of the same type, set and main stat. It is surplus when, for each of gear score, damage
 * score, support score, combat score and speed, at least `needed` of them are better: whatever a future hero wants
 * from that kind of piece, several spares would be picked before this one.
 */
export function surplusSpares(items: Item[], heroes: Hero[], needed = BETTER_SPARES_NEEDED): Map<string, Surplus> {
  const inBuilds = new Set(heroes.flatMap((hero) => (hero.builds ?? []).flatMap((build) => build.items ?? [])));
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    if (item.equippedById || !known(item)) continue;
    const key = [item.gear, item.set, item.main.type].join("|");
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const found = new Map<string, Surplus>();
  for (const spares of groups.values()) {
    if (spares.length <= needed) continue;
    for (const item of spares) {
      if (item.enhance !== MAX_ENHANCE || item.locked || inBuilds.has(item.id)) continue;
      const better = Math.min(...WORTH.map((worth) => spares.filter((other) => worth(other) > worth(item)).length));
      if (better >= needed) found.set(item.id, { spares: spares.length, better });
    }
  }
  return found;
}
