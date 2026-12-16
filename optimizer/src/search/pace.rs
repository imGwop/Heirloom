//! Sharing a search out between threads, and keeping count while it runs.
//!
//! The work is cut into numbered units, each a run of consecutive candidates. Threads take units in order
//! from a shared counter. Whatever the threads and their timing, the outcome is the one a single thread
//! would reach going through the candidates in order: results carry their candidate number and are put back
//! in that order afterwards, and the rule for stopping at the result cap is chosen so that every candidate
//! before the cap-th passing one has been looked at. A thread also drops rows that cannot be among the first
//! `cap` because earlier units already hold enough, which keeps a broad search from holding `cap` rows on
//! every thread at once.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

use rayon::ThreadPool;

/// The two counters the app polls. They belong to the engine, not to one search.
#[derive(Default)]
pub struct Progress {
    /// Candidates dealt with, skipped ones included.
    pub searched: AtomicI64,
    /// Builds that passed.
    pub results: AtomicI64,
}

/// How many candidates a thread deals with between two updates of the shared counters (and two looks at the
/// interrupt flag).
const BATCH: u64 = 1 << 15;

/// One thread's running count. It adds to the shared counters in batches, so the loop itself touches nothing
/// shared.
pub struct Pace<'a> {
    progress: &'a Progress,
    interrupt: &'a AtomicBool,
    searched: u64,
    found: u64,
    /// Set when the thread should leave its unit: the search was interrupted, or the unit has all it needs.
    pub stop: bool,
}

impl<'a> Pace<'a> {
    pub fn new(progress: &'a Progress, interrupt: &'a AtomicBool) -> Self {
        Pace {
            progress,
            interrupt,
            searched: 0,
            found: 0,
            stop: false,
        }
    }

    /// Counts candidates as dealt with.
    #[inline]
    pub fn cover(&mut self, candidates: u64) {
        self.searched += candidates;
        if self.searched >= BATCH {
            self.report();
        }
    }

    /// Counts one passing build.
    #[inline]
    pub fn found(&mut self) {
        self.found += 1;
    }

    /// Hands the running count to the shared counters and looks at the interrupt flag.
    pub fn report(&mut self) {
        self.progress
            .searched
            .fetch_add(self.searched as i64, Ordering::Relaxed);
        self.progress.results.fetch_add(self.found as i64, Ordering::Relaxed);
        self.searched = 0;
        self.found = 0;
        if self.interrupt.load(Ordering::Relaxed) {
            self.stop = true;
        }
    }
}

/// The passing candidates one thread found, with the bookkeeping for the result cap.
pub struct Catch<'a, T> {
    pub kept: Vec<T>,
    watch: &'a CapWatch,
    /// Which search thread this is.
    thread: usize,
    /// The unit being worked on.
    unit: u64,
    /// Passing builds in that unit so far.
    in_unit: u64,
    /// How many of this unit's passing builds can still be among the first `cap` of the whole search: the cap
    /// less what earlier units are known to hold. It only ever shrinks while the unit is worked on.
    room: u64,
    /// How many rows can ever be read back.
    readable: u64,
}

/// How many passing builds a thread finds between two looks at what the earlier units hold.
const LOOK_EVERY: u64 = 1 << 12;

impl<'a, T> Catch<'a, T> {
    /// `readable` is how many rows can ever be read back.
    pub fn new(watch: &'a CapWatch, thread: usize, readable: usize) -> Self {
        Catch {
            kept: Vec::new(),
            watch,
            thread,
            unit: 0,
            in_unit: 0,
            room: watch.cap,
            readable: readable as u64,
        }
    }

    /// Called when the thread starts on a unit.
    pub fn begin(&mut self, unit: u64) {
        self.unit = unit;
        self.in_unit = 0;
        self.room = self.watch.cap;
    }

    #[inline]
    pub fn add(&mut self, row: T) {
        self.in_unit += 1;
        // One more than can be of use, so that a unit's rows alone can never be mistaken for all of them
        if self.in_unit <= self.room.min(self.readable) + 1 {
            self.kept.push(row);
        }
        if self.in_unit % LOOK_EVERY == 0 {
            self.look();
        }
    }

    /// Finds out how many passing builds the units before this one hold by now. A build of this unit is among
    /// the first `cap` of the search only if those and the ones before it in the unit come to less than `cap`.
    #[cold]
    fn look(&mut self) {
        let before = self.watch.before(self.thread, self.unit, self.in_unit);
        self.room = self.room.min(self.watch.cap.saturating_sub(before));
    }

    /// Whether this unit, with the units before it, has passed the cap, so nothing after it in the unit can
    /// be kept.
    #[inline]
    pub fn over_cap(&self) -> bool {
        self.in_unit > self.room
    }

    /// Called when the thread leaves the unit.
    pub fn end(&mut self) {
        self.watch.unit_done(self.thread, self.unit, self.in_unit);
        self.in_unit = 0;
    }
}

/// The unit one thread is working on, for the others to see.
struct Lane {
    /// The unit's number (while it is being taken, a number not above it), or `IDLE` between units.
    unit: AtomicU64,
    /// Passing builds found in it, as last told. Changed only under the `settled` lock, and above 0 only
    /// while `unit` is the unit they were found in.
    found: AtomicU64,
}

const IDLE: u64 = u64::MAX;

/// Passing builds in units that have finished.
#[derive(Default)]
struct Settled {
    /// In units numbered below every unit being worked on.
    below: u64,
    /// By unit, for finished units not counted in `below` yet. Units that found nothing are left out.
    later: BTreeMap<u64, u64>,
}

/// How many entries of `Settled::later` one look goes through. Leaving some out only makes the answer of
/// `CapWatch::before` smaller, which is always safe.
const LOOK_AT_MOST: usize = 256;

/// What the threads share about the cap.
pub struct CapWatch {
    cap: u64,
    /// Passing builds in units that have finished.
    finished: AtomicU64,
    /// No further unit is needed.
    enough: AtomicBool,
    /// One per search thread; none for a search with no cap to watch.
    lanes: Vec<Lane>,
    settled: Mutex<Settled>,
}

impl CapWatch {
    /// A watch for a search on this many threads.
    pub fn new(cap: usize, threads: usize) -> Self {
        CapWatch {
            cap: cap as u64,
            finished: AtomicU64::new(0),
            enough: AtomicBool::new(false),
            lanes: (0..threads)
                .map(|_| Lane {
                    unit: AtomicU64::new(IDLE),
                    found: AtomicU64::new(0),
                })
                .collect(),
            settled: Mutex::new(Settled::default()),
        }
    }

    /// A search with no cap to watch.
    pub fn unlimited() -> Self {
        CapWatch {
            cap: u64::MAX,
            finished: AtomicU64::new(0),
            enough: AtomicBool::new(false),
            lanes: Vec::new(),
            settled: Mutex::new(Settled::default()),
        }
    }

    fn settled(&self) -> MutexGuard<'_, Settled> {
        self.settled.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Hands a thread the next unit, or `None` when there are none left.
    fn take(&self, thread: usize, next: &AtomicU64, units: u64) -> Option<u64> {
        let lane = self.lanes.get(thread);
        // The lane shows a number not above the unit before the unit is taken, so at no moment is a taken,
        // unfinished unit missing from the lanes
        if let Some(lane) = lane {
            lane.unit
                .store(next.load(Ordering::SeqCst).min(units), Ordering::SeqCst);
        }
        let unit = next.fetch_add(1, Ordering::SeqCst);
        if unit >= units {
            if let Some(lane) = lane {
                lane.unit.store(IDLE, Ordering::SeqCst);
            }
            return None;
        }
        if let Some(lane) = lane {
            lane.unit.store(unit, Ordering::SeqCst);
        }
        Some(unit)
    }

    /// Called by the thread working on `unit`, which has found `found` passing builds in it so far: at least
    /// how many passing builds the units before `unit` hold. Never more than they really hold, so a row is
    /// dropped only when it cannot be among the first `cap` in candidate order.
    fn before(&self, thread: usize, unit: u64, found: u64) -> u64 {
        let Some(own) = self.lanes.get(thread) else {
            return 0;
        };
        let mut settled = self.settled();
        own.found.store(found, Ordering::SeqCst);
        // Units are handed out in order and every unit taken and not finished shows in a lane, so every unit
        // below the lowest lane has finished: its count can move from the list to the running total
        let lowest = self
            .lanes
            .iter()
            .map(|lane| lane.unit.load(Ordering::SeqCst))
            .min()
            .unwrap_or(IDLE);
        while let Some(entry) = settled.later.first_entry() {
            if *entry.key() >= lowest {
                break;
            }
            settled.below += entry.remove();
        }
        let mut before = settled.below;
        for (_, count) in settled.later.range(..unit).take(LOOK_AT_MOST) {
            before += count;
        }
        for (other, lane) in self.lanes.iter().enumerate() {
            if other != thread && lane.unit.load(Ordering::SeqCst) < unit {
                before += lane.found.load(Ordering::SeqCst);
            }
        }
        before
    }

    /// Called when a thread leaves a unit in which `found` builds passed. Once the finished units hold more
    /// passing builds than the cap, no new unit is handed out. Units already handed out still run until they
    /// end or can add nothing, and units are handed out in order, so every unit before the last one handed
    /// out is as complete as it needs to be: the first `cap` passing builds in candidate order are all among
    /// those found.
    fn unit_done(&self, thread: usize, unit: u64, found: u64) {
        let finished = self.finished.fetch_add(found, Ordering::Relaxed) + found;
        if finished > self.cap {
            self.enough.store(true, Ordering::Relaxed);
        }
        let Some(lane) = self.lanes.get(thread) else {
            return;
        };
        if found > 0 {
            // Under the lock, so nobody counts the unit both as being worked on and as finished
            let mut settled = self.settled();
            settled.later.insert(unit, found);
            lane.found.store(0, Ordering::SeqCst);
            lane.unit.store(IDLE, Ordering::SeqCst);
        } else {
            lane.unit.store(IDLE, Ordering::SeqCst);
        }
    }
}

/// Runs `work` for the units `0..units` on every thread of the pool, each thread taking the next unit in
/// order until none are left, the cap is passed or the search is interrupted. Each thread makes one `W` with
/// `start`, which is given the thread's number, and keeps it across its units; all of them are returned.
pub fn spread<W, S, F>(
    pool: &ThreadPool,
    units: u64,
    interrupt: &AtomicBool,
    watch: &CapWatch,
    start: S,
    work: F,
) -> Vec<W>
where
    W: Send,
    S: Fn(usize) -> W + Sync,
    F: Fn(u64, &mut W) + Sync,
{
    let next = AtomicU64::new(0);
    pool.broadcast(|context| {
        let thread = context.index();
        let mut worker = start(thread);
        loop {
            if interrupt.load(Ordering::Relaxed) || watch.enough.load(Ordering::Relaxed) {
                break;
            }
            let Some(unit) = watch.take(thread, &next, units) else {
                break;
            };
            work(unit, &mut worker);
        }
        worker
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn add(catch: &mut Catch<u64>, rows: u64) {
        for row in 0..rows {
            catch.add(row);
        }
    }

    #[test]
    fn a_unit_alone_stops_one_past_the_cap() {
        let watch = CapWatch::new(10_000, 1);
        let next = AtomicU64::new(0);
        let mut catch = Catch::new(&watch, 0, 1_000_000);
        catch.begin(watch.take(0, &next, 5).unwrap());
        add(&mut catch, 10_000);
        assert!(!catch.over_cap());
        add(&mut catch, 1);
        assert!(catch.over_cap());
        add(&mut catch, 50);
        // One more than the cap is kept, never more
        assert_eq!(catch.kept.len(), 10_001);
        catch.end();
        assert!(watch.enough.load(Ordering::Relaxed));
    }

    #[test]
    fn later_units_keep_only_what_earlier_ones_leave_room_for() {
        let watch = CapWatch::new(10_000, 3);
        let next = AtomicU64::new(0);
        let mut catches: Vec<Catch<u64>> = (0..3).map(|thread| Catch::new(&watch, thread, 1_000_000)).collect();
        for (thread, catch) in catches.iter_mut().enumerate() {
            catch.begin(watch.take(thread, &next, 100).unwrap());
        }
        let (first, rest) = catches.split_at_mut(1);
        let (second, third) = rest.split_at_mut(1);
        let (first, second, third) = (&mut first[0], &mut second[0], &mut third[0]);

        // Unit 0 has told the others of 8,192 passing builds: unit 1 has room for 1,808
        add(first, 2 * LOOK_EVERY);
        add(second, LOOK_EVERY);
        assert_eq!(second.room, 10_000 - 2 * LOOK_EVERY);
        assert!(second.over_cap());
        assert_eq!(second.kept.len() as u64, LOOK_EVERY);
        // Unit 2 has units 0 and 1 before it: 12,288 passing builds, so none of its own can count
        add(third, LOOK_EVERY);
        assert_eq!(third.room, 0);
        assert!(third.over_cap());
        // Unit 0 itself has nothing before it and goes on to the cap
        assert_eq!(first.room, 10_000);
        assert!(!first.over_cap());

        // Finished units count as much as units being worked on
        second.end();
        third.end();
        assert!(!watch.enough.load(Ordering::Relaxed));
        third.begin(watch.take(2, &next, 100).unwrap());
        add(third, LOOK_EVERY);
        assert_eq!(third.room, 0);
        first.end();
        assert!(watch.enough.load(Ordering::Relaxed));
        third.end();
        {
            let settled = watch.settled();
            assert_eq!((settled.below, settled.later.len()), (0, 4));
        }
        // ... and once nothing below them is being worked on, the next look counts them for good
        third.begin(watch.take(2, &next, 100).unwrap());
        add(third, LOOK_EVERY);
        assert_eq!(third.room, 0);
        let settled = watch.settled();
        assert_eq!((settled.below, settled.later.len()), (5 * LOOK_EVERY, 0));
    }

    #[test]
    fn a_search_with_no_cap_keeps_no_lanes() {
        let watch = CapWatch::unlimited();
        let next = AtomicU64::new(0);
        assert_eq!(watch.take(7, &next, 2), Some(0));
        assert_eq!(watch.take(3, &next, 2), Some(1));
        assert_eq!(watch.take(7, &next, 2), None);
        assert_eq!(watch.before(7, 1, 500), 0);
        watch.unit_done(7, 1, 500);
        assert!(!watch.enough.load(Ordering::Relaxed));
    }
}
