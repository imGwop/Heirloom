// Gear sets, in the engine's order: a result row's `sets` array is indexed by position here.

export const FOUR_PIECE_SETS = ["AttackSet", "SpeedSet", "DestructionSet", "LifestealSet", "ProtectionSet", "CounterSet", "RageSet", "RevengeSet", "InjurySet", "ReversalSet", "RiposteSet", "WarfareSet", "WeakeningSet"];
export const TWO_PIECE_SETS = ["HealthSet", "DefenseSet", "CriticalSet", "HitSet", "ResistSet", "UnitySet", "ImmunitySet", "PenetrationSet", "TorrentSet", "PursuitSet", "FervorSet"];

export const setLabel = (set: string) => set.replace(/Set$/, "");
export const isFourPiece = (set: string) => FOUR_PIECE_SETS.includes(set);

/** Position of each set in a result row's `sets` array. */
export const ENGINE_SET_ORDER = [
  "HealthSet", "DefenseSet", "AttackSet", "SpeedSet", "CriticalSet", "HitSet", "DestructionSet", "LifestealSet", "CounterSet", "ResistSet", "UnitySet", "RageSet",
  "ImmunitySet", "PenetrationSet", "RevengeSet", "InjurySet", "ProtectionSet", "TorrentSet", "ReversalSet", "RiposteSet", "WarfareSet", "PursuitSet", "WeakeningSet", "FervorSet",
];

/** The completed sets of a build, 4-piece first: a row's piece counts turned into set names. */
export function completedSets(counts: number[]): string[] {
  const sets: string[] = [];
  ENGINE_SET_ORDER.forEach((set, index) => {
    const pieces = counts[index] ?? 0;
    const size = isFourPiece(set) ? 4 : 2;
    for (let n = 0; n < Math.floor(pieces / size); n++) sets.push(set);
  });
  return sets.sort((a, b) => Number(isFourPiece(b)) - Number(isFourPiece(a)));
}

// ---- Set chips: the icon grid in the filter strip, and the three set slots a search uses.
// A 4-piece set goes in the first slot and the selected 2-piece sets share the second as "any of these".
// Without a 4-piece set, every copy of a 2-piece set takes a slot of its own, so Health + Immunity means a
// build with both, and Health twice means two Health sets.

export type SetSlots = [string[], string[], string[]];
export type TwoPieceCounts = Record<string, number>;

export function chipsFromSlots(slots: SetSlots): { four: string | null; twos: TwoPieceCounts } {
  const four = FOUR_PIECE_SETS.find((set) => slots.flat().includes(set)) ?? null;
  const twoSlots = slots.map((slot) => slot.filter((set) => TWO_PIECE_SETS.includes(set)));
  const twos: TwoPieceCounts = {};
  if (four) {
    for (const set of twoSlots[1]) twos[set] = 1;
    return { four, twos };
  }
  for (const slot of twoSlots) if (slot.length === 1) twos[slot[0]] = (twos[slot[0]] ?? 0) + 1;
  // Filters saved by older versions can hold "any of these" slots: each set in them counts once
  for (const slot of twoSlots) if (slot.length > 1) for (const set of slot) twos[set] ??= 1;
  return { four, twos: trimToThree(twos) };
}

export function slotsFromChips(four: string | null, twos: TwoPieceCounts): SetSlots {
  if (four) return [[four], TWO_PIECE_SETS.filter((set) => twos[set] > 0), []];
  const slots = TWO_PIECE_SETS.flatMap((set) => Array.from({ length: twos[set] ?? 0 }, () => [set]));
  while (slots.length < 3) slots.push([]);
  return slots.slice(0, 3) as SetSlots;
}

function trimToThree(twos: TwoPieceCounts): TwoPieceCounts {
  const kept: TwoPieceCounts = {};
  let used = 0;
  for (const set of TWO_PIECE_SETS) {
    const count = twos[set] ?? 0;
    if (count === 0 || used + count > 3) continue;
    kept[set] = count;
    used += count;
  }
  return kept;
}

const slotsUsed = (twos: TwoPieceCounts, hasFour: boolean) => {
  const counts = Object.values(twos).filter((count) => count > 0);
  return hasFour ? Math.min(counts.length, 1) : counts.reduce((sum, count) => sum + count, 0);
};

/** Picking a 4-piece set replaces the one selected; picking the selected one clears it. */
export function toggleFourPiece(slots: SetSlots, set: string): SetSlots {
  const { four, twos } = chipsFromSlots(slots);
  const next = four === set ? null : set;
  // Next to a 4-piece set a 2-piece set can only appear once
  const nextTwos = next ? Object.fromEntries(Object.keys(twos).map((key) => [key, 1])) : trimToThree(twos);
  return slotsFromChips(next, nextTwos);
}

/**
 * Adds (step 1) or removes (step -1) a copy of a 2-piece set, wrapping round past the most that fit.
 * Returns null when the build has no room for another 2-piece set.
 */
export function stepTwoPiece(slots: SetSlots, set: string, step: 1 | -1): SetSlots | null {
  const { four, twos } = chipsFromSlots(slots);
  const max = four ? 1 : 3;
  const current = twos[set] ?? 0;
  let next = current;
  do {
    next = (next + step + max + 1) % (max + 1);
  } while (next && slotsUsed({ ...twos, [set]: next }, !!four) > 3);
  if (next === current) return null;
  const nextTwos = { ...twos, [set]: next };
  if (!next) delete nextTwos[set];
  return slotsFromChips(four, nextTwos);
}
