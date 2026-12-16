//! The normal search: every choice of one item per slot.
//!
//! Candidates are numbered in a fixed order, weapon changing slowest and boots fastest. A unit of work is one
//! choice for the first few slots; the walk then goes through the remaining slots depth first. Before going
//! deeper it asks whether the pieces chosen so far can still lead to a passing build, by their sets and by
//! the most and least the open slots could add, and skips the whole group when they cannot. Skipped
//! candidates are counted as searched and could not have passed, so the outcome is that of looking at every
//! candidate.

use std::collections::BinaryHeap;
use std::sync::atomic::AtomicBool;

use rayon::slice::ParallelSliceMut;
use rayon::ThreadPool;

use crate::calc::{self, PieceStats, SetCounts};
use crate::model::SET_COUNT;

use super::pace::{spread, CapWatch, Catch, Pace, Progress};
use super::plan::{columns_of, BestOf, Columns, Plan, Tally, READABLE_ROWS};

/// What a search hands back: the candidate numbers of the rows to keep, in stored order, and how many builds
/// passed.
pub struct Outcome {
    pub rows: Vec<u64>,
    pub passed: u64,
}

/// Where passing builds go.
trait Sink {
    fn take(&mut self, plan: &Plan, candidate: u64, columns: &Columns, positions: &[u32; 6]);
    /// Whether the rest of the current unit is of no use.
    fn sated(&self) -> bool;
}

impl Sink for Catch<'_, u64> {
    #[inline]
    fn take(&mut self, _: &Plan, candidate: u64, _: &Columns, _: &[u32; 6]) {
        self.add(candidate);
    }

    #[inline]
    fn sated(&self) -> bool {
        self.over_cap()
    }
}

/// The order of two builds that tie on the ranked column: by the text `[id, id, id, id, id, id]` of their six
/// mod ids.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum TieKey {
    /// Each id's place among its slot's ids. Comparing these one after the other is the same as comparing
    /// the texts whenever no id, with its separator, begins another.
    Places([u32; 6]),
    /// The text itself, for pools with ids where that shortcut fails.
    Text(Box<str>),
}

/// A build in the running for "keep the best N". Smaller is better.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
struct Ranked {
    /// The ranked column's value, turned over when larger is better.
    value: i32,
    tie: TieKey,
    candidate: u64,
}

/// For each slot, each item's place in the order of the slot's mod ids; `None` when the ids of some slot are
/// such that places would not order the joined texts correctly.
struct TiePlaces(Option<[Vec<u32>; 6]>);

impl TiePlaces {
    fn new(plan: &Plan) -> TiePlaces {
        let mut places: [Vec<u32>; 6] = Default::default();
        for (slot, pool) in plan.slots.iter().enumerate() {
            // What follows an id in the joined text is part of how it compares
            let closing = if slot == 5 { "]" } else { ", " };
            let tokens: Vec<String> = pool
                .labels
                .iter()
                .map(|label| format!("{}{closing}", mod_id_text(label.mod_id.as_deref())))
                .collect();
            let mut order: Vec<usize> = (0..tokens.len()).collect();
            order.sort_by(|a, b| tokens[*a].as_bytes().cmp(tokens[*b].as_bytes()));
            let mut slot_places = vec![0u32; tokens.len()];
            let mut place = 0u32;
            for pair in 0..order.len() {
                if pair > 0 {
                    let (before, here) = (&tokens[order[pair - 1]], &tokens[order[pair]]);
                    if before != here {
                        if here.starts_with(before.as_str()) {
                            return TiePlaces(None);
                        }
                        place += 1;
                    }
                }
                slot_places[order[pair]] = place;
            }
            places[slot] = slot_places;
        }
        TiePlaces(Some(places))
    }

    fn key(&self, plan: &Plan, positions: &[u32; 6]) -> TieKey {
        match &self.0 {
            Some(places) => TieKey::Places(std::array::from_fn(|slot| places[slot][positions[slot] as usize])),
            None => {
                let ids: Vec<&str> = (0..6)
                    .map(|slot| mod_id_text(plan.slots[slot].labels[positions[slot] as usize].mod_id.as_deref()))
                    .collect();
                TieKey::Text(format!("[{}]", ids.join(", ")).into_boxed_str())
            }
        }
    }
}

fn mod_id_text(mod_id: Option<&str>) -> &str {
    mod_id.unwrap_or("null")
}

/// One thread's best builds so far.
struct Podium<'a> {
    best: BestOf,
    ties: &'a TiePlaces,
    /// The worst kept build is on top.
    heap: BinaryHeap<Ranked>,
}

impl Sink for Podium<'_> {
    #[inline]
    fn take(&mut self, plan: &Plan, candidate: u64, columns: &Columns, positions: &[u32; 6]) {
        let value = columns[self.best.column.index()];
        // `!value` runs the other way and, unlike `-value`, cannot overflow
        let value = if self.best.smaller_is_better { value } else { !value };
        let full = self.heap.len() >= self.best.capacity;
        if full && self.heap.peek().is_some_and(|worst| value > worst.value) {
            return;
        }
        let ranked = Ranked {
            value,
            tie: self.ties.key(plan, positions),
            candidate,
        };
        if !full {
            self.heap.push(ranked);
        } else if let Some(mut worst) = self.heap.peek_mut() {
            if ranked < *worst {
                *worst = ranked;
            }
        }
    }

    fn sated(&self) -> bool {
        false
    }
}

/// One thread's place in the walk, kept from unit to unit so nothing is allocated along the way.
struct Walk<'a, S: Sink> {
    plan: &'a Plan,
    pace: Pace<'a>,
    sink: S,
    /// How many leading slots a unit fixes.
    depth: usize,
    positions: [u32; 6],
    pieces: [PieceStats; 6],
    sets: SetCounts,
    /// `tallies[n]`: the sums over the first `n` pieces.
    tallies: [Tally; 6],
    /// `live[n]`: the alternatives of the set requirement still within reach after `n` pieces.
    live: [Vec<u16>; 6],
}

impl<'a, S: Sink> Walk<'a, S> {
    fn new(plan: &'a Plan, depth: usize, pace: Pace<'a>, sink: S) -> Self {
        let mut live: [Vec<u16>; 6] = Default::default();
        live[0] = (0..plan.rule.alternatives() as u16).collect();
        Walk {
            plan,
            pace,
            sink,
            depth,
            positions: [0; 6],
            pieces: [PieceStats::default(); 6],
            sets: [0; SET_COUNT],
            tallies: [Tally::default(); 6],
            live,
        }
    }

    /// Goes through the candidates of one unit: those whose first `depth` pieces are the unit's.
    fn unit(&mut self, unit: u64) {
        let plan = self.plan;
        self.pace.stop = false;
        self.sets = [0; SET_COUNT];
        let mut rest = unit;
        let mut chosen = [0u32; 6];
        for slot in (0..self.depth).rev() {
            let size = plan.slots[slot].len() as u64;
            chosen[slot] = (rest % size) as u32;
            rest /= size;
        }
        let mut first = 0u64;
        for slot in 0..self.depth {
            self.place(slot, chosen[slot]);
            first += chosen[slot] as u64 * plan.span[slot];
            if !self.worth_going_on(slot + 1) {
                self.pace.cover(plan.span[self.depth - 1]);
                return;
            }
        }
        self.descend(self.depth, first);
    }

    #[inline]
    fn place(&mut self, slot: usize, position: u32) {
        let pool = &self.plan.slots[slot];
        let position = position as usize;
        self.positions[slot] = position as u32;
        self.pieces[slot] = pool.pieces[position];
        self.sets[pool.sets[position] as usize] += 1;
        if slot < 5 {
            self.tallies[slot + 1] = self.tallies[slot].plus(pool.tallies[position]);
        }
    }

    #[inline]
    fn lift(&mut self, slot: usize) {
        let set = self.plan.slots[slot].sets[self.positions[slot] as usize];
        self.sets[set as usize] -= 1;
    }

    /// Whether any candidate starting with the `placed` pieces now chosen could pass.
    #[inline]
    fn worth_going_on(&mut self, placed: usize) -> bool {
        let plan = self.plan;
        if !plan.rule.is_free() {
            let (before, after) = self.live.split_at_mut(placed);
            let within_reach = &mut after[0];
            within_reach.clear();
            for &alternative in &before[placed - 1] {
                if plan.rule.reachable(alternative, &self.sets, placed) {
                    within_reach.push(alternative);
                }
            }
            if within_reach.is_empty() {
                return false;
            }
        }
        plan.promising(&self.pieces, &self.sets, placed)
    }

    /// Goes through every choice for `slot` and the slots after it. `first` is the number of the first
    /// candidate that starts with the pieces chosen so far.
    fn descend(&mut self, slot: usize, first: u64) {
        if slot == 5 {
            return self.last_slot(first);
        }
        let plan = self.plan;
        let span = plan.span[slot];
        for position in 0..plan.slots[slot].len() {
            if self.pace.stop {
                return;
            }
            self.place(slot, position as u32);
            if self.worth_going_on(slot + 1) {
                self.descend(slot + 1, first + position as u64 * span);
            } else {
                self.pace.cover(span);
            }
            self.lift(slot);
        }
    }

    /// The innermost loop: five pieces are chosen, every pair of boots is tried.
    #[inline]
    fn last_slot(&mut self, first: u64) {
        let plan = self.plan;
        let pool = &plan.slots[5];
        let fitting_sets = if plan.rule.is_free() {
            u32::MAX
        } else {
            plan.rule.completing(&self.live[5], &self.sets)
        };
        let so_far = self.tallies[5];
        if fitting_sets != 0 {
            for position in 0..pool.len() {
                let set = pool.sets[position] as usize;
                if (fitting_sets >> set) & 1 == 0 {
                    continue;
                }
                let tally = so_far.plus(pool.tallies[position]);
                if !plan.limits.allow_tally(&tally) {
                    continue;
                }
                self.pieces[5] = pool.pieces[position];
                self.sets[set] += 1;
                let core = calc::core_stats(&plan.hero, &self.pieces, &self.sets);
                if plan.limits.allow_stats(&core) {
                    let stats = calc::ratings(&plan.hero, &core, &self.pieces, &self.sets);
                    let columns = columns_of(&stats, &tally);
                    if plan.limits.allow(&columns) {
                        self.positions[5] = position as u32;
                        self.pace.found();
                        self.sink.take(plan, first + position as u64, &columns, &self.positions);
                    }
                }
                self.sets[set] -= 1;
            }
        }
        self.pace.cover(pool.len() as u64);
        if self.sink.sated() {
            self.pace.stop = true;
        }
    }
}

/// How many leading slots a unit of work fixes: as few as give every thread plenty of units to take.
fn unit_depth(plan: &Plan, threads: usize) -> usize {
    let wanted = threads as u64 * 64;
    let mut units = 1u64;
    for depth in 1..=5 {
        units = units.saturating_mul(plan.slots[depth - 1].len() as u64);
        if units >= wanted {
            return depth;
        }
    }
    5
}

/// Runs a normal search. The interrupt flag stops it early, keeping what was found.
pub fn run(plan: &Plan, pool: &ThreadPool, progress: &Progress, interrupt: &AtomicBool) -> Outcome {
    if plan.total == 0 {
        return Outcome {
            rows: Vec::new(),
            passed: 0,
        };
    }
    let depth = unit_depth(plan, pool.current_num_threads());
    let units = plan.total / plan.span[depth - 1];
    let pace = || Pace::new(progress, interrupt);
    use std::sync::atomic::Ordering::Relaxed;

    match plan.best {
        None => {
            let watch = CapWatch::new(plan.cap, pool.current_num_threads());
            let walks = spread(
                pool,
                units,
                interrupt,
                &watch,
                |thread| Walk::new(plan, depth, pace(), Catch::new(&watch, thread, READABLE_ROWS)),
                |unit, walk: &mut Walk<Catch<u64>>| {
                    walk.sink.begin(unit);
                    walk.unit(unit);
                    walk.sink.end();
                },
            );
            let mut rows: Vec<u64> = Vec::new();
            for mut walk in walks {
                walk.pace.report();
                rows.append(&mut walk.sink.kept);
            }
            // Candidate numbers are the canonical order
            rows.par_sort_unstable();
            rows.truncate(plan.cap.min(READABLE_ROWS));
            rows.shrink_to_fit();
            let passed = progress.results.load(Relaxed).max(0) as u64;
            // More passed than may be kept: the exact count is unknown, and "one over" says so
            Outcome {
                rows,
                passed: passed.min(plan.cap as u64 + 1),
            }
        }
        Some(best) => {
            let ties = TiePlaces::new(plan);
            let walks = spread(
                pool,
                units,
                interrupt,
                &CapWatch::unlimited(),
                |_| {
                    Walk::new(
                        plan,
                        depth,
                        pace(),
                        Podium {
                            best,
                            ties: &ties,
                            heap: BinaryHeap::new(),
                        },
                    )
                },
                |unit, walk: &mut Walk<Podium>| walk.unit(unit),
            );
            let mut ranked: Vec<Ranked> = Vec::new();
            for mut walk in walks {
                walk.pace.report();
                ranked.extend(walk.sink.heap.drain());
            }
            ranked.par_sort_unstable();
            ranked.truncate(best.capacity.min(READABLE_ROWS));
            let rows = ranked.into_iter().map(|ranked| ranked.candidate).collect();
            Outcome {
                rows,
                passed: progress.results.load(Relaxed).max(0) as u64,
            }
        }
    }
}
