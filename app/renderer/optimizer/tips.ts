// Explanations for tooltips on the Optimizer's filters and the results table's columns. Each says what the number
// is, how it is worked out, and when it is worth filtering on. A blank line starts a new paragraph in the bubble.

const final = (stat: string) => `${stat} the hero ends up with, counting gear, sets, artifact and bonus stats.\n\nMin and max limit which builds are kept: leave both empty for no limit.`;

export const STAT_TIP: Record<string, string> = {
  atk: final("Attack"),
  def: final("Defense"),
  hp: final("Health"),
  spd: final("Speed"),
  cr: final("Crit chance") + "\n\nAnything above 100% is wasted.",
  cd: final("Crit damage") + "\n\nThe game caps it at 350%.",
  eff: final("Effectiveness"),
  res: final("Effect resistance"),
};

export const RATING_TIP: Record<string, string> = {
  cp: "Combat power, the number on the hero's stat page in game. It leaves out skill enhancements, so it reads a little lower than in game.\n\nUseful for gearing spare heroes with leftover gear, for example for world boss.",
  dmg: "Average damage.\n\nAttack × crit damage on a crit, plain attack otherwise, weighted by crit chance. Lowering crit chance lowers it, because the hero crits less often.\n\nUseful for damage dealers who rely on their own crit chance.",
  dmgps: "Damage over time.\n\nAverage damage × speed: how fast the hero deals damage, not just how hard.\n\nUseful when you want damage and speed together.",
  mcdmg: "Max crit damage.\n\nAttack × crit damage, as if every hit crits. Crit chance is ignored.\n\nUseful for heroes who don't need 100% crit chance from gear: guaranteed crits, crit buffs, or elemental advantage.",
  mcdmgps: "Max crit damage over time.\n\nAttack × crit damage × speed. Like DmgS, but ignoring crit chance.",
  dmgh: "Bruiser rating.\n\nHealth × crit damage. Stands in for the damage of skills that scale with the hero's health.\n\nUseful for health-scaling bruisers.",
  dmgd: "Defense bruiser rating.\n\nDefense × crit damage. Stands in for the damage of skills that scale with the hero's defense.\n\nUseful for defense-scaling bruisers.",
  s1: "Damage of skill 1, from the hero's own skill multipliers and what the skill scales with. Compare builds by it rather than reading it as the exact in-game number.",
  s2: "Damage of skill 2, from the hero's own skill multipliers and what the skill scales with. Compare builds by it rather than reading it as the exact in-game number.",
  s3: "Damage of skill 3, from the hero's own skill multipliers and what the skill scales with. Compare builds by it rather than reading it as the exact in-game number.",
  hpps: "Health × speed.\n\nUseful when you want a mix of speed and plain health, without caring about defense.",
  ehp: "Effective health.\n\nHealth × (defense ÷ 300 + 1): how much raw damage the hero can take before dying, with defense counted in.\n\nThe best single number for how tanky a build is.",
  ehpps: "Effective health × speed.\n\nUseful when you want a tanky hero who is also fast.",
  score: "Gear score of the whole build: the six pieces' scores added up.\n\nA piece's score rates its substats by how many good rolls they hold, flat stats included. Higher means better-rolled gear, whatever the stats are.",
  bs: "Build score.\n\nEverything the gear itself adds to the hero, as one number: each stat gained over the hero's base, in percent, with speed, crit chance and crit damage weighted up. Set bonuses and the artifact are left out.\n\nUnlike gear score it counts main stats, so it rates the whole build rather than only the substat rolls.",
  upgrades: "How many pieces in the build still need work: not yet +15, or level 85 gear that can still be reforged.\n\nSet a max of 0 to see only builds you can use as they are.",
  conversions: "How many pieces in the build are conversion gear, which is reforged with conversion materials rather than hunt materials.",
  eq: "How many pieces in the build another hero is wearing right now.\n\nSet a max to limit how much gear a build may take from other heroes.",
};

export const COLUMN_TIP: Record<string, string> = { ...STAT_TIP, ...RATING_TIP };

export const FILTER_TIP = {
  stats:
    "Limits on the hero's final stats.\n\nThe left box is the least a build must have and the right box the most, both included. For example, health min 20000 and speed 180 to 200 keeps only builds with at least 20,000 health and 180 to 200 speed.",
  ratings:
    "Limits on calculated ratings. These don't appear in game: they are numbers worked out from the stats to help choose between builds, such as average damage or effective health.\n\nThey work like the Stats boxes: least on the left, most on the right.",
  min: "The least a build must have. Builds below it are dropped.",
  max: "The most a build may have. Builds above it are dropped.",
  priority:
    "Tells the search which substats matter for this hero, from -1 to 3.\n\nEvery piece is scored by how many rolls it has in each substat, times the number you give that substat. Top % then keeps only the best-scoring pieces in each slot.\n\n3 for the stats you most want, 1 for nice-to-have, 0 to ignore, -1 to count against a piece.\n\nExample for a fast tank: Hp 3, Def 3, Spd 2, Res 1, the rest 0.",
  top: "Searches only the best share of each slot's gear, ranked by the substat priorities.\n\nAt 30, each slot's top 30% of pieces are tried. Lower is much faster but can miss builds that use a lower-ranked piece. 30 to 50 suits most searches.\n\nIt does nothing at 100, and needs substat priorities set to rank by.",
  itemGs: "Gear score every single piece must have, as shown at the bottom of each gear card.\n\nSet a min to leave badly rolled pieces out of the search.",
  current: "The hero's stats with the gear worn now.",
  library: "What other players' builds of this hero have, at the point chosen in the Hero library panel. A highlighted value is a key stat for this hero.",
};
