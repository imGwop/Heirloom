//! The "craft missing piece" search: builds of five owned items plus one piece that does not exist yet.
//!
//! For every slot that may be crafted and every choice of items for the other five, it looks for the easiest
//! piece to make (a main stat, an optional set, and the fewest substat rolls) that lifts the build over the
//! stat minimums, then rates the build with that piece like any other.
//!
//! The imagined piece is level 85 epic gear at +15, reforged: four substats sharing nine rolls.

use std::sync::atomic::{AtomicBool, Ordering};

use rayon::slice::ParallelSliceMut;
use rayon::ThreadPool;

use crate::calc::{self, HeroConstants, PieceStats, SetCounts};
use crate::model::{Craft, CraftSubstat, GearSet, Hero, SavedRequest, Slot, Stat, SET_COUNT};

use super::pace::{spread, CapWatch, Catch, Pace, Progress};
use super::plan::{columns_of, slot_at, Columns, Limits, Plan, SlotPool, Tally, READABLE_ROWS};

/// The eight stats a piece can raise, in the order the search considers them.
const ATK: usize = 0;
const HP: usize = 1;
const DEF: usize = 2;
const CR: usize = 3;
const CD: usize = 4;
const EFF: usize = 5;
const RES: usize = 6;
const SPD: usize = 7;

/// Which of the eight stats a main stat or substat of this type raises.
fn raises(stat: Stat) -> Option<usize> {
    Some(match stat {
        Stat::Attack | Stat::AttackPercent => ATK,
        Stat::Health | Stat::HealthPercent => HP,
        Stat::Defense | Stat::DefensePercent => DEF,
        Stat::CritChance => CR,
        Stat::CritDamage => CD,
        Stat::Effectiveness => EFF,
        Stat::EffectResistance => RES,
        Stat::Speed => SPD,
        Stat::DualAttack => return None,
    })
}

/// The main stat value of the crafted piece.
fn main_value(stat: Stat) -> i32 {
    match stat {
        Stat::Attack => 525,
        Stat::Health => 2835,
        Stat::Defense => 310,
        Stat::CritChance => 60,
        Stat::CritDamage => 70,
        Stat::Speed => 45,
        _ => 65,
    }
}

/// The value of a substat with 1 to 6 rolls.
fn substat_values(stat: Stat) -> [i32; 6] {
    match stat {
        Stat::CritChance => [5, 10, 15, 20, 25, 30],
        Stat::CritDamage => [6, 13, 19, 26, 33, 40],
        Stat::Speed => [3, 7, 11, 15, 19, 22],
        Stat::Attack => [50, 100, 150, 200, 250, 300],
        Stat::Defense => [40, 80, 120, 160, 200, 240],
        Stat::Health => [230, 460, 690, 920, 1150, 1380],
        _ => [7, 15, 22, 29, 37, 44],
    }
}

/// The main stats a crafted piece of a slot can have, in the order they are tried.
fn main_stats(slot: Slot) -> &'static [Stat] {
    use Stat::*;
    match slot {
        Slot::Weapon => &[Attack],
        Slot::Helmet => &[Health],
        Slot::Armor => &[Defense],
        Slot::Necklace => &[
            AttackPercent,
            HealthPercent,
            DefensePercent,
            CritChance,
            CritDamage,
            Attack,
            Health,
            Defense,
        ],
        Slot::Ring => &[
            AttackPercent,
            HealthPercent,
            DefensePercent,
            Effectiveness,
            EffectResistance,
            Attack,
            Health,
            Defense,
        ],
        Slot::Boots => &[
            AttackPercent,
            HealthPercent,
            DefensePercent,
            Speed,
            Attack,
            Health,
            Defense,
        ],
    }
}

/// Whether a piece of this slot with this main stat can have this substat.
fn substat_allowed(slot: Slot, main: Stat, substat: Stat) -> bool {
    substat != main
        && !(slot == Slot::Weapon && matches!(substat, Stat::Defense | Stat::DefensePercent))
        && !(slot == Slot::Armor && matches!(substat, Stat::Attack | Stat::AttackPercent))
}

/// One substat line of a crafted piece.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Line {
    stat: Stat,
    /// 1 to 6, the first roll included.
    rolls: u8,
}

const NO_LINE: Line = Line {
    stat: Stat::Attack,
    rolls: 0,
};

/// The substats a piece needs: up to four lines.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Recipe {
    lines: [Line; 4],
    count: u8,
    /// All rolls of all lines.
    rolls: u8,
}

impl Recipe {
    /// Rolls beyond each line's first: what enhancing the piece has to supply.
    fn enhancement_rolls(&self) -> i32 {
        self.rolls as i32 - self.count as i32
    }

    /// How hard the piece is to get; lower is easier.
    fn ease(&self) -> i32 {
        self.enhancement_rolls() * 8 + self.count as i32
    }
}

/// A piece to craft.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Crafted {
    set: Option<GearSet>,
    main: Stat,
    recipe: Recipe,
}

impl Crafted {
    /// Packs the piece into one number, to be stored with its row.
    pub fn pack(&self) -> u64 {
        let mut packed = self.set.map_or(31, |set| set.index() as u64);
        packed |= (self.main.index() as u64) << 5;
        packed |= (self.recipe.count as u64) << 9;
        for (place, line) in self.recipe.lines.iter().take(self.recipe.count as usize).enumerate() {
            let shift = 12 + place * 7;
            packed |= ((line.stat.index() as u64) | ((line.rolls as u64) << 4)) << shift;
        }
        packed
    }

    pub fn unpack(packed: u64) -> Crafted {
        let set = packed & 31;
        let count = ((packed >> 9) & 7) as u8;
        let mut lines = [NO_LINE; 4];
        let mut rolls = 0;
        for (place, line) in lines.iter_mut().take(count as usize).enumerate() {
            let bits = packed >> (12 + place * 7);
            *line = Line {
                stat: Stat::ALL[(bits & 15) as usize],
                rolls: ((bits >> 4) & 7) as u8,
            };
            rolls += line.rolls;
        }
        Crafted {
            set: if set == 31 {
                None
            } else {
                Some(GearSet::ALL[set as usize])
            },
            main: Stat::ALL[((packed >> 5) & 15) as usize],
            recipe: Recipe { lines, count, rolls },
        }
    }

    pub fn enhancement_rolls(&self) -> i32 {
        self.recipe.enhancement_rolls()
    }

    /// The piece as a row describes it.
    pub fn describe(&self, slot: Slot) -> Craft {
        let substats = self.recipe.lines[..self.recipe.count as usize]
            .iter()
            .map(|line| CraftSubstat {
                stat: Some(line.stat),
                value: substat_values(line.stat)[line.rolls as usize - 1],
                rolls: line.rolls as i32,
            })
            .collect();
        Craft {
            gear: Some(slot),
            set: self.set,
            main_stat: Some(self.main),
            main_value: main_value(self.main),
            substats: Some(substats),
            rolls: self.enhancement_rolls(),
        }
    }
}

/// What the craft search needs beyond the ordinary plan.
#[derive(Clone, Debug)]
pub struct CraftPlan {
    /// The slots that may be crafted, in slot order, each with the number of its first candidate.
    slots: Vec<(usize, u64)>,
    pub total: u64,
    /// The main stats to try, by slot number.
    mains: [Vec<Stat>; 6],
    /// The sets the piece may have; a lone `None` when there is no set requirement.
    sets: Vec<Option<GearSet>>,
    /// Before any gear, by stat.
    offset: [f32; 8],
    multiplier: [f32; 8],
    minimum: [f32; 8],
    /// The stats whose minimum the piece may have to help reach.
    demanded: [bool; 8],
    base_atk: f32,
    base_hp: f32,
    base_def: f32,
}

impl CraftPlan {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        request: &SavedRequest,
        hero: &Hero,
        constants: &HeroConstants,
        pools: &[SlotPool; 6],
        limits: &Limits,
        one: &[Option<GearSet>],
        two: &[Option<GearSet>],
        three: &[Option<GearSet>],
    ) -> Result<CraftPlan, String> {
        let keep_current = request.input_keep_current_items == Some(true);
        let mut slots = Vec::new();
        let mut total = 0u64;
        for slot in 0..6 {
            if keep_current && hero.equipment.get(Some(slot_at(slot))).is_some() {
                continue;
            }
            let mut others = 1u64;
            for other in (0..6).filter(|other| *other != slot) {
                others = others
                    .checked_mul(pools[other].len() as u64)
                    .ok_or("There are too many combinations to count")?;
            }
            slots.push((slot, total));
            total = total
                .checked_add(others)
                .filter(|total| *total <= i64::MAX as u64)
                .ok_or("There are too many combinations to count")?;
        }

        let narrowed = |slot: Slot, wanted: &Option<Vec<Option<Stat>>>| -> Vec<Stat> {
            let every = main_stats(slot);
            match wanted {
                Some(wanted) if !wanted.is_empty() => every
                    .iter()
                    .copied()
                    .filter(|stat| wanted.contains(&Some(*stat)))
                    .collect(),
                _ => every.to_vec(),
            }
        };
        let mains = [
            main_stats(Slot::Weapon).to_vec(),
            main_stats(Slot::Helmet).to_vec(),
            main_stats(Slot::Armor).to_vec(),
            narrowed(Slot::Necklace, &request.input_necklace_stat),
            narrowed(Slot::Ring, &request.input_ring_stat),
            narrowed(Slot::Boots, &request.input_boots_stat),
        ];

        let mut sets: Vec<Option<GearSet>> = Vec::new();
        if request.set_format == 0 {
            sets.push(None);
        } else {
            let lists: &[&[Option<GearSet>]] = match request.set_format {
                1 | 4 => &[one, two],
                5 => &[one, two, three],
                _ => &[one],
            };
            for set in lists.iter().flat_map(|list| list.iter().flatten()) {
                if !sets.contains(&Some(*set)) {
                    sets.push(Some(*set));
                }
            }
        }

        let base = &constants.base;
        let offset = [
            constants.start_atk,
            constants.start_hp,
            constants.start_def,
            (base.cr as f32 + constants.bonus_cr) + constants.aei_cr,
            (base.cd as f32 + constants.bonus_cd) + constants.aei_cd,
            (base.eff as f32 + constants.bonus_eff) + constants.aei_eff,
            (base.res as f32 + constants.bonus_res) + constants.aei_res,
            (base.spd as f32 + constants.bonus_speed) + constants.aei_speed,
        ];
        let multiplier = [
            constants.mul_atk,
            constants.mul_hp,
            constants.mul_def,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
        ];
        use crate::model::Column;
        let minimum = [
            Column::Atk,
            Column::Hp,
            Column::Def,
            Column::Cr,
            Column::Cd,
            Column::Eff,
            Column::Res,
            Column::Spd,
        ]
        .map(|column| limits.min[column.index()]);
        let demanded = std::array::from_fn(|stat| minimum[stat] > 0 && multiplier[stat] > 0.0);
        Ok(CraftPlan {
            slots,
            total,
            mains,
            sets,
            offset,
            multiplier,
            minimum: minimum.map(|limit| limit as f32),
            demanded,
            base_atk: base.atk as f32,
            base_hp: base.hp as f32,
            base_def: base.def as f32,
        })
    }

    /// How much of its stat a main stat or substat of this type and value gives the hero.
    #[inline]
    fn amount(&self, stat: Stat, value: i32) -> f32 {
        match stat {
            Stat::AttackPercent => (value as f32 / 100.0) * self.base_atk,
            Stat::HealthPercent => (value as f32 / 100.0) * self.base_hp,
            Stat::DefensePercent => (value as f32 / 100.0) * self.base_def,
            _ => value as f32,
        }
    }

    /// The fewest rolls of a substat that give at least `need`.
    fn fewest_rolls(&self, stat: Stat, need: f32) -> Option<u8> {
        let values = substat_values(stat);
        (1..=6u8).find(|rolls| self.amount(stat, values[*rolls as usize - 1]) >= need)
    }

    /// The ways one needed stat can be supplied, in the order they are considered.
    fn options(&self, slot: Slot, main: Stat, stat: usize, need: f32) -> ([[Line; 2]; 3], usize) {
        let mut options = [[NO_LINE; 2]; 3];
        let mut count = 0;
        let mut alone = |substat: Stat| {
            if substat_allowed(slot, main, substat) {
                if let Some(rolls) = self.fewest_rolls(substat, need) {
                    options[count][0] = Line { stat: substat, rolls };
                    count += 1;
                }
            }
        };
        let (percent, flat) = match stat {
            ATK => (Stat::AttackPercent, Stat::Attack),
            HP => (Stat::HealthPercent, Stat::Health),
            DEF => (Stat::DefensePercent, Stat::Defense),
            CR => {
                alone(Stat::CritChance);
                return (options, count);
            }
            CD => {
                alone(Stat::CritDamage);
                return (options, count);
            }
            EFF => {
                alone(Stat::Effectiveness);
                return (options, count);
            }
            RES => {
                alone(Stat::EffectResistance);
                return (options, count);
            }
            _ => {
                alone(Stat::Speed);
                return (options, count);
            }
        };
        alone(percent);
        alone(flat);
        if substat_allowed(slot, main, percent) && substat_allowed(slot, main, flat) {
            // Both together: the fewest rolls in all, and of those the fewest on the percent line
            let percent_values = substat_values(percent);
            let mut pair: Option<(u8, u8)> = None;
            for percent_rolls in 1..=6u8 {
                let supplied = self.amount(percent, percent_values[percent_rolls as usize - 1]);
                let flat_rolls = if supplied >= need {
                    1
                } else {
                    match self.fewest_rolls(flat, need - supplied) {
                        Some(rolls) => rolls,
                        None => continue,
                    }
                };
                if pair.map_or(true, |(a, b)| percent_rolls + flat_rolls < a + b) {
                    pair = Some((percent_rolls, flat_rolls));
                }
            }
            if let Some((percent_rolls, flat_rolls)) = pair {
                options[count] = [
                    Line {
                        stat: percent,
                        rolls: percent_rolls,
                    },
                    Line {
                        stat: flat,
                        rolls: flat_rolls,
                    },
                ];
                count += 1;
            }
        }
        (options, count)
    }

    /// The easiest set of substats that supplies every need, if four substats and nine rolls can.
    fn recipe(&self, slot: Slot, main: Stat, need: &[f32; 8]) -> Option<Recipe> {
        let mut needed = [0usize; 4];
        let mut needed_count = 0;
        for stat in 0..8 {
            if need[stat] > 0.0 {
                if needed_count == 4 {
                    return None;
                }
                needed[needed_count] = stat;
                needed_count += 1;
            }
        }
        let empty = Recipe {
            lines: [NO_LINE; 4],
            count: 0,
            rolls: 0,
        };
        if needed_count == 0 {
            return Some(empty);
        }
        let mut options = [([[NO_LINE; 2]; 3], 0usize); 4];
        let mut combinations = 1;
        for place in 0..needed_count {
            options[place] = self.options(slot, main, needed[place], need[needed[place]]);
            combinations *= options[place].1;
        }
        // One option per needed stat, the first stat's option changing fastest; the first of the easiest wins
        let mut best: Option<Recipe> = None;
        for combination in 0..combinations {
            let mut recipe = empty;
            let mut rest = combination;
            let mut fits = true;
            for place in 0..needed_count {
                let (choices, count) = &options[place];
                let choice = &choices[rest % count];
                rest /= count;
                for line in choice.iter().filter(|line| line.rolls > 0) {
                    if recipe.count == 4 {
                        fits = false;
                        break;
                    }
                    recipe.lines[recipe.count as usize] = *line;
                    recipe.count += 1;
                    recipe.rolls += line.rolls;
                }
            }
            // Substats the build does not need still take their first roll out of the nine
            if !fits || recipe.rolls as i32 + (4 - recipe.count as i32) > 9 {
                continue;
            }
            if best.map_or(true, |best| recipe.ease() < best.ease()) {
                best = Some(recipe);
            }
        }
        best
    }

    /// Which slot a candidate crafts, and the pool positions of its five owned items (the crafted slot's
    /// entry means nothing).
    pub fn locate(&self, plan: &Plan, candidate: u64) -> (usize, [u32; 6]) {
        let place = self.slots.partition_point(|(_, first)| *first <= candidate) - 1;
        let (slot, first) = self.slots[place];
        let mut rest = candidate - first;
        let mut positions = [0u32; 6];
        for owned in (0..6).rev().filter(|owned| *owned != slot) {
            let size = plan.slots[owned].len() as u64;
            positions[owned] = (rest % size) as u32;
            rest /= size;
        }
        (slot, positions)
    }

    /// What a crafted piece adds: its main stat, then its substats in order.
    pub fn piece(&self, crafted: &Crafted) -> PieceStats {
        let mut stats = [0f32; 8];
        if let Some(stat) = raises(crafted.main) {
            stats[stat] += self.amount(crafted.main, main_value(crafted.main));
        }
        for line in &crafted.recipe.lines[..crafted.recipe.count as usize] {
            if let Some(stat) = raises(line.stat) {
                stats[stat] += self.amount(line.stat, substat_values(line.stat)[line.rolls as usize - 1]);
            }
        }
        PieceStats {
            atk: stats[ATK],
            hp: stats[HP],
            def: stats[DEF],
            cr: stats[CR],
            cd: stats[CD],
            eff: stats[EFF],
            res: stats[RES],
            spd: stats[SPD],
            score: 0.0,
        }
    }

    /// Finds the easiest piece for `slot` that completes the five owned items at `positions`.
    fn design(&self, plan: &Plan, slot: usize, positions: &[u32; 6]) -> Option<Crafted> {
        let mut sum = [0f32; 8];
        let mut owned_sets: SetCounts = [0; SET_COUNT];
        for owned in (0..6).filter(|owned| *owned != slot) {
            let pool = &plan.slots[owned];
            let piece = &pool.pieces[positions[owned] as usize];
            sum[ATK] += piece.atk;
            sum[HP] += piece.hp;
            sum[DEF] += piece.def;
            sum[CR] += piece.cr;
            sum[CD] += piece.cd;
            sum[EFF] += piece.eff;
            sum[RES] += piece.res;
            sum[SPD] += piece.spd;
            owned_sets[pool.sets[positions[owned] as usize] as usize] += 1;
        }
        let slot_name = slot_at(slot);
        let mut best: Option<Crafted> = None;
        for &set in &self.sets {
            let mut sets = owned_sets;
            if let Some(set) = set {
                sets[set.index()] += 1;
                if !plan.rule.allows(&sets) {
                    continue;
                }
            }
            let terms = calc::set_bonuses(&plan.hero, &sets);
            let bonus = [
                terms.attack,
                (terms.health + terms.warfare) + terms.torrent,
                terms.defense,
                terms.crit_chance as f32,
                terms.crit_damage as f32,
                terms.effectiveness as f32,
                terms.effect_resistance as f32,
                ((terms.speed + terms.revenge) + terms.reversal) + terms.weakening,
            ];
            let mut need = [0f32; 8];
            for stat in 0..8 {
                if self.demanded[stat] {
                    let short = ((((self.minimum[stat] / self.multiplier[stat]) - self.offset[stat]) - sum[stat])
                        - bonus[stat])
                        + 0.01;
                    need[stat] = if short > 0.0 { short } else { 0.0 };
                }
            }
            // Main stats that help no need are as good as each other: only the first is tried
            let mut tried_unneeded = false;
            for &main in &self.mains[slot] {
                let Some(stat) = raises(main) else { continue };
                if need[stat] == 0.0 {
                    if tried_unneeded {
                        continue;
                    }
                    tried_unneeded = true;
                }
                let mut left = need;
                let after_main = need[stat] - self.amount(main, main_value(main));
                left[stat] = if after_main > 0.0 { after_main } else { 0.0 };
                if let Some(recipe) = self.recipe(slot_name, main, &left) {
                    if best.map_or(true, |best| recipe.ease() < best.recipe.ease()) {
                        best = Some(Crafted { set, main, recipe });
                    }
                }
            }
        }
        best
    }

    /// The pieces, set counts and sums of a candidate with its crafted piece in place.
    pub fn assemble(
        &self,
        plan: &Plan,
        slot: usize,
        positions: &[u32; 6],
        crafted: &Crafted,
    ) -> ([PieceStats; 6], SetCounts, Tally) {
        let mut pieces = [PieceStats::default(); 6];
        let mut sets: SetCounts = [0; SET_COUNT];
        let mut tally = Tally::default();
        for place in 0..6 {
            if place == slot {
                pieces[place] = self.piece(crafted);
                if let Some(set) = crafted.set {
                    sets[set.index()] += 1;
                }
            } else {
                let pool = &plan.slots[place];
                let position = positions[place] as usize;
                pieces[place] = pool.pieces[position];
                sets[pool.sets[position] as usize] += 1;
                tally = tally.plus(pool.tallies[position]);
            }
        }
        (pieces, sets, tally)
    }

    /// Works one candidate out: the piece to craft and the build's columns, if there is a piece and the build
    /// then passes every limit.
    fn consider(&self, plan: &Plan, candidate: u64) -> Option<(Crafted, Columns)> {
        let (slot, positions) = self.locate(plan, candidate);
        let crafted = self.design(plan, slot, &positions)?;
        let (pieces, sets, tally) = self.assemble(plan, slot, &positions, &crafted);
        let columns = columns_of(&calc::evaluate(&plan.hero, &pieces, &sets), &tally);
        // The set requirement was checked when the piece's set was chosen
        plan.limits.allow(&columns).then_some((crafted, columns))
    }
}

/// What the craft search hands back: for each kept row its candidate number and packed piece, in stored
/// order, and how many builds passed.
pub struct Outcome {
    pub rows: Vec<(u64, u64)>,
    pub passed: u64,
}

/// How many candidates make a unit of work.
const UNIT: u64 = 256;

/// Runs a craft search. The interrupt flag stops it early, keeping what was found.
pub fn run(plan: &Plan, pool: &ThreadPool, progress: &Progress, interrupt: &AtomicBool) -> Outcome {
    let Some(craft) = &plan.craft else {
        return Outcome {
            rows: Vec::new(),
            passed: 0,
        };
    };
    let units = craft.total.div_ceil(UNIT);
    let watch = CapWatch::new(plan.cap, pool.current_num_threads());
    let workers = spread(
        pool,
        units,
        interrupt,
        &watch,
        |thread| {
            (
                Pace::new(progress, interrupt),
                Catch::<(u64, u64)>::new(&watch, thread, READABLE_ROWS),
            )
        },
        |unit, (pace, catch)| {
            pace.stop = false;
            catch.begin(unit);
            let first = unit * UNIT;
            for candidate in first..(first + UNIT).min(craft.total) {
                if pace.stop || catch.over_cap() {
                    break;
                }
                if let Some((crafted, _)) = craft.consider(plan, candidate) {
                    pace.found();
                    catch.add((candidate, crafted.pack()));
                }
                pace.cover(1);
            }
            catch.end();
        },
    );
    let mut rows: Vec<(u64, u64)> = Vec::new();
    for (mut pace, mut catch) in workers {
        pace.report();
        rows.append(&mut catch.kept);
    }
    rows.par_sort_unstable();
    rows.truncate(plan.cap.min(READABLE_ROWS));
    // Fewest enhancement rolls first; among equals, candidate order
    rows.par_sort_by_key(|(_, packed)| Crafted::unpack(*packed).enhancement_rolls());
    let passed = progress.results.load(Ordering::Relaxed).max(0) as u64;
    Outcome {
        rows,
        passed: passed.min(plan.cap as u64 + 1),
    }
}
