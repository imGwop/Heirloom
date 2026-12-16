//! The set requirement of a search: which mixes of six sets a build may have.
//!
//! A requirement is a list of alternatives. Each alternative asks for some number of pieces of up to three
//! sets, and is either *exact* (the six pieces are those and nothing else) or *open* (the build holds at
//! least those; the other pieces can be anything). Only the counts matter, never the slots.

use crate::calc::SetCounts;
use crate::model::GearSet;

/// One acceptable mix: so many pieces of each of up to three sets.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Alternative {
    /// (set number, pieces wanted); unused entries want 0 pieces of set 0.
    wants: [(u8, u8); 3],
}

impl Alternative {
    /// Gathers a list of set numbers into counts. The list never names more than three different sets.
    fn from_pieces(pieces: &[u8]) -> Alternative {
        let mut wants: Vec<(u8, u8)> = Vec::new();
        for &set in pieces {
            match wants.iter_mut().find(|(wanted, _)| *wanted == set) {
                Some((_, count)) => *count += 1,
                None => wants.push((set, 1)),
            }
        }
        // The same mix always reads the same, so duplicates can be dropped
        wants.sort_unstable();
        let mut fixed = [(0u8, 0u8); 3];
        fixed[..wants.len()].copy_from_slice(&wants);
        Alternative { wants: fixed }
    }
}

/// Which builds a search allows, by their sets.
#[derive(Clone, Debug)]
pub struct SetRule {
    /// No requirement at all: everything is allowed.
    free: bool,
    /// The alternatives name all six pieces.
    exact: bool,
    alternatives: Vec<Alternative>,
}

impl SetRule {
    /// Builds the requirement from the request's format number and its three lists of sets. Names the
    /// request did not recognize arrive as `None` and are passed over.
    ///
    /// Each named set stands for as many copies of itself as it has pieces. Formats 1 and 5 string the copies
    /// of the chosen sets together and want exactly the first six; formats 2 and 4 want the first four and
    /// leave two pieces free; format 3 wants every copy of one set.
    pub fn new(
        format: i32,
        one: &[Option<GearSet>],
        two: &[Option<GearSet>],
        three: &[Option<GearSet>],
    ) -> Result<SetRule, String> {
        let known = |list: &[Option<GearSet>]| list.iter().flatten().copied().collect::<Vec<GearSet>>();
        let (one, two, three) = (known(one), known(two), known(three));
        let copies = |sets: &[GearSet]| {
            let mut pieces: Vec<u8> = Vec::new();
            for set in sets {
                pieces.extend(std::iter::repeat(set.index() as u8).take(set.pieces() as usize));
            }
            pieces
        };
        let leading = |sets: &[GearSet], wanted: usize| -> Result<Alternative, String> {
            let pieces = copies(sets);
            if pieces.len() < wanted {
                let names: Vec<&str> = sets.iter().map(|set| set.name()).collect();
                return Err(format!(
                    "The chosen sets ({}) do not add up to the {wanted} pieces this kind of set filter needs",
                    names.join(", ")
                ));
            }
            Ok(Alternative::from_pieces(&pieces[..wanted]))
        };

        let mut alternatives: Vec<Alternative> = Vec::new();
        let mut add = |alternative: Alternative| {
            if !alternatives.contains(&alternative) {
                alternatives.push(alternative);
            }
        };
        let (free, exact) = match format {
            0 => (true, false),
            1 => {
                for &first in &one {
                    for &second in &two {
                        add(leading(&[first, second], 6)?);
                    }
                }
                (false, true)
            }
            2 => {
                for &first in &one {
                    add(leading(&[first], 4)?);
                }
                (false, false)
            }
            3 => {
                for &first in &one {
                    add(Alternative::from_pieces(&copies(&[first])));
                }
                (false, false)
            }
            4 => {
                for &first in &one {
                    for &second in &two {
                        add(leading(&[first, second], 4)?);
                    }
                }
                (false, false)
            }
            5 => {
                for &first in &one {
                    for &second in &two {
                        for &third in &three {
                            add(leading(&[first, second, third], 6)?);
                        }
                    }
                }
                (false, true)
            }
            other => {
                return Err(format!(
                    "{other} is not a kind of set filter (setFormat goes from 0 to 5)"
                ))
            }
        };
        Ok(SetRule {
            free,
            exact,
            alternatives,
        })
    }

    /// Whether every build is allowed.
    pub fn is_free(&self) -> bool {
        self.free
    }

    /// How many alternatives there are; they are numbered from 0.
    pub fn alternatives(&self) -> usize {
        self.alternatives.len()
    }

    /// Whether a build that has `placed` pieces so far, with these set counts, can still end up satisfying
    /// alternative `number` once its other `6 - placed` pieces are chosen freely.
    #[inline]
    pub fn reachable(&self, number: u16, counts: &SetCounts, placed: usize) -> bool {
        let alternative = &self.alternatives[number as usize];
        if self.exact {
            // Every piece so far must be one the alternative has room for
            let mut fitting = 0;
            for (set, wanted) in alternative.wants {
                fitting += counts[set as usize].min(wanted as i32);
            }
            fitting == placed as i32
        } else {
            let mut missing = 0;
            for (set, wanted) in alternative.wants {
                missing += (wanted as i32 - counts[set as usize]).max(0);
            }
            missing <= 6 - placed as i32
        }
    }

    /// For a build of five pieces with these counts: the sets a sixth piece may have, as a bit per set
    /// number, considering only the alternatives listed in `live`.
    #[inline]
    pub fn completing(&self, live: &[u16], counts: &SetCounts) -> u32 {
        let mut sets = 0u32;
        for &number in live {
            let alternative = &self.alternatives[number as usize];
            let mut missing = 0;
            let mut short = 0u32;
            for (set, wanted) in alternative.wants {
                let lacking = (wanted as i32 - counts[set as usize]).max(0);
                if lacking > 0 {
                    missing += lacking;
                    short = 1 << set;
                }
            }
            match missing {
                // Already satisfied (only an open alternative can be, with a piece to go): anything fits
                0 => return u32::MAX,
                1 => sets |= short,
                _ => {}
            }
        }
        sets
    }

    /// Whether a build with these set counts (six pieces) is allowed.
    pub fn allows(&self, counts: &SetCounts) -> bool {
        self.free || (0..self.alternatives.len()).any(|number| self.reachable(number as u16, counts, 6))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::SET_COUNT;
    use GearSet::*;

    fn counts(pieces: &[GearSet]) -> SetCounts {
        let mut counts = [0; SET_COUNT];
        for set in pieces {
            counts[set.index()] += 1;
        }
        counts
    }

    fn rule(format: i32, one: &[GearSet], two: &[GearSet], three: &[GearSet]) -> SetRule {
        let wrap = |sets: &[GearSet]| sets.iter().map(|set| Some(*set)).collect::<Vec<_>>();
        SetRule::new(format, &wrap(one), &wrap(two), &wrap(three)).unwrap()
    }

    #[test]
    fn each_format_allows_what_the_table_says() {
        let none = rule(0, &[Speed], &[], &[]);
        assert!(none.is_free() && none.allows(&counts(&[Rage, Hit, Hit, Unity, Speed, Attack])));

        let four_two = rule(1, &[Speed, Attack], &[Critical, Hit], &[]);
        assert!(four_two.allows(&counts(&[Speed, Speed, Speed, Speed, Hit, Hit])));
        assert!(four_two.allows(&counts(&[Critical, Attack, Attack, Critical, Attack, Attack])));
        assert!(!four_two.allows(&counts(&[Speed, Speed, Speed, Speed, Hit, Critical])));
        assert!(!four_two.allows(&counts(&[Speed, Speed, Speed, Speed, Speed, Hit])));
        assert!(!four_two.allows(&counts(&[Speed, Speed, Speed, Speed, Speed, Speed])));

        let four_any = rule(2, &[Speed], &[], &[]);
        assert!(four_any.allows(&counts(&[Speed, Speed, Speed, Speed, Hit, Rage])));
        assert!(four_any.allows(&counts(&[Speed, Speed, Speed, Speed, Speed, Speed])));
        assert!(!four_any.allows(&counts(&[Speed, Speed, Speed, Hit, Hit, Hit])));

        let two_any = rule(3, &[Critical, Hit], &[], &[]);
        assert!(two_any.allows(&counts(&[Hit, Rage, Rage, Hit, Unity, Speed])));
        assert!(!two_any.allows(&counts(&[Hit, Critical, Rage, Rage, Unity, Speed])));

        let two_two = rule(4, &[Critical], &[Hit, Critical], &[]);
        assert!(two_two.allows(&counts(&[Critical, Hit, Critical, Hit, Rage, Speed])));
        // The same set twice needs four pieces of it
        assert!(two_two.allows(&counts(&[Critical, Critical, Critical, Critical, Rage, Speed])));
        assert!(!two_two.allows(&counts(&[Critical, Critical, Critical, Rage, Rage, Speed])));
        assert!(!two_two.allows(&counts(&[Critical, Hit, Hit, Hit, Rage, Speed])));

        let three_pairs = rule(5, &[Critical], &[Hit, Critical], &[Unity, Critical]);
        assert!(three_pairs.allows(&counts(&[Critical, Hit, Unity, Critical, Hit, Unity])));
        assert!(three_pairs.allows(&counts(&[Critical, Critical, Critical, Critical, Critical, Critical])));
        assert!(three_pairs.allows(&counts(&[Critical, Critical, Critical, Critical, Hit, Hit])));
        assert!(!three_pairs.allows(&counts(&[Critical, Critical, Critical, Hit, Hit, Unity])));
        assert!(!three_pairs.allows(&counts(&[Critical, Critical, Hit, Hit, Hit, Hit])));
    }

    #[test]
    fn an_empty_list_allows_nothing_and_odd_shapes_are_refused() {
        let empty = rule(1, &[Speed], &[], &[]);
        assert_eq!(empty.alternatives(), 0);
        assert!(!empty.allows(&counts(&[Speed, Speed, Speed, Speed, Hit, Hit])));
        let wrap = |sets: &[GearSet]| sets.iter().map(|set| Some(*set)).collect::<Vec<_>>();
        // Two 2-piece sets cannot fill six slots; one 2-piece set cannot give four pieces
        assert!(SetRule::new(1, &wrap(&[Hit]), &wrap(&[Critical]), &[]).is_err());
        assert!(SetRule::new(2, &wrap(&[Hit]), &[], &[]).is_err());
        assert!(SetRule::new(6, &[], &[], &[]).is_err());
        assert!(SetRule::new(-1, &[], &[], &[]).is_err());
        // Names that were not recognized are passed over
        let holed = SetRule::new(3, &[None, Some(Hit)], &[], &[]).unwrap();
        assert_eq!(holed.alternatives(), 1);
    }

    #[test]
    fn part_built_sets_are_judged_by_what_can_still_be_added() {
        let exact = rule(1, &[Speed], &[Hit], &[]);
        assert!(exact.reachable(0, &counts(&[Speed, Hit]), 2));
        assert!(!exact.reachable(0, &counts(&[Speed, Rage]), 2));
        assert!(!exact.reachable(0, &counts(&[Hit, Hit, Hit]), 3));
        let open = rule(2, &[Speed], &[], &[]);
        assert!(open.reachable(0, &counts(&[Rage, Hit]), 2));
        assert!(!open.reachable(0, &counts(&[Rage, Hit, Hit]), 3));
        // The last piece: only the missing set will do, unless nothing is missing
        assert_eq!(
            open.completing(&[0], &counts(&[Speed, Speed, Speed, Hit, Hit])),
            1 << Speed.index()
        );
        assert_eq!(
            open.completing(&[0], &counts(&[Speed, Speed, Speed, Speed, Hit])),
            u32::MAX
        );
        assert_eq!(open.completing(&[0], &counts(&[Speed, Speed, Rage, Hit, Hit])), 0);
        assert_eq!(
            exact.completing(&[0], &counts(&[Speed, Speed, Speed, Speed, Hit])),
            1 << Hit.index()
        );
    }
}
