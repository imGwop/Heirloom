//! The things the engine keeps: gear, heroes, saved builds, and the game tables they are worked out from.
//!
//! Every struct here is also a JSON shape (see `wire`): the fields listed are exactly the ones that survive
//! being sent to the engine and read back, and so exactly what a save file holds.

use serde_json::{Map, Value};

use crate::wire::{kind, Wire};

names! {
    /// Where a piece of gear is worn. The order here is "slot order".
    pub enum Slot {
        Weapon = "Weapon",
        Helmet = "Helmet",
        Armor = "Armor",
        Necklace = "Necklace",
        Ring = "Ring",
        Boots = "Boots",
    }
}

names! {
    pub enum Rank {
        Normal = "Normal",
        Good = "Good",
        Rare = "Rare",
        Heroic = "Heroic",
        Epic = "Epic",
    }
}

names! {
    pub enum Material {
        Hunt = "Hunt",
        Conversion = "Conversion",
    }
}

names! {
    /// A stat a piece of gear can carry. `index()` is the stat number.
    pub enum Stat {
        Attack = "Attack",
        Health = "Health",
        Defense = "Defense",
        AttackPercent = "AttackPercent",
        HealthPercent = "HealthPercent",
        DefensePercent = "DefensePercent",
        CritChance = "CriticalHitChancePercent",
        CritDamage = "CriticalHitDamagePercent",
        Effectiveness = "EffectivenessPercent",
        EffectResistance = "EffectResistancePercent",
        Speed = "Speed",
        DualAttack = "Dac",
    }
}

names! {
    /// A gear set. `index()` is the set number, the position in a 24-entry array of set counts.
    pub enum GearSet {
        Health = "HealthSet",
        Defense = "DefenseSet",
        Attack = "AttackSet",
        Speed = "SpeedSet",
        Critical = "CriticalSet",
        Hit = "HitSet",
        Destruction = "DestructionSet",
        Lifesteal = "LifestealSet",
        Counter = "CounterSet",
        Resist = "ResistSet",
        Unity = "UnitySet",
        Rage = "RageSet",
        Immunity = "ImmunitySet",
        Penetration = "PenetrationSet",
        Revenge = "RevengeSet",
        Injury = "InjurySet",
        Protection = "ProtectionSet",
        Torrent = "TorrentSet",
        Reversal = "ReversalSet",
        Riposte = "RiposteSet",
        Warfare = "WarfareSet",
        Pursuit = "PursuitSet",
        Weakening = "WeakeningSet",
        Fervor = "FervorSet",
    }
}

/// How many gear sets there are.
pub const SET_COUNT: usize = 24;

#[allow(dead_code)]
impl GearSet {
    /// How many pieces complete the set.
    pub fn pieces(self) -> i32 {
        use GearSet::*;
        match self {
            Health | Defense | Critical | Hit | Resist | Unity | Immunity | Penetration | Torrent | Pursuit
            | Fervor => 2,
            Attack | Speed | Destruction | Lifesteal | Counter | Rage | Revenge | Injury | Protection | Reversal
            | Riposte | Warfare | Weakening => 4,
        }
    }
}

names! {
    /// A column of a build: one of its whole-number stats or ratings.
    pub enum Column {
        Atk = "atk",
        Hp = "hp",
        Def = "def",
        Spd = "spd",
        Cr = "cr",
        Cd = "cd",
        Eff = "eff",
        Res = "res",
        Dac = "dac",
        Cp = "cp",
        Hpps = "hpps",
        Ehp = "ehp",
        Ehpps = "ehpps",
        Dmg = "dmg",
        Dmgps = "dmgps",
        Mcdmg = "mcdmg",
        Mcdmgps = "mcdmgps",
        Dmgh = "dmgh",
        Dmgd = "dmgd",
        S1 = "s1",
        S2 = "s2",
        S3 = "s3",
        Upgrades = "upgrades",
        Conversions = "conversions",
        Eq = "eq",
        Score = "score",
        Bs = "bs",
        Priority = "priority",
    }
}

names! {
    pub enum SortOrder {
        Ascending = "asc",
        Descending = "desc",
    }
}

record! {
    /// The main stat or one substat of a piece.
    #[derive(Eq, Hash)]
    pub struct StatEntry {
        pub stat: Option<Stat> = "type",
        pub value: Option<i32> = "value",
        pub rolls: Option<i32> = "rolls",
        pub game_rolls: Option<i32> = "ingameRolls",
        pub modified: Option<bool> = "modified",
    }
}

record! {
    /// What a piece adds. The eleven named stats are the substat totals; the main stat is kept apart.
    #[derive(Eq, Hash)]
    pub struct StatsBlock {
        pub attack: i32 = "Attack",
        pub attack_percent: i32 = "AttackPercent",
        pub crit_chance: i32 = "CriticalHitChancePercent",
        pub crit_damage: i32 = "CriticalHitDamagePercent",
        pub defense: i32 = "Defense",
        pub defense_percent: i32 = "DefensePercent",
        pub effect_resistance: i32 = "EffectResistancePercent",
        pub effectiveness: i32 = "EffectivenessPercent",
        pub health: i32 = "Health",
        pub health_percent: i32 = "HealthPercent",
        pub speed: i32 = "Speed",
        pub main_stat: Option<Stat> = "mainType",
        pub main_value: i32 = "mainValue",
    }
}

impl StatsBlock {
    /// The substat total for a stat; there is none for dual attack chance.
    pub fn substat_mut(&mut self, stat: Stat) -> Option<&mut i32> {
        Some(match stat {
            Stat::Attack => &mut self.attack,
            Stat::Health => &mut self.health,
            Stat::Defense => &mut self.defense,
            Stat::AttackPercent => &mut self.attack_percent,
            Stat::HealthPercent => &mut self.health_percent,
            Stat::DefensePercent => &mut self.defense_percent,
            Stat::CritChance => &mut self.crit_chance,
            Stat::CritDamage => &mut self.crit_damage,
            Stat::Effectiveness => &mut self.effectiveness,
            Stat::EffectResistance => &mut self.effect_resistance,
            Stat::Speed => &mut self.speed,
            Stat::DualAttack => return None,
        })
    }
}

record! {
    /// A substat swapped by a modification gem.
    pub struct Mod {
        pub replaced_stat: Option<Stat> = "originalType",
        pub stat: Option<Stat> = "type",
        pub replaced_value: Option<i32> = "originalValue",
        pub value: Option<i32> = "value",
        pub position: Option<i32> = "index",
    }
}

impl Mod {
    /// The mod as compact JSON text with its fields in a fixed order, as used in a build's identity.
    pub fn identity_text(&self) -> String {
        let mut text = String::from("{");
        let mut add = |key: &str, value: String| {
            if text.len() > 1 {
                text.push(',');
            }
            text.push_str(&format!("\"{key}\":{value}"));
        };
        if let Some(stat) = self.replaced_stat {
            add("originalType", format!("\"{}\"", stat.name()));
        }
        if let Some(stat) = self.stat {
            add("type", format!("\"{}\"", stat.name()));
        }
        if let Some(value) = self.replaced_value {
            add("originalValue", value.to_string());
        }
        if let Some(value) = self.value {
            add("value", value.to_string());
        }
        if let Some(position) = self.position {
            add("index", position.to_string());
        }
        text.push('}');
        text
    }
}

record! {
    /// A piece of gear.
    pub struct Item {
        pub gear: Option<Slot> = "gear",
        pub rank: Option<Rank> = "rank",
        pub set: Option<GearSet> = "set",
        pub enhance: Option<i32> = "enhance",
        pub level: Option<i32> = "level",
        pub main: Option<StatEntry> = "main",
        pub substats: Option<Vec<StatEntry>> = "substats",
        pub rolls_data: Option<Vec<Option<Vec<Option<String>>>>> = "op",
        pub storage: Option<bool> = "storage",
        pub modification: Option<Mod> = "mod",
        pub name: Option<String> = "name",
        /// Stats as the piece is now. Worked out by the app.
        pub augmented: Option<StatsBlock> = "augmentedStats",
        /// Stats as if the piece were reforged. Worked out by the app.
        pub reforged: Option<StatsBlock> = "reforgedStats",
        pub material: Option<Material> = "material",
        pub material_confidence: Option<String> = "mconfidence",
        pub id: Option<String> = "id",
        pub mod_id: Option<String> = "modId",
        pub game_id: Option<String> = "ingameId",
        pub game_wearer_id: Option<String> = "ingameEquippedId",
        pub worn_by_id: Option<String> = "equippedById",
        pub worn_by_name: Option<String> = "equippedByName",
        pub hero_name: Option<String> = "heroName",
        pub locked: bool = "locked",
        pub mods_disabled: bool = "disableMods",
        pub reforgeable: i32 = "reforgeable",
        pub upgradeable: i32 = "upgradeable",
        pub convertable: i32 = "convertable",
        pub already_equipped: i32 = "alreadyEquipped",
        pub priority: i32 = "priority",
        /// Gear score of the piece as it is. Worked out by the engine, like the four scores after it.
        pub score: i32 = "wss",
        pub reforged_score: i32 = "reforgedWss",
        pub damage_score: i32 = "dpsWss",
        pub support_score: i32 = "supportWss",
        pub combat_score: i32 = "combatWss",
        pub duplicate_id: Option<String> = "duplicateId",
        pub allowed_mods: Option<String> = "allowedMods",
        pub stat_scratch: Option<Vec<Option<f32>>> = "tempStatAccArr",
    }
}

/// What makes two pieces "the same piece by its stats". The enhance level is deliberately not part of it.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct MatchKey {
    gear: Option<Slot>,
    rank: Option<Rank>,
    set: Option<GearSet>,
    level: Option<i32>,
    main: Option<StatEntry>,
    augmented: Option<StatsBlock>,
}

impl Item {
    pub fn match_key(&self) -> MatchKey {
        MatchKey {
            gear: self.gear,
            rank: self.rank,
            set: self.set,
            level: self.level,
            main: self.main.clone(),
            augmented: self.augmented.clone(),
        }
    }
}

record! {
    /// Adjustments to a hero's base stats that come with the game data.
    #[derive(Copy)]
    pub struct BonusBlock {
        pub max_attack_percent: i32 = "bonusMaxAtkPercent",
        pub max_defense_percent: i32 = "bonusMaxDefPercent",
        pub max_health_percent: i32 = "bonusMaxHpPercent",
        pub attack_override: i32 = "overrideAtk",
        pub health_override: i32 = "overrideHp",
        pub defense_override: i32 = "overrideDef",
        pub extra_crit_chance: i32 = "overrideAdditionalCr",
        pub extra_crit_damage: i32 = "overrideAdditionalCd",
        pub extra_speed: i32 = "overrideAdditionalSpd",
        pub extra_effectiveness: i32 = "overrideAdditionalEff",
        pub extra_effect_resistance: i32 = "overrideAdditionalRes",
    }
}

record! {
    /// One substat of a piece the craft search proposes.
    pub struct CraftSubstat {
        pub stat: Option<Stat> = "type",
        pub value: i32 = "value",
        pub rolls: i32 = "rolls",
    }
}

record! {
    /// A piece the craft search proposes making.
    pub struct Craft {
        pub gear: Option<Slot> = "gear",
        pub set: Option<GearSet> = "set",
        pub main_stat: Option<Stat> = "mainType",
        pub main_value: i32 = "mainValue",
        pub substats: Option<Vec<CraftSubstat>> = "substats",
        pub rolls: i32 = "rolls",
    }
}

record! {
    /// Six pieces and the stats and ratings they give a hero. Also the shape of a search result row and of a
    /// hero's base stats.
    pub struct Build {
        pub atk: i32 = "atk",
        pub hp: i32 = "hp",
        pub def: i32 = "def",
        pub cr: i32 = "cr",
        pub cd: i32 = "cd",
        pub eff: i32 = "eff",
        pub res: i32 = "res",
        pub dac: i32 = "dac",
        pub spd: i32 = "spd",
        pub cp: i32 = "cp",
        pub ehp: i32 = "ehp",
        pub hpps: i32 = "hpps",
        pub ehpps: i32 = "ehpps",
        pub dmg: i32 = "dmg",
        pub dmgps: i32 = "dmgps",
        pub mcdmg: i32 = "mcdmg",
        pub mcdmgps: i32 = "mcdmgps",
        pub dmgh: i32 = "dmgh",
        pub dmgd: i32 = "dmgd",
        pub s1: i32 = "s1",
        pub s2: i32 = "s2",
        pub s3: i32 = "s3",
        pub upgrades: i32 = "upgrades",
        pub conversions: i32 = "conversions",
        pub eq: i32 = "eq",
        pub score: i32 = "score",
        pub bs: i32 = "bs",
        pub priority: i32 = "priority",
        pub bonus: Option<BonusBlock> = "bonusStats",
        pub sets: Option<Vec<Option<i32>>> = "sets",
        pub id: Option<String> = "id",
        pub name: Option<String> = "name",
        pub property: Option<String> = "property",
        pub items: Option<Vec<Option<String>>> = "items",
        pub mod_ids: Option<Vec<Option<String>>> = "modIds",
        pub mods: Option<Vec<Option<Mod>>> = "mods",
        pub craft: Option<Craft> = "craft",
    }
}

impl Build {
    /// The text that tells builds apart: the six item ids run together, then each mod in order. A build
    /// without exactly six items has none; two builds without one count as the same build.
    pub fn identity(&self) -> Option<String> {
        build_identity(self.items.as_deref()?, self.mods.as_deref())
    }

    /// The value of one column.
    #[allow(dead_code)]
    pub fn column(&self, column: Column) -> i32 {
        match column {
            Column::Atk => self.atk,
            Column::Hp => self.hp,
            Column::Def => self.def,
            Column::Spd => self.spd,
            Column::Cr => self.cr,
            Column::Cd => self.cd,
            Column::Eff => self.eff,
            Column::Res => self.res,
            Column::Dac => self.dac,
            Column::Cp => self.cp,
            Column::Hpps => self.hpps,
            Column::Ehp => self.ehp,
            Column::Ehpps => self.ehpps,
            Column::Dmg => self.dmg,
            Column::Dmgps => self.dmgps,
            Column::Mcdmg => self.mcdmg,
            Column::Mcdmgps => self.mcdmgps,
            Column::Dmgh => self.dmgh,
            Column::Dmgd => self.dmgd,
            Column::S1 => self.s1,
            Column::S2 => self.s2,
            Column::S3 => self.s3,
            Column::Upgrades => self.upgrades,
            Column::Conversions => self.conversions,
            Column::Eq => self.eq,
            Column::Score => self.score,
            Column::Bs => self.bs,
            Column::Priority => self.priority,
        }
    }
}

/// The identity text of six item ids and their mods (see [`Build::identity`]). `None` unless there are
/// exactly six ids.
pub fn build_identity(items: &[Option<String>], mods: Option<&[Option<Mod>]>) -> Option<String> {
    if items.len() != 6 {
        return None;
    }
    let mut text = String::new();
    for id in items {
        text.push_str(id.as_deref().unwrap_or("null"));
    }
    for applied in mods.unwrap_or(&[]).iter().flatten() {
        text.push_str(&applied.identity_text());
    }
    Some(text)
}

record! {
    /// One selectable variant of a skill. A number that is missing counts as 0, but one sent as `null` is not
    /// there at all.
    pub struct SkillOption {
        pub name: Option<String> = "name",
        pub rate: Option<f32> = "rate" [missing = Some(0.0)],
        pub pow: Option<f32> = "pow" [missing = Some(0.0)],
        pub targets: Option<i32> = "targets" [missing = Some(0)],
        pub self_hp_scaling: Option<f32> = "selfHpScaling" [missing = Some(0.0)],
        pub self_atk_scaling: Option<f32> = "selfAtkScaling" [missing = Some(0.0)],
        pub self_def_scaling: Option<f32> = "selfDefScaling" [missing = Some(0.0)],
        pub self_spd_scaling: Option<f32> = "selfSpdScaling" [missing = Some(0.0)],
        pub increased_value: Option<f32> = "increasedValue" [missing = Some(0.0)],
        pub extra_self_hp_scaling: Option<f32> = "extraSelfHpScaling" [missing = Some(0.0)],
        pub extra_self_def_scaling: Option<f32> = "extraSelfDefScaling" [missing = Some(0.0)],
        pub extra_self_atk_scaling: Option<f32> = "extraSelfAtkScaling" [missing = Some(0.0)],
        pub cdmg_increase: Option<f32> = "cdmgIncrease" [missing = Some(0.0)],
        pub penetration: Option<f32> = "penetration" [missing = Some(0.0)],
    }
}

impl SkillOption {
    /// An option with nothing in it, written as `{}`.
    pub fn blank() -> Self {
        SkillOption {
            name: None,
            rate: None,
            pow: None,
            targets: None,
            self_hp_scaling: None,
            self_atk_scaling: None,
            self_def_scaling: None,
            self_spd_scaling: None,
            increased_value: None,
            extra_self_hp_scaling: None,
            extra_self_def_scaling: None,
            extra_self_atk_scaling: None,
            cdmg_increase: None,
            penetration: None,
        }
    }
}

record! {
    /// The variants of each of a hero's three skills.
    pub struct HeroSkills {
        pub s1: Option<Vec<Option<SkillOption>>> = "S1",
        pub s2: Option<Vec<Option<SkillOption>>> = "S2",
        pub s3: Option<Vec<Option<SkillOption>>> = "S3",
    }
}

impl HeroSkills {
    /// What a hero without usable skills is given: three empty variants per skill.
    pub fn placeholder() -> Self {
        let empty = || Some(vec![Some(SkillOption::blank()); 3]);
        HeroSkills {
            s1: empty(),
            s2: empty(),
            s3: empty(),
        }
    }
}

fn ones() -> Vec<Option<f32>> {
    vec![Some(1.0); 3]
}

fn zeros() -> Vec<Option<f32>> {
    vec![Some(0.0); 3]
}

record! {
    /// Per-skill numbers for the skill ratings: each list holds one value for each of S1, S2, S3.
    pub struct DamageMultipliers {
        pub rate: Vec<Option<f32>> = "rate" [default = ones()],
        pub pow: Vec<Option<f32>> = "pow" [default = ones()],
        pub targets: Vec<Option<i32>> = "targets" [default = vec![Some(0); 3]],
        pub self_hp_scaling: Vec<Option<f32>> = "selfHpScaling" [default = ones()],
        pub self_atk_scaling: Vec<Option<f32>> = "selfAtkScaling" [default = ones()],
        pub self_def_scaling: Vec<Option<f32>> = "selfDefScaling" [default = ones()],
        pub self_spd_scaling: Vec<Option<f32>> = "selfSpdScaling" [default = ones()],
        pub constant_value: Vec<Option<f32>> = "constantValue" [default = ones()],
        pub self_atk_constant_value: Vec<Option<f32>> = "selfAtkConstantValue" [default = ones()],
        pub increased_value: Vec<Option<f32>> = "increasedValue" [default = ones()],
        pub def_diff_pen: Vec<Option<f32>> = "defDiffPen" [default = ones()],
        pub def_diff_pen_max: Vec<Option<f32>> = "defDiffPenMax" [default = ones()],
        pub atk_diff_pen: Vec<Option<f32>> = "atkDiffPen" [default = ones()],
        pub atk_diff_pen_max: Vec<Option<f32>> = "atkDiffPenMax" [default = ones()],
        pub spd_diff_pen: Vec<Option<f32>> = "spdDiffPen" [default = ones()],
        pub spd_diff_pen_max: Vec<Option<f32>> = "spdDiffPenMax" [default = ones()],
        pub penetration: Vec<Option<f32>> = "penetration" [default = zeros()],
        pub atk_increase: Vec<Option<f32>> = "atkIncrease" [default = ones()],
        pub cdmg_increase: Vec<Option<f32>> = "cdmgIncrease" [default = ones()],
        pub crit: Vec<Option<f32>> = "crit" [default = ones()],
        pub damage: Vec<Option<f32>> = "damage" [default = ones()],
        pub support: Vec<Option<f32>> = "support" [default = ones()],
        pub hit_multi: Vec<Option<f32>> = "hitMulti" [default = ones()],
        pub extra_self_atk_scaling: Vec<Option<f32>> = "extraSelfAtkScaling" [default = ones()],
        pub extra_self_def_scaling: Vec<Option<f32>> = "extraSelfDefScaling" [default = ones()],
        pub extra_self_hp_scaling: Vec<Option<f32>> = "extraSelfHpScaling" [default = ones()],
    }
}

record! {
    /// The situation chosen for one skill. Only `effect` is used by the engine.
    pub struct SkillChoice {
        pub attack_imprint_percent: Option<f32> = "attackImprintPercent",
        pub attack_increase_percent: Option<f32> = "attackIncreasePercent",
        pub damage_increase_percent: Option<f32> = "damageIncreasePercent",
        pub elemental_advantage: Option<bool> = "elementalAdvantageEnabled",
        pub decreased_attack_buff: Option<bool> = "decreasedAttackBuffEnabled",
        pub attack_buff: Option<bool> = "attackBuffEnabled",
        pub greater_attack_buff: Option<bool> = "greaterAttackBuffEnabled",
        pub crit_damage_buff: Option<bool> = "critDamageBuffEnabled",
        pub vigor_attack_buff: Option<bool> = "vigorAttackBuffEnabled",
        /// The name of the skill variant to rate.
        pub effect: Option<String> = "skillEffect",
        pub apply_to_all_skills: Option<bool> = "applyToAllSkills",
        pub target_defense: Option<i32> = "targetDefense",
        pub target_defense_increase_percent: Option<f32> = "targetDefenseIncreasePercent",
        pub target_damage_reduction_percent: Option<f32> = "targetDamageReductionPercent",
        pub target_damage_transfer_percent: Option<f32> = "targetDamageTransferPercent",
        pub target_defense_buff: Option<bool> = "targetDefenseBuffEnabled",
        pub target_vigor_defense_buff: Option<bool> = "targetVigorDefenseBuffEnabled",
        pub target_defense_break_buff: Option<bool> = "targetDefenseBreakBuffEnabled",
        pub target_target_buff: Option<bool> = "targetTargetBuffEnabled",
    }
}

record! {
    pub struct SkillChoices {
        pub s1: Option<SkillChoice> = "S1",
        pub s2: Option<SkillChoice> = "S2",
        pub s3: Option<SkillChoice> = "S3",
    }
}

record! {
    /// The filter settings last used for a hero, kept so the app can show them again.
    pub struct SavedRequest {
        pub request_type: Option<String> = "requestType",
        pub execution_id: Option<String> = "executionId",
        pub hero_id: Option<String> = "heroId",
        pub damage_multipliers: Option<DamageMultipliers> = "damageMultipliers",
        pub input_sets: Option<Vec<Option<Vec<Option<GearSet>>>>> = "inputSets",
        pub input_sets_one: Option<Vec<Option<GearSet>>> = "inputSetsOne",
        pub input_sets_two: Option<Vec<Option<GearSet>>> = "inputSetsTwo",
        pub input_sets_three: Option<Vec<Option<GearSet>>> = "inputSetsThree",
        pub input_exclude_set: Option<Vec<Option<GearSet>>> = "inputExcludeSet",
        pub exclude_filter: Option<Vec<Option<String>>> = "excludeFilter",
        pub excluded_gear_ids: Option<Vec<Option<String>>> = "excludedGearIds",
        pub input_necklace_stat: Option<Vec<Option<Stat>>> = "inputNecklaceStat",
        pub input_ring_stat: Option<Vec<Option<Stat>>> = "inputRingStat",
        pub input_boots_stat: Option<Vec<Option<Stat>>> = "inputBootsStat",
        pub input_predict_reforges: Option<bool> = "inputPredictReforges",
        pub input_substat_mods: Option<bool> = "inputSubstatMods",
        pub input_allow_locked_items: Option<bool> = "inputAllowLockedItems",
        pub input_allow_equipped_items: Option<bool> = "inputAllowEquippedItems",
        pub input_ordered_hero_priority: Option<bool> = "inputOrderedHeroPriority",
        pub input_keep_current_items: Option<bool> = "inputKeepCurrentItems",
        pub input_only_maxed_gear: Option<bool> = "inputOnlyMaxedGear",
        /// The lowest enhance level and the gear score range a piece needs to take part. The app applies
        /// these before it sends the items; the engine only keeps them with the hero, as they came.
        // The engine this replaces dropped these three, so the app's filters forgot them
        pub enhance_limit: Option<serde_json::Value> = "enhanceLimit",
        pub item_gs_min: Option<serde_json::Value> = "inputMinItemGSLimit",
        pub item_gs_max: Option<serde_json::Value> = "inputMaxItemGSLimit",
        pub input_use_pve_crit_damage_cap: Option<bool> = "inputUsePvECritDamageCap",
        pub input_best_n: Option<i32> = "inputBestN",
        pub input_best_n_column: Option<Column> = "inputBestNColumn",
        pub input_best_n_order: Option<SortOrder> = "inputBestNOrder",
        pub atk: i32 = "atk",
        pub hp: i32 = "hp",
        pub def: i32 = "def",
        pub cr: i32 = "cr",
        pub cd: i32 = "cd",
        pub eff: i32 = "eff",
        pub res: i32 = "res",
        pub spd: i32 = "spd",
        pub dac: i32 = "dac",
        pub set_format: i32 = "setFormat",
        pub artifact_attack: f32 = "artifactAttack",
        pub artifact_health: f32 = "artifactHealth",
        pub artifact_defense: f32 = "artifactDefense",
        pub atk_min: i32 = "inputAtkMinLimit",
        pub hp_min: i32 = "inputHpMinLimit",
        pub def_min: i32 = "inputDefMinLimit",
        pub spd_min: i32 = "inputSpdMinLimit",
        pub cr_min: i32 = "inputCrMinLimit",
        pub cd_min: i32 = "inputCdMinLimit",
        pub eff_min: i32 = "inputEffMinLimit",
        pub res_min: i32 = "inputResMinLimit",
        pub cp_min: i32 = "inputMinCpLimit",
        pub hpps_min: i32 = "inputMinHppsLimit",
        pub ehp_min: i32 = "inputMinEhpLimit",
        pub ehpps_min: i32 = "inputMinEhppsLimit",
        pub dmg_min: i32 = "inputMinDmgLimit",
        pub dmgps_min: i32 = "inputMinDmgpsLimit",
        pub mcdmg_min: i32 = "inputMinMcdmgLimit",
        pub mcdmgps_min: i32 = "inputMinMcdmgpsLimit",
        pub dmgh_min: i32 = "inputMinDmgHLimit",
        pub dmgd_min: i32 = "inputMinDmgDLimit",
        pub s1_min: i32 = "inputMinS1Limit",
        pub s2_min: i32 = "inputMinS2Limit",
        pub s3_min: i32 = "inputMinS3Limit",
        pub upgrades_min: i32 = "inputMinUpgradesLimit",
        pub conversions_min: i32 = "inputMinConversionsLimit",
        pub equipped_min: i32 = "inputMinEquippedLimit",
        pub score_min: i32 = "inputMinScoreLimit",
        pub bs_min: i32 = "inputMinBSLimit",
        pub priority_min: i32 = "inputMinPriorityLimit",
        pub atk_max: i32 = "inputAtkMaxLimit" [default = i32::MAX],
        pub hp_max: i32 = "inputHpMaxLimit" [default = i32::MAX],
        pub def_max: i32 = "inputDefMaxLimit" [default = i32::MAX],
        pub spd_max: i32 = "inputSpdMaxLimit" [default = i32::MAX],
        pub cr_max: i32 = "inputCrMaxLimit" [default = i32::MAX],
        pub cd_max: i32 = "inputCdMaxLimit" [default = i32::MAX],
        pub eff_max: i32 = "inputEffMaxLimit" [default = i32::MAX],
        pub res_max: i32 = "inputResMaxLimit" [default = i32::MAX],
        pub cp_max: i32 = "inputMaxCpLimit" [default = i32::MAX],
        pub hpps_max: i32 = "inputMaxHppsLimit" [default = i32::MAX],
        pub ehp_max: i32 = "inputMaxEhpLimit" [default = i32::MAX],
        pub ehpps_max: i32 = "inputMaxEhppsLimit" [default = i32::MAX],
        pub dmg_max: i32 = "inputMaxDmgLimit" [default = i32::MAX],
        pub dmgps_max: i32 = "inputMaxDmgpsLimit" [default = i32::MAX],
        pub mcdmg_max: i32 = "inputMaxMcdmgLimit" [default = i32::MAX],
        pub mcdmgps_max: i32 = "inputMaxMcdmgpsLimit" [default = i32::MAX],
        pub dmgh_max: i32 = "inputMaxDmgHLimit" [default = i32::MAX],
        pub dmgd_max: i32 = "inputMaxDmgDLimit" [default = i32::MAX],
        pub s1_max: i32 = "inputMaxS1Limit" [default = i32::MAX],
        pub s2_max: i32 = "inputMaxS2Limit" [default = i32::MAX],
        pub s3_max: i32 = "inputMaxS3Limit" [default = i32::MAX],
        pub upgrades_max: i32 = "inputMaxUpgradesLimit" [default = i32::MAX],
        pub conversions_max: i32 = "inputMaxConversionsLimit" [default = i32::MAX],
        pub equipped_max: i32 = "inputMaxEquippedLimit" [default = i32::MAX],
        pub score_max: i32 = "inputMaxScoreLimit" [default = i32::MAX],
        pub bs_max: i32 = "inputMaxBSLimit" [default = i32::MAX],
        pub priority_max: i32 = "inputMaxPriorityLimit" [default = i32::MAX],
        pub atk_min_force: Option<i32> = "inputAtkMinForce",
        pub atk_max_force: Option<i32> = "inputAtkMaxForce",
        pub atk_percent_min_force: Option<i32> = "inputAtkPercentMinForce",
        pub atk_percent_max_force: Option<i32> = "inputAtkPercentMaxForce",
        pub spd_min_force: Option<i32> = "inputSpdMinForce",
        pub spd_max_force: Option<i32> = "inputSpdMaxForce",
        pub cr_min_force: Option<i32> = "inputCrMinForce",
        pub cr_max_force: Option<i32> = "inputCrMaxForce",
        pub cd_min_force: Option<i32> = "inputCdMinForce",
        pub cd_max_force: Option<i32> = "inputCdMaxForce",
        pub hp_min_force: Option<i32> = "inputHpMinForce",
        pub hp_max_force: Option<i32> = "inputHpMaxForce",
        pub hp_percent_min_force: Option<i32> = "inputHpPercentMinForce",
        pub hp_percent_max_force: Option<i32> = "inputHpPercentMaxForce",
        pub def_min_force: Option<i32> = "inputDefMinForce",
        pub def_max_force: Option<i32> = "inputDefMaxForce",
        pub def_percent_min_force: Option<i32> = "inputDefPercentMinForce",
        pub def_percent_max_force: Option<i32> = "inputDefPercentMaxForce",
        pub eff_min_force: Option<i32> = "inputEffMinForce",
        pub eff_max_force: Option<i32> = "inputEffMaxForce",
        pub res_min_force: Option<i32> = "inputResMinForce",
        pub res_max_force: Option<i32> = "inputResMaxForce",
        pub force_number_select: Option<i32> = "inputForceNumberSelect",
        pub force_mode: Option<i32> = "inputForceMode",
        pub filter_priority: Option<i32> = "inputFilterPriority",
        pub atk_priority: Option<i32> = "inputAtkPriority",
        pub hp_priority: Option<i32> = "inputHpPriority",
        pub def_priority: Option<i32> = "inputDefPriority",
        pub spd_priority: Option<i32> = "inputSpdPriority",
        pub cr_priority: Option<i32> = "inputCrPriority",
        pub cd_priority: Option<i32> = "inputCdPriority",
        pub eff_priority: Option<i32> = "inputEffPriority",
        pub res_priority: Option<i32> = "inputResPriority",
    }
}

/// One piece a hero wears: the key it is filed under and the piece as last seen. The piece's `id` is what
/// ties it to the item list; the copy only matters when the list no longer has that id.
#[derive(Clone, Debug, PartialEq)]
pub struct Worn {
    /// The slot the piece is filed under; `None` for a key that named no slot.
    pub key: Option<Slot>,
    pub item: Item,
}

/// What a hero wears, as a JSON object from slot name to item.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Equipment {
    pub worn: Vec<Worn>,
}

impl Equipment {
    pub fn get(&self, key: Option<Slot>) -> Option<&Item> {
        self.worn.iter().find(|entry| entry.key == key).map(|entry| &entry.item)
    }

    /// Files a piece under a key and hands back what was there.
    pub fn put(&mut self, key: Option<Slot>, item: Item) -> Option<Item> {
        match self.worn.iter_mut().find(|entry| entry.key == key) {
            Some(entry) => Some(std::mem::replace(&mut entry.item, item)),
            None => {
                self.worn.push(Worn { key, item });
                None
            }
        }
    }

    pub fn remove(&mut self, key: Option<Slot>) -> Option<Item> {
        let position = self.worn.iter().position(|entry| entry.key == key)?;
        Some(self.worn.remove(position).item)
    }
}

impl Wire for Equipment {
    fn absent() -> Self {
        Equipment::default()
    }

    fn read(value: &Value) -> Result<Self, String> {
        let Value::Object(fields) = value else {
            return Err(format!("expected an object, found {}", kind(value)));
        };
        let mut equipment = Equipment::default();
        for (name, piece) in fields {
            let key = Slot::from_name(name);
            if key.is_none() && equipment.get(None).is_some() {
                return Err(format!("\"{name}\" is a second key that names no gear slot"));
            }
            if piece.is_null() {
                // Nothing worn under this key
                continue;
            }
            let item = Item::from_json(piece).map_err(|error| format!("{name}: {error}"))?;
            equipment.put(key, item);
        }
        Ok(equipment)
    }

    fn write(&self) -> Option<Value> {
        let mut fields = Map::new();
        for entry in &self.worn {
            let name = entry.key.map_or("null", Slot::name);
            fields.insert(name.to_string(), entry.item.to_json());
        }
        Some(Value::Object(fields))
    }
}

record! {
    /// A hero: who they are, the bonuses typed in for them, what they wear and the builds saved for them.
    pub struct Hero {
        pub atk: i32 = "atk",
        pub hp: i32 = "hp",
        pub def: i32 = "def",
        pub cr: i32 = "cr",
        pub cd: i32 = "cd",
        pub eff: i32 = "eff",
        pub res: i32 = "res",
        pub dac: i32 = "dac",
        pub spd: i32 = "spd",
        pub cp: i32 = "cp",
        pub ehp: i32 = "ehp",
        pub hpps: i32 = "hpps",
        pub ehpps: i32 = "ehpps",
        pub dmg: i32 = "dmg",
        pub dmgps: i32 = "dmgps",
        pub mcdmg: i32 = "mcdmg",
        pub mcdmgps: i32 = "mcdmgps",
        pub dmgh: i32 = "dmgh",
        pub dmgd: i32 = "dmgd",
        pub s1: i32 = "s1",
        pub s2: i32 = "s2",
        pub s3: i32 = "s3",
        pub upgrades: i32 = "upgrades",
        pub score: i32 = "score",
        pub bs: i32 = "bs",
        pub priority: i32 = "priority",
        pub conversions: i32 = "conversions",
        pub id: Option<String> = "id",
        pub name: Option<String> = "name",
        /// Place in the hero list, from 1.
        pub index: i32 = "index",
        pub rarity: i32 = "rarity",
        pub stars: i32 = "stars",
        pub attribute: Option<String> = "attribute",
        pub role: Option<String> = "role",
        pub bonus_atk: i32 = "bonusAtk",
        pub bonus_def: i32 = "bonusDef",
        pub bonus_hp: i32 = "bonusHp",
        pub bonus_atk_percent: f32 = "bonusAtkPercent",
        pub bonus_def_percent: f32 = "bonusDefPercent",
        pub bonus_hp_percent: f32 = "bonusHpPercent",
        pub bonus_speed: i32 = "bonusSpeed",
        pub bonus_cr: f32 = "bonusCr",
        pub bonus_cd: f32 = "bonusCd",
        pub bonus_eff: f32 = "bonusEff",
        pub bonus_res: f32 = "bonusRes",
        pub aei_atk: f32 = "aeiAtk",
        pub aei_def: f32 = "aeiDef",
        pub aei_hp: f32 = "aeiHp",
        pub aei_atk_percent: f32 = "aeiAtkPercent",
        pub aei_def_percent: f32 = "aeiDefPercent",
        pub aei_hp_percent: f32 = "aeiHpPercent",
        pub aei_speed: i32 = "aeiSpeed",
        pub aei_cr: f32 = "aeiCr",
        pub aei_cd: f32 = "aeiCd",
        pub aei_eff: f32 = "aeiEff",
        pub aei_res: f32 = "aeiRes",
        pub final_atk_multiplier: f32 = "finalAtkMultiplier",
        pub final_def_multiplier: f32 = "finalDefMultiplier",
        pub final_hp_multiplier: f32 = "finalHpMultiplier",
        pub artifact_attack: f32 = "artifactAttack",
        pub artifact_health: f32 = "artifactHealth",
        pub artifact_defense: f32 = "artifactDefense",
        pub artifact_name: Option<String> = "artifactName",
        pub artifact_level: Option<String> = "artifactLevel",
        pub imprint_number: Option<String> = "imprintNumber",
        pub ee_number: Option<String> = "eeNumber",
        pub skill_enhancements: i32 = "skillEnhancements",
        pub bonus_max_atk_percent: i32 = "bonusMaxAtkPercent",
        pub bonus_max_def_percent: i32 = "bonusMaxDefPercent",
        pub bonus_max_hp_percent: i32 = "bonusMaxHpPercent",
        pub mod_grade: Option<String> = "modGrade",
        pub keep_stat_options: Option<String> = "keepStatOptions",
        pub roll_quality: Option<f32> = "rollQuality",
        pub limit_rolls: Option<i32> = "limitRolls",
        pub keep_stats: Option<Vec<Option<Stat>>> = "keepStats",
        pub ignore_stats: Option<Vec<Option<Stat>>> = "ignoreStats",
        pub discard_stats: Option<Vec<Option<Stat>>> = "discardStats",
        /// Stat goals the player set for the hero. Kept for the app as it sent them.
        pub stat_targets: Option<Value> = "statTargets",
        pub sets: Option<Vec<Option<i32>>> = "sets",
        pub equipment: Equipment = "equipment",
        pub builds: Vec<Build> = "builds",
        pub saved_request: Option<SavedRequest> = "optimizationRequest",
        pub skill_choices: Option<SkillChoices> = "skillOptions",
        pub damage_multipliers: Option<DamageMultipliers> = "damageMultipliers",
        pub skills: Option<HeroSkills> = "skills",
    }
}

record! {
    /// A hero's entry in the game data: base stats at five and six stars, and their skills.
    pub struct BaseEntry {
        pub five_star: Option<Build> = "lv50FiveStarFullyAwakened",
        pub six_star: Option<Build> = "lv60SixStarFullyAwakened",
        pub skills: Option<HeroSkills> = "skills",
    }
}

record! {
    /// An artifact's own stats at level 0.
    pub struct ArtifactBase {
        pub attack: Option<f32> = "attack",
        pub health: Option<f32> = "health",
        pub defense: Option<f32> = "defense",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn set_numbers_and_sizes_follow_the_table() {
        assert_eq!(GearSet::ALL.len(), SET_COUNT);
        assert_eq!(GearSet::Health.index(), 0);
        assert_eq!(GearSet::Penetration.index(), 13);
        assert_eq!(GearSet::Fervor.index(), 23);
        let four_piece: Vec<usize> = GearSet::ALL
            .iter()
            .filter(|set| set.pieces() == 4)
            .map(|set| set.index())
            .collect();
        assert_eq!(four_piece, vec![2, 3, 6, 7, 8, 11, 14, 15, 16, 18, 19, 20, 22]);
        assert_eq!(Stat::Speed.index(), 10);
        assert_eq!(Stat::DualAttack.index(), 11);
        assert_eq!(Stat::from_name("CriticalHitChancePercent"), Some(Stat::CritChance));
    }

    #[test]
    fn unknown_fields_are_dropped_and_unknown_names_become_absent() {
        let item = Item::from_json(&json!({
            "gear": "Sword", "set": "SpeedSet", "ingameId": 991, "enhance": "15", "locked": "true",
            "main": { "type": "Attack", "value": 525, "reforgedValue": 600 },
            "surprise": 1
        }))
        .unwrap();
        assert_eq!(item.gear, None);
        assert_eq!(item.set, Some(GearSet::Speed));
        assert_eq!(item.game_id.as_deref(), Some("991"));
        assert_eq!(item.enhance, Some(15));
        assert!(item.locked);
        let written = item.to_json();
        assert_eq!(written["main"], json!({ "type": "Attack", "value": 525 }));
        assert!(written.get("surprise").is_none());
        assert!(written.get("gear").is_none());
        // Plain numbers and flags are always written
        assert_eq!(written["wss"], json!(0));
        assert_eq!(written["disableMods"], json!(false));
        assert!(Item::from_json(&json!({ "enhance": 1.5 })).is_err());
        assert!(Item::from_json(&json!({ "main": 3 })).is_err());
    }

    #[test]
    fn build_identity_runs_ids_and_mods_together() {
        let build = Build::from_json(&json!({
            "items": ["a", "b", null, "d", "e", "f"],
            "mods": [null, { "index": 2, "value": 4, "originalValue": 180, "type": "Speed", "originalType": "Health" },
                     null, null, null, null]
        }))
        .unwrap();
        assert_eq!(
            build.identity().as_deref(),
            Some(r#"abnulldef{"originalType":"Health","type":"Speed","originalValue":180,"value":4,"index":2}"#)
        );
        let short = Build::from_json(&json!({ "items": ["a", "b"] })).unwrap();
        assert_eq!(short.identity(), None);
        assert_eq!(Build::default().identity(), None);
        let partial = Mod::from_json(&json!({ "type": "Speed", "index": 0 })).unwrap();
        assert_eq!(partial.identity_text(), r#"{"type":"Speed","index":0}"#);
    }

    #[test]
    fn skill_numbers_tell_missing_from_null() {
        let option = SkillOption::from_json(&json!({ "name": "S1 crit", "rate": 1.2, "pow": null })).unwrap();
        assert_eq!(option.rate, Some(1.2));
        assert_eq!(option.pow, None);
        assert_eq!(option.targets, Some(0));
        assert_eq!(option.penetration, Some(0.0));
        assert_eq!(
            HeroSkills::placeholder().to_json(),
            json!({ "S1": [{}, {}, {}], "S2": [{}, {}, {}], "S3": [{}, {}, {}] })
        );
    }

    #[test]
    fn damage_multipliers_fill_in_their_defaults() {
        let read = DamageMultipliers::from_json(&json!({ "rate": [0.5, 1.5, 2], "note": "x", "pow": null })).unwrap();
        assert_eq!(read.rate, vec![Some(0.5), Some(1.5), Some(2.0)]);
        assert_eq!(read.pow, vec![Some(1.0); 3]);
        assert_eq!(read.targets, vec![Some(0); 3]);
        assert_eq!(read.penetration, vec![Some(0.0); 3]);
        let written = read.to_json();
        assert_eq!(written["hitMulti"], json!([1, 1, 1]));
        assert_eq!(written["targets"], json!([0, 0, 0]));
        assert!(written.get("note").is_none());
    }

    #[test]
    fn saved_request_limits_default_to_the_extremes() {
        let saved = SavedRequest::from_json(&json!({
            "inputAtkMaxLimit": null, "inputSpdMinLimit": 250, "inputBestNColumn": "speediness",
            "inputBestNOrder": "desc", "inputSets": [["SpeedSet", "Nonsense"], null], "enhanceLimit": ["12"],
            "inputMinItemGSLimit": 70, "surprise": 1
        }))
        .unwrap();
        assert_eq!(saved.atk_max, i32::MAX);
        assert_eq!(saved.cp_max, i32::MAX);
        assert_eq!(saved.spd_min, 250);
        assert_eq!(saved.input_best_n_column, None);
        assert_eq!(saved.input_best_n_order, Some(SortOrder::Descending));
        let written = saved.to_json();
        assert_eq!(written["inputSets"], json!([["SpeedSet", null], null]));
        assert_eq!(written["inputMaxBSLimit"], json!(i32::MAX));
        // The filters the app applies itself come back as they were sent
        assert_eq!(written["enhanceLimit"], json!(["12"]));
        assert_eq!(written["inputMinItemGSLimit"], json!(70));
        assert!(written.get("inputMaxItemGSLimit").is_none());
        assert!(written.get("surprise").is_none());
        assert!(written.get("hero").is_none());
    }

    #[test]
    fn equipment_keeps_one_stray_key_and_refuses_two() {
        let hero = Hero::from_json(&json!({
            "name": "Ras", "path": "x",
            "equipment": { "Weapon": { "id": "w" }, "Cape": { "id": "c" } }
        }))
        .unwrap();
        assert_eq!(hero.equipment.worn.len(), 2);
        let written = hero.to_json();
        assert_eq!(written["equipment"]["null"]["id"], json!("c"));
        assert_eq!(written["builds"], json!([]));
        assert!(written.get("path").is_none());
        assert!(Hero::from_json(&json!({ "equipment": { "Cape": {}, "Hat": {} } })).is_err());
        assert_eq!(Hero::from_json(&json!({})).unwrap().to_json()["equipment"], json!({}));
    }
}
