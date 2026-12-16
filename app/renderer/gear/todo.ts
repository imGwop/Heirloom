// What the player still has to do in the game to the gear their heroes wear: enhance it to +15, reforge it to level 90.

import type { Item } from "../optimizer/types";
import { isReforgeable } from "./reforge";

const MAX_ENHANCE = 15;

/** How many of a hero's equipped pieces are waiting for each job. */
export interface GearWork {
  /** Below +15. */
  enhance: number;
  /** At +15 and level 85: the game can reforge them to level 90 as they are. */
  reforge: number;
}

/** A piece below +15 counts as one to enhance, even if it can be reforged afterwards: enhancing comes first. */
export function pieceWork(item: Item): keyof GearWork | null {
  if (item.enhance < MAX_ENHANCE) return "enhance";
  return isReforgeable(item) ? "reforge" : null;
}

/** The work left per hero id, for heroes with any. Only equipped pieces count. */
export function gearWorkByHero(items: Item[]): Map<string, GearWork> {
  const work = new Map<string, GearWork>();
  for (const item of items) {
    const job = item.equippedById ? pieceWork(item) : null;
    if (!job) continue;
    const entry = work.get(item.equippedById!) ?? { enhance: 0, reforge: 0 };
    entry[job] += 1;
    work.set(item.equippedById!, entry);
  }
  return work;
}

/** "2 to reforge, 1 to enhance", or nothing when there is no work. */
export function describeWork(work: GearWork | undefined): string {
  if (!work) return "";
  return [work.reforge && `${work.reforge} to reforge`, work.enhance && `${work.enhance} to enhance`].filter(Boolean).join(", ");
}
