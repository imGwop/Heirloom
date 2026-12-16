// Shapes of what the engine sends and stores. Only the fields the interface reads are listed.

export type Slot = "Weapon" | "Helmet" | "Armor" | "Necklace" | "Ring" | "Boots";
export const SLOTS: Slot[] = ["Weapon", "Helmet", "Armor", "Necklace", "Ring", "Boots"];

export interface Stat {
  type: string;
  value: number;
  rolls?: number;
  modified?: boolean;
  reforgedValue?: number;
  /** What a build's substat mod replaced here. */
  swappedFrom?: { type: string; value: number };
}

export interface ItemStats {
  mainType: string;
  mainValue: number;
  [stat: string]: number | string;
}

export interface Item {
  id: string;
  /** The id the engine tells copies of one piece apart by: its own id, or a fresh one for a substat-mod copy. */
  modId?: string;
  mod?: ItemMod;
  /** 1 on a substat-mod copy; the engine sums these into a build's "upg" count. */
  upgradeable?: number;
  disableMods?: boolean;
  name?: string;
  allowedMods?: string;
  reforgeable?: number;
  material?: string;
  convertable?: number;
  ingameId?: string | number;
  ingameEquippedId?: string;
  [field: string]: any;
  gear: Slot;
  rank: string;
  set: string;
  enhance: number;
  level: number;
  main: Stat;
  substats: Stat[];
  augmentedStats: ItemStats;
  reforgedStats: ItemStats;
  equippedById?: string;
  equippedByName?: string;
  locked: boolean;
  wss: number;
  reforgedWss: number;
  score?: number;
  priority?: number;
}

/** The stats and ratings of a hero as geared, or of one build from a search. */
export interface Ratings {
  atk: number;
  hp: number;
  def: number;
  spd: number;
  cr: number;
  cd: number;
  eff: number;
  res: number;
  cp: number;
  hpps: number;
  ehp: number;
  ehpps: number;
  dmg: number;
  dmgps: number;
  mcdmg: number;
  mcdmgps: number;
  dmgh: number;
  dmgd: number;
  s1: number;
  s2: number;
  s3: number;
  score: number;
  bs: number;
  upgrades: number;
  conversions: number;
  eq?: number;
}

export interface SavedBuild extends Ratings {
  name?: string;
  items: string[];
  sets?: number[];
  mods?: (ItemMod | null)[];
}

export interface Hero extends Ratings {
  id: string;
  name: string;
  stars: number;
  rarity: number;
  attribute: string;
  role: string;
  equipment?: Partial<Record<Slot, Item>>;
  builds?: SavedBuild[];
  optimizationRequest?: Record<string, any>;
  skillOptions?: Record<string, { skillEffect?: string }>;
  /** How many skill enhancements the hero has in game (the +N beside their portrait). Raises combat power. */
  skillEnhancements?: number;
  /** Stat goals the player set: the least the hero should have of each stat. */
  statTargets?: Record<string, number>;
  artifactName?: string;
  artifactLevel?: string;
  bonusHp: number;
  bonusAtk: number;
  [field: string]: any;
}

export interface ResultRow extends Ratings {
  id: string;
  /** Count of pieces per set, indexed as the engine orders sets. */
  sets: number[];
  items: string[];
  modIds: string[];
  /** Per slot, the substat mod the build puts on that piece, if any. */
  mods?: (ItemMod | null)[];
  name?: string;
  property?: string;
  /** The piece still to craft, in a "Craft missing piece" build. Its slot's entry in `items` is a placeholder. */
  craft?: CraftedPiece;
}

/** One substat swapped by a modification gem. */
export interface ItemMod {
  originalType: string;
  originalValue: number;
  type: string;
  value: number;
  /** Which of the piece's substats, counted from 0. */
  index: number;
}

export interface CraftedPiece {
  gear: Slot;
  /** Missing when any set will do. */
  set?: string;
  mainType: string;
  mainValue: number;
  /** Only the substats the build needs; the rest can be anything. Rolls include the substat's first. */
  substats: { type: string; value: number; rolls: number }[];
  /** Enhance rolls the needed substats take, of the five a piece gets. */
  rolls: number;
}

/** True for the placeholder id that stands in for a crafted piece in a build's item list. */
export const isCraftedId = (id: string) => id.startsWith("crafted-");

export type RatingKey = keyof Ratings;
