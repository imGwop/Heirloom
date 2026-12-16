//! The roster: every piece of gear and every hero the engine knows, with the game tables their stats are
//! worked out from. Also "reading" a hero, which brings their stats, equipment and saved builds up to date.
//!
//! The operations on gear are in `items`, the operations on heroes in `heroes`.

use std::collections::HashMap;

use crate::calc::{self, BaseStats, BuildStats, HeroConstants, PieceStats, SetCounts};
use crate::model::{ArtifactBase, BaseEntry, Build, Hero, HeroSkills, Item, Mod, Slot, StatsBlock, SET_COUNT};
use crate::settings::Settings;

/// Everything the engine holds between requests, apart from settings and searches. Nothing here is ever
/// written to disk, and ids are never made up or checked for uniqueness: "the item with id X" is always the
/// first one in list order.
#[derive(Default)]
pub struct Roster {
    pub items: Vec<Item>,
    pub heroes: Vec<Hero>,
    /// Game data by hero name. `None` when the app took the table away, which makes every hero unreadable.
    pub base_stats: Option<HashMap<String, BaseEntry>>,
    /// Level-0 artifact stats by artifact name.
    pub artifacts: HashMap<String, ArtifactBase>,
}

/// Finds items by id without walking the list each time. Among items sharing an id, the first one wins; an
/// item with no id is found by asking for no id.
pub struct ItemIndex<'a> {
    positions: HashMap<Option<&'a str>, usize>,
}

impl<'a> ItemIndex<'a> {
    pub fn new(items: &'a [Item]) -> Self {
        let mut positions = HashMap::with_capacity(items.len());
        for (position, item) in items.iter().enumerate() {
            positions.entry(item.id.as_deref()).or_insert(position);
        }
        ItemIndex { positions }
    }

    pub fn find(&self, id: &Option<String>) -> Option<usize> {
        self.positions.get(&id.as_deref()).copied()
    }
}

impl Roster {
    pub fn find_item(&self, id: &Option<String>) -> Option<usize> {
        self.items.iter().position(|item| item.id == *id)
    }

    pub fn find_hero(&self, id: &Option<String>) -> Option<usize> {
        self.heroes.iter().position(|hero| hero.id == *id)
    }

    /// The game data for a hero name, if the table has it.
    pub fn base_entry(&self, name: Option<&str>) -> Option<&BaseEntry> {
        self.base_stats.as_ref()?.get(name?)
    }

    /// A hero's base stats for a star level, ready for the calculations. This is what a search should use.
    pub fn base_for(&self, name: Option<&str>, stars: i32) -> Result<BaseStats, String> {
        let entry = self.base_entry(name).ok_or_else(|| unknown_hero(name))?;
        BaseStats::resolve(entry, stars)
    }

    /// Splits the roster into the heroes, to be changed, and a [`Reader`] over everything else.
    pub fn reader(&mut self, settings: Settings) -> (Reader<'_>, &mut Vec<Hero>) {
        let Roster {
            items,
            heroes,
            base_stats,
            artifacts,
            ..
        } = self;
        (Reader::new(items, base_stats.as_ref(), artifacts, settings), heroes)
    }
}

fn unknown_hero(name: Option<&str>) -> String {
    format!("There is no game data for the hero \"{}\"", name.unwrap_or(""))
}

/// What is needed to bring heroes up to date: the item list and the tables, but not the heroes themselves.
pub struct Reader<'a> {
    items: &'a [Item],
    index: ItemIndex<'a>,
    base_stats: Option<&'a HashMap<String, BaseEntry>>,
    artifacts: &'a HashMap<String, ArtifactBase>,
    settings: Settings,
}

impl<'a> Reader<'a> {
    pub fn new(
        items: &'a [Item],
        base_stats: Option<&'a HashMap<String, BaseEntry>>,
        artifacts: &'a HashMap<String, ArtifactBase>,
        settings: Settings,
    ) -> Self {
        Reader {
            items,
            index: ItemIndex::new(items),
            base_stats,
            artifacts,
            settings,
        }
    }

    /// Replaces each worn piece's copy with the item list's current version of it, where the list still has
    /// that id. A piece the list no longer has stays as it was last seen.
    pub fn refresh_equipment(&self, hero: &mut Hero) {
        for entry in &mut hero.equipment.worn {
            if let Some(position) = self.index.find(&entry.item.id) {
                entry.item = self.items[position].clone();
            }
        }
    }

    /// Works out the hero's artifact's own stats at its level. These only feed the bonus-stat score.
    pub fn refresh_artifact(&self, hero: &mut Hero) -> Result<(), String> {
        let level = calc::artifact_level(hero.artifact_level.as_deref());
        let (attack, health, defense) = match hero.artifact_name.as_ref().and_then(|name| self.artifacts.get(name)) {
            None => (0.0, 0.0, 0.0),
            Some(artifact) => {
                let stat = |level_zero: Option<f32>, what: &str| {
                    level_zero
                        .map(|value| calc::artifact_stat(value, level))
                        .ok_or_else(|| format!("The hero's artifact has no {what} value"))
                };
                (
                    stat(artifact.attack, "attack")?,
                    stat(artifact.health, "health")?,
                    stat(artifact.defense, "defense")?,
                )
            }
        };
        hero.artifact_attack = attack;
        hero.artifact_health = health;
        hero.artifact_defense = defense;
        Ok(())
    }

    /// Everything about the hero that the stat calculation needs. The artifact fields must be fresh.
    pub fn constants(&self, hero: &mut Hero) -> Result<HeroConstants, String> {
        let name = hero.name.as_deref();
        let entry = self
            .base_stats
            .and_then(|table| table.get(name?))
            .ok_or_else(|| unknown_hero(name))?;
        let base = BaseStats::resolve(entry, hero.stars)?;
        let skills = match &hero.damage_multipliers {
            Some(multipliers) => calc::skill_terms_from_multipliers(multipliers)?,
            None => {
                let outcome = calc::skill_terms_from_skills(hero.skills.as_ref(), hero.skill_choices.as_ref())?;
                if outcome.unusable {
                    // Quirk: a hero rated without usable skills is left holding three empty variants per
                    // skill, which is what replies and saves then show
                    hero.skills = Some(HeroSkills::placeholder());
                }
                outcome.terms
            }
        };
        Ok(HeroConstants::new(
            &base,
            hero,
            skills,
            &self.settings,
            calc::CRIT_DAMAGE_CAP,
        ))
    }

    /// Brings one hero up to date: artifact stats, equipment, stats and ratings, and saved builds. Builds
    /// whose items are no longer all in the item list are dropped.
    pub fn read_hero(&self, hero: &mut Hero, reforged: bool) -> Result<(), String> {
        if self.base_stats.is_none() {
            return Err("No hero game data has been loaded".to_string());
        }
        self.refresh_artifact(hero)?;
        self.refresh_equipment(hero);
        // Worked out once, and only if something needs it: a hero with no full set of gear and no usable
        // build can be read even when the game data does not know them
        let mut constants: Option<HeroConstants> = None;

        // Quirk: the engine never fills in a hero's set counts, and wipes any that were sent
        hero.sets = None;
        // Quirk: a stray equipment key counts as a piece, so six real pieces plus a stray one is "not six"
        if hero.equipment.worn.len() != 6 {
            store_hero_stats(hero, &BuildStats::default(), 0, 0, 0);
        } else {
            let hero_constants = self.constants_once(hero, &mut constants)?;
            // Slot order; a piece under a stray key goes last
            let mut order = [0usize, 1, 2, 3, 4, 5];
            order.sort_by_key(|&position| hero.equipment.worn[position].key.map_or(Slot::ALL.len(), Slot::index));
            let mut pieces = [PieceStats::default(); 6];
            let mut sets: SetCounts = [0; SET_COUNT];
            let (mut upgrades, mut conversions, mut priority) = (0i32, 0i32, 0i32);
            for (place, &position) in order.iter().enumerate() {
                let item = &hero.equipment.worn[position].item;
                let set = item.set.ok_or("An equipped piece has no set")?;
                sets[set.index()] += 1;
                pieces[place] = piece_stats(item, None, reforged, &hero_constants.base)?;
                upgrades = upgrades.wrapping_add(item.upgradeable);
                conversions = conversions.wrapping_add(item.convertable);
                priority = priority.wrapping_add(item.priority);
            }
            let stats = calc::evaluate(&hero_constants, &pieces, &sets);
            store_hero_stats(hero, &stats, upgrades, conversions, priority);
        }

        let mut position = 0;
        while position < hero.builds.len() {
            if self.build_is_whole(&hero.builds[position])? {
                let hero_constants = self.constants_once(hero, &mut constants)?;
                self.rate_build(&hero_constants, &mut hero.builds[position], reforged)?;
                position += 1;
            } else {
                let gone = hero.builds[position].identity();
                hero.builds.retain(|build| build.identity() != gone);
            }
        }
        Ok(())
    }

    fn constants_once(&self, hero: &mut Hero, cache: &mut Option<HeroConstants>) -> Result<HeroConstants, String> {
        if let Some(ready) = cache {
            return Ok(*ready);
        }
        let fresh = self.constants(hero)?;
        *cache = Some(fresh);
        Ok(fresh)
    }

    /// Whether every item the build names is still in the item list.
    fn build_is_whole(&self, build: &Build) -> Result<bool, String> {
        let ids = build.items.as_ref().ok_or("A saved build has no list of items")?;
        Ok(ids.iter().all(|id| self.index.find(id).is_some()))
    }

    /// Works out a saved build's stats and ratings afresh, provided all its items exist. Returns whether they
    /// did; if not, the build is left as it was.
    pub fn recompute_build(&self, hero: &mut Hero, build: &mut Build, reforged: bool) -> Result<bool, String> {
        self.refresh_artifact(hero)?;
        if !self.build_is_whole(build)? {
            return Ok(false);
        }
        let constants = self.constants(hero)?;
        self.rate_build(&constants, build, reforged)?;
        Ok(true)
    }

    fn rate_build(&self, constants: &HeroConstants, build: &mut Build, reforged: bool) -> Result<(), String> {
        let ids = build.items.as_ref().ok_or("A saved build has no list of items")?;
        if ids.len() < 6 {
            return Err("A saved build names fewer than six items".to_string());
        }
        if build.mods.as_ref().is_some_and(|mods| mods.len() < 6) {
            return Err("A saved build lists fewer than six substat mods".to_string());
        }
        let mut pieces = [PieceStats::default(); 6];
        let mut sets: SetCounts = [0; SET_COUNT];
        let (mut upgrades, mut conversions, mut priority) = (0i32, 0i32, 0i32);
        for (place, id) in ids.iter().take(6).enumerate() {
            let position = self
                .index
                .find(id)
                .ok_or("A saved build names an item that no longer exists")?;
            let item = &self.items[position];
            let set = item.set.ok_or("A piece in a saved build has no set")?;
            sets[set.index()] += 1;
            let applied = build.mods.as_ref().and_then(|mods| mods[place].as_ref());
            pieces[place] = piece_stats(item, applied, reforged, &constants.base)?;
            upgrades = upgrades.wrapping_add(item.upgradeable);
            conversions = conversions.wrapping_add(item.convertable);
            priority = priority.wrapping_add(item.priority);
        }
        let stats = calc::evaluate(constants, &pieces, &sets);
        build.atk = stats.atk;
        build.hp = stats.hp;
        build.def = stats.def;
        build.cr = stats.cr;
        build.cd = stats.cd;
        build.eff = stats.eff;
        build.res = stats.res;
        build.spd = stats.spd;
        build.cp = stats.cp;
        build.ehp = stats.ehp;
        build.hpps = stats.hpps;
        build.ehpps = stats.ehpps;
        build.dmg = stats.dmg;
        build.dmgps = stats.dmgps;
        build.mcdmg = stats.mcdmg;
        build.mcdmgps = stats.mcdmgps;
        build.dmgh = stats.dmgh;
        build.dmgd = stats.dmgd;
        build.s1 = stats.s1;
        build.s2 = stats.s2;
        build.s3 = stats.s3;
        build.score = stats.score;
        build.bs = stats.bs;
        build.upgrades = upgrades;
        build.conversions = conversions;
        build.priority = priority;
        build.eq = 0;
        // A build's dual attack chance is whatever it was sent with
        Ok(())
    }
}

/// What one item adds to a hero, from its reforged or current stats, optionally with a substat mod applied.
fn piece_stats(item: &Item, applied: Option<&Mod>, reforged: bool, base: &BaseStats) -> Result<PieceStats, String> {
    let modded: Option<StatsBlock> = match applied {
        None => None,
        Some(applied) => {
            let mut block = item
                .reforged
                .clone()
                .ok_or("A substat mod is applied to a piece with no reforged stats")?;
            if let Some(substat) = applied.replaced_stat.and_then(|stat| block.substat_mut(stat)) {
                *substat = 0;
            }
            if let Some(substat) = applied.stat.and_then(|stat| block.substat_mut(stat)) {
                *substat = applied.value.ok_or("A substat mod names a stat but no value")?;
            }
            Some(block)
        }
    };
    let (block, gear_score) = if reforged {
        (modded.as_ref().or(item.reforged.as_ref()), item.reforged_score)
    } else {
        // Quirk: a mod only changes the reforged stats, so it does nothing when the current stats are used.
        // Either way the gear score is the piece's own, not one worked out again with the mod.
        (item.augmented.as_ref(), item.score)
    };
    let block = block.ok_or(if reforged {
        "A piece has no reforged stats"
    } else {
        "A piece has no current stats"
    })?;
    PieceStats::new(block, gear_score, base)
}

fn store_hero_stats(hero: &mut Hero, stats: &BuildStats, upgrades: i32, conversions: i32, priority: i32) {
    hero.atk = stats.atk;
    hero.hp = stats.hp;
    hero.def = stats.def;
    hero.cr = stats.cr;
    hero.cd = stats.cd;
    hero.eff = stats.eff;
    hero.res = stats.res;
    // Quirk: a hero's dual attack chance always reads 0
    hero.dac = 0;
    hero.spd = stats.spd;
    hero.cp = stats.cp;
    hero.ehp = stats.ehp;
    hero.hpps = stats.hpps;
    hero.ehpps = stats.ehpps;
    hero.dmg = stats.dmg;
    hero.dmgps = stats.dmgps;
    hero.mcdmg = stats.mcdmg;
    hero.mcdmgps = stats.mcdmgps;
    hero.dmgh = stats.dmgh;
    hero.dmgd = stats.dmgd;
    hero.s1 = stats.s1;
    hero.s2 = stats.s2;
    hero.s3 = stats.s3;
    hero.score = stats.score;
    hero.bs = stats.bs;
    hero.upgrades = upgrades;
    hero.conversions = conversions;
    hero.priority = priority;
}
