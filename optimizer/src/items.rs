//! Operations on the gear list: replacing it, adding to it, merging a fresh import from the game into it,
//! editing, deleting and locking pieces, and marking duplicates.

use std::collections::{HashMap, HashSet, VecDeque};

use crate::calc;
use crate::model::{Item, MatchKey};
use crate::roster::{Reader, Roster};
use crate::settings::Settings;

/// Works out the five gear scores of a piece from the stats the app gave it.
fn score(item: &mut Item) -> Result<(), String> {
    let augmented = item.augmented.as_ref().ok_or("A piece has no stats (augmentedStats)")?;
    let scores = calc::gear_scores(augmented, item.reforged.as_ref());
    item.score = scores.plain;
    item.reforged_score = scores.reforged;
    item.damage_score = scores.damage;
    item.support_score = scores.support;
    item.combat_score = scores.combat;
    Ok(())
}

/// Readies pieces for the list: those with no set are quietly left out, the rest are scored.
fn admit(items: Vec<Item>) -> Result<Vec<Item>, String> {
    // Quirk: a piece whose set is missing or unknown is dropped without a word
    let mut kept: Vec<Item> = items.into_iter().filter(|item| item.set.is_some()).collect();
    for item in &mut kept {
        score(item)?;
    }
    Ok(kept)
}

/// A piece in the result of a merge: one that came in new, or one the list already had (by position).
enum Merged {
    Fresh(Box<Item>),
    Known(usize),
}

impl Roster {
    /// Replaces the whole gear list. What heroes wear is not touched; it is matched up by id when they are
    /// next read.
    pub fn set_items(&mut self, items: Vec<Item>) -> Result<(), String> {
        self.items = admit(items)?;
        Ok(())
    }

    /// Adds pieces to the end of the list. Nothing is checked against what is already there.
    pub fn add_items(&mut self, items: Vec<Item>) -> Result<(), String> {
        self.items.extend(admit(items)?);
        Ok(())
    }

    /// Overwrites the editable fields of each piece that is found by id, absent values included, and scores
    /// it again. Heroes are not told: a changed wearer or slot here is only a label on the piece.
    pub fn edit_items(&mut self, edits: Vec<Item>) -> Result<(), String> {
        for edit in edits {
            let Some(position) = self.find_item(&edit.id) else {
                continue;
            };
            let item = &mut self.items[position];
            // Quirk: the wearer and slot are rewritten on the piece alone; the hero wearing it keeps it, under
            // the slot it was put in. A piece edited to have no set is not removed either.
            item.worn_by_name = edit.worn_by_name;
            item.worn_by_id = edit.worn_by_id;
            item.locked = edit.locked;
            item.mods_disabled = edit.mods_disabled;
            item.augmented = edit.augmented;
            item.reforged = edit.reforged;
            item.enhance = edit.enhance;
            item.gear = edit.gear;
            item.level = edit.level;
            item.main = edit.main;
            item.rank = edit.rank;
            item.set = edit.set;
            item.substats = edit.substats;
            item.rolls_data = edit.rolls_data;
            item.storage = edit.storage;
            item.reforgeable = edit.reforgeable;
            item.upgradeable = edit.upgradeable;
            item.convertable = edit.convertable;
            item.material = edit.material;
            item.allowed_mods = edit.allowed_mods;
            score(item)?;
        }
        Ok(())
    }

    /// Deletes pieces by id, locked or not. Saved builds that used them go when their hero is next read.
    pub fn delete_items(&mut self, ids: &[Option<String>]) {
        for id in ids {
            let Some(position) = self.find_item(id) else {
                continue;
            };
            let (wearer, slot) = (self.items[position].worn_by_id.clone(), self.items[position].gear);
            if let Some(hero) = self.find_hero(&wearer) {
                // Quirk: whatever the wearer has in that slot is taken off, without checking it is this piece
                self.heroes[hero].equipment.remove(slot);
            }
            self.items.retain(|item| item.id != *id);
        }
    }

    /// Locks or unlocks pieces by id. Stops at the first id that matches nothing, keeping the changes so far.
    pub fn set_locked(&mut self, ids: &[Option<String>], locked: bool) -> Result<(), String> {
        for id in ids {
            let position = self.find_item(id).ok_or_else(|| no_such_item(id))?;
            self.items[position].locked = locked;
        }
        Ok(())
    }

    /// Marks every piece that has a twin (same slot, rank, set, level, main stat and stats) with a
    /// `DUPLICATE<n>` tag shared by the twins, and clears the tag on every other piece.
    pub fn mark_duplicates(&mut self) {
        let mut groups: HashMap<MatchKey, Vec<usize>> = HashMap::new();
        for (position, item) in self.items.iter().enumerate() {
            groups.entry(item.match_key()).or_default().push(position);
        }
        for members in groups.into_values() {
            // The first twin's place in the list tells the groups apart
            let tag = if members.len() > 1 {
                format!("DUPLICATE{}", members[0])
            } else {
                String::new()
            };
            for position in members {
                self.items[position].duplicate_id = Some(tag.clone());
            }
        }
    }

    /// Replaces the gear list with a fresh import, letting pieces the engine already knew keep their id,
    /// wearer and lock. Only incoming pieces enhanced to `enhance_limit` or more take part; pieces already in
    /// the list that no incoming piece matches are gone afterwards.
    pub fn merge_items(
        &mut self,
        incoming: Vec<Item>,
        enhance_limit: Option<i32>,
        settings: Settings,
    ) -> Result<(), String> {
        let mut wanted = Vec::with_capacity(incoming.len());
        for item in incoming {
            let enhance = item.enhance.ok_or("An incoming piece has no enhance level")?;
            // Quirk: a missing limit only stops the merge once there is a piece to hold against it, so
            // merging no pieces at all works without one
            let limit = enhance_limit.ok_or("The merge has no enhance limit (enhanceLimit)")?;
            if enhance >= limit {
                wanted.push(item);
            }
        }

        // Index what is already here: by stats, in list order, and by the game's id
        let mut by_stats: HashMap<MatchKey, VecDeque<usize>> = HashMap::new();
        let mut by_game_id: HashMap<String, usize> = HashMap::new();
        for (position, item) in self.items.iter().enumerate() {
            let key = item.match_key();
            // Quirk: of two known pieces sharing a game id the later one is found by that id, unless pieces
            // with its stats had already been seen when it was reached
            let passed_over =
                item.game_id.as_ref().is_some_and(|id| by_game_id.contains_key(id)) && by_stats.contains_key(&key);
            if !passed_over {
                if let Some(id) = &item.game_id {
                    by_game_id.insert(id.clone(), position);
                }
            }
            by_stats.entry(key).or_default().push_back(position);
        }

        // Pair each incoming piece with a known one: by game id first, else by stats. A known piece is paired
        // with one incoming piece only, so the pieces the game's ids claim are settled before any pairing by
        // stats: an incoming twin of a known piece then comes in as a piece of its own.
        // (The engine this replaces left a piece paired by id open to a second pairing by its stats, which
        // listed it twice and lost the twin.)
        let mut claimed: HashMap<usize, usize> = HashMap::new();
        let mut by_id: Vec<Option<usize>> = Vec::with_capacity(wanted.len());
        for (place, fresh) in wanted.iter().enumerate() {
            let position = fresh.game_id.as_ref().and_then(|id| by_game_id.get(id)).copied();
            if let Some(position) = position {
                if claimed.insert(position, place).is_none() {
                    // As the piece stood before the merge, which is how it was indexed
                    let key = self.items[position].match_key();
                    if let Some(lookalikes) = by_stats.get_mut(&key) {
                        lookalikes.retain(|&other| other != position);
                    }
                }
            }
            by_id.push(position);
        }
        let mut merged: Vec<Merged> = Vec::with_capacity(wanted.len());
        for (place, fresh) in wanted.into_iter().enumerate() {
            let key = fresh.match_key();
            if let Some(position) = by_id[place] {
                // An import that names one game id more than once is naming one piece: it is listed once,
                // where it was first named, and ends as it was last described
                update_same_piece(&mut self.items[position], fresh)?;
                if claimed[&position] == place {
                    merged.push(Merged::Known(position));
                }
            } else if let Some(position) = by_stats.get_mut(&key).and_then(VecDeque::pop_front) {
                update_lookalike(&mut self.items[position], fresh);
                merged.push(Merged::Known(position));
            } else {
                merged.push(Merged::Fresh(Box::new(fresh)));
            }
        }

        // Heroes let go of pieces and saved builds that did not survive
        let surviving: HashSet<Option<String>> = merged
            .iter()
            .map(|entry| match entry {
                Merged::Fresh(item) => item.id.clone(),
                Merged::Known(position) => self.items[*position].id.clone(),
            })
            .collect();
        {
            let Roster {
                items,
                heroes,
                base_stats,
                artifacts,
                ..
            } = self;
            let reader = Reader::new(items, base_stats.as_ref(), artifacts, settings);
            for hero in heroes.iter_mut() {
                // This does not unlock anything, whatever the unlock-on-unequip setting says
                hero.equipment
                    .worn
                    .retain(|entry| entry.key.is_none() || surviving.contains(&entry.item.id));
                hero.builds
                    .retain(|build| build.items.iter().flatten().all(|id| surviving.contains(id)));
                // The remaining builds are rated against the list as it stands. Every read rates them again,
                // so nothing lasting comes of this, and a build that cannot be rated now is simply left.
                let mut builds = std::mem::take(&mut hero.builds);
                for build in &mut builds {
                    let uses_mods = build.mods.as_ref().is_some_and(|mods| mods.iter().any(Option::is_some));
                    let _ = reader.recompute_build(hero, build, uses_mods);
                }
                hero.builds = builds;
            }
        }

        // A piece only stays "worn by" a hero who really has it in that slot
        for entry in &mut merged {
            let item: &mut Item = match entry {
                Merged::Fresh(item) => item,
                Merged::Known(position) => &mut self.items[*position],
            };
            let still_worn = self
                .heroes
                .iter()
                .find(|hero| hero.id == item.worn_by_id)
                .and_then(|hero| hero.equipment.get(item.gear))
                .is_some_and(|worn| worn.id == item.id);
            if !still_worn {
                item.worn_by_id = None;
                item.worn_by_name = None;
            }
        }

        // The result becomes the list as `set_items` would make it: pieces with no set left out, the rest
        // scored. Quirk: the known pieces are scored where they stand, one after the other, so when a piece
        // with no stats stops the merge the list stays as it was but the known pieces before it in the result
        // keep their new scores (as they keep everything else the merge had already changed on them).
        let mut result: Vec<Item> = Vec::with_capacity(merged.len());
        for entry in merged {
            match entry {
                Merged::Fresh(mut item) => {
                    if item.set.is_some() {
                        score(&mut item)?;
                        result.push(*item);
                    }
                }
                Merged::Known(position) => {
                    let item = &mut self.items[position];
                    if item.set.is_some() {
                        score(item)?;
                        result.push(item.clone());
                    }
                }
            }
        }
        self.items = result;
        Ok(())
    }
}

pub(crate) fn no_such_item(id: &Option<String>) -> String {
    format!("No piece of gear has the id \"{}\"", id.as_deref().unwrap_or(""))
}

/// Brings a known piece up to date from the incoming piece with the same game id. The known piece keeps its
/// id, slot, rank, set, wearer, lock and everything else not copied here.
fn update_same_piece(known: &mut Item, fresh: Item) -> Result<(), String> {
    // Quirk: the level and the main stat come last, so an incoming piece that lacks one of them stops the
    // merge with everything before it already copied onto the known piece
    known.game_id = fresh.game_id;
    known.name = fresh.name;
    known.substats = fresh.substats;
    known.rolls_data = fresh.rolls_data;
    known.storage = fresh.storage;
    known.augmented = fresh.augmented;
    known.reforged = fresh.reforged;
    known.enhance = fresh.enhance;
    known.upgradeable = fresh.upgradeable;
    known.convertable = fresh.convertable;
    known.reforgeable = fresh.reforgeable;
    known.duplicate_id = fresh.duplicate_id;
    known.game_wearer_id = fresh.game_wearer_id;

    // A level of 0 or a main stat of 0 means the import could not read it: keep what is known, if anything
    let fresh_level = fresh.level.ok_or("An incoming piece has no level")?;
    if fresh_level != 0 {
        known.level = Some(fresh_level);
    } else if known.level.is_none() {
        known.level = Some(0);
    }
    let fresh_main = fresh.main.ok_or("An incoming piece has no main stat")?;
    let known_main = known.main.as_ref().ok_or("A known piece has no main stat")?;
    let unread = fresh_main.value.is_none_or(|value| value == 0);
    if !unread || known_main.value.is_none() {
        known.main = Some(fresh_main);
    }
    Ok(())
}

/// Brings a known piece up to date from an incoming piece that matched it by stats alone.
fn update_lookalike(known: &mut Item, fresh: Item) {
    known.game_id = fresh.game_id;
    known.name = fresh.name;
    known.substats = fresh.substats;
    known.rolls_data = fresh.rolls_data;
    known.storage = fresh.storage;
    known.main = fresh.main;
    known.augmented = fresh.augmented;
    known.reforged = fresh.reforged;
    known.enhance = fresh.enhance;
    known.level = fresh.level;
    known.upgradeable = fresh.upgradeable;
    known.convertable = fresh.convertable;
    known.reforgeable = fresh.reforgeable;
    known.duplicate_id = fresh.duplicate_id;
    known.game_wearer_id = fresh.game_wearer_id;
}
