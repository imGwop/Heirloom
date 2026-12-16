// What an import changed: the gear and heroes as they were before the merge, compared with after it.

import { SLOTS, type Hero, type Item, type Slot, type Stat } from "../optimizer/types";

/** As much of a piece as the summary shows. Small, because the summary is kept between sessions. */
export interface PieceNote {
  gear: Slot;
  set: string;
  level: number;
  enhance: number;
  main: Stat;
  score: number;
  wearer?: string;
}

export interface ImportChanges {
  /** When the import was merged. */
  at: number;
  /** Nothing was here before, so everything is new and there is nothing to compare. */
  first: boolean;
  added: { count: number; list: PieceNote[] };
  removed: { count: number; list: PieceNote[] };
  /** Pieces enhanced, reforged or given a substat mod since the last import. */
  upgraded: { count: number; list: { before: PieceNote; after: PieceNote }[] };
  /** Heroes wearing different gear than before, with the slots that changed. */
  heroes: { name: string; slots: Slot[] }[];
}

/** How many pieces of each kind the summary keeps; the counts still cover them all. */
export const LISTED = 60;

const note = (item: Item): PieceNote => ({
  gear: item.gear,
  set: item.set,
  level: item.level,
  enhance: item.enhance,
  main: { type: item.main?.type, value: item.main?.value } as Stat,
  score: Math.round(item.reforgedWss ?? item.wss ?? 0),
  ...(item.equippedByName ? { wearer: item.equippedByName } : {}),
});

const substats = (item: Item) =>
  (item.substats ?? [])
    .map((stat) => stat.type + ":" + Math.round(stat.value))
    .sort()
    .join(",");
const signature = (item: Item) => [item.gear, item.set, item.rank, item.level, item.enhance, item.main?.type, item.main?.value, substats(item)].join("|");
const gameId = (item: Item) => (item.ingameId == null || item.ingameId === "" ? null : String(item.ingameId));
const differs = (before: Item, after: Item) => before.enhance !== after.enhance || before.level !== after.level || substats(before) !== substats(after);

/**
 * Pairs each piece from before with the same piece after: by the game's id, else by the app's own id, else, for a
 * piece added by hand, by being identical. What is left over on either side was removed or added.
 */
export function pairItems(before: Item[], after: Item[]): { pairs: [Item, Item][]; added: Item[]; removed: Item[] } {
  const pairs: [Item, Item][] = [];
  let left = before;
  let right = after;
  const match = (key: (item: Item) => string | null, from: (item: Item) => boolean = () => true) => {
    const waiting = new Map<string, Item[]>();
    for (const item of left) {
      const id = from(item) ? key(item) : null;
      if (id !== null) waiting.set(id, [...(waiting.get(id) ?? []), item]);
    }
    const taken = new Set<Item>();
    const unmatched: Item[] = [];
    for (const item of right) {
      const id = key(item);
      const found = id === null ? undefined : waiting.get(id)?.shift();
      if (found) {
        pairs.push([found, item]);
        taken.add(found);
      } else unmatched.push(item);
    }
    left = left.filter((item) => !taken.has(item));
    right = unmatched;
  };
  match(gameId);
  match((item) => item.id);
  // Only a piece the game never gave an id (added by hand) is recognised by its stats: two game pieces can be twins
  match(signature, (item) => gameId(item) === null);
  return { pairs, added: right, removed: left };
}

/** Best pieces first, so a shortened list keeps the ones worth seeing. */
const byScore = (a: PieceNote, b: PieceNote) => b.score - a.score;

export function importChanges(before: { items: Item[]; heroes: Hero[] }, after: { items: Item[]; heroes: Hero[] }, at: number): ImportChanges {
  const { pairs, added, removed } = pairItems(before.items, after.items);
  const upgraded = pairs.filter(([was, now]) => differs(was, now)).map(([was, now]) => ({ before: note(was), after: note(now) }));

  // What each hero wore before, named by the piece it became, against what they wear now
  const became = new Map(pairs.map(([was, now]) => [was.id, now.id]));
  const worn = (items: Item[], rename: (item: Item) => string) => {
    const byHero = new Map<string, Partial<Record<Slot, string>>>();
    for (const item of items) if (item.equippedById) byHero.set(item.equippedById, { ...byHero.get(item.equippedById), [item.gear]: rename(item) });
    return byHero;
  };
  const wornBefore = worn(before.items, (item) => became.get(item.id) ?? "gone:" + item.id);
  const wornAfter = worn(after.items, (item) => item.id);
  const known = new Set(before.heroes.map((hero) => hero.id));
  const heroes = after.heroes
    .filter((hero) => known.has(hero.id))
    .map((hero) => ({ name: hero.name, slots: SLOTS.filter((slot) => wornBefore.get(hero.id)?.[slot] !== wornAfter.get(hero.id)?.[slot]) }))
    .filter((entry) => entry.slots.length > 0)
    .sort((a, b) => b.slots.length - a.slots.length || a.name.localeCompare(b.name));

  const listed = (items: Item[]) => ({ count: items.length, list: items.map(note).sort(byScore).slice(0, LISTED) });
  return {
    at,
    first: before.items.length === 0 && before.heroes.length === 0,
    added: listed(added),
    removed: listed(removed),
    upgraded: { count: upgraded.length, list: upgraded.sort((a, b) => byScore(a.after, b.after)).slice(0, LISTED) },
    heroes,
  };
}

export const nothingChanged = (changes: ImportChanges) => changes.added.count + changes.removed.count + changes.upgraded.count + changes.heroes.length === 0;
