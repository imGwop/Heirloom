// The only surface the UI has onto the system. The preload script exposes it as `window.heirloom`.

export type EngineState = "starting" | "ready" | "failed" | "stopped";

export interface EngineStatus {
  state: EngineState;
  /** What went wrong, in words a player can act on. Only set when failed or stopped. */
  message?: string;
}

export type ThemeChoice = "system" | "dark" | "light";

export interface HeroInfo {
  name: string;
  /** Game code such as "c2007". Portrait files are named after it. */
  code: string;
  attribute: string;
  role: string;
  rarity: number;
  /** Per skill, the choices a damage rating can be based on. */
  skills: Record<"S1" | "S2" | "S3", any[]>;
  /** Stats at level 60 with no gear, in the Hero Library's field names and units. */
  libraryBase: Record<"atk" | "def" | "hp" | "spd" | "chc" | "chd" | "eff" | "efr", number>;
  /** The hero's imprint: which stat it raises (a game code such as "att_rate") and by how much per grade. */
  imprint?: { type: string; grades: Record<string, number> };
  /** The stat the hero's exclusive equipment raises, and its base amount. */
  exclusiveEquipment?: { type: string; value: number };
}

export interface LibraryReply {
  /** One row per build other players use, as the Hero Library sends them. */
  rows: any[];
  /** True when the library couldn't be reached and these are from an older saved copy. */
  stale: boolean;
}

/** The RTA leagues the game's hero record has pick rates for, lowest first, by the record's own codes. */
export const RTA_LEAGUES: Record<string, string> = {
  bronze: "Bronze",
  silver: "Silver",
  gold: "Gold",
  master: "Master",
  challenger: "Challenger",
  champion: "Champion",
  emperor: "Emperor",
};

/** The window event a screen sends, with the ranking as its detail, when it has fetched one: every screen stays open, and the others show it too. */
export const RTA_EVENT = "heirloom:rta-ranking";

/** Heroes by how often they are picked in RTA, most picked first. */
export interface RtaRanking {
  /** The season's name, such as "Season 17". */
  season: string;
  /** The league the pick rates are from, a key of RTA_LEAGUES. */
  league: string;
  /** Game hero codes, most picked first. Heroes nobody picked are left out. */
  codes: string[];
  fetchedAt: number;
  /** True when a newer ranking couldn't be fetched and this is an older saved copy. */
  stale: boolean;
}

export interface GameData {
  heroes: Record<string, HeroInfo>;
  artifacts: Record<string, { attack: number; health: number; defense: number; code?: string }>;
  /** True when this run downloaded the data, false when it came from a saved or shipped copy. */
  fresh: boolean;
}

export type SaveSource = "heirloom" | "fribbels" | "none";

export interface LoadResult {
  gameData: GameData;
  save: {
    /** Which file the heroes and gear came from: Heirloom's own, the old app's, or none found. */
    source: SaveSource;
    heroes: number;
    items: number;
    /** Heroes in the save that the game data doesn't know, which couldn't be loaded. */
    skippedHeroes: string[];
    unreadable: boolean;
  };
}

/** The most builds a search can keep: the engine holds no more than this. */
export const MAX_RESULTS_LIMIT = 5_000_000;

/** Settings kept between runs. The first four and the two numbers after them are the optimizer engine's. */
export interface AppSettings {
  /** Unequipping a piece also unlocks it. */
  unlockOnUnequip: boolean;
  /** Count the Rage set's damage bonus in damage ratings. */
  rageSet: boolean;
  /** Count the Penetration set in damage ratings. */
  penSet: boolean;
  /** Count the Fervor set in damage ratings. */
  fervorSet: boolean;
  /** Most builds a search keeps. */
  maxResults: number;
  /** 0 keeps every passing build; otherwise only this many of the best are kept. */
  keepBest: number;
  /** The rating "best" is judged by, as a results column such as "cp" or "spd". */
  keepBy: string;
  /** The enemy defense the Penetration set is rated against. */
  penDefense: number;
  /** Secret Shop: skystones a run may spend on refreshes. */
  shopBudget: number;
  /** Secret Shop: also buy Friendship Bookmarks. */
  shopFriendship: boolean;
  /** Secret Shop: leaving the shop pauses a run instead of ending it. */
  shopKeepAlive: boolean;
  /** After a merge from the game, also write a save file to the Heirloom folder in Documents. */
  importSaveFile: boolean;
  /** The RTA league whose pick rates rank heroes, one of RTA_LEAGUES. */
  rtaLeague: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  unlockOnUnequip: true,
  rageSet: true,
  penSet: true,
  fervorSet: true,
  maxResults: 5_000_000,
  keepBest: 0,
  keepBy: "cp",
  penDefense: 1_500,
  shopBudget: 300,
  shopFriendship: false,
  shopKeepAlive: true,
  importSaveFile: true,
  rtaLeague: "challenger",
};

/** A Secret Shop refresh always costs this many skystones. */
export const SHOP_REFRESH_COST = 3;

export interface ShopOptions {
  budget: number;
  friendship: boolean;
  keepAlive: boolean;
}

export interface ShopLogLine {
  /** Time of day, as 12:34:56. */
  t: string;
  lvl: "INFO" | "WARNING" | "ERROR";
  m: string;
}

export interface ShopStatus {
  /** Whether Epic Seven is running. unknown until first checked. */
  game: "unknown" | "found" | "missing";
  /** starting: waiting for the helper, which includes the Windows administrator prompt. */
  run: "idle" | "starting" | "running" | "stopping";
  /** Why the last run didn't start or ended early. */
  message?: string;
  /** The current run, or the last one. `bought` is keyed by covenant_bookmark, mystic_medal, friendship_points. */
  stats: { refreshes: number; spent: number; budget: number; bought: Record<string, number>; elapsed: number };
}

export interface ImporterStatus {
  /** off: not started. starting: launching. listening: capturing. unavailable: it can't run on this computer. */
  state: "off" | "starting" | "listening" | "unavailable";
  /** Why it is unavailable: Python or Npcap isn't installed, or something else went wrong (see message). */
  reason?: "python" | "npcap" | "error";
  message?: string;
  /** When listening began, in milliseconds since 1970. */
  since?: number;
  /** How much game traffic is held: connections seen, and bytes. */
  streams: number;
  bytes: number;
}

/** What a file action did. `cancelled` means the player closed the file picker. */
export interface FileResult {
  cancelled: boolean;
  file?: string;
  heroes?: number;
  items?: number;
  skippedHeroes?: string[];
}

/** What one release changed, as plain lines. */
export interface ReleaseChanges {
  version: string;
  changes: string[];
}

/** Where the app is with fetching a newer version of itself. */
export type UpdateStatus =
  | { state: "idle" | "checking" }
  /** A development run, which can't update itself. */
  | { state: "unavailable" }
  | { state: "current"; checkedAt: number }
  | { state: "downloading"; version: string; percent: number; changes: ReleaseChanges[] }
  | { state: "ready"; version: string; changes: ReleaseChanges[] }
  | { state: "failed"; message: string };

/** Facts for the Info screen. */
export interface AppInfo {
  version: string;
  saveFile: string;
  dataFolder: string;
}

export interface HeirloomApi {
  info: {
    get(): Promise<AppInfo>;
    /** Opens the folder holding the save file or the app's data in the file manager. */
    show(which: "save" | "data"): Promise<void>;
  };
  updates: {
    status(): Promise<UpdateStatus>;
    onStatus(listener: (status: UpdateStatus) => void): () => void;
    check(): Promise<void>;
    /** Restarts into the downloaded version. */
    install(): Promise<void>;
  };
  shop: {
    status(): Promise<ShopStatus>;
    onStatus(listener: (status: ShopStatus) => void): () => void;
    /** The activity log of the current or last run. */
    log(): Promise<ShopLogLine[]>;
    onLog(listener: (line: ShopLogLine) => void): () => void;
    /** Starts a run. Windows asks for administrator rights, because the game runs with them. */
    start(options: ShopOptions): Promise<void>;
    stop(): Promise<void>;
  };
  importer: {
    status(): Promise<ImporterStatus>;
    onStatus(listener: (status: ImporterStatus) => void): () => void;
    /** Starts listening again, after installing what was missing. */
    restart(): Promise<void>;
    /** Sends what was captured to the decoding service and returns its reply, or null when nothing was captured. */
    collect(): Promise<unknown | null>;
    /** Forgets what was captured. */
    clear(): Promise<void>;
  };
  files: {
    /** Writes heroes and gear to a file the player picks. */
    saveAs(): Promise<FileResult>;
    /** Writes heroes and gear to heirloom-save.json in the Heirloom folder in Documents, replacing the last one. */
    saveCopy(): Promise<FileResult>;
    /** Replaces all heroes and gear with a file's. */
    load(): Promise<FileResult>;
    /** Adds a file's gear to what is already here. */
    appendGear(): Promise<FileResult>;
    /** Removes every hero, piece of gear and saved build. */
    eraseAll(): Promise<void>;
  };
  settings: {
    get(): Promise<AppSettings>;
    set(changes: Partial<AppSettings>): Promise<AppSettings>;
  };
  data: {
    /** Loads game data and the save into the engine. Safe to call again; the first result is reused. */
    load(): Promise<LoadResult>;
    /** Writes heroes and gear to Heirloom's save file. */
    save(): Promise<void>;
    refreshGameData(): Promise<GameData>;
    /** Builds other players use for this hero, from the Hero Library. */
    libraryBuilds(heroName: string): Promise<LibraryReply>;
    /** The RTA pick ranking for the league in settings. With savedOnly nothing is downloaded: null when no copy is saved yet. */
    rtaRanking(savedOnly: boolean): Promise<RtaRanking | null>;
  };
  engine: {
    status(): Promise<EngineStatus>;
    onStatus(listener: (status: EngineStatus) => void): () => void;
    restart(): Promise<void>;
    /** Calls one of the engine's endpoints, such as "/items/getAllItems". */
    call<T = unknown>(path: string, body?: unknown): Promise<T>;
  };
  theme: {
    /** Tells the window which theme the app uses, so the title bar and system menus match. */
    set(choice: ThemeChoice): Promise<void>;
  };
  appVersion(): Promise<string>;
}

export const ENGINE_PATH = /^\/(system|items|optimization|heroes)\/[A-Za-z0-9]+$/;
