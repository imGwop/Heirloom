// Remembers who wore what before the last equip, so one click can put the gear back.

import { useSyncExternalStore } from "react";
import type { Item } from "../optimizer/types";

/** Where one piece was before the equip. */
interface Before {
  id: string;
  /** The hero who wore it, if anyone. */
  heroId: string | null;
  locked: boolean;
}

export interface EquipRecord {
  heroId: string;
  heroName: string;
  /** The pieces the equip put on the hero. */
  equipped: string[];
  /** Every piece the equip touched: those equipped, and those the hero wore before. */
  before: Before[];
}

export interface UndoSteps {
  /** Pieces nobody wore before, to take off again. */
  unequip: string[];
  /** Pieces to give back, per hero who wore them. The equipped hero comes last, so their old gear lands in free slots. */
  equip: { heroId: string; ids: string[] }[];
  /** Pieces that were locked before and may have been unlocked on the way. */
  lock: string[];
}

/** Call before equipping: notes where the new pieces and the hero's present ones are. */
export function recordEquip(items: Item[], heroId: string, heroName: string, itemIds: string[]): EquipRecord {
  const moving = new Set(itemIds);
  const before = items.filter((item) => moving.has(item.id) || item.equippedById === heroId).map((item) => ({ id: item.id, heroId: item.equippedById ?? null, locked: !!item.locked }));
  return { heroId, heroName, equipped: itemIds.filter((id) => before.some((entry) => entry.id === id)), before };
}

/** True when the equip changed nothing: every piece was already on the hero. */
export const changedNothing = (record: EquipRecord) => record.before.every((entry) => !record.equipped.includes(entry.id) || entry.heroId === record.heroId);

/**
 * What to do to put the gear back, or null when the gear has changed since the equip (a piece gone, moved or put
 * back on by hand), in which case undoing would shuffle gear the player has since arranged.
 */
export function undoSteps(record: EquipRecord, items: Item[]): UndoSteps | null {
  const now = new Map(items.map((item) => [item.id, item]));
  const equipped = new Set(record.equipped);
  for (const entry of record.before) {
    const item = now.get(entry.id);
    if (!item) return null;
    // As the equip left it: the new pieces on the hero, the pieces they replaced on nobody
    const expected = equipped.has(entry.id) ? record.heroId : entry.heroId === record.heroId && !sameSlotKept(record, now, item) ? null : entry.heroId;
    if ((item.equippedById ?? null) !== expected) return null;
  }
  const back = new Map<string, string[]>();
  for (const entry of record.before) {
    if (entry.heroId && (now.get(entry.id)!.equippedById ?? null) !== entry.heroId) back.set(entry.heroId, [...(back.get(entry.heroId) ?? []), entry.id]);
  }
  const mine = back.get(record.heroId);
  back.delete(record.heroId);
  return {
    unequip: record.before.filter((entry) => !entry.heroId).map((entry) => entry.id),
    equip: [...[...back].map(([heroId, ids]) => ({ heroId, ids })), ...(mine ? [{ heroId: record.heroId, ids: mine }] : [])],
    lock: record.before.filter((entry) => entry.locked).map((entry) => entry.id),
  };
}

/** Whether a piece the hero wore before stayed on: nothing was equipped into its slot. */
function sameSlotKept(record: EquipRecord, now: Map<string, Item>, item: Item): boolean {
  return !record.equipped.some((id) => id !== item.id && now.get(id)?.gear === item.gear);
}

let last: EquipRecord | null = null;
const listeners = new Set<() => void>();

/** Keeps the record of the latest equip, or forgets it (null). */
export function setLastEquip(record: EquipRecord | null) {
  last = record && !changedNothing(record) ? record : null;
  for (const listener of listeners) listener();
}

/** The latest equip that can still be offered for undoing. Any screen showing it updates when it changes. */
export function useLastEquip(): EquipRecord | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => last,
  );
}
