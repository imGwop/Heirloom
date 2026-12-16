//! The build search and the operations under `/optimization`.
//!
//! - `plan`: a search request made ready (pools, hero constants, limits, candidate numbering).
//! - `sets`: the set requirement.
//! - `scan`: the normal search; `craft`: the "craft missing piece" search.
//! - `pace`: sharing the work between threads, the progress counters, the result cap.
//! - `store`: executions and their rows; sorting and reading them.
//!
//! One search runs at a time, on its own pool of threads: a search that is asked for while another runs stops
//! that one and waits for it to end. A search copies what it needs from the roster and lets go of it before
//! searching, so the other operations keep being answered meanwhile.

mod craft;
mod pace;
mod plan;
mod scan;
mod sets;
mod store;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use rayon::{ThreadPool, ThreadPoolBuilder};
use serde_json::{json, Value};

use crate::model::{Column, Hero, SavedRequest, SortOrder};
use crate::ops::Engine;
use crate::wire::{field, kind, text};

use pace::Progress;
use plan::Plan;
use store::Execution;

/// Everything the search keeps between requests.
pub struct Searches {
    executions: Mutex<HashMap<String, Execution>>,
    progress: Progress,
    running: AtomicBool,
    /// Held by a search for as long as it runs, so that searches take turns.
    turn: Mutex<()>,
    /// The stop flag of the search that is running.
    current: Mutex<Option<Arc<AtomicBool>>>,
    /// The app has gone: nothing is waiting for the answer of a search any more.
    closing: AtomicBool,
    thread_count: usize,
    /// Started by the first search or sort, so that an engine that never searches starts no threads.
    threads: OnceLock<ThreadPool>,
}

impl Searches {
    /// Searches on all processor cores but one, which is left for the app.
    pub fn new() -> Self {
        let cores = std::thread::available_parallelism().map_or(1, |cores| cores.get());
        Searches::with_threads(cores.saturating_sub(1).max(1))
    }

    pub fn with_threads(threads: usize) -> Self {
        Searches {
            executions: Mutex::new(HashMap::new()),
            progress: Progress::default(),
            running: AtomicBool::new(false),
            turn: Mutex::new(()),
            current: Mutex::new(None),
            closing: AtomicBool::new(false),
            thread_count: threads.max(1),
            threads: OnceLock::new(),
        }
    }

    fn threads(&self) -> &ThreadPool {
        self.threads.get_or_init(|| {
            ThreadPoolBuilder::new()
                .num_threads(self.thread_count)
                .thread_name(|number| format!("search-{number}"))
                .build()
                .expect("the search threads could not be started")
        })
    }

    fn executions(&self) -> MutexGuard<'_, HashMap<String, Execution>> {
        self.executions.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn current(&self) -> MutexGuard<'_, Option<Arc<AtomicBool>>> {
        self.current.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// `/system/interrupt`: stops a search. With an execution's id, the search into that execution, even
    /// if it has not begun yet; without one, whichever search is running, and nothing if none is.
    pub fn interrupt(&self, execution_id: Option<&str>) {
        match execution_id {
            Some(id) => {
                if let Some(execution) = self.executions().get(id) {
                    execution.stop.store(true, Ordering::SeqCst);
                }
            }
            None => self.stop_current(),
        }
    }

    fn stop_current(&self) {
        if let Some(stop) = self.current().as_ref() {
            stop.store(true, Ordering::SeqCst);
        }
    }

    /// The app has gone away: ends the running search and keeps any other from starting its work.
    pub fn close(&self) {
        self.closing.store(true, Ordering::SeqCst);
        self.stop_current();
    }

    /// Whether a search is running that has not been told to stop.
    fn busy(&self) -> bool {
        self.running.load(Ordering::SeqCst) && self.current().as_ref().is_some_and(|stop| !stop.load(Ordering::SeqCst))
    }

    fn counters(&self) -> Value {
        json!({
            "searched": self.progress.searched.load(Ordering::Relaxed),
            "results": self.progress.results.load(Ordering::Relaxed),
        })
    }
}

/// Marks the search as over when it ends, however it ends.
struct Running<'a>(&'a Searches);

impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.0.running.store(false, Ordering::SeqCst);
        *self.0.current() = None;
    }
}

/// Runs one of the `/optimization` operations.
pub fn run(engine: &Engine, op: &str, body: &Value) -> Result<Value, String> {
    let searches = engine.searches();
    match op {
        "/optimization/prepareExecution" => {
            let id = fresh_id();
            searches.executions().insert(id.clone(), Execution::default());
            Ok(Value::String(id))
        }
        "/optimization/optimizationRequest" => search(engine, body),
        "/optimization/getProgress" => Ok(searches.counters()),
        "/optimization/inProgress" => Ok(json!({ "inProgress": searches.busy() })),
        "/optimization/getResultRows" => read_rows(engine, body),
        "/optimization/editResultRows" => {
            let id = field::<Option<String>>(body, "executionId")?;
            let index = field::<i32>(body, "index")?;
            let property = field::<Option<String>>(body, "property")?;
            let mut executions = searches.executions();
            if let Some(execution) = id.and_then(|id| executions.get_mut(&id)) {
                // Quirk: the engine this replaces marked the row at this *position*, though the app passes a
                // row's id. The row with that id is marked instead, which is what the app means. Either way
                // the next read of the row sets its mark afresh.
                execution.mark(index, property.as_deref());
            }
            Ok(Value::Null)
        }
        "/optimization/deleteExecution" => {
            if let Some(id) = field::<Option<String>>(body, "id")? {
                searches.executions().remove(&id);
            }
            Ok(Value::Null)
        }
        _ => Err(format!("Unknown operation: {op}")),
    }
}

/// `/optimization/optimizationRequest`: runs a search into an execution and reports the counters.
fn search(engine: &Engine, body: &Value) -> Result<Value, String> {
    let searches = engine.searches();
    if !body.is_object() {
        return Err(format!("The request needs a JSON object, found {}", kind(body)));
    }
    let request = SavedRequest::from_json(body);
    let hero_id = match body.get("hero").and_then(|hero| hero.get("id")) {
        None | Some(Value::Null) => None,
        Some(id) => text(id).ok(),
    };

    // First of all the request is remembered as the hero's last search, and its damage multipliers (or the
    // lack of them) become the hero's
    let mut hero_is_stored = false;
    if let (Ok(request), Some(_)) = (&request, &hero_id) {
        let mut roster = engine.roster();
        if let Some(position) = roster.find_hero(&hero_id) {
            let stored = &mut roster.heroes[position];
            stored.damage_multipliers = request.damage_multipliers.clone();
            stored.saved_request = Some(request.clone());
            hero_is_stored = true;
        }
    }

    // A search into nowhere is not an error, whatever else is wrong with it
    let (execution_id, stop) = match field::<Option<String>>(body, "executionId") {
        Ok(Some(id)) => match searches.executions().get(&id) {
            Some(execution) => (id, Arc::clone(&execution.stop)),
            None => return Ok(Value::Null),
        },
        _ => return Ok(Value::Null),
    };

    let request = request?;
    let hero = field::<Option<Hero>>(body, "hero")?.ok_or("The request has no \"hero\"")?;
    // Quirk: the hero must be one the engine holds, although nothing but the request's own copy is used
    if hero_id.is_some() && !hero_is_stored {
        hero_is_stored = engine.roster().find_hero(&hero_id).is_some();
    }
    if !hero_is_stored {
        return Err(format!(
            "The engine holds no hero with the id \"{}\"",
            hero_id.as_deref().unwrap_or("")
        ));
    }
    let base = engine.roster().base_for(hero.name.as_deref(), hero.stars)?;
    let plan = Arc::new(Plan::new(body, &request, &hero, &base, &engine.settings())?);

    // One search at a time. The one that is running is told to stop, as nobody is waiting for it any more,
    // and this one starts when it has ended.
    searches.stop_current();
    let turn = searches.turn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    *searches.current() = Some(Arc::clone(&stop));
    if searches.closing.load(Ordering::SeqCst) {
        stop.store(true, Ordering::SeqCst);
    }
    searches.progress.searched.store(0, Ordering::Relaxed);
    searches.progress.results.store(0, Ordering::Relaxed);
    searches.running.store(true, Ordering::SeqCst);
    let running = Running(searches);

    let (total, passed) = match &plan.craft {
        Some(craft) => {
            let outcome = craft::run(&plan, searches.threads(), &searches.progress, &stop);
            if let Some(execution) = searches.executions().get_mut(&execution_id) {
                execution.fill_crafted(Arc::clone(&plan), outcome.rows);
            }
            (craft.total, outcome.passed)
        }
        None => {
            let outcome = scan::run(&plan, searches.threads(), &searches.progress, &stop);
            if let Some(execution) = searches.executions().get_mut(&execution_id) {
                execution.fill(Arc::clone(&plan), outcome.rows);
            }
            (plan.total, outcome.passed)
        }
    };
    searches.progress.results.store(passed as i64, Ordering::Relaxed);
    let searched = searches.progress.searched.load(Ordering::Relaxed).min(total as i64);
    drop(running);
    // The request to stop, if there was one, has done its work
    stop.store(false, Ordering::SeqCst);
    drop(turn);

    Ok(json!({ "searched": searched, "results": passed }))
}
/// `/optimization/getResultRows`: sorts if asked to, then returns a page of rows.
fn read_rows(engine: &Engine, body: &Value) -> Result<Value, String> {
    let searches = engine.searches();
    let Some(execution_id) = field::<Option<String>>(body, "executionId")? else {
        return Ok(json!({ "heroStats": [], "maximum": 0 }));
    };
    let start = field::<i32>(body, "startRow")?;
    let end = field::<i32>(body, "endRow")?;
    let column = field::<Option<Column>>(body, "sortColumn")?;
    let order = field::<Option<SortOrder>>(body, "sortOrder")?;

    let mut executions = searches.executions();
    let Some(execution) = executions.get_mut(&execution_id) else {
        return Ok(Value::Null);
    };
    let hero_id = match body.get("optimizationRequest") {
        Some(request @ Value::Object(_)) => field::<Option<String>>(request, "heroId")?,
        _ => return Err("The request has no \"optimizationRequest\"".to_string()),
    };
    if let (Some(column), Some(order)) = (column, order) {
        // The search threads help with a big sort, unless a search has them all busy
        let helpers = (!searches.running.load(Ordering::SeqCst)).then(|| searches.threads());
        execution.sort(column, order, helpers);
    }
    // What the hero's saved builds are made of, to star the rows that match one
    let saved: Vec<String> = match &hero_id {
        None => Vec::new(),
        Some(_) => {
            let roster = engine.roster();
            match roster.find_hero(&hero_id) {
                Some(position) => roster.heroes[position]
                    .builds
                    .iter()
                    .filter_map(|build| build.identity())
                    .collect(),
                None => Vec::new(),
            }
        }
    };
    let rows = execution.page(start, end, &saved);
    Ok(json!({ "heroStats": rows, "maximum": execution.len() }))
}

/// A random identifier in the usual 8-4-4-4-12 form.
fn fresh_id() -> String {
    static MADE: AtomicU64 = AtomicU64::new(0);
    let scramble = |salt: u64| {
        // Every `RandomState` starts from keys the operating system chose at random
        let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
        hasher.write_u64(salt);
        hasher.write_u64(MADE.fetch_add(1, Ordering::Relaxed));
        hasher.write_u128(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |since| since.as_nanos()),
        );
        hasher.finish()
    };
    let bits = ((scramble(1) as u128) << 64) | scramble(2) as u128;
    // Marked as a random (version 4) identifier
    let bits = (bits & !(0xf_u128 << 76) & !(0x3_u128 << 62)) | (0x4_u128 << 76) | (0x2_u128 << 62);
    let hex = format!("{bits:032x}");
    format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}
