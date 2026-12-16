//! Operations on heroes: reading them, replacing and adding to the list, equipping and unequipping gear,
//! the bonuses and settings stored per hero, and their saved builds.

use std::collections::HashMap;

use serde_json::Value;

use crate::calc::BaseStats;
use crate::items::no_such_item;
use crate::model::{ArtifactBase, BaseEntry, Build, Hero, SavedRequest, SkillChoices, Stat};
use crate::roster::Roster;
use crate::settings::Settings;

record! {
    /// The body of `/heroes/setBonusStats`. Every one of these is written to the hero, so whatever the
    /// request leaves out goes back to nothing.
    pub struct BonusStats {
        pub hero_id: Option<String> = "heroId",
        pub atk: i32 = "atk",
        pub def: i32 = "def",
        pub hp: i32 = "hp",
        pub atk_percent: f32 = "atkPercent",
        pub def_percent: f32 = "defPercent",
        pub hp_percent: f32 = "hpPercent",
        pub speed: i32 = "speed",
        pub cr: f32 = "cr",
        pub cd: f32 = "cd",
        pub eff: f32 = "eff",
        pub res: f32 = "res",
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
        pub skill_enhancements: Option<i32> = "skillEnhancements",
        pub stars: i32 = "stars",
    }
}

record! {
    /// The body of `/heroes/setModStats`: a hero's substat-mod preferences, kept for the app.
    pub struct ModStats {
        pub hero_id: Option<String> = "heroId",
        pub mod_grade: Option<String> = "modGrade",
        pub keep_stat_options: Option<String> = "keepStatOptions",
        pub roll_quality: Option<f32> = "rollQuality",
        pub limit_rolls: Option<i32> = "limitRolls",
        pub keep_stats: Option<Vec<Option<Stat>>> = "keepStats",
        pub ignore_stats: Option<Vec<Option<Stat>>> = "ignoreStats",
        pub discard_stats: Option<Vec<Option<Stat>>> = "discardStats",
    }
}

record! {
    /// The body of `/heroes/setStatTargets`: the stat goals the player set for a hero, kept for the app.
    pub struct StatTargets {
        pub hero_id: Option<String> = "heroId",
        pub targets: Option<Value> = "statTargets",
    }
}

record! {
    /// The body of `/heroes/setSkillOptions`: which variant of each skill a hero's skill ratings are for.
    pub struct SkillOptions {
        pub hero_id: Option<String> = "heroId",
        pub choices: Option<SkillChoices> = "skillOptions",
    }
}

impl Roster {
    /// Brings every hero up to date and returns them as JSON, in list order.
    pub fn read_all_heroes(&mut self, reforged: bool, settings: Settings) -> Result<Vec<serde_json::Value>, String> {
        let (reader, heroes) = self.reader(settings);
        let mut written = Vec::with_capacity(heroes.len());
        for hero in heroes.iter_mut() {
            reader.read_hero(hero, reforged)?;
            written.push(hero.to_json());
        }
        Ok(written)
    }

    /// Brings one hero up to date and returns its position, or `None` when there is nothing to show: no hero
    /// has the id, or the game data does not know the hero.
    pub fn read_hero_by_id(
        &mut self,
        id: &Option<String>,
        reforged: bool,
        settings: Settings,
    ) -> Result<Option<(usize, BaseStats)>, String> {
        if id.is_none() {
            return Ok(None);
        }
        let Some(position) = self.find_hero(id) else {
            return Ok(None);
        };
        if self.base_stats.is_none() {
            return Err("No hero game data has been loaded".to_string());
        }
        let hero = &self.heroes[position];
        let Some(entry) = self.base_entry(hero.name.as_deref()) else {
            return Ok(None);
        };
        let base = BaseStats::resolve(entry, hero.stars)?;
        self.read_hero_at(position, reforged, settings)?;
        Ok(Some((position, base)))
    }

    pub fn read_hero_at(&mut self, position: usize, reforged: bool, settings: Settings) -> Result<(), String> {
        let (reader, heroes) = self.reader(settings);
        reader.read_hero(&mut heroes[position], reforged)
    }

    /// Replaces the hero list. Pieces sent inside a hero's equipment are not added to the gear list. If the
    /// game data lacks one of the heroes, nothing changes.
    pub fn set_heroes(&mut self, mut heroes: Vec<Hero>) -> Result<(), String> {
        enroll(self.base_stats.as_ref(), &mut heroes)?;
        self.heroes = heroes;
        Ok(())
    }

    /// Adds heroes to the end of the list, with their skills, and renumbers everyone. If the game data lacks
    /// one of them, nothing changes.
    pub fn add_heroes(&mut self, mut heroes: Vec<Hero>) -> Result<(), String> {
        // (The engine this replaces gave a hero added this way no skills until the whole list was next set.)
        enroll(self.base_stats.as_ref(), &mut heroes)?;
        self.heroes.extend(heroes);
        for (position, hero) in self.heroes.iter_mut().enumerate() {
            hero.index = position as i32 + 1;
        }
        Ok(())
    }

    /// Removes a hero, taking their gear off first. Returns whether there was such a hero.
    pub fn remove_hero(&mut self, id: &Option<String>, settings: Settings) -> Result<bool, String> {
        let Some(position) = self.find_hero(id) else {
            return Ok(false);
        };
        let worn: Vec<Option<String>> = self.heroes[position]
            .equipment
            .worn
            .iter()
            .map(|entry| entry.item.id.clone())
            .collect();
        for item_id in &worn {
            // Quirk: a worn piece that is no longer in the gear list stops the removal; the hero stays
            let item = self.find_item(item_id).ok_or_else(|| no_such_item(item_id))?;
            let item = &mut self.items[item];
            item.worn_by_id = None;
            item.worn_by_name = None;
            if settings.unlock_on_unequip {
                item.locked = false;
            }
        }
        // The hero's gear is off before they leave, which shows when the removal stops just below
        self.heroes[position].equipment.worn.clear();
        // The rest are treated as a freshly set list: skills from the game data, numbered from 1.
        // Quirk: this happens before the hero leaves the list. If the game data does not know one of the
        // others, the removal stops there: the hero stays, wearing nothing, and the heroes before the unknown
        // one keep their new numbers.
        let mut staying: Vec<&mut Hero> = self.heroes.iter_mut().filter(|hero| hero.id != *id).collect();
        enroll(self.base_stats.as_ref(), &mut staying)?;
        self.heroes.retain(|hero| hero.id != *id);
        Ok(true)
    }

    /// The heroes as stored, without bringing their stats up to date; only what they wear is matched against
    /// the gear list.
    pub fn stored_heroes(&mut self, settings: Settings) -> Vec<serde_json::Value> {
        let (reader, heroes) = self.reader(settings);
        heroes
            .iter_mut()
            .map(|hero| {
                reader.refresh_equipment(hero);
                hero.to_json()
            })
            .collect()
    }

    /// Takes one piece (by position in the gear list) off whoever wears it.
    fn unequip_at(&mut self, item: usize, settings: Settings) {
        let (wearer, slot) = (self.items[item].worn_by_id.clone(), self.items[item].gear);
        if let Some(hero) = self.find_hero(&wearer) {
            // Quirk: whatever the wearer has in that slot is taken off, without checking it is this piece
            self.heroes[hero].equipment.remove(slot);
        }
        let item = &mut self.items[item];
        item.worn_by_id = None;
        item.worn_by_name = None;
        if settings.unlock_on_unequip {
            item.locked = false;
        }
    }

    /// Unequips pieces by id. Stops at the first id that matches nothing, keeping the changes so far.
    pub fn unequip(&mut self, ids: &[Option<String>], settings: Settings) -> Result<(), String> {
        for id in ids {
            let item = self.find_item(id).ok_or_else(|| no_such_item(id))?;
            self.unequip_at(item, settings);
        }
        Ok(())
    }

    /// Puts pieces on a hero, one after another. Returns the hero's position, or `None` if no hero has the
    /// id. Stops at the first item id that matches nothing; pieces before it stay equipped.
    pub fn equip(
        &mut self,
        hero_id: &Option<String>,
        item_ids: &[Option<String>],
        settings: Settings,
    ) -> Result<Option<usize>, String> {
        let Some(hero) = self.find_hero(hero_id) else {
            return Ok(None);
        };
        for item_id in item_ids {
            let item = self.find_item(item_id).ok_or_else(|| no_such_item(item_id))?;
            let slot = self.items[item].gear;

            // Whoever wore it before loses what is in that slot
            if let Some(wearer) = self.items[item]
                .worn_by_id
                .clone()
                .filter(|wearer| Some(wearer) != hero_id.as_ref())
            {
                let previous = self
                    .find_hero(&Some(wearer))
                    .ok_or("The piece says it is worn by a hero who does not exist")?;
                // Quirk: no check that the slot holds this piece
                self.heroes[previous].equipment.remove(slot);
            }

            let replaced = self.heroes[hero].equipment.put(slot, self.items[item].clone());
            if let Some(replaced) = replaced.filter(|replaced| replaced.id != self.items[item].id) {
                // The piece that was in the slot is unequipped properly, which is where it may get unlocked.
                // A piece no longer in the gear list is just forgotten.
                if let Some(old) = self.find_item(&replaced.id) {
                    self.unequip_at(old, settings);
                }
            }

            let name = self.heroes[hero].name.clone();
            let piece = &mut self.items[item];
            piece.worn_by_id = hero_id.clone();
            piece.worn_by_name = name;
            // Unequipping the old piece may have emptied the slot again
            let piece = piece.clone();
            self.heroes[hero].equipment.put(slot, piece);
        }
        Ok(Some(hero))
    }

    pub fn set_bonus_stats(&mut self, bonus: BonusStats) {
        let Some(position) = self.find_hero(&bonus.hero_id) else {
            return;
        };
        let hero = &mut self.heroes[position];
        hero.bonus_atk = bonus.atk;
        hero.bonus_def = bonus.def;
        hero.bonus_hp = bonus.hp;
        hero.bonus_atk_percent = bonus.atk_percent;
        hero.bonus_def_percent = bonus.def_percent;
        hero.bonus_hp_percent = bonus.hp_percent;
        hero.bonus_speed = bonus.speed;
        hero.bonus_cr = bonus.cr;
        hero.bonus_cd = bonus.cd;
        hero.bonus_eff = bonus.eff;
        hero.bonus_res = bonus.res;
        hero.aei_atk = bonus.aei_atk;
        hero.aei_def = bonus.aei_def;
        hero.aei_hp = bonus.aei_hp;
        hero.aei_atk_percent = bonus.aei_atk_percent;
        hero.aei_def_percent = bonus.aei_def_percent;
        hero.aei_hp_percent = bonus.aei_hp_percent;
        hero.aei_speed = bonus.aei_speed;
        hero.aei_cr = bonus.aei_cr;
        hero.aei_cd = bonus.aei_cd;
        hero.aei_eff = bonus.aei_eff;
        hero.aei_res = bonus.aei_res;
        hero.final_atk_multiplier = bonus.final_atk_multiplier;
        hero.final_def_multiplier = bonus.final_def_multiplier;
        hero.final_hp_multiplier = bonus.final_hp_multiplier;
        hero.artifact_attack = bonus.artifact_attack;
        hero.artifact_health = bonus.artifact_health;
        hero.artifact_defense = bonus.artifact_defense;
        hero.artifact_name = bonus.artifact_name;
        hero.artifact_level = bonus.artifact_level;
        hero.imprint_number = bonus.imprint_number;
        hero.ee_number = bonus.ee_number;
        // Left as it was when the request doesn't say
        if let Some(count) = bonus.skill_enhancements {
            hero.skill_enhancements = count;
        }
        hero.stars = bonus.stars;
    }

    pub fn set_mod_stats(&mut self, stats: ModStats) {
        let Some(position) = self.find_hero(&stats.hero_id) else {
            return;
        };
        let hero = &mut self.heroes[position];
        hero.mod_grade = stats.mod_grade;
        hero.keep_stat_options = stats.keep_stat_options;
        hero.roll_quality = stats.roll_quality;
        hero.limit_rolls = stats.limit_rolls;
        hero.keep_stats = stats.keep_stats;
        hero.ignore_stats = stats.ignore_stats;
        hero.discard_stats = stats.discard_stats;
    }

    /// Keeps a hero's stat goals. A hero the engine does not hold is ignored.
    pub fn set_stat_targets(&mut self, targets: StatTargets) {
        if let Some(position) = self.find_hero(&targets.hero_id) {
            self.heroes[position].stat_targets = targets.targets;
        }
    }

    /// Sets which variant of each skill a hero's ratings are for. A hero the engine does not hold is ignored.
    pub fn set_skill_options(&mut self, options: SkillOptions) {
        if let Some(position) = self.find_hero(&options.hero_id) {
            let hero = &mut self.heroes[position];
            hero.skill_choices = options.choices;
            // The skill numbers a search left with the hero were for the old choice, and would be used ahead
            // of the new one
            hero.damage_multipliers = None;
        }
    }

    /// Replaces the hero game data. Heroes already stored keep the skills they have.
    pub fn set_base_stats(&mut self, table: Option<HashMap<String, BaseEntry>>) {
        self.base_stats = table;
    }

    /// Replaces the artifact table.
    pub fn set_artifact_stats(&mut self, table: HashMap<String, ArtifactBase>) {
        self.artifacts = table;
    }

    /// Stores the filter settings last used for a hero. An unknown hero is not an error.
    pub fn save_request(&mut self, hero_id: &Option<String>, request: SavedRequest) {
        if hero_id.is_none() {
            return;
        }
        if let Some(position) = self.find_hero(hero_id) {
            self.heroes[position].saved_request = Some(request);
        }
    }

    /// Saves a build for a hero unless they already have the same one.
    pub fn add_build(&mut self, hero_id: &Option<String>, build: Build) {
        let Some(identity) = build.identity() else {
            return;
        };
        let Some(position) = self.find_hero(hero_id) else {
            return;
        };
        let builds = &mut self.heroes[position].builds;
        if !builds.iter().any(|saved| saved.identity().as_ref() == Some(&identity)) {
            builds.push(build);
        }
    }

    /// Renames the hero's first saved build that is the same build as the one given.
    pub fn rename_build(&mut self, hero_id: &Option<String>, build: Build) {
        let Some(position) = self.find_hero(hero_id) else {
            return;
        };
        let identity = build.identity();
        if let Some(saved) = self.heroes[position]
            .builds
            .iter_mut()
            .find(|saved| saved.identity() == identity)
        {
            saved.name = build.name;
        }
    }

    /// Removes every saved build of the hero that is the same build as the one given.
    pub fn remove_build(&mut self, hero_id: &Option<String>, build: &Build) {
        let Some(position) = self.find_hero(hero_id) else {
            return;
        };
        let identity = build.identity();
        self.heroes[position]
            .builds
            .retain(|saved| saved.identity() != identity);
    }
}

/// Gives heroes their skills from the game data and numbers them from 1. Stops at the first hero the game
/// data does not know.
fn enroll<H: std::borrow::BorrowMut<Hero>>(
    table: Option<&HashMap<String, BaseEntry>>,
    heroes: &mut [H],
) -> Result<(), String> {
    for (position, hero) in heroes.iter_mut().enumerate() {
        let hero = hero.borrow_mut();
        let name = hero.name.as_deref();
        let entry = table
            .and_then(|table| table.get(name?))
            .ok_or_else(|| format!("There is no game data for the hero \"{}\"", name.unwrap_or("")))?;
        hero.skills = entry.skills.clone();
        hero.index = position as i32 + 1;
    }
    Ok(())
}

/// A hero's base stats in the shape of a build, as `/heroes/getHeroById` returns them.
pub fn base_stats_reply(base: &BaseStats, name: Option<String>) -> Build {
    Build {
        atk: base.atk,
        hp: base.hp,
        def: base.def,
        cr: base.cr,
        cd: base.cd,
        eff: base.eff,
        res: base.res,
        dac: base.dac,
        spd: base.spd,
        bonus: base.bonus,
        name,
        ..Build::default()
    }
}
