//! Where search results live between the search and the app reading them.
//!
//! An execution holds the rows of one search. A row is kept as little more than its candidate number: its
//! stats are worked out again from the search's plan when it is read or sorted, so millions of rows cost a
//! few bytes each.

use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use rayon::iter::{IntoParallelRefIterator, ParallelIterator};
use rayon::slice::ParallelSliceMut;
use rayon::ThreadPool;
use serde_json::Value;

use crate::calc::{self, PieceStats, SetCounts};
use crate::model::{build_identity, Build, Column, Mod, SortOrder, SET_COUNT};

use super::craft::Crafted;
use super::plan::{columns_of, slot_at, Columns, Plan, Tally};

/// A stored row.
#[derive(Clone, Copy, Debug)]
struct Row {
    /// Which candidate of the search this is.
    candidate: u64,
    /// Its place in the list as the search left it; shown as the row's `id`.
    id: u32,
}

/// How a row is marked.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Mark {
    Unset = 0,
    None = 1,
    Star = 2,
    /// Some other text, kept in `Results::notes`.
    Note = 3,
}

/// The rows of a finished search.
struct Results {
    plan: Arc<Plan>,
    rows: Vec<Row>,
    /// For a craft search, each row's piece, by row id.
    crafted: Vec<u64>,
    /// Each row's mark, by row id; empty until a row is first read or marked.
    marks: Vec<u8>,
    notes: HashMap<u32, String>,
}

/// A row with everything needed to rate it.
struct Assembled {
    pieces: [PieceStats; 6],
    sets: SetCounts,
    tally: Tally,
    /// Pool positions by slot; `None` for a crafted slot.
    positions: [Option<u32>; 6],
    crafted: Option<(usize, Crafted)>,
}

impl Results {
    fn assemble(&self, row: &Row) -> Assembled {
        let plan = &*self.plan;
        if let Some(craft) = &plan.craft {
            let crafted = Crafted::unpack(self.crafted[row.id as usize]);
            let (slot, positions) = craft.locate(plan, row.candidate);
            let (pieces, sets, tally) = craft.assemble(plan, slot, &positions, &crafted);
            let positions = std::array::from_fn(|place| (place != slot).then_some(positions[place]));
            return Assembled {
                pieces,
                sets,
                tally,
                positions,
                crafted: Some((slot, crafted)),
            };
        }
        let positions = plan.positions(row.candidate);
        let mut pieces = [PieceStats::default(); 6];
        let mut sets: SetCounts = [0; SET_COUNT];
        let mut tally = Tally::default();
        for slot in 0..6 {
            let pool = &plan.slots[slot];
            let position = positions[slot] as usize;
            pieces[slot] = pool.pieces[position];
            sets[pool.sets[position] as usize] += 1;
            tally = tally.plus(pool.tallies[position]);
        }
        Assembled {
            pieces,
            sets,
            tally,
            positions: positions.map(Some),
            crafted: None,
        }
    }

    fn columns(&self, assembled: &Assembled) -> Columns {
        columns_of(
            &calc::evaluate(&self.plan.hero, &assembled.pieces, &assembled.sets),
            &assembled.tally,
        )
    }

    fn mark(&self, id: u32) -> Option<String> {
        match self.marks.get(id as usize).copied().unwrap_or(0) {
            1 => Some("none".to_string()),
            2 => Some("star".to_string()),
            3 => self.notes.get(&id).cloned(),
            _ => None,
        }
    }

    fn set_mark(&mut self, id: u32, text: Option<&str>) {
        if self.marks.is_empty() {
            self.marks = vec![Mark::Unset as u8; self.rows.len()];
        }
        let mark = match text {
            None => Mark::Unset,
            Some("none") => Mark::None,
            Some("star") => Mark::Star,
            Some(other) => {
                self.notes.insert(id, other.to_string());
                Mark::Note
            }
        };
        if mark != Mark::Note {
            self.notes.remove(&id);
        }
        self.marks[id as usize] = mark as u8;
    }

    /// The item ids and mods of a row, by slot.
    fn gear(&self, assembled: &Assembled) -> (Vec<Option<String>>, Vec<Option<String>>, Vec<Option<Mod>>) {
        let (mut ids, mut mod_ids, mut mods) = (Vec::with_capacity(6), Vec::with_capacity(6), Vec::with_capacity(6));
        for slot in 0..6 {
            match assembled.positions[slot] {
                Some(position) => {
                    let label = &self.plan.slots[slot].labels[position as usize];
                    ids.push(label.id.clone());
                    mod_ids.push(label.mod_id.clone());
                    mods.push(label.modification.clone());
                }
                None => {
                    let stand_in = format!("crafted-{}", slot_at(slot).name());
                    ids.push(Some(stand_in.clone()));
                    mod_ids.push(Some(stand_in));
                    mods.push(None);
                }
            }
        }
        (ids, mod_ids, mods)
    }

    /// The row as the app receives it.
    fn row_json(&self, row: &Row, assembled: &Assembled) -> Value {
        let columns = self.columns(assembled);
        let value = |column: Column| columns[column.index()];
        let (ids, mod_ids, mods) = self.gear(assembled);
        Build {
            atk: value(Column::Atk),
            hp: value(Column::Hp),
            def: value(Column::Def),
            cr: value(Column::Cr),
            cd: value(Column::Cd),
            eff: value(Column::Eff),
            res: value(Column::Res),
            dac: 0,
            spd: value(Column::Spd),
            cp: value(Column::Cp),
            ehp: value(Column::Ehp),
            hpps: value(Column::Hpps),
            ehpps: value(Column::Ehpps),
            dmg: value(Column::Dmg),
            dmgps: value(Column::Dmgps),
            mcdmg: value(Column::Mcdmg),
            mcdmgps: value(Column::Mcdmgps),
            dmgh: value(Column::Dmgh),
            dmgd: value(Column::Dmgd),
            s1: value(Column::S1),
            s2: value(Column::S2),
            s3: value(Column::S3),
            upgrades: value(Column::Upgrades),
            conversions: value(Column::Conversions),
            eq: value(Column::Eq),
            score: value(Column::Score),
            bs: value(Column::Bs),
            priority: value(Column::Priority),
            bonus: self.plan.hero.base.bonus,
            sets: Some(assembled.sets.iter().map(|count| Some(*count)).collect()),
            id: Some(row.id.to_string()),
            name: None,
            property: self.mark(row.id),
            items: Some(ids),
            mod_ids: Some(mod_ids),
            mods: Some(mods),
            craft: assembled
                .crafted
                .as_ref()
                .map(|(slot, crafted)| crafted.describe(slot_at(*slot))),
        }
        .to_json()
    }
}

/// One result store, made by `/optimization/prepareExecution`.
#[derive(Default)]
pub struct Execution {
    /// Raised to stop the search into this execution, whether it is running or has yet to start. The search
    /// lowers it when it ends.
    pub stop: Arc<AtomicBool>,
    results: Option<Results>,
    /// The sort last applied. It outlives a new search into the same execution.
    sorted_by: Option<(Column, SortOrder)>,
}

impl Execution {
    /// Replaces the rows with those of a normal search: candidate numbers in stored order.
    pub fn fill(&mut self, plan: Arc<Plan>, candidates: Vec<u64>) {
        let rows = candidates
            .into_iter()
            .enumerate()
            .map(|(id, candidate)| Row {
                candidate,
                id: id as u32,
            })
            .collect();
        self.results = Some(Results {
            plan,
            rows,
            crafted: Vec::new(),
            marks: Vec::new(),
            notes: HashMap::new(),
        });
    }

    /// Replaces the rows with those of a craft search: candidate number and packed piece, in stored order.
    pub fn fill_crafted(&mut self, plan: Arc<Plan>, found: Vec<(u64, u64)>) {
        let rows = found
            .iter()
            .enumerate()
            .map(|(id, (candidate, _))| Row {
                candidate: *candidate,
                id: id as u32,
            })
            .collect();
        let crafted = found.into_iter().map(|(_, piece)| piece).collect();
        self.results = Some(Results {
            plan,
            rows,
            crafted,
            marks: Vec::new(),
            notes: HashMap::new(),
        });
    }

    /// How many rows can be read.
    pub fn len(&self) -> usize {
        self.results.as_ref().map_or(0, |results| results.rows.len())
    }

    /// Reorders the stored rows by a column, unless that is the order asked for last time.
    // Quirk: the new order is kept for good. Rows that tie stay in the order the previous sort left them in,
    // descending included, and there is no way back to the order the search produced.
    pub fn sort(&mut self, column: Column, order: SortOrder, helpers: Option<&ThreadPool>) {
        if self.sorted_by == Some((column, order)) {
            return;
        }
        self.sorted_by = Some((column, order));
        let Some(results) = &mut self.results else {
            return;
        };
        if column == Column::Dac {
            // Always 0: nothing moves
            return;
        }
        let shared = &*results;
        let keyed = |row: &Row| (shared.columns(&shared.assemble(row))[column.index()], *row);
        // Both sorts leave rows that tie in the order they were in
        let mut keyed: Vec<(i32, Row)> = match helpers {
            Some(pool) => pool.install(|| {
                let mut keyed: Vec<(i32, Row)> = shared.rows.par_iter().map(keyed).collect();
                match order {
                    SortOrder::Ascending => keyed.par_sort_by(|a, b| a.0.cmp(&b.0)),
                    SortOrder::Descending => keyed.par_sort_by(|a, b| b.0.cmp(&a.0)),
                }
                keyed
            }),
            None => {
                let mut keyed: Vec<(i32, Row)> = shared.rows.iter().map(keyed).collect();
                match order {
                    SortOrder::Ascending => keyed.sort_by(|a, b| a.0.cmp(&b.0)),
                    SortOrder::Descending => keyed.sort_by(|a, b| b.0.cmp(&a.0)),
                }
                keyed
            }
        };
        results.rows = keyed.drain(..).map(|(_, row)| row).collect();
    }

    /// The rows at positions `start..end` of the stored order, each marked `star` when `saved` (the identity
    /// texts of the hero's saved builds) has the same items and mods, and `none` otherwise.
    pub fn page(&mut self, start: i32, end: i32, saved: &[String]) -> Vec<Value> {
        let Some(results) = &mut self.results else {
            return Vec::new();
        };
        let start = start.max(0) as usize;
        let end = (end.max(0) as usize).min(results.rows.len());
        let mut page = Vec::with_capacity(end.saturating_sub(start));
        for position in start..end {
            let row = results.rows[position];
            let assembled = results.assemble(&row);
            let (ids, _, mods) = results.gear(&assembled);
            let starred = build_identity(&ids, Some(&mods)).is_some_and(|identity| saved.contains(&identity));
            results.set_mark(row.id, Some(if starred { "star" } else { "none" }));
            page.push(results.row_json(&row, &assembled));
        }
        page
    }

    /// Marks the row the search numbered `id` with the given text.
    pub fn mark(&mut self, id: i32, text: Option<&str>) {
        let Some(results) = &mut self.results else {
            return;
        };
        if id >= 0 && (id as usize) < results.rows.len() {
            results.set_mark(id as u32, text);
        }
    }
}
