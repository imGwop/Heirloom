//! Working out a hero's stats and ratings from six pieces of gear. Shared by the roster and the search.
//!
//! # For the search
//!
//! Everything a candidate build needs is prepared once, outside the loop; the loop itself only calls
//! [`evaluate`] (or [`core_stats`] then [`ratings`]), which take plain `Copy` data by reference, allocate
//! nothing and touch no JSON.
//!
//! Once per search:
//!
//! ```ignore
//! // The hero's base stats, with the game data's overrides applied (fails if the entry lacks the record).
//! let base: BaseStats = BaseStats::resolve(entry /* &model::BaseEntry */, hero.stars)?;
//! // The per-skill numbers: from the request's damageMultipliers, else from the hero's skills.
//! let skills: [Option<SkillTerms>; 3] = match &request_multipliers {
//!     Some(multipliers) => skill_terms_from_multipliers(multipliers)?,
//!     None => skill_terms_from_skills(hero.skills.as_ref(), hero.skill_choices.as_ref())?.terms,
//! };
//! // Everything about the hero that does not change between candidates.
//! let constants: HeroConstants =
//!     HeroConstants::new(&base, &hero /* &model::Hero */, skills, &settings, CRIT_DAMAGE_CAP /* or _PVE */);
//! ```
//!
//! Once per item of the pool:
//!
//! ```ignore
//! let scores: GearScores = gear_scores(&item.augmented /* &StatsBlock */, item.reforged.as_ref());
//! let piece: PieceStats = PieceStats::new(block /* reforged or augmented */, scores.reforged /* or .plain */, &base)?;
//! ```
//!
//! Once per candidate, with the six pieces in slot order and `sets[n]` = how many of them belong to set
//! number `n`:
//!
//! ```ignore
//! pub type SetCounts = [i32; 24];
//! pub fn evaluate(hero: &HeroConstants, pieces: &[PieceStats; 6], sets: &SetCounts) -> BuildStats;
//! // or, to drop a candidate on its stats before paying for the ratings:
//! pub fn core_stats(hero: &HeroConstants, pieces: &[PieceStats; 6], sets: &SetCounts) -> CoreStats;
//! pub fn ratings(hero: &HeroConstants, core: &CoreStats, pieces: &[PieceStats; 6], sets: &SetCounts) -> BuildStats;
//! ```
//!
//! [`BuildStats`] holds every computed column as `i32`. The four columns that are plain sums over the items
//! (`upgrades`, `conversions`, `priority`, `eq`) are not computed here, and `dac` is always 0.
//!
//! # Arithmetic
//!
//! Results must agree with the engine this one replaces to the last digit, so every formula below is written
//! in the exact order and float width the specification gives: 32-bit floats throughout, sums added strictly
//! left to right, 64 bits only where marked (gear scores, and the last step of `cp`). Do not "simplify" an
//! expression here: `a * (b * c)` and `(a * b) * c` round differently. Float-to-integer conversion is `as
//! i32`, which drops the fraction, saturates, and turns NaN into 0, as required.

use crate::model::{
    BaseEntry, BonusBlock, DamageMultipliers, Hero, HeroSkills, SkillChoices, SkillOption, Stat, StatsBlock, SET_COUNT,
};
use crate::settings::Settings;

/// How many of a build's six pieces belong to each set, indexed by set number.
pub type SetCounts = [i32; SET_COUNT];

/// The most crit damage that counts toward the damage ratings.
pub const CRIT_DAMAGE_CAP: i32 = 350;
/// The same, when the search is asked for the PvE cap.
pub const CRIT_DAMAGE_CAP_PVE: i32 = 400;

/// Rounds to the nearest whole number, halves going up.
pub fn round_half_up(score: f64) -> i32 {
    (score + 0.5).floor() as i32
}

/// The five gear scores of a piece.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct GearScores {
    /// From the stats as they are (`wss`).
    pub plain: i32,
    /// From the reforged stats (`reforgedWss`), like the three after it.
    pub reforged: i32,
    pub damage: i32,
    pub support: i32,
    pub combat: i32,
}

const ATTACK_WORTH: f64 = 0.08871794871794872;
const DEFENSE_WORTH: f64 = 0.16096774193548388;
const HEALTH_WORTH: f64 = 0.017758620689655173;
const CRIT_DAMAGE_WORTH: f64 = 1.1428571428571428;
const CRIT_CHANCE_WORTH: f64 = 1.6;
const SPEED_WORTH: f64 = 2.0;

// Combat power weights (see `ratings`). The stat part matches the game to the point on every reading taken of
// a hero with no skill enhancements.
const CP_ATTACK: f64 = 1.6;
const CP_OFFENCE_SPEED: f64 = 0.024;
const CP_DEFENSE: f64 = 9.3;
const CP_BULK: f64 = 10.0 / 9.0;
const CP_BULK_SPEED: f64 = 0.004;
const CP_UTILITY: f64 = 1.0 / 500.0;
/// What each skill enhancement adds to combat power, as a share of the whole. In the game it depends on the
/// hero and the skill, from about 0.9% to 1.9% a level; this is the average over the heroes measured.
const CP_PER_ENHANCEMENT: f64 = 0.0131;

fn full_score(block: &StatsBlock) -> f64 {
    let percents = block.attack_percent
        + block.defense_percent
        + block.health_percent
        + block.effect_resistance
        + block.effectiveness;
    percents as f64
        + block.speed as f64 * SPEED_WORTH
        + block.crit_damage as f64 * CRIT_DAMAGE_WORTH
        + block.crit_chance as f64 * CRIT_CHANCE_WORTH
        + block.attack as f64 * ATTACK_WORTH
        + block.defense as f64 * DEFENSE_WORTH
        + block.health as f64 * HEALTH_WORTH
}

fn damage_score(block: &StatsBlock) -> f64 {
    block.attack_percent as f64
        + block.speed as f64 * SPEED_WORTH
        + block.crit_damage as f64 * CRIT_DAMAGE_WORTH
        + block.crit_chance as f64 * CRIT_CHANCE_WORTH
        + block.attack as f64 * ATTACK_WORTH
}

fn support_score(block: &StatsBlock) -> f64 {
    let percents = block.defense_percent + block.health_percent + block.effect_resistance;
    percents as f64
        + block.speed as f64 * SPEED_WORTH
        + block.defense as f64 * DEFENSE_WORTH
        + block.health as f64 * HEALTH_WORTH
}

fn combat_score(block: &StatsBlock) -> f64 {
    let percents = block.attack_percent + block.defense_percent + block.health_percent;
    percents as f64
        + block.speed as f64 * SPEED_WORTH
        + block.crit_damage as f64 * CRIT_DAMAGE_WORTH
        + block.crit_chance as f64 * CRIT_CHANCE_WORTH
        + block.attack as f64 * ATTACK_WORTH
        + block.defense as f64 * DEFENSE_WORTH
        + block.health as f64 * HEALTH_WORTH
}

/// Scores a piece from its substats (64-bit arithmetic; the main stat does not count). A piece with no
/// reforged stats is scored from its current ones throughout.
pub fn gear_scores(augmented: &StatsBlock, reforged: Option<&StatsBlock>) -> GearScores {
    let reforged = reforged.unwrap_or(augmented);
    GearScores {
        plain: round_half_up(full_score(augmented)),
        reforged: round_half_up(full_score(reforged)),
        damage: round_half_up(damage_score(reforged)),
        support: round_half_up(support_score(reforged)),
        combat: round_half_up(combat_score(reforged)),
    }
}

/// A hero's base stats as the calculations use them: the right star level's record with the game data's
/// overrides applied.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BaseStats {
    pub atk: i32,
    pub hp: i32,
    pub def: i32,
    pub cr: i32,
    pub cd: i32,
    pub eff: i32,
    pub res: i32,
    pub dac: i32,
    pub spd: i32,
    pub bonus: Option<BonusBlock>,
}

impl BaseStats {
    /// Picks the five-star record when `stars` is exactly 5 and the six-star record otherwise, then applies
    /// the record's overrides.
    pub fn resolve(entry: &BaseEntry, stars: i32) -> Result<BaseStats, String> {
        let record = if stars == 5 { &entry.five_star } else { &entry.six_star };
        let record = record
            .as_ref()
            .ok_or("The hero's game data has no base stats for that star level")?;
        let mut base = BaseStats {
            atk: record.atk,
            hp: record.hp,
            def: record.def,
            cr: record.cr,
            cd: record.cd,
            eff: record.eff,
            res: record.res,
            dac: record.dac,
            spd: record.spd,
            bonus: record.bonus,
        };
        if let Some(bonus) = &record.bonus {
            if bonus.attack_override != 0 {
                base.atk = bonus.attack_override;
            }
            if bonus.defense_override != 0 {
                base.def = bonus.defense_override;
            }
            if bonus.health_override != 0 {
                base.hp = bonus.health_override;
            }
            base.cr = base.cr.wrapping_add(bonus.extra_crit_chance);
            base.cd = base.cd.wrapping_add(bonus.extra_crit_damage);
            base.spd = base.spd.wrapping_add(bonus.extra_speed);
            base.eff = base.eff.wrapping_add(bonus.extra_effectiveness);
            base.res = base.res.wrapping_add(bonus.extra_effect_resistance);
        }
        Ok(base)
    }
}

/// What one piece adds to a particular hero, percent stats already turned into points.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PieceStats {
    pub atk: f32,
    pub hp: f32,
    pub def: f32,
    pub cr: f32,
    pub cd: f32,
    pub eff: f32,
    pub res: f32,
    pub spd: f32,
    /// The piece's gear score.
    pub score: f32,
}

impl PieceStats {
    /// Builds the contribution from one of a piece's stat blocks and the matching gear score (`reforgedWss`
    /// with the reforged block, `wss` with the current one). Fails when the block names no main stat.
    pub fn new(block: &StatsBlock, gear_score: i32, base: &BaseStats) -> Result<PieceStats, String> {
        let (base_atk, base_hp, base_def) = (base.atk as f32, base.hp as f32, base.def as f32);
        let mut piece = PieceStats {
            atk: block.attack as f32 + ((block.attack_percent as f32 / 100.0) * base_atk),
            hp: block.health as f32 + ((block.health_percent as f32 / 100.0) * base_hp),
            def: block.defense as f32 + ((block.defense_percent as f32 / 100.0) * base_def),
            cr: block.crit_chance as f32,
            cd: block.crit_damage as f32,
            eff: block.effectiveness as f32,
            res: block.effect_resistance as f32,
            spd: block.speed as f32,
            score: 0.0,
        };
        let main = block.main_value as f32;
        match block
            .main_stat
            .ok_or("A piece's stats do not say what its main stat is")?
        {
            Stat::AttackPercent => piece.atk += (main / 100.0) * base_atk,
            Stat::HealthPercent => piece.hp += (main / 100.0) * base_hp,
            Stat::DefensePercent => piece.def += (main / 100.0) * base_def,
            Stat::Attack => piece.atk += main,
            Stat::Health => piece.hp += main,
            Stat::Defense => piece.def += main,
            Stat::CritChance => piece.cr += main,
            Stat::CritDamage => piece.cd += main,
            Stat::Effectiveness => piece.eff += main,
            Stat::EffectResistance => piece.res += main,
            Stat::Speed => piece.spd += main,
            // Quirk: a dual attack main stat lands in the gear score
            Stat::DualAttack => piece.score += main,
        }
        piece.score += gear_score as f32;
        Ok(piece)
    }
}

/// The numbers that rate one skill.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SkillTerms {
    pub targets: i32,
    pub penetration: f32,
    pub rate: f32,
    pub pow: f32,
    pub self_hp_scaling: f32,
    pub self_atk_scaling: f32,
    pub self_def_scaling: f32,
    pub self_spd_scaling: f32,
    pub increased_value: f32,
    pub cdmg_increase: f32,
    pub crit: f32,
    pub hit_multi: f32,
    pub support: f32,
    pub extra_self_hp_scaling: f32,
    pub extra_self_atk_scaling: f32,
    pub extra_self_def_scaling: f32,
}

fn needed<T: Copy>(value: Option<T>, what: &str, skill: usize) -> Result<T, String> {
    value.ok_or_else(|| format!("Skill {} has no \"{what}\" number", skill + 1))
}

fn element<T: Copy>(list: &[Option<T>], what: &str, skill: usize) -> Result<T, String> {
    let slot = list
        .get(skill)
        .ok_or_else(|| format!("\"{what}\" has fewer than three numbers"))?;
    needed(*slot, what, skill)
}

/// Takes the three skills' numbers from a damage-multipliers object. A skill whose `targets` is null is not
/// rated (`None`); any other number missing for a rated skill is an error.
pub fn skill_terms_from_multipliers(multipliers: &DamageMultipliers) -> Result<[Option<SkillTerms>; 3], String> {
    let mut terms = [None; 3];
    for (skill, slot) in terms.iter_mut().enumerate() {
        let targets = multipliers
            .targets
            .get(skill)
            .ok_or("\"targets\" has fewer than three numbers")?;
        let Some(targets) = *targets else { continue };
        *slot = Some(SkillTerms {
            targets,
            penetration: element(&multipliers.penetration, "penetration", skill)?,
            rate: element(&multipliers.rate, "rate", skill)?,
            pow: element(&multipliers.pow, "pow", skill)?,
            self_hp_scaling: element(&multipliers.self_hp_scaling, "selfHpScaling", skill)?,
            self_atk_scaling: element(&multipliers.self_atk_scaling, "selfAtkScaling", skill)?,
            self_def_scaling: element(&multipliers.self_def_scaling, "selfDefScaling", skill)?,
            self_spd_scaling: element(&multipliers.self_spd_scaling, "selfSpdScaling", skill)?,
            increased_value: element(&multipliers.increased_value, "increasedValue", skill)?,
            cdmg_increase: element(&multipliers.cdmg_increase, "cdmgIncrease", skill)?,
            crit: element(&multipliers.crit, "crit", skill)?,
            hit_multi: element(&multipliers.hit_multi, "hitMulti", skill)?,
            support: element(&multipliers.support, "support", skill)?,
            extra_self_hp_scaling: element(&multipliers.extra_self_hp_scaling, "extraSelfHpScaling", skill)?,
            extra_self_atk_scaling: element(&multipliers.extra_self_atk_scaling, "extraSelfAtkScaling", skill)?,
            extra_self_def_scaling: element(&multipliers.extra_self_def_scaling, "extraSelfDefScaling", skill)?,
        });
    }
    Ok(terms)
}

/// The outcome of [`skill_terms_from_skills`].
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SkillsOutcome {
    pub terms: [Option<SkillTerms>; 3],
    /// The hero had no skills, or a first skill without a name, so nothing is rated.
    pub unusable: bool,
}

/// Takes the three skills' numbers from a hero's skill variants: for each skill the variant named by the
/// chosen effect, or the first one. Whether a hit crits, heals and so on is read from text: the variant's
/// name when no choices are stored, otherwise the chosen effect's own text.
pub fn skill_terms_from_skills(
    skills: Option<&HeroSkills>,
    choices: Option<&SkillChoices>,
) -> Result<SkillsOutcome, String> {
    let unusable = SkillsOutcome {
        terms: [None; 3],
        unusable: true,
    };
    let Some(skills) = skills else {
        return Ok(unusable);
    };
    let first = skills
        .s1
        .as_deref()
        .and_then(|options| options.first())
        .ok_or("The hero's first skill has no variants")?;
    let first = first
        .as_ref()
        .ok_or("The first variant of the hero's first skill is empty")?;
    if first.name.is_none() {
        return Ok(unusable);
    }

    let lists = [&skills.s1, &skills.s2, &skills.s3];
    let mut terms = [None; 3];
    for (skill, slot) in terms.iter_mut().enumerate() {
        let options = lists[skill].as_deref().unwrap_or(&[]);
        let first = options
            .first()
            .ok_or_else(|| format!("Skill {} has no variants", skill + 1))?;
        // A skill with nothing chosen for it is rated on its first variant, whether or not the others have a
        // choice. (The engine this replaces refused a hero with choices for some skills only.)
        let choice = choices.and_then(|choices| [&choices.s1, &choices.s2, &choices.s3][skill].as_ref());
        let (picked, label): (&Option<SkillOption>, Option<&str>) = match choice {
            None => (first, first.as_ref().and_then(|option| option.name.as_deref())),
            Some(choice) => {
                let wanted = choice.effect.as_deref();
                let named = options.iter().find(|option| {
                    wanted.is_some() && option.as_ref().is_some_and(|option| option.name.as_deref() == wanted)
                });
                // Quirk: the text that decides crit, hit type and support is the chosen effect, even when no
                // variant carries that name and the first variant is rated instead
                (named.unwrap_or(first), wanted)
            }
        };
        let picked = picked
            .as_ref()
            .ok_or_else(|| format!("A variant of skill {} is empty", skill + 1))?;
        let Some(targets) = picked.targets else {
            continue;
        };
        let label = label.unwrap_or("");
        let crit = label.contains("crit");
        *slot = Some(SkillTerms {
            targets,
            penetration: needed(picked.penetration, "penetration", skill)?,
            rate: needed(picked.rate, "rate", skill)?,
            pow: needed(picked.pow, "pow", skill)?,
            self_hp_scaling: needed(picked.self_hp_scaling, "selfHpScaling", skill)?,
            self_atk_scaling: needed(picked.self_atk_scaling, "selfAtkScaling", skill)?,
            self_def_scaling: needed(picked.self_def_scaling, "selfDefScaling", skill)?,
            self_spd_scaling: needed(picked.self_spd_scaling, "selfSpdScaling", skill)?,
            increased_value: needed(picked.increased_value, "increasedValue", skill)?,
            cdmg_increase: needed(picked.cdmg_increase, "cdmgIncrease", skill)?,
            crit: if crit { 1.0 } else { 0.0 },
            hit_multi: if crit {
                0.0
            } else if label.contains("crushing") {
                1.3
            } else if label.contains("normal") {
                1.0
            } else if label.contains("miss") {
                0.75
            } else {
                0.0
            },
            support: if label.contains("heal") || label.contains("barrier") {
                1.0
            } else {
                0.0
            },
            extra_self_hp_scaling: needed(picked.extra_self_hp_scaling, "extraSelfHpScaling", skill)?,
            extra_self_atk_scaling: needed(picked.extra_self_atk_scaling, "extraSelfAtkScaling", skill)?,
            extra_self_def_scaling: needed(picked.extra_self_def_scaling, "extraSelfDefScaling", skill)?,
        });
    }
    Ok(SkillsOutcome { terms, unusable: false })
}

/// Everything about a hero and the settings that stays the same from one set of six pieces to the next.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct HeroConstants {
    pub base: BaseStats,
    /// What a completed Attack set adds, and so on for the other sets that add stats.
    pub attack_set: f32,
    pub health_set: f32,
    pub defense_set: f32,
    pub speed_set: f32,
    pub revenge_set: f32,
    /// Shared by the Reversal and Weakening sets.
    pub reversal_set: f32,
    /// Attack before any gear: base plus the hero's own bonuses. Likewise health and defense.
    pub start_atk: f32,
    pub start_hp: f32,
    pub start_def: f32,
    /// What the summed attack is multiplied by at the end. Likewise health and defense.
    pub mul_atk: f32,
    pub mul_hp: f32,
    pub mul_def: f32,
    pub bonus_cr: f32,
    pub aei_cr: f32,
    pub bonus_cd: f32,
    pub aei_cd: f32,
    pub bonus_eff: f32,
    pub aei_eff: f32,
    pub bonus_res: f32,
    pub aei_res: f32,
    pub bonus_speed: f32,
    pub aei_speed: f32,
    /// The artifact's own stats, taken back out of the bonus-stat score.
    pub artifact_attack: f32,
    pub artifact_health: f32,
    pub artifact_defense: f32,
    /// What the Penetration set multiplies the damage ratings by, against the target defense.
    pub penetration_bonus: f32,
    pub target_defense: f32,
    pub rage_counts: bool,
    pub penetration_counts: bool,
    pub fervor_counts: bool,
    /// The most crit damage that counts in the damage ratings (`cp` always stops at 350).
    pub crit_damage_cap: i32,
    /// What the hero's skill enhancements multiply combat power by.
    pub skill_boost: f64,
    pub skills: [Option<SkillTerms>; 3],
}

impl HeroConstants {
    /// `hero` supplies the bonus, artifact+equipment+imprint, final-multiplier and artifact fields; nothing
    /// else of it is read.
    pub fn new(
        base: &BaseStats,
        hero: &Hero,
        skills: [Option<SkillTerms>; 3],
        settings: &Settings,
        crit_damage_cap: i32,
    ) -> HeroConstants {
        let (base_atk, base_hp, base_def, base_spd) =
            (base.atk as f32, base.hp as f32, base.def as f32, base.spd as f32);
        let start = |stat: f32, percent: f32, aei_percent: f32, flat: i32, aei_flat: f32| {
            ((stat + ((stat * (percent + aei_percent)) / 100.0)) + flat as f32) + aei_flat
        };
        let multiplier = |game_data: Option<i32>, typed: f32| match game_data {
            None => 1.0 + (typed / 100.0),
            Some(percent) => (1.0 + (percent as f32 / 100.0)) + (typed / 100.0),
        };
        let target_defense = settings.target_defense as f32;
        HeroConstants {
            base: *base,
            attack_set: 0.45 * base_atk,
            health_set: 0.2 * base_hp,
            defense_set: 0.2 * base_def,
            speed_set: 0.25 * base_spd,
            revenge_set: 0.12 * base_spd,
            reversal_set: 0.15 * base_spd,
            start_atk: start(
                base_atk,
                hero.bonus_atk_percent,
                hero.aei_atk_percent,
                hero.bonus_atk,
                hero.aei_atk,
            ),
            start_hp: start(
                base_hp,
                hero.bonus_hp_percent,
                hero.aei_hp_percent,
                hero.bonus_hp,
                hero.aei_hp,
            ),
            start_def: start(
                base_def,
                hero.bonus_def_percent,
                hero.aei_def_percent,
                hero.bonus_def,
                hero.aei_def,
            ),
            mul_atk: multiplier(
                base.bonus.map(|bonus| bonus.max_attack_percent),
                hero.final_atk_multiplier,
            ),
            mul_hp: multiplier(
                base.bonus.map(|bonus| bonus.max_health_percent),
                hero.final_hp_multiplier,
            ),
            mul_def: multiplier(
                base.bonus.map(|bonus| bonus.max_defense_percent),
                hero.final_def_multiplier,
            ),
            bonus_cr: hero.bonus_cr,
            aei_cr: hero.aei_cr,
            bonus_cd: hero.bonus_cd,
            aei_cd: hero.aei_cd,
            bonus_eff: hero.bonus_eff,
            aei_eff: hero.aei_eff,
            bonus_res: hero.bonus_res,
            aei_res: hero.aei_res,
            bonus_speed: hero.bonus_speed as f32,
            aei_speed: hero.aei_speed as f32,
            artifact_attack: hero.artifact_attack,
            artifact_health: hero.artifact_health,
            artifact_defense: hero.artifact_defense,
            penetration_bonus: ((target_defense / 300.0) + 1.0) / ((0.00283333 * target_defense) + 1.0),
            target_defense,
            rage_counts: settings.rage_set,
            penetration_counts: settings.penetration_set,
            fervor_counts: settings.fervor_set,
            crit_damage_cap,
            skill_boost: 1.0 + CP_PER_ENHANCEMENT * hero.skill_enhancements.max(0) as f64,
            skills,
        }
    }
}

/// The stats of six pieces on a hero, before any rating. Attack, health, defense and crit chance keep their
/// fractions: the ratings use them unrounded, and they are only cut to whole numbers for display.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CoreStats {
    pub atk: f32,
    pub hp: f32,
    pub def: f32,
    pub crit_chance: f32,
    pub cd: i32,
    pub eff: i32,
    pub res: i32,
    pub spd: i32,
    // What the sets added, kept for the bonus-stat score
    set_health: f32,
    set_warfare: f32,
    set_defense: f32,
    set_crit_chance: i32,
    set_crit_damage: i32,
    set_effectiveness: i32,
    set_effect_resistance: i32,
    set_speed: f32,
    set_revenge: f32,
    set_reversal: f32,
    set_weakening: f32,
}

/// Every computed column of a build.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct BuildStats {
    pub atk: i32,
    pub hp: i32,
    pub def: i32,
    pub cr: i32,
    pub cd: i32,
    pub eff: i32,
    pub res: i32,
    pub spd: i32,
    pub cp: i32,
    pub ehp: i32,
    pub hpps: i32,
    pub ehpps: i32,
    pub dmg: i32,
    pub dmgps: i32,
    pub mcdmg: i32,
    pub mcdmgps: i32,
    pub dmgh: i32,
    pub dmgd: i32,
    pub s1: i32,
    pub s2: i32,
    pub s3: i32,
    pub score: i32,
    pub bs: i32,
}

/// What a build's sets add to its stats, each term on its own.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SetBonuses {
    pub attack: f32,
    pub health: f32,
    pub warfare: f32,
    /// A loss: the Torrent set costs a tenth of base health per pair.
    pub torrent: f32,
    pub defense: f32,
    pub crit_chance: i32,
    pub crit_damage: i32,
    pub effectiveness: i32,
    pub effect_resistance: i32,
    pub speed: f32,
    pub revenge: f32,
    pub reversal: f32,
    pub weakening: f32,
}

/// Works out what the sets add for the given piece counts. Two-piece sets count once per pair, four-piece
/// sets once.
#[inline]
pub fn set_bonuses(hero: &HeroConstants, sets: &SetCounts) -> SetBonuses {
    let pairs = |set: usize| sets[set] / 2;
    SetBonuses {
        attack: if sets[2] > 3 { hero.attack_set } else { 0.0 },
        health: if sets[0] > 1 {
            pairs(0) as f32 * hero.health_set
        } else {
            0.0
        },
        warfare: if sets[20] > 3 { hero.health_set } else { 0.0 },
        torrent: if sets[17] > 1 {
            (pairs(17) as f32 * hero.health_set) / -2.0
        } else {
            0.0
        },
        defense: if sets[1] > 1 {
            pairs(1) as f32 * hero.defense_set
        } else {
            0.0
        },
        crit_chance: if sets[4] > 1 { pairs(4) * 12 } else { 0 },
        crit_damage: if sets[6] > 3 { 60 } else { 0 },
        effectiveness: if sets[5] > 1 { pairs(5) * 20 } else { 0 },
        effect_resistance: if sets[9] > 1 { pairs(9) * 20 } else { 0 },
        speed: if sets[3] > 3 { hero.speed_set } else { 0.0 },
        revenge: if sets[14] > 3 { hero.revenge_set } else { 0.0 },
        reversal: if sets[18] > 3 { hero.reversal_set } else { 0.0 },
        weakening: if sets[22] > 3 { hero.reversal_set } else { 0.0 },
    }
}

/// Adds up the stats of six pieces (in slot order) on a hero, set bonuses included.
#[inline]
pub fn core_stats(hero: &HeroConstants, pieces: &[PieceStats; 6], sets: &SetCounts) -> CoreStats {
    let [p0, p1, p2, p3, p4, p5] = pieces;
    let base = &hero.base;
    let SetBonuses {
        attack: set_attack,
        health: set_health,
        warfare: set_warfare,
        torrent: set_torrent,
        defense: set_defense,
        crit_chance: set_crit_chance,
        crit_damage: set_crit_damage,
        effectiveness: set_effectiveness,
        effect_resistance: set_effect_resistance,
        speed: set_speed,
        revenge: set_revenge,
        reversal: set_reversal,
        weakening: set_weakening,
    } = set_bonuses(hero, sets);

    let atk = (hero.start_atk + p0.atk + p1.atk + p2.atk + p3.atk + p4.atk + p5.atk + set_attack) * hero.mul_atk;
    let hp = (hero.start_hp + p0.hp + p1.hp + p2.hp + p3.hp + p4.hp + p5.hp + set_health + set_warfare + set_torrent)
        * hero.mul_hp;
    let def = (hero.start_def + p0.def + p1.def + p2.def + p3.def + p4.def + p5.def + set_defense) * hero.mul_def;
    let crit_chance = base.cr as f32
        + p0.cr
        + p1.cr
        + p2.cr
        + p3.cr
        + p4.cr
        + p5.cr
        + set_crit_chance as f32
        + hero.bonus_cr
        + hero.aei_cr;
    let cd = base.cd as f32
        + p0.cd
        + p1.cd
        + p2.cd
        + p3.cd
        + p4.cd
        + p5.cd
        + set_crit_damage as f32
        + hero.bonus_cd
        + hero.aei_cd;
    let eff = base.eff as f32
        + p0.eff
        + p1.eff
        + p2.eff
        + p3.eff
        + p4.eff
        + p5.eff
        + set_effectiveness as f32
        + hero.bonus_eff
        + hero.aei_eff;
    let res = base.res as f32
        + p0.res
        + p1.res
        + p2.res
        + p3.res
        + p4.res
        + p5.res
        + set_effect_resistance as f32
        + hero.bonus_res
        + hero.aei_res;
    let spd = base.spd as f32
        + p0.spd
        + p1.spd
        + p2.spd
        + p3.spd
        + p4.spd
        + p5.spd
        + set_speed
        + set_revenge
        + set_reversal
        + set_weakening
        + hero.bonus_speed
        + hero.aei_speed;

    CoreStats {
        atk,
        hp,
        def,
        crit_chance,
        cd: cd as i32,
        eff: eff as i32,
        res: res as i32,
        spd: spd as i32,
        set_health,
        set_warfare,
        set_defense,
        set_crit_chance,
        set_crit_damage,
        set_effectiveness,
        set_effect_resistance,
        set_speed,
        set_revenge,
        set_reversal,
        set_weakening,
    }
}

/// Rates one skill. `pen_set_on` is 1 with two or more Penetration pieces, if the settings say the set
/// counts; `percent_damage` is the build's
/// damage increase from Rage, Torrent and Fervor.
#[inline]
fn skill_rating(
    hero: &HeroConstants,
    skill: &Option<SkillTerms>,
    core: &CoreStats,
    crit_damage: f32,
    pen_set_on: f32,
    percent_damage: f32,
) -> i32 {
    let Some(m) = skill else { return 0 };
    let (atk, hp, def, spd) = (core.atk, core.hp, core.def, core.spd as f32);
    let defense = hero.target_defense;

    let single = if m.targets == 1 { 1.0f32 } else { 0.0 };
    // The Penetration set ignores 15% of defense for single-target skills
    let real_penetration = (1.0 - m.penetration) * (1.0 - ((pen_set_on * 0.15) * single));
    let scalings = ((m.self_hp_scaling * hp) + (m.self_atk_scaling * atk)) + (m.self_def_scaling * def);
    let hit_type = (m.crit * (crit_damage + m.cdmg_increase)) + m.hit_multi;
    let increased = 1.0 + m.increased_value;
    // Speed scales the whole hit. (The engine this replaces also added it to `scalings`, as a few hundredths
    // of a point of damage.)
    let speed_up = 1.0 + (m.self_spd_scaling * spd);
    let extra = ((((m.extra_self_hp_scaling * hp) + (m.extra_self_atk_scaling * atk))
        + (m.extra_self_def_scaling * def))
        * 1.871)
        / (((defense * 0.3) / 300.0) + 1.0);
    let offence =
        (((((((atk * m.rate) + scalings) * 1.871) * m.pow) * increased) * hit_type) * speed_up) * percent_damage;
    let support = (((m.self_hp_scaling * hp) * m.support) + ((m.self_atk_scaling * atk) * m.support))
        + ((m.self_def_scaling * def) * m.support);
    // The larger of 0 and the penetration left; a NaN stays a NaN
    let exposed = if real_penetration > 0.0 || real_penetration.is_nan() {
        real_penetration
    } else {
        0.0
    };
    let defence = 1.0 / (((defense * exposed) / 300.0) + 1.0);
    (((offence * defence) + support) + extra) as i32
}

/// Works out every rating from the stats [`core_stats`] returned for the same pieces and set counts.
#[inline]
pub fn ratings(hero: &HeroConstants, core: &CoreStats, pieces: &[PieceStats; 6], sets: &SetCounts) -> BuildStats {
    let [p0, p1, p2, p3, p4, p5] = pieces;
    let base = &hero.base;
    let CoreStats {
        atk,
        hp,
        def,
        crit_chance,
        cd,
        eff,
        res,
        spd,
        ..
    } = *core;
    let speed = spd as f32;

    let crit_rate = if crit_chance > 100.0 { 1.0 } else { crit_chance / 100.0 };
    let crit_damage_for_cp = cd.min(350) as f32 / 100.0;
    let crit_damage = cd.min(hero.crit_damage_cap) as f32 / 100.0;

    // Combat power. The game doesn't publish its formula; this one was worked out from readings of the game's
    // own number. A crit counts for the damage it adds over a normal hit, and speed lifts the attack part six
    // times as much as the health and defense part.
    let pace = (speed - 45.0) as f64;
    let offence = (atk as f64 * CP_ATTACK)
        * (1.0 + crit_rate as f64 * (crit_damage_for_cp as f64 - 1.0))
        * (1.0 + CP_OFFENCE_SPEED * pace);
    let bulk = (hp as f64 + def as f64 * CP_DEFENSE) * CP_BULK * (1.0 + CP_BULK_SPEED * pace);
    let utility = 1.0 + (res + eff) as f64 * CP_UTILITY;
    let cp = ((offence + bulk) * utility * hero.skill_boost) as i32;

    // (The engine this replaces counted the set in the skill ratings whatever the setting said.)
    let pen_set_on = if hero.penetration_counts && sets[13] > 1 {
        1.0f32
    } else {
        0.0
    };
    let rage = if hero.rage_counts && sets[11] > 3 { 0.3f32 } else { 0.0 };
    let pen_multiplier = if hero.penetration_counts && sets[13] > 1 {
        hero.penetration_bonus
    } else {
        1.0
    };
    let torrent = if sets[17] > 1 { (sets[17] / 2) as f32 * 0.1 } else { 0.0 };
    let fervor = if hero.fervor_counts && sets[23] > 1 {
        0.2f32
    } else {
        0.0
    };
    let speed_factor = speed / 1000.0;
    let percent_damage = ((1.0 + rage) + torrent) + fervor;

    let ehp = (hp * ((def / 300.0) + 1.0)) as i32;
    let hpps = (hp * speed_factor) as i32;
    let ehpps = (ehp as f32 * speed_factor) as i32;
    let dmg =
        (((((crit_rate * atk) * crit_damage) + ((1.0 - crit_rate) * atk)) * pen_multiplier) * percent_damage) as i32;
    let dmgps = (dmg as f32 * speed_factor) as i32;
    let mcdmg = (((atk * crit_damage) * pen_multiplier) * percent_damage) as i32;
    let mcdmgps = (mcdmg as f32 * speed_factor) as i32;
    let dmgh = ((((crit_damage * hp) / 10.0) * pen_multiplier) * percent_damage) as i32;
    let dmgd = (((crit_damage * def) * pen_multiplier) * percent_damage) as i32;

    let s1 = skill_rating(hero, &hero.skills[0], core, crit_damage, pen_set_on, percent_damage);
    let s2 = skill_rating(hero, &hero.skills[1], core, crit_damage, pen_set_on, percent_damage);
    let s3 = skill_rating(hero, &hero.skills[2], core, crit_damage, pen_set_on, percent_damage);

    let score = (((((p0.score + p1.score) + p2.score) + p3.score) + p4.score) + p5.score) as i32;

    // Bonus-stat score: what the gear adds, in percent-like points, with set bonuses and the artifact taken
    // back out.
    // Quirk: the hero's own bonuses and final multipliers are not taken out, so they count.
    let (base_atk, base_hp, base_def) = (base.atk as f32, base.hp as f32, base.def as f32);
    let torrent_back = if sets[17] > 1 {
        ((sets[17] / 2) as f32 * hero.health_set) / 2.0
    } else {
        0.0
    };
    let bs_hp = (((((hp - base_hp) - hero.artifact_health) - core.set_health) - core.set_warfare) + torrent_back)
        / base_hp
        * 100.0;
    // Quirk: written as "per four pieces, once there are two"; it comes to the same as the four-piece rule
    let attack_set_back = if sets[2] > 1 {
        (sets[2] / 4) as f32 * hero.attack_set
    } else {
        0.0
    };
    let bs_atk = (((atk - base_atk) - hero.artifact_attack) - attack_set_back) / base_atk * 100.0;
    let bs_def = (((def - base_def) - hero.artifact_defense) - core.set_defense) / base_def * 100.0;
    let bs_cr = (crit_chance - base.cr as f32) - core.set_crit_chance as f32;
    let bs_cd = cd.wrapping_sub(base.cd).wrapping_sub(core.set_crit_damage) as f32;
    let bs_eff = eff.wrapping_sub(base.eff).wrapping_sub(core.set_effectiveness) as f32;
    let bs_res = res.wrapping_sub(base.res).wrapping_sub(core.set_effect_resistance) as f32;
    let bs_spd = (((spd.wrapping_sub(base.spd) as f32 - core.set_speed) - core.set_revenge) - core.set_reversal)
        - core.set_weakening;
    let bs = (((((((bs_hp + bs_atk) + bs_def) + (bs_cr * 1.6)) + (bs_cd * 1.14)) + bs_eff) + bs_res) + (bs_spd * 2.0))
        as i32;

    BuildStats {
        atk: atk as i32,
        hp: hp as i32,
        def: def as i32,
        // Quirk: shown uncapped, though the ratings stop counting at 100
        cr: crit_chance as i32,
        cd,
        eff,
        res,
        spd,
        cp,
        ehp,
        hpps,
        ehpps,
        dmg,
        dmgps,
        mcdmg,
        mcdmgps,
        dmgh,
        dmgd,
        s1,
        s2,
        s3,
        score,
        bs,
    }
}

/// The stats and ratings of six pieces (in slot order) on a hero.
#[inline]
pub fn evaluate(hero: &HeroConstants, pieces: &[PieceStats; 6], sets: &SetCounts) -> BuildStats {
    let core = core_stats(hero, pieces, sets);
    ratings(hero, &core, pieces, sets)
}

/// An artifact stat at a level, from its level-0 value: thirteen times as much at level 30, in a straight
/// line between.
pub fn artifact_stat(level_zero: f32, level: i32) -> f32 {
    let at_max = level_zero * 13.0;
    ((at_max - level_zero) * (level as f32 / 30.0)) + level_zero
}

/// The level an artifact-level text stands for: its digits, or 0 for anything else ("None", "-1", "3.5").
pub fn artifact_level(text: Option<&str>) -> i32 {
    match text {
        Some(digits) if !digits.is_empty() && digits.bytes().all(|byte| byte.is_ascii_digit()) => {
            digits.parse::<i32>().unwrap_or(0)
        }
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Build;
    use serde_json::json;

    fn block(value: serde_json::Value) -> StatsBlock {
        StatsBlock::from_json(&value).unwrap()
    }

    fn base() -> BaseStats {
        BaseStats {
            atk: 1000,
            hp: 5000,
            def: 600,
            cr: 15,
            cd: 150,
            eff: 0,
            res: 0,
            dac: 5,
            spd: 100,
            bonus: None,
        }
    }

    fn plain_hero() -> HeroConstants {
        HeroConstants::new(
            &base(),
            &Hero::default(),
            [None; 3],
            &Settings::default(),
            CRIT_DAMAGE_CAP,
        )
    }

    fn counts(sets: &[(usize, i32)]) -> SetCounts {
        let mut counts = [0; SET_COUNT];
        for (set, pieces) in sets {
            counts[*set] = *pieces;
        }
        counts
    }

    /// Six pieces: 4 Speed + 2 Critical, worked through by hand in `geared_hero_matches_hand_calculation`.
    fn six_pieces(base: &BaseStats) -> [PieceStats; 6] {
        let piece = |stats: serde_json::Value, score: i32| PieceStats::new(&block(stats), score, base).unwrap();
        [
            piece(
                json!({ "mainType": "Attack", "mainValue": 525, "AttackPercent": 20, "Speed": 10,
                        "CriticalHitChancePercent": 10, "CriticalHitDamagePercent": 20 }),
                70,
            ),
            piece(
                json!({ "mainType": "Health", "mainValue": 2835, "HealthPercent": 10, "Speed": 5 }),
                20,
            ),
            piece(
                json!({ "mainType": "Defense", "mainValue": 310, "DefensePercent": 10 }),
                10,
            ),
            piece(
                json!({ "mainType": "CriticalHitDamagePercent", "mainValue": 70, "CriticalHitChancePercent": 12 }),
                19,
            ),
            piece(json!({ "mainType": "AttackPercent", "mainValue": 65 }), 0),
            piece(json!({ "mainType": "Speed", "mainValue": 45, "Speed": 12 }), 24),
        ]
    }

    #[test]
    fn halves_round_up() {
        assert_eq!(round_half_up(2.5), 3);
        assert_eq!(round_half_up(2.4999), 2);
        assert_eq!(round_half_up(-2.5), -2);
        assert_eq!(round_half_up(-2.51), -3);
    }

    #[test]
    fn gear_scores_weigh_substats_only() {
        let augmented = block(json!({
            "AttackPercent": 10, "Speed": 4, "CriticalHitChancePercent": 5, "Attack": 40, "Health": 200,
            "mainType": "Speed", "mainValue": 45
        }));
        // full: 10 + 8 + 8 + 3.5487 + 3.5517 = 33.10; damage: 10 + 8 + 8 + 3.5487 = 29.55;
        // support: 8 + 3.5517 = 11.55; combat: 10 + 8 + 8 + 3.5487 + 3.5517 = 33.10
        assert_eq!(
            gear_scores(&augmented, None),
            GearScores {
                plain: 33,
                reforged: 33,
                damage: 30,
                support: 12,
                combat: 33
            }
        );
        let reforged = block(
            json!({ "DefensePercent": 8, "EffectivenessPercent": 9, "CriticalHitDamagePercent": 7, "Defense": 31 }),
        );
        // full: 17 + 8 + 4.99 = 29.99; damage: 8; support: 8 + 4.99 = 12.99; combat: 8 + 8 + 4.99 = 20.99
        assert_eq!(
            gear_scores(&augmented, Some(&reforged)),
            GearScores {
                plain: 33,
                reforged: 30,
                damage: 8,
                support: 13,
                combat: 21
            }
        );
    }

    #[test]
    fn base_stats_pick_the_star_level_and_apply_overrides() {
        let entry = BaseEntry::from_json(&json!({
            "lv50FiveStarFullyAwakened": { "atk": 800, "hp": 4000, "def": 500, "spd": 100, "cr": 15, "cd": 150 },
            "lv60SixStarFullyAwakened": {
                "atk": 1000, "hp": 5000, "def": 600, "spd": 100, "cr": 15, "cd": 150, "eff": 0, "res": 0, "dac": 5,
                "bonusStats": { "overrideAtk": 1200, "overrideAdditionalCr": 8, "overrideAdditionalSpd": 3, "bonusMaxHpPercent": 10 }
            }
        }))
        .unwrap();
        let five = BaseStats::resolve(&entry, 5).unwrap();
        assert_eq!((five.atk, five.hp, five.bonus), (800, 4000, None));
        for stars in [6, 0, 4] {
            let six = BaseStats::resolve(&entry, stars).unwrap();
            assert_eq!(
                (six.atk, six.hp, six.def, six.cr, six.cd, six.spd, six.dac),
                (1200, 5000, 600, 23, 150, 103, 5)
            );
            assert!(six.bonus.is_some());
        }
        assert!(BaseStats::resolve(&BaseEntry::default(), 6).is_err());
        let build = Build::default();
        assert_eq!((build.atk, build.items), (0, None));
    }

    #[test]
    fn a_piece_turns_percents_into_points_and_adds_its_main_stat() {
        let base = base();
        let piece = PieceStats::new(
            &block(json!({ "Attack": 30, "AttackPercent": 20, "HealthPercent": 10, "Speed": 4, "mainType": "AttackPercent", "mainValue": 65 })),
            61,
            &base,
        )
        .unwrap();
        assert_eq!(piece.atk, 30.0 + 200.0 + 650.0);
        assert_eq!(piece.hp, 500.0);
        assert_eq!((piece.spd, piece.score), (4.0, 61.0));
        // A dual attack main stat is added to the gear score
        let odd = PieceStats::new(&block(json!({ "mainType": "Dac", "mainValue": 7 })), 40, &base).unwrap();
        assert_eq!(odd.score, 47.0);
        assert!(PieceStats::new(&block(json!({ "Speed": 4 })), 0, &base).is_err());
    }

    #[test]
    fn penetration_bonus_at_the_default_target_defense() {
        let hero = plain_hero();
        assert!(
            (hero.penetration_bonus - 1.14286).abs() < 1e-5,
            "{}",
            hero.penetration_bonus
        );
    }

    #[test]
    fn hero_constants_follow_the_formulas() {
        let mut base = base();
        base.bonus = Some(BonusBlock {
            max_attack_percent: 10,
            ..BonusBlock::default()
        });
        let hero = Hero::from_json(&json!({
            "bonusAtk": 100, "aeiAtkPercent": 10, "bonusHpPercent": 5, "aeiHp": 300, "finalAtkMultiplier": 5,
            "finalDefMultiplier": 20, "bonusSpeed": 7
        }))
        .unwrap();
        let constants = HeroConstants::new(&base, &hero, [None; 3], &Settings::default(), CRIT_DAMAGE_CAP);
        assert_eq!(constants.start_atk, 1200.0);
        assert_eq!(constants.start_hp, 5550.0);
        assert_eq!(constants.start_def, 600.0);
        assert_eq!(constants.mul_atk, (1.0f32 + 0.1) + 0.05);
        assert_eq!(constants.mul_hp, 1.0);
        assert_eq!(constants.mul_def, 1.0f32 + 0.2);
        assert_eq!(
            (constants.attack_set, constants.health_set, constants.defense_set),
            (450.0, 1000.0, 120.0)
        );
        // 0.15 as a 32-bit float is a shade over, and it shows: 15.000001
        assert_eq!(
            (constants.speed_set, constants.revenge_set, constants.reversal_set),
            (25.0, 12.0, 0.15f32 * 100.0)
        );
        assert!(constants.reversal_set > 15.0);
        assert_eq!(constants.bonus_speed, 7.0);
    }

    /// Combat power for a bare hero with these stats and this many skill enhancements.
    fn bare_cp(stats: (i32, i32, i32, i32, i32, i32, i32), enhancements: i32) -> i32 {
        let (atk, def, hp, spd, cr, eff, res) = stats;
        let base = BaseStats {
            atk,
            def,
            hp,
            spd,
            cr,
            eff,
            res,
            ..base()
        };
        let hero = Hero {
            skill_enhancements: enhancements,
            ..Hero::default()
        };
        let constants = HeroConstants::new(&base, &hero, [None; 3], &Settings::default(), CRIT_DAMAGE_CAP);
        evaluate(&constants, &[PieceStats::default(); 6], &counts(&[])).cp
    }

    #[test]
    fn combat_power_is_close_to_the_game() {
        // Stats and combat power read off the game's hero screen, heroes with no gear on:
        // (attack, defense, health, speed, crit chance, effectiveness, effect resistance), enhancements, the game
        let readings = [
            ((1029, 473, 5097, 126, 23, 0, 0), 0, 19373),
            ((1049, 634, 5461, 97, 23, 0, 0), 0, 19450),
            ((653, 617, 5122, 90, 15, 0, 0), 0, 16574),
            ((576, 743, 6726, 106, 15, 0, 0), 3, 22481),
            ((1102, 634, 5782, 120, 15, 9, 0), 3, 23184),
            ((930, 564, 5380, 112, 15, 30, 0), 15, 24429),
            ((1119, 652, 4263, 103, 15, 18, 0), 15, 22967),
        ];
        for (stats, enhancements, game) in readings {
            let ours = bare_cp(stats, enhancements);
            // To the point with no enhancements (the game rounds down); within 2% with them
            let allowed = if enhancements == 0 { 1 } else { game / 50 };
            assert!((ours - game).abs() <= allowed, "{stats:?} +{enhancements}: {ours} against the game's {game}");
        }
    }

    #[test]
    fn skill_enhancements_raise_combat_power() {
        let stats = (1000, 600, 5000, 100, 15, 0, 0);
        // 18332.2 x (1 + 15 x 0.0131)
        assert_eq!((bare_cp(stats, 0), bare_cp(stats, 15)), (18332, 21934));
        assert_eq!(bare_cp(stats, -3), 18332);
    }

    #[test]
    fn bare_hero_matches_hand_calculation() {
        let stats = evaluate(&plain_hero(), &[PieceStats::default(); 6], &counts(&[]));
        assert_eq!(
            stats,
            BuildStats {
                atk: 1000,
                hp: 5000,
                def: 600,
                cr: 15,
                cd: 150,
                eff: 0,
                res: 0,
                spd: 100,
                // 1600 x (1 + 0.15 x 0.5) x (1 + 55 x 0.024) = 3990.4
                // (5000 + 600 x 9.3) x 10/9 x (1 + 55 x 0.004) = 14341.8
                cp: 18332,
                ehp: 15000,
                hpps: 500,
                ehpps: 1500,
                // 0.15 x 1000 x 1.5 + 0.85 x 1000
                dmg: 1075,
                dmgps: 107,
                mcdmg: 1500,
                mcdmgps: 150,
                dmgh: 750,
                dmgd: 900,
                s1: 0,
                s2: 0,
                s3: 0,
                score: 0,
                bs: 0,
            }
        );
    }

    #[test]
    fn geared_hero_matches_hand_calculation() {
        let base = base();
        let hero = Hero::from_json(&json!({ "bonusAtk": 100, "aeiAtkPercent": 10 })).unwrap();
        let skill = SkillTerms {
            targets: 1,
            penetration: 0.0,
            rate: 1.0,
            pow: 1.0,
            self_hp_scaling: 0.0,
            self_atk_scaling: 0.0,
            self_def_scaling: 0.0,
            self_spd_scaling: 0.0,
            increased_value: 0.0,
            cdmg_increase: 0.0,
            crit: 1.0,
            hit_multi: 0.0,
            support: 0.0,
            extra_self_hp_scaling: 0.0,
            extra_self_atk_scaling: 0.0,
            extra_self_def_scaling: 0.0,
        };
        // S2 heals for 10% of health and hits everyone for nothing; S3 is not rated
        let heal = SkillTerms {
            targets: 3,
            rate: 0.0,
            crit: 0.0,
            self_hp_scaling: 0.1,
            support: 1.0,
            ..skill
        };
        let constants = HeroConstants::new(
            &base,
            &hero,
            [Some(skill), Some(heal), None],
            &Settings::default(),
            CRIT_DAMAGE_CAP,
        );
        let sets = counts(&[(3, 4), (4, 2)]);
        let stats = evaluate(&constants, &six_pieces(&base), &sets);

        // atk = 1200 + 725 + 650; hp = 5000 + 3335; def = 600 + 370
        assert_eq!((stats.atk, stats.hp, stats.def), (2575, 8335, 970));
        // cr = 15 + 10 + 12 + 12 (set); cd = 150 + 20 + 70; spd = 100 + 10 + 5 + 57 + 25 (set)
        assert_eq!(
            (stats.cr, stats.cd, stats.eff, stats.res, stats.spd),
            (49, 240, 0, 0, 197)
        );
        // 4120 x (1 + 0.49 x 1.4) x (1 + 152 x 0.024) = 32286.5
        // (8335 + 9021) x 10/9 x (1 + 152 x 0.004) = 31009.4
        assert_eq!(stats.cp, 63295);
        // 8335 x (970 / 300 + 1) = 35284.8; x 0.197
        assert_eq!((stats.ehp, stats.hpps, stats.ehpps), (35284, 1641, 6950));
        // 0.49 x 2575 x 2.4 + 0.51 x 2575 = 4341.45
        assert_eq!((stats.dmg, stats.dmgps), (4341, 855));
        assert_eq!((stats.mcdmg, stats.mcdmgps), (6180, 1217));
        assert_eq!((stats.dmgh, stats.dmgd), (2000, 2328));
        // 2575 x 1.871 x 2.4 / (1500 / 300 + 1) = 1927.1
        assert_eq!(stats.s1, 1927);
        // offence: (0 + 833.5) x 1.871 x 1 x 1 x 0 = 0; support: 833.5
        assert_eq!((stats.s2, stats.s3), (833, 0));
        assert_eq!(stats.score, 143);
        // 66.7 + 157.5 + 61.67 + 22 x 1.6 + 90 x 1.14 + 72 x 2 = 567.67
        assert_eq!(stats.bs, 567);

        // The two-step form gives the same answer
        let core = core_stats(&constants, &six_pieces(&base), &sets);
        assert_eq!(core.crit_chance, 49.0);
        assert_eq!(ratings(&constants, &core, &six_pieces(&base), &sets), stats);
    }

    #[test]
    fn damage_sets_obey_their_settings() {
        let pieces = [PieceStats::default(); 6];
        // Four Rage and two Penetration pieces: 1075 x 1.142858 x 1.3 = 1597.1
        let sets = counts(&[(11, 4), (13, 2)]);
        let on = evaluate(&plain_hero(), &pieces, &sets);
        assert_eq!((on.dmg, on.mcdmg), (1597, 2228));
        let off = Settings {
            rage_set: false,
            penetration_set: false,
            fervor_set: false,
            ..Settings::default()
        };
        let constants = HeroConstants::new(&base(), &Hero::default(), [None; 3], &off, CRIT_DAMAGE_CAP);
        let quiet = evaluate(&constants, &pieces, &sets);
        assert_eq!((quiet.dmg, quiet.mcdmg), (1075, 1500));
        // Two Fervor pieces: 1075 x 1.2
        assert_eq!(evaluate(&plain_hero(), &pieces, &counts(&[(23, 2), (11, 3)])).dmg, 1290);
        assert_eq!(evaluate(&constants, &pieces, &counts(&[(23, 2)])).dmg, 1075);
    }

    #[test]
    fn torrent_costs_health_and_adds_damage_whatever_the_settings() {
        let off = Settings {
            rage_set: false,
            penetration_set: false,
            fervor_set: false,
            ..Settings::default()
        };
        let constants = HeroConstants::new(&base(), &Hero::default(), [None; 3], &off, CRIT_DAMAGE_CAP);
        let stats = evaluate(&constants, &[PieceStats::default(); 6], &counts(&[(17, 4)]));
        // Two pairs: health 5000 - 2 x 500; damage 1075 x 1.2
        assert_eq!((stats.hp, stats.dmg), (4000, 1290));
        // The lost health is put back before the bonus-stat score is taken
        assert_eq!(stats.bs, 0);
    }

    #[test]
    fn stat_sets_stack_by_pairs_and_fours() {
        let pieces = [PieceStats::default(); 6];
        let hero = plain_hero();
        // Three Health pairs: +60% of base health
        assert_eq!(evaluate(&hero, &pieces, &counts(&[(0, 6)])).hp, 8000);
        // One Health pair and a full Warfare set
        assert_eq!(evaluate(&hero, &pieces, &counts(&[(0, 2), (20, 4)])).hp, 7000);
        assert_eq!(evaluate(&hero, &pieces, &counts(&[(0, 3), (20, 3)])).hp, 6000);
        // Attack needs four; Defense, Critical, Hit, Resist go by pairs; Destruction needs four
        let mixed = evaluate(&hero, &pieces, &counts(&[(2, 4), (1, 2)]));
        assert_eq!((mixed.atk, mixed.def, mixed.bs), (1450, 720, 0));
        assert_eq!(evaluate(&hero, &pieces, &counts(&[(2, 3)])).atk, 1000);
        let odds = evaluate(&hero, &pieces, &counts(&[(4, 2), (5, 2), (9, 2)]));
        assert_eq!((odds.cr, odds.eff, odds.res, odds.bs), (27, 20, 20, 0));
        assert_eq!(evaluate(&hero, &pieces, &counts(&[(6, 4), (4, 1)])).cd, 210);
        // Speed 25%, Revenge 12%, Reversal and Weakening 15% of base speed
        assert_eq!(evaluate(&hero, &pieces, &counts(&[(3, 4)])).spd, 125);
        assert_eq!(evaluate(&hero, &pieces, &counts(&[(14, 4)])).spd, 112);
        assert_eq!(evaluate(&hero, &pieces, &counts(&[(18, 4)])).spd, 115);
        assert_eq!(evaluate(&hero, &pieces, &counts(&[(22, 5)])).spd, 115);
    }

    #[test]
    fn crit_is_capped_in_ratings_but_not_in_the_stat() {
        let mut pieces = [PieceStats::default(); 6];
        pieces[0].cr = 100.0;
        pieces[1].cd = 300.0;
        let capped = evaluate(&plain_hero(), &pieces, &counts(&[]));
        assert_eq!((capped.cr, capped.cd), (115, 450));
        // Every hit crits for 350%
        assert_eq!((capped.dmg, capped.mcdmg), (3500, 3500));
        let pve = HeroConstants::new(
            &base(),
            &Hero::default(),
            [None; 3],
            &Settings::default(),
            CRIT_DAMAGE_CAP_PVE,
        );
        let raised = evaluate(&pve, &pieces, &counts(&[]));
        assert_eq!((raised.dmg, raised.mcdmg), (4000, 4000));
        // Combat power stops at 350 either way
        assert_eq!(raised.cp, capped.cp);
    }

    #[test]
    fn single_target_skills_gain_from_the_penetration_set() {
        let skill = SkillTerms {
            targets: 1,
            penetration: 0.0,
            rate: 1.0,
            pow: 1.0,
            self_hp_scaling: 0.0,
            self_atk_scaling: 0.0,
            self_def_scaling: 0.0,
            self_spd_scaling: 0.0,
            increased_value: 0.0,
            cdmg_increase: 0.0,
            crit: 0.0,
            hit_multi: 1.0,
            support: 0.0,
            extra_self_hp_scaling: 0.0,
            extra_self_atk_scaling: 0.0,
            extra_self_def_scaling: 0.0,
        };
        let spread = SkillTerms { targets: 2, ..skill };
        let off = Settings {
            penetration_set: false,
            ..Settings::default()
        };
        let constants = HeroConstants::new(
            &base(),
            &Hero::default(),
            [Some(skill), Some(spread), None],
            &off,
            CRIT_DAMAGE_CAP,
        );
        let pieces = [PieceStats::default(); 6];
        let without = evaluate(&constants, &pieces, &counts(&[]));
        // 1000 x 1.871 / (1500 / 300 + 1) = 311.8
        assert_eq!((without.s1, without.s2, without.s3), (311, 311, 0));
        let with = evaluate(&constants, &pieces, &counts(&[(13, 2)]));
        // With the setting off the set counts for nothing
        assert_eq!((with.s1, with.s2), (311, 311));
        let on = Settings {
            penetration_set: true,
            ..Settings::default()
        };
        let constants = HeroConstants::new(
            &base(),
            &Hero::default(),
            [Some(skill), Some(spread), None],
            &on,
            CRIT_DAMAGE_CAP,
        );
        let with = evaluate(&constants, &pieces, &counts(&[(13, 2)]));
        // 1871 / (1500 x 0.85 / 300 + 1) = 356.4, for the single-target skill alone
        assert_eq!((with.s1, with.s2), (356, 311));
    }

    #[test]
    fn skill_numbers_come_from_multipliers() {
        let multipliers = DamageMultipliers::from_json(&json!({
            "targets": [1, null, 2], "rate": [0.9, null, 1.1], "penetration": [0.3, 0, 0]
        }))
        .unwrap();
        let terms = skill_terms_from_multipliers(&multipliers).unwrap();
        let first = terms[0].unwrap();
        assert_eq!(
            (first.targets, first.rate, first.penetration, first.pow, first.crit),
            (1, 0.9, 0.3, 1.0, 1.0)
        );
        assert!(terms[1].is_none());
        assert_eq!(terms[2].unwrap().rate, 1.1);
        // A null number for a rated skill, or a short list, cannot be used
        let holed = DamageMultipliers::from_json(&json!({ "targets": [1, 1, 1], "pow": [1, null, 1] })).unwrap();
        assert!(skill_terms_from_multipliers(&holed).is_err());
        let short = DamageMultipliers::from_json(&json!({ "targets": [1, 1] })).unwrap();
        assert!(skill_terms_from_multipliers(&short).is_err());
    }

    #[test]
    fn skill_numbers_come_from_the_chosen_variant() {
        let skills = HeroSkills::from_json(&json!({
            "S1": [{ "name": "S1 normal hit", "rate": 1.0, "pow": 0.95, "targets": 1 },
                   { "name": "S1 crit", "rate": 1.0, "pow": 0.95, "targets": 1 }],
            "S2": [{ "name": "S2 heal", "selfHpScaling": 0.2, "targets": 0 }],
            "S3": [{ "name": "S3 crushing", "rate": 1.5, "pow": 1.0, "targets": null }]
        }))
        .unwrap();
        let plain = skill_terms_from_skills(Some(&skills), None).unwrap();
        assert!(!plain.unusable);
        let first = plain.terms[0].unwrap();
        assert_eq!(
            (first.pow, first.crit, first.hit_multi, first.support),
            (0.95, 0.0, 1.0, 0.0)
        );
        assert_eq!(plain.terms[1].unwrap().support, 1.0);
        assert!(plain.terms[2].is_none());

        let choices = SkillChoices::from_json(&json!({
            "S1": { "skillEffect": "S1 crit" }, "S2": { "skillEffect": "no such miss" }, "S3": {}
        }))
        .unwrap();
        let chosen = skill_terms_from_skills(Some(&skills), Some(&choices)).unwrap();
        let first = chosen.terms[0].unwrap();
        assert_eq!((first.crit, first.hit_multi), (1.0, 0.0));
        // No variant has that name: the first is rated, but the chosen text still decides the hit type
        let second = chosen.terms[1].unwrap();
        assert_eq!(
            (second.self_hp_scaling, second.support, second.hit_multi),
            (0.2, 0.0, 0.75)
        );

        assert!(skill_terms_from_skills(None, None).unwrap().unusable);
        assert!(
            skill_terms_from_skills(Some(&HeroSkills::placeholder()), None)
                .unwrap()
                .unusable
        );
        assert!(skill_terms_from_skills(Some(&HeroSkills::default()), None).is_err());
        let missing_choice = SkillChoices::from_json(&json!({ "S1": {} })).unwrap();
        // Skills with nothing chosen are rated on their first variant
        assert!(skill_terms_from_skills(Some(&skills), Some(&missing_choice)).is_ok());
    }

    #[test]
    fn artifact_stats_grow_in_a_straight_line() {
        assert_eq!(artifact_stat(10.0, 0), 10.0);
        assert_eq!(artifact_stat(10.0, 15), 70.0);
        assert_eq!(artifact_stat(10.0, 30), 130.0);
        assert_eq!(artifact_level(Some("30")), 30);
        for text in [
            Some("None"),
            Some("-1"),
            Some("3.5"),
            Some(""),
            Some("99999999999"),
            None,
        ] {
            assert_eq!(artifact_level(text), 0);
        }
    }
}
