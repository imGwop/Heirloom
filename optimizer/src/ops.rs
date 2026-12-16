//! What the engine can be asked to do.
//!
//! Each operation is named by a path (`/items/setItems`), takes a JSON body and gives back a JSON result:
//! `null` where there is nothing to say, or an error in plain English. An operation that fails part-way keeps
//! the changes it had already made.
//!
//! The engine's state is shared between threads. Quick operations take the roster lock for as long as they
//! run, so each behaves as if it ran alone. A search should lock the roster only to copy out what it needs
//! (see [`Engine::roster`] and [`Engine::settings`]) and let go before it starts searching.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, RwLock};

use serde_json::{json, Value};

use crate::heroes::{base_stats_reply, BonusStats, ModStats, SkillOptions, StatTargets};
use crate::model::{ArtifactBase, BaseEntry, Build, Hero, Item, SavedRequest};
use crate::roster::Roster;
use crate::search::{self, Searches};
use crate::settings::Settings;
use crate::wire::{field, kind, required};

pub struct Engine {
    roster: Mutex<Roster>,
    settings: RwLock<Settings>,
    searches: Searches,
}

impl Engine {
    pub fn new() -> Self {
        Engine::with_searches(Searches::new())
    }

    /// An engine whose searches run on a given number of threads.
    #[cfg(test)]
    pub fn with_search_threads(threads: usize) -> Self {
        Engine::with_searches(Searches::with_threads(threads))
    }

    fn with_searches(searches: Searches) -> Self {
        Engine {
            roster: Mutex::new(Roster::default()),
            settings: RwLock::new(Settings::default()),
            searches,
        }
    }

    /// The executions, the progress counters and the search threads.
    pub fn searches(&self) -> &Searches {
        &self.searches
    }

    /// The gear, the heroes and the game tables. Hold the lock briefly.
    pub fn roster(&self) -> MutexGuard<'_, Roster> {
        self.roster.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// A copy of the settings in effect right now.
    pub fn settings(&self) -> Settings {
        *self.settings.read().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Called when the app has gone away: ends a running search, whose answer nobody is waiting for.
    pub fn close(&self) {
        self.searches.close();
    }

    pub fn run(&self, op: &str, body: Value) -> Result<Value, String> {
        let body = &body;
        match op {
            "/system/setSettings" => {
                let mut settings = self.settings.write().unwrap_or_else(|poisoned| poisoned.into_inner());
                settings.apply(body)?;
                Ok(Value::Null)
            }
            "/system/interrupt" => {
                // The body may name the execution whose search is to stop; without one (the body may then be
                // anything) the running search stops
                let execution_id = match body {
                    Value::Object(_) => field::<Option<String>>(body, "executionId")?,
                    _ => None,
                };
                self.searches.interrupt(execution_id.as_deref());
                Ok(Value::Null)
            }

            "/items/getAllItems" => {
                let mut roster = self.roster();
                roster.mark_duplicates();
                let items: Vec<Value> = roster.items.iter().map(Item::to_json).collect();
                Ok(json!({ "items": items }))
            }
            "/items/setItems" => self.roster().set_items(required::<Vec<Item>>(body, "items")?).map(done),
            "/items/addItems" => self.roster().add_items(required::<Vec<Item>>(body, "items")?).map(done),
            "/items/mergeItems" => {
                let items = required::<Vec<Item>>(body, "items")?;
                let enhance_limit = field::<Option<i32>>(body, "enhanceLimit")?;
                self.roster()
                    .merge_items(items, enhance_limit, self.settings())
                    .map(done)
            }
            "/items/editItems" => self
                .roster()
                .edit_items(required::<Vec<Item>>(body, "items")?)
                .map(done),
            "/items/deleteItems" => {
                self.roster()
                    .delete_items(&required::<Vec<Option<String>>>(body, "ids")?);
                Ok(Value::Null)
            }
            "/items/lockItems" => self
                .roster()
                .set_locked(&required::<Vec<Option<String>>>(body, "ids")?, true)
                .map(done),
            "/items/unlockItems" => self
                .roster()
                .set_locked(&required::<Vec<Option<String>>>(body, "ids")?, false)
                .map(done),

            "/heroes/getAllHeroes" => {
                let reforged = field::<bool>(body, "useReforgeStats")?;
                let heroes = self.roster().read_all_heroes(reforged, self.settings())?;
                Ok(json!({ "heroes": heroes }))
            }
            "/heroes/getHeroById" => {
                let id = field::<Option<String>>(body, "id")?;
                let reforged = field::<bool>(body, "useReforgeStats")?;
                let mut roster = self.roster();
                match roster.read_hero_by_id(&id, reforged, self.settings())? {
                    None => Ok(Value::Null),
                    Some((position, base)) => {
                        let hero = &roster.heroes[position];
                        Ok(
                            json!({ "hero": hero.to_json(), "baseStats": base_stats_reply(&base, hero.name.clone()).to_json() }),
                        )
                    }
                }
            }
            "/heroes/setHeroes" => {
                let heroes = field::<Option<Vec<Hero>>>(body, "heroes")?.unwrap_or_default();
                self.roster().set_heroes(heroes).map(done)
            }
            "/heroes/addHeroes" => {
                self.roster().add_heroes(required::<Vec<Hero>>(body, "heroes")?)?;
                Ok(Value::Null)
            }
            "/heroes/removeHeroById" => {
                let id = field::<Option<String>>(body, "id")?;
                let settings = self.settings();
                let mut roster = self.roster();
                if !roster.remove_hero(&id, settings)? {
                    return Ok(Value::Null);
                }
                Ok(json!({ "heroes": roster.stored_heroes(settings) }))
            }
            "/heroes/unequipItems" => {
                let ids = required::<Vec<Option<String>>>(body, "ids")?;
                self.roster().unequip(&ids, self.settings()).map(done)
            }
            "/heroes/equipItemsOnHero" => {
                let hero_id = field::<Option<String>>(body, "heroId")?;
                let item_ids = required::<Vec<Option<String>>>(body, "itemIds")?;
                let reforged = field::<bool>(body, "useReforgeStats")?;
                let settings = self.settings();
                let mut roster = self.roster();
                let Some(position) = roster.equip(&hero_id, &item_ids, settings)? else {
                    return Ok(Value::Null);
                };
                roster.read_hero_at(position, reforged, settings)?;
                Ok(json!({ "hero": roster.heroes[position].to_json() }))
            }
            "/heroes/setBonusStats" => {
                self.roster().set_bonus_stats(BonusStats::from_json(body)?);
                Ok(Value::Null)
            }
            "/heroes/setModStats" => {
                self.roster().set_mod_stats(ModStats::from_json(body)?);
                Ok(Value::Null)
            }
            "/heroes/setStatTargets" => {
                self.roster().set_stat_targets(StatTargets::from_json(body)?);
                Ok(Value::Null)
            }
            "/heroes/setSkillOptions" => {
                self.roster().set_skill_options(SkillOptions::from_json(body)?);
                Ok(Value::Null)
            }
            "/heroes/setBaseStats" => {
                let table = named::<BaseEntry>(body, "baseStatsByName", BaseEntry::from_json)?;
                self.roster().set_base_stats(table);
                Ok(Value::Null)
            }
            "/heroes/setArtifactStats" => {
                let table = named::<ArtifactBase>(body, "artifactStatsByName", ArtifactBase::from_json)?;
                self.roster().set_artifact_stats(table.unwrap_or_default());
                Ok(Value::Null)
            }
            "/heroes/saveOptimizationRequest" => {
                let request = SavedRequest::from_json(body)?;
                let hero_id = match body.get("hero") {
                    None | Some(Value::Null) => None,
                    Some(hero @ Value::Object(_)) => field::<Option<String>>(hero, "id")?,
                    Some(other) => return Err(format!("hero: expected an object, found {}", kind(other))),
                };
                self.roster().save_request(&hero_id, request);
                Ok(Value::Null)
            }
            "/heroes/addBuild" => {
                let (hero_id, build) = hero_and_build(body)?;
                if let (Some(_), Some(build)) = (&hero_id, build) {
                    self.roster().add_build(&hero_id, build);
                }
                Ok(Value::Null)
            }
            "/heroes/editBuild" => {
                let (hero_id, build) = hero_and_build(body)?;
                if let Some(build) = build {
                    self.roster().rename_build(&hero_id, build);
                }
                Ok(Value::Null)
            }
            "/heroes/removeBuild" => {
                let (hero_id, build) = hero_and_build(body)?;
                if let Some(build) = build {
                    self.roster().remove_build(&hero_id, &build);
                }
                Ok(Value::Null)
            }

            search if search.starts_with("/optimization/") => search::run(self, search, body),

            _ => Err(format!("Unknown operation: {op}")),
        }
    }
}

/// Operations that take as long as a search takes, and so run on their own thread. The "craft missing piece"
/// search is the same operation as the normal one.
pub fn is_long(op: &str) -> bool {
    op == "/optimization/optimizationRequest"
}

/// The result of an operation that has nothing to say.
fn done(_: ()) -> Value {
    Value::Null
}

fn hero_and_build(body: &Value) -> Result<(Option<String>, Option<Build>), String> {
    Ok((
        field::<Option<String>>(body, "heroId")?,
        field::<Option<Build>>(body, "build")?,
    ))
}

/// Reads a table sent as an object from name to entry. `None` when the request has no such table.
fn named<T: Default>(
    body: &Value,
    key: &str,
    read: fn(&Value) -> Result<T, String>,
) -> Result<Option<HashMap<String, T>>, String> {
    let Value::Object(fields) = body else {
        return Err(format!("The request needs a JSON object, found {}", kind(body)));
    };
    let entries = match fields.get(key) {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::Object(entries)) => entries,
        Some(other) => return Err(format!("{key}: expected an object, found {}", kind(other))),
    };
    let mut table = HashMap::with_capacity(entries.len());
    for (name, entry) in entries {
        let entry = match entry {
            Value::Null => T::default(),
            present => read(present).map_err(|error| format!("{key}: {name}: {error}"))?,
        };
        table.insert(name.clone(), entry);
    }
    Ok(Some(table))
}
