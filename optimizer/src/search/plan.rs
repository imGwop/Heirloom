//! A search request turned into what the search loops need: the ordered pools with each item's contribution
//! worked out, the hero's constants, the limits, the set requirement, and how candidates are numbered.
//!
//! A [`Plan`] is kept with the results of its search. A stored row is only a candidate number; its stats are
//! worked out again from the plan whenever the row is read or sorted, which gives the same numbers every time
//! because the plan never changes.

use serde_json::Value;

use crate::calc::{self, BaseStats, BuildStats, CoreStats, HeroConstants, PieceStats, SetCounts};
use crate::model::{Column, GearSet, Hero, Item, Mod, SavedRequest, Slot, SortOrder, SET_COUNT};
use crate::settings::Settings;
use crate::wire::{field, required};

use super::craft::CraftPlan;
use super::sets::SetRule;

/// The value of every column of a row, indexed by column number.
pub type Columns = [i32; Column::ALL.len()];

/// However high the result cap is set, no more rows than this can be read back.
pub const READABLE_ROWS: usize = 5_000_000;

/// The four row values that are plain sums over the items.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Tally {
    pub upgrades: i32,
    pub conversions: i32,
    /// Pieces that would have to be taken from other heroes.
    pub eq: i32,
    pub priority: i32,
}

impl Tally {
    #[inline]
    pub fn plus(self, other: Tally) -> Tally {
        Tally {
            upgrades: self.upgrades.wrapping_add(other.upgrades),
            conversions: self.conversions.wrapping_add(other.conversions),
            eq: self.eq.wrapping_add(other.eq),
            priority: self.priority.wrapping_add(other.priority),
        }
    }
}

/// What a row shows of an item.
#[derive(Clone, Debug)]
pub struct Label {
    pub id: Option<String>,
    pub mod_id: Option<String>,
    pub modification: Option<Mod>,
}

/// The items of one slot, in search order, as parallel lists.
#[derive(Clone, Debug, Default)]
pub struct SlotPool {
    pub pieces: Vec<PieceStats>,
    /// Set number of each item.
    pub sets: Vec<u8>,
    pub tallies: Vec<Tally>,
    pub labels: Vec<Label>,
}

impl SlotPool {
    pub fn len(&self) -> usize {
        self.pieces.len()
    }
}

/// The inclusive range each column must fall in.
#[derive(Clone, Debug)]
pub struct Limits {
    pub min: Columns,
    pub max: Columns,
}

impl Limits {
    fn new(request: &SavedRequest) -> Limits {
        let mut limits = Limits {
            min: [i32::MIN; Column::ALL.len()],
            max: [i32::MAX; Column::ALL.len()],
        };
        let mut set = |column: Column, min: i32, max: i32| {
            limits.min[column.index()] = min;
            limits.max[column.index()] = max;
        };
        set(Column::Atk, request.atk_min, request.atk_max);
        set(Column::Hp, request.hp_min, request.hp_max);
        set(Column::Def, request.def_min, request.def_max);
        set(Column::Spd, request.spd_min, request.spd_max);
        set(Column::Cr, request.cr_min, request.cr_max);
        set(Column::Cd, request.cd_min, request.cd_max);
        set(Column::Eff, request.eff_min, request.eff_max);
        set(Column::Res, request.res_min, request.res_max);
        set(Column::Cp, request.cp_min, request.cp_max);
        set(Column::Hpps, request.hpps_min, request.hpps_max);
        set(Column::Ehp, request.ehp_min, request.ehp_max);
        set(Column::Ehpps, request.ehpps_min, request.ehpps_max);
        set(Column::Dmg, request.dmg_min, request.dmg_max);
        set(Column::Dmgps, request.dmgps_min, request.dmgps_max);
        set(Column::Mcdmg, request.mcdmg_min, request.mcdmg_max);
        set(Column::Mcdmgps, request.mcdmgps_min, request.mcdmgps_max);
        set(Column::Dmgh, request.dmgh_min, request.dmgh_max);
        set(Column::Dmgd, request.dmgd_min, request.dmgd_max);
        set(Column::S1, request.s1_min, request.s1_max);
        set(Column::S2, request.s2_min, request.s2_max);
        set(Column::S3, request.s3_min, request.s3_max);
        set(Column::Score, request.score_min, request.score_max);
        // These two can be negative, and a minimum of 0 is what a request sends for "no minimum": taken as
        // one, it would throw out every build below 0. (The engine this replaces did.)
        let open = |min: i32| if min == 0 { i32::MIN } else { min };
        set(Column::Bs, open(request.bs_min), request.bs_max);
        set(Column::Priority, open(request.priority_min), request.priority_max);
        set(Column::Upgrades, request.upgrades_min, request.upgrades_max);
        set(Column::Conversions, request.conversions_min, request.conversions_max);
        set(Column::Eq, request.equipped_min, request.equipped_max);
        // `dac` has no limit: it stays at "anything"
        limits
    }

    #[inline]
    fn holds(&self, column: Column, value: i32) -> bool {
        self.min[column.index()] <= value && value <= self.max[column.index()]
    }

    /// Whether every column is within its range.
    #[inline]
    pub fn allow(&self, columns: &Columns) -> bool {
        let mut inside = true;
        for column in 0..columns.len() {
            inside &= self.min[column] <= columns[column] && columns[column] <= self.max[column];
        }
        inside
    }

    /// The four summed columns alone.
    #[inline]
    pub fn allow_tally(&self, tally: &Tally) -> bool {
        self.holds(Column::Upgrades, tally.upgrades)
            && self.holds(Column::Conversions, tally.conversions)
            && self.holds(Column::Eq, tally.eq)
            && self.holds(Column::Priority, tally.priority)
    }

    /// The eight stats alone, cut to whole numbers as a row shows them.
    #[inline]
    pub fn allow_stats(&self, core: &CoreStats) -> bool {
        self.holds(Column::Atk, core.atk as i32)
            && self.holds(Column::Hp, core.hp as i32)
            && self.holds(Column::Def, core.def as i32)
            && self.holds(Column::Cr, core.crit_chance as i32)
            && self.holds(Column::Cd, core.cd)
            && self.holds(Column::Eff, core.eff)
            && self.holds(Column::Res, core.res)
            && self.holds(Column::Spd, core.spd)
    }

    /// Given stats that no build in some group can exceed: whether every build of the group falls short of a
    /// minimum. (A stat that is not a number proves nothing.)
    #[inline]
    fn ceiling_too_low(&self, most: &CoreStats) -> bool {
        let under = |column: Column, value: f32| !value.is_nan() && (value as i32) < self.min[column.index()];
        under(Column::Atk, most.atk)
            || under(Column::Hp, most.hp)
            || under(Column::Def, most.def)
            || under(Column::Cr, most.crit_chance)
            || most.cd < self.min[Column::Cd.index()]
            || most.eff < self.min[Column::Eff.index()]
            || most.res < self.min[Column::Res.index()]
            || most.spd < self.min[Column::Spd.index()]
    }

    /// Given stats that every build in some group reaches: whether every build of the group is over a
    /// maximum.
    #[inline]
    fn floor_too_high(&self, least: &CoreStats) -> bool {
        let over = |column: Column, value: f32| !value.is_nan() && (value as i32) > self.max[column.index()];
        over(Column::Atk, least.atk)
            || over(Column::Hp, least.hp)
            || over(Column::Def, least.def)
            || over(Column::Cr, least.crit_chance)
            || least.cd > self.max[Column::Cd.index()]
            || least.eff > self.max[Column::Eff.index()]
            || least.res > self.max[Column::Res.index()]
            || least.spd > self.max[Column::Spd.index()]
    }
}

const STAT_COLUMNS: [Column; 8] = [
    Column::Atk,
    Column::Hp,
    Column::Def,
    Column::Cr,
    Column::Cd,
    Column::Eff,
    Column::Res,
    Column::Spd,
];

/// Lays a build's numbers out as columns.
#[inline]
pub fn columns_of(stats: &BuildStats, tally: &Tally) -> Columns {
    let mut columns = [0; Column::ALL.len()];
    columns[Column::Atk.index()] = stats.atk;
    columns[Column::Hp.index()] = stats.hp;
    columns[Column::Def.index()] = stats.def;
    columns[Column::Spd.index()] = stats.spd;
    columns[Column::Cr.index()] = stats.cr;
    columns[Column::Cd.index()] = stats.cd;
    columns[Column::Eff.index()] = stats.eff;
    columns[Column::Res.index()] = stats.res;
    // `dac` stays 0: a row never has any
    columns[Column::Cp.index()] = stats.cp;
    columns[Column::Hpps.index()] = stats.hpps;
    columns[Column::Ehp.index()] = stats.ehp;
    columns[Column::Ehpps.index()] = stats.ehpps;
    columns[Column::Dmg.index()] = stats.dmg;
    columns[Column::Dmgps.index()] = stats.dmgps;
    columns[Column::Mcdmg.index()] = stats.mcdmg;
    columns[Column::Mcdmgps.index()] = stats.mcdmgps;
    columns[Column::Dmgh.index()] = stats.dmgh;
    columns[Column::Dmgd.index()] = stats.dmgd;
    columns[Column::S1.index()] = stats.s1;
    columns[Column::S2.index()] = stats.s2;
    columns[Column::S3.index()] = stats.s3;
    columns[Column::Upgrades.index()] = tally.upgrades;
    columns[Column::Conversions.index()] = tally.conversions;
    columns[Column::Eq.index()] = tally.eq;
    columns[Column::Score.index()] = stats.score;
    columns[Column::Bs.index()] = stats.bs;
    columns[Column::Priority.index()] = tally.priority;
    columns
}

/// "Keep the best N": which column ranks the builds, which way, and how many to keep.
#[derive(Clone, Copy, Debug)]
pub struct BestOf {
    pub column: Column,
    pub smaller_is_better: bool,
    pub capacity: usize,
}

/// What lets the search drop a whole group of candidates at once: the most and the least any item of each
/// slot contributes.
#[derive(Clone, Debug)]
pub struct Bounds {
    most: [PieceStats; 6],
    least: [PieceStats; 6],
    /// Some stat minimum is above 0, so a ceiling can rule builds out.
    check_ceiling: bool,
    /// Some stat maximum is set, so a floor can rule builds out.
    check_floor: bool,
}

/// A prepared search.
#[derive(Clone, Debug)]
pub struct Plan {
    pub hero: HeroConstants,
    /// The pools in search order, by slot number.
    pub slots: [SlotPool; 6],
    pub limits: Limits,
    pub rule: SetRule,
    pub best: Option<BestOf>,
    /// The result cap in effect when the search started.
    pub cap: usize,
    /// Present for a "craft missing piece" search.
    pub craft: Option<CraftPlan>,
    /// `span[slot]`: how many candidates share one choice for the slots up to and including `slot`.
    pub span: [u64; 6],
    /// How many candidates a normal search has: the product of the six pool sizes.
    pub total: u64,
    bounds: Option<Bounds>,
}

impl Plan {
    /// Reads a search request. `request` is the same body already read as the fields kept with the hero;
    /// `hero` is the request's hero and `base` their base stats.
    pub fn new(
        body: &Value,
        request: &SavedRequest,
        hero: &Hero,
        base: &BaseStats,
        settings: &Settings,
    ) -> Result<Plan, String> {
        let use_reforged = required::<bool>(body, "inputPredictReforges")?;
        let items = required::<Vec<Item>>(body, "items")?;
        let pve_cap = field::<bool>(body, "inputUsePvECritDamageCap")?;
        let crafting = field::<bool>(body, "inputCraftPiece")?;

        let listed = |list: &Option<Vec<Option<GearSet>>>| list.clone().unwrap_or_default();
        let (one, two, three) = (
            listed(&request.input_sets_one),
            listed(&request.input_sets_two),
            listed(&request.input_sets_three),
        );
        let rule = SetRule::new(request.set_format, &one, &two, &three)?;

        let skills = match &request.damage_multipliers {
            Some(multipliers) => calc::skill_terms_from_multipliers(multipliers)?,
            None => calc::skill_terms_from_skills(hero.skills.as_ref(), hero.skill_choices.as_ref())?.terms,
        };
        let crit_damage_cap = if pve_cap {
            calc::CRIT_DAMAGE_CAP_PVE
        } else {
            calc::CRIT_DAMAGE_CAP
        };
        let constants = HeroConstants::new(base, hero, skills, settings, crit_damage_cap);

        let slots = pools(&items, &one, hero, base, use_reforged)?;
        let mut span = [1u64; 6];
        for slot in (0..5).rev() {
            span[slot] = span[slot + 1]
                .checked_mul(slots[slot + 1].len() as u64)
                .ok_or("There are too many combinations to count")?;
        }
        let total = span[0]
            .checked_mul(slots[0].len() as u64)
            .filter(|total| *total <= i64::MAX as u64);
        let total = total.ok_or("There are too many combinations to count")?;

        let limits = Limits::new(request);
        let cap = settings.max_results.max(1) as usize;
        let best = match (request.input_best_n, request.input_best_n_column) {
            (Some(count), Some(column)) if count > 0 && !crafting => Some(BestOf {
                column,
                smaller_is_better: request.input_best_n_order == Some(SortOrder::Ascending),
                capacity: (count as usize).min(cap),
            }),
            _ => None,
        };
        let craft = if crafting {
            Some(CraftPlan::new(
                request, hero, &constants, &slots, &limits, &one, &two, &three,
            )?)
        } else {
            None
        };
        let bounds = Bounds::new(&constants, &slots, &limits);
        Ok(Plan {
            hero: constants,
            slots,
            limits,
            rule,
            best,
            cap,
            craft,
            span,
            total,
            bounds,
        })
    }

    /// The pool positions of a normal search's candidate, by slot.
    pub fn positions(&self, candidate: u64) -> [u32; 6] {
        let mut positions = [0u32; 6];
        let mut rest = candidate;
        for slot in 0..6 {
            positions[slot] = (rest / self.span[slot]) as u32;
            rest %= self.span[slot];
        }
        positions
    }

    /// Whether the candidates sharing these first `placed` pieces might include one that passes. `pieces` and
    /// `sets` describe the pieces chosen so far; the rest of `pieces` is ignored. A "no" is certain; a "yes"
    /// is only "cannot tell".
    ///
    /// This asks the ordinary stat calculation about two made-up builds: one with the best of every slot
    /// still open and every set bonus still within reach, one with the worst and none. Every step of that
    /// calculation only grows when one of its inputs grows (rounding included), so no real build of the group
    /// can come out above the first or below the second.
    #[inline]
    pub fn promising(&self, pieces: &[PieceStats; 6], sets: &SetCounts, placed: usize) -> bool {
        let Some(bounds) = &self.bounds else {
            return true;
        };
        let open = (6 - placed) as i32;
        if bounds.check_ceiling {
            let mut trial = *pieces;
            trial[placed..].copy_from_slice(&bounds.most[placed..]);
            let mut reach = *sets;
            for count in reach.iter_mut() {
                *count = (*count + open).min(6);
            }
            // Torrent takes health away, so the most health comes with the fewest Torrent pieces
            reach[GearSet::Torrent.index()] = sets[GearSet::Torrent.index()];
            if self
                .limits
                .ceiling_too_low(&calc::core_stats(&self.hero, &trial, &reach))
            {
                return false;
            }
        }
        if bounds.check_floor {
            let mut trial = *pieces;
            trial[placed..].copy_from_slice(&bounds.least[placed..]);
            let mut reach = *sets;
            reach[GearSet::Torrent.index()] = (sets[GearSet::Torrent.index()] + open).min(6);
            if self
                .limits
                .floor_too_high(&calc::core_stats(&self.hero, &trial, &reach))
            {
                return false;
            }
        }
        true
    }
}

impl Bounds {
    /// `None` when grouping cannot be trusted or cannot help.
    fn new(hero: &HeroConstants, slots: &[SlotPool; 6], limits: &Limits) -> Option<Bounds> {
        // The reasoning in `Plan::promising` needs set bonuses that add and multipliers that do not flip the
        // order; with odd game data (a negative base stat or multiplier, a number too big to hold) it
        // would not hold, and the search simply looks at every candidate.
        let base = &hero.base;
        let steady = [base.atk, base.hp, base.def, base.spd].iter().all(|stat| *stat >= 0)
            && [hero.mul_atk, hero.mul_hp, hero.mul_def]
                .iter()
                .all(|factor| factor.is_finite() && *factor >= 0.0)
            && [
                hero.start_atk,
                hero.start_hp,
                hero.start_def,
                hero.bonus_cr,
                hero.aei_cr,
                hero.bonus_cd,
                hero.aei_cd,
                hero.bonus_eff,
                hero.aei_eff,
                hero.bonus_res,
                hero.aei_res,
                hero.bonus_speed,
                hero.aei_speed,
            ]
            .iter()
            .all(|number| number.is_finite());
        if !steady || slots.iter().any(|pool| pool.len() == 0) {
            return None;
        }
        let check_ceiling = STAT_COLUMNS.iter().any(|column| limits.min[column.index()] > 0);
        let check_floor = STAT_COLUMNS.iter().any(|column| limits.max[column.index()] < i32::MAX);
        if !check_ceiling && !check_floor {
            return None;
        }
        let extreme = |pool: &SlotPool, pick: fn(f32, f32) -> f32| {
            let mut edge = pool.pieces[0];
            for piece in &pool.pieces[1..] {
                edge.atk = pick(edge.atk, piece.atk);
                edge.hp = pick(edge.hp, piece.hp);
                edge.def = pick(edge.def, piece.def);
                edge.cr = pick(edge.cr, piece.cr);
                edge.cd = pick(edge.cd, piece.cd);
                edge.eff = pick(edge.eff, piece.eff);
                edge.res = pick(edge.res, piece.res);
                edge.spd = pick(edge.spd, piece.spd);
            }
            edge
        };
        let most: [PieceStats; 6] = std::array::from_fn(|slot| extreme(&slots[slot], f32::max));
        let least: [PieceStats; 6] = std::array::from_fn(|slot| extreme(&slots[slot], f32::min));
        Some(Bounds {
            most,
            least,
            check_ceiling,
            check_floor,
        })
    }
}

/// Puts the request's items in search order and works out each one's contribution.
fn pools(
    items: &[Item],
    front_sets: &[Option<GearSet>],
    hero: &Hero,
    base: &BaseStats,
    use_reforged: bool,
) -> Result<[SlotPool; 6], String> {
    // Quirk: an item without a set fails the search even if it has no slot and would be left out anyway
    let mut ordered: Vec<(GearSet, &Item)> = Vec::with_capacity(items.len());
    for item in items {
        let set = item
            .set
            .ok_or_else(|| format!("The item {} has no set", name_of(item)))?;
        ordered.push((set, item));
    }
    // By set number, items of one set staying in the order they were sent; then the sets asked for first
    // move to the front, again without reordering either group
    ordered.sort_by_key(|(set, _)| set.index());
    let mut in_front = [false; SET_COUNT];
    for set in front_sets.iter().flatten() {
        in_front[set.index()] = true;
    }
    ordered.sort_by_key(|(set, _)| !in_front[set.index()]);

    let mut slots: [SlotPool; 6] = Default::default();
    for (set, item) in ordered {
        let Some(slot) = item.gear else { continue };
        let Some(mod_id) = &item.mod_id else {
            return Err(format!("The item {} has no modId", name_of(item)));
        };
        let augmented = item
            .augmented
            .as_ref()
            .ok_or_else(|| format!("The item {} has no augmentedStats", name_of(item)))?;
        let scores = calc::gear_scores(augmented, item.reforged.as_ref());
        let piece = if use_reforged {
            let reforged = item
                .reforged
                .as_ref()
                .ok_or_else(|| format!("The item {} has no reforgedStats", name_of(item)))?;
            PieceStats::new(reforged, scores.reforged, base)
        } else {
            PieceStats::new(augmented, scores.plain, base)
        };
        let piece = piece.map_err(|error| format!("The item {}: {error}", name_of(item)))?;
        let worn_by_another = item.worn_by_id.as_ref().is_some_and(|wearer| {
            wearer.chars().any(|letter| !letter.is_whitespace()) && Some(wearer) != hero.id.as_ref()
        });
        let pool = &mut slots[slot.index()];
        pool.pieces.push(piece);
        pool.sets.push(set.index() as u8);
        pool.tallies.push(Tally {
            upgrades: item.upgradeable,
            conversions: item.convertable,
            eq: if worn_by_another { 1 } else { item.already_equipped },
            priority: item.priority,
        });
        pool.labels.push(Label {
            id: item.id.clone(),
            mod_id: Some(mod_id.clone()),
            modification: item.modification.clone(),
        });
    }
    if slots.iter().any(|pool| pool.len() > u32::MAX as usize) {
        return Err("There are too many items in one slot".to_string());
    }
    Ok(slots)
}

fn name_of(item: &Item) -> String {
    match &item.id {
        Some(id) => format!("\"{id}\""),
        None => "(no id)".to_string(),
    }
}

/// The slot with this number.
pub fn slot_at(number: usize) -> Slot {
    Slot::ALL[number]
}
