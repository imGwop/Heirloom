// Game data (heroes, skills, artifacts), the player's save, and hero portraits.
//
// Game data is downloaded at start so new heroes appear without a new app version. If the download fails the last
// good copy is used, and before any download has ever worked, the copy shipped with the app.

import { app, dialog, net, protocol, type BrowserWindow } from "electron";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { FileResult, GameData, HeroInfo, LibraryReply, LoadResult, SaveSource } from "../shared/api";
import type { Engine } from "./engine";
import type { SettingsStore } from "./settings";

const GAME_DATA_SOURCES = [
  "https://e7-optimizer-game-data.s3-accelerate.amazonaws.com/",
  "https://fribbels-epic-7-optimizer-cn.azurewebsites.net/data/cache/",
];
const IMAGE_SOURCE = "https://raw.githubusercontent.com/fribbels/Fribbels-Epic-7-Optimizer/main/data/cachedimages/";
// Artifact icons come from the game publisher's own guide site, as in the old app
const ARTIFACT_IMAGE_SOURCE = "https://static.smilegatemegaport.com/event/live/epic7/guide/wearingStatus/images/artifact/";
const DOWNLOAD_TIMEOUT_MS = 8000;
// Builds other players use for a hero, from the Fribbels Hero Library. Kept for three days per hero.
const LIBRARY_URL = "https://krivpfvxi0.execute-api.us-west-2.amazonaws.com/dev/getBuilds";
const LIBRARY_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
const GEAR_SLOTS = ["Weapon", "Helmet", "Armor", "Necklace", "Ring", "Boots"];

// Development aids: HEIRLOOM_DOCUMENTS and HEIRLOOM_USERDATA point the app at other folders, so tests never
// touch the player's real saves
const documents = () => process.env.HEIRLOOM_DOCUMENTS ?? app.getPath("documents");
if (process.env.HEIRLOOM_USERDATA) app.setPath("userData", process.env.HEIRLOOM_USERDATA);

/** Where the player's heroes, gear and builds are saved. */
export const ownSave = () => join(documents(), "Heirloom", "autosave.json");

/** The app's folder in Documents, where the save and load windows open. Made if it isn't there yet. */
function ownFolder(): string {
  const folder = join(documents(), "Heirloom");
  try {
    mkdirSync(folder, { recursive: true });
  } catch {
    // The window then opens wherever Windows last left it
  }
  return folder;
}

// The app used to be called Gearwright. Its save and settings are copied over the first time Heirloom runs, and
// the old ones are left where they were.
function adoptOldName(): void {
  const copy = (from: string, to: string) => {
    try {
      if (existsSync(from) && !existsSync(to)) cpSync(from, to, { recursive: true });
    } catch {
      // Starting without the old data beats not starting
    }
  };
  copy(join(documents(), "Gearwright", "autosave.json"), ownSave());
  const user = app.getPath("userData");
  const old = join(dirname(user), "gearwright");
  for (const name of ["settings.json", "window.json", "game-data", "hero-library", "images"]) copy(join(old, name), join(user, name));
}
adoptOldName();
const oldAppSave = () => join(documents(), "FribbelsOptimizerSaves", "autosave.json");
const cacheFolder = () => join(app.getPath("userData"), "game-data");
const imageFolder = () => join(app.getPath("userData"), "images");
const seedFolder = () => (app.isPackaged ? join(process.resourcesPath, "seed") : join(app.getAppPath(), "app", "seed"));

async function download(file: string): Promise<unknown> {
  let lastError: unknown;
  for (const source of GAME_DATA_SOURCES) {
    try {
      const response = await net.fetch(source + file, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`${response.status} from ${source}`);
      return await response.json();
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

// Files read ahead of time by Data.prepare(), while the engine is still starting
const early = new Map<string, any>();

function readJson(path: string): any | null {
  if (early.has(path)) {
    const data = early.get(path);
    early.delete(path);
    return data;
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonSafely(path: string, value: unknown): void {
  // Written beside the target and renamed over it, so a crash mid-write can't leave half a file
  writeFileSync(path + ".tmp", JSON.stringify(value));
  renameSync(path + ".tmp", path);
}

async function loadGameFile(file: string, allowDownload: boolean): Promise<{ data: any; fresh: boolean }> {
  mkdirSync(cacheFolder(), { recursive: true });
  const cached = join(cacheFolder(), file);
  if (allowDownload) {
    try {
      const data = await download(file);
      if (data && typeof data === "object" && Object.keys(data).length > 0) {
        writeJsonSafely(cached, data);
        return { data, fresh: true };
      }
    } catch {
      // Offline or the data host is down: fall through to the last good copy
    }
  }
  return { data: readJson(cached) ?? readJson(join(seedFolder(), file)) ?? {}, fresh: false };
}

const percent = (value: number) => Math.round(value * 100);

function baseStats(status: any) {
  return {
    atk: status.atk,
    hp: status.hp,
    def: status.def,
    cr: percent(status.chc),
    cd: percent(status.chd),
    eff: percent(status.eff),
    res: percent(status.efr),
    spd: status.spd,
    dac: percent(status.dac),
    bonusStats: {
      bonusMaxAtkPercent: status.bonusMaxAtkPercent,
      bonusMaxDefPercent: status.bonusMaxDefPercent,
      bonusMaxHpPercent: status.bonusMaxHpPercent,
      overrideAtk: status.overrideAtk,
      overrideHp: status.overrideHp,
      overrideDef: status.overrideDef,
      overrideAdditionalCr: percent(status.overrideAdditionalCr),
      overrideAdditionalCd: percent(status.overrideAdditionalCd),
      overrideAdditionalSpd: status.overrideAdditionalSpd,
      overrideAdditionalEff: percent(status.overrideAdditionalEff),
      overrideAdditionalRes: percent(status.overrideAdditionalRes),
    },
  };
}

// A skill's choices ("S1 crit", "S1 normal"...): the ones the data lists, plus one per hit type it doesn't
function skillOptions(skill: any, label: string): any[] {
  const options = [...(skill?.options ?? [])];
  for (const hitType of skill?.hitTypes ?? []) {
    if (!options.find((option) => String(option.name).includes(hitType))) {
      const { hitTypes: _hitTypes, options: _options, ...scalings } = skill;
      options.push({ name: label + " " + hitType, ...scalings });
    }
  }
  return options.length ? options : [{ name: label + " n/a", targets: 0, rate: 0, pow: 0 }];
}

export class Data {
  private gameData: GameData = { heroes: {}, artifacts: {}, fresh: false };
  private settled: Promise<unknown> = Promise.resolve();
  private gameSent: Promise<unknown> = Promise.resolve();

  /** Resolves once the engine has its settings, which a search needs and loading doesn't wait for. */
  whenSettled(): Promise<unknown> {
    return this.settled;
  }

  constructor(
    private readonly engine: Engine,
    private readonly settings: SettingsStore,
  ) {}

  /** Reads the save and the saved game data from disk while the engine is still starting, so loading doesn't wait on it. */
  prepare(): void {
    const paths = [join(cacheFolder(), "herodata.json"), join(cacheFolder(), "artifactdata.json"), existsSync(ownSave()) ? ownSave() : oldAppSave()];
    for (const path of paths) {
      void readFile(path, "utf8").then(
        (text) => {
          try {
            early.set(path, JSON.parse(text));
          } catch {
            // Read again, and reported, when it is needed
          }
        },
        () => undefined,
      );
    }
  }

  /** Loads game data and the save, and hands both to the engine. */
  async load(allowDownload = true): Promise<LoadResult> {
    const mark = (step: string) => process.env.HEIRLOOM_TIMING && console.error(`[timing] ${step} ${Math.round(performance.now())}ms`);
    mark("load start");
    this.settled = this.engine.call("/system/setSettings", this.settings.forEngine()).then(
      () => mark("settings sent"),
      () => undefined,
    );
    // Start from the copy saved by the last run when there is one, and fetch new hero data in the background:
    // a slow connection then never holds up the start. New heroes show up after "Check for new heroes" or a restart.
    const cached = allowDownload && existsSync(join(cacheFolder(), "herodata.json")) && existsSync(join(cacheFolder(), "artifactdata.json"));
    await this.buildGameData(allowDownload && !cached);
    if (cached) void Promise.all([loadGameFile("herodata.json", true), loadGameFile("artifactdata.json", true)]).catch(() => undefined);
    mark("game data ready");
    const save = await this.loadSave();
    await this.gameSent;
    mark("save loaded");
    return { gameData: this.gameData, save };
  }

  /** Downloads game data again, for "Check for new heroes". Heroes already loaded stay as they are. */
  async refreshGameData(): Promise<GameData> {
    await this.loadGameData(true);
    return this.gameData;
  }

  private async buildGameData(allowDownload: boolean): Promise<void> {
    const [heroes, artifacts] = await Promise.all([loadGameFile("herodata.json", allowDownload), loadGameFile("artifactdata.json", allowDownload)]);
    const heroInfo: Record<string, HeroInfo> = {};
    const baseStatsByName: Record<string, unknown> = {};
    for (const [name, hero] of Object.entries<any>(heroes.data)) {
      if (!hero?.calculatedStatus) continue;
      const skills = { S1: skillOptions(hero.skills?.S1, "S1"), S2: skillOptions(hero.skills?.S2, "S2"), S3: skillOptions(hero.skills?.S3, "S3") };
      const max = hero.calculatedStatus.lv60SixStarFullyAwakened;
      const libraryBase = {
        atk: max.overrideAtk || max.atk,
        def: max.overrideDef || max.def,
        hp: max.overrideHp || max.hp,
        spd: max.spd + (max.overrideAdditionalSpd || 0),
        chc: (max.chc + (max.overrideAdditionalCr || 0)) * 100,
        chd: (max.chd + (max.overrideAdditionalCd || 0)) * 100,
        eff: (max.eff + (max.overrideAdditionalEff || 0)) * 100,
        efr: (max.efr + (max.overrideAdditionalRes || 0)) * 100,
      };
      const imprint = hero.self_devotion?.type && hero.self_devotion.grades ? { type: hero.self_devotion.type, grades: hero.self_devotion.grades } : undefined;
      const eeStat = hero.ex_equip?.[0]?.stat;
      const exclusiveEquipment = eeStat?.type ? { type: eeStat.type, value: eeStat.value } : undefined;
      heroInfo[name] = { name, code: hero.code, attribute: hero.attribute, role: hero.role, rarity: hero.rarity, skills, libraryBase, imprint, exclusiveEquipment };
      baseStatsByName[name] = {
        lv50FiveStarFullyAwakened: baseStats(hero.calculatedStatus.lv50FiveStarFullyAwakened),
        lv60SixStarFullyAwakened: baseStats(hero.calculatedStatus.lv60SixStarFullyAwakened),
        skills,
      };
    }
    const artifactStatsByName = Object.fromEntries(Object.entries<any>(artifacts.data).map(([name, artifact]) => [name, { ...artifact, ...(artifact.stats ?? {}) }]));
    if (process.env.HEIRLOOM_TIMING) console.error(`[timing] game data built ${Math.round(performance.now())}ms`);
    // Sent without waiting: the save's gear can go to the engine at the same time. Heroes wait for it (see apply).
    this.gameSent = Promise.all([this.engine.call("/heroes/setArtifactStats", { artifactStatsByName }), this.engine.call("/heroes/setBaseStats", { baseStatsByName })]);
    this.gameSent.catch(() => undefined);
    this.gameData = {
      heroes: heroInfo,
      artifacts: Object.fromEntries(Object.entries<any>(artifacts.data).map(([name, artifact]) => [name, { attack: 0, health: 0, defense: 0, ...(artifact.stats ?? {}), code: artifact.code }])),
      fresh: heroes.fresh && artifacts.fresh,
    };
  }

  /** Sends the game data to the engine and waits for it. */
  private async loadGameData(allowDownload: boolean): Promise<void> {
    await this.buildGameData(allowDownload);
    await this.gameSent;
  }

  private async loadSave(): Promise<LoadResult["save"]> {
    let source: SaveSource = "none";
    let data: any = null;
    if (existsSync(ownSave())) {
      source = "heirloom";
      data = readJson(ownSave());
    } else if (existsSync(oldAppSave())) {
      // The old app's save is only ever read. Heirloom writes to its own folder.
      source = "fribbels";
      data = readJson(oldAppSave());
    }
    if (source !== "none" && (!data || !Array.isArray(data.heroes) || !Array.isArray(data.items))) {
      return { source, heroes: 0, items: 0, skippedHeroes: [], unreadable: true };
    }
    const applied = await this.apply(data);
    return { source, ...applied, unreadable: false };
  }

  /** Replaces everything the engine holds with a save's heroes and gear. */
  private async apply(data: any): Promise<{ heroes: number; items: number; skippedHeroes: string[] }> {
    const heroes: any[] = data?.heroes ?? [];
    const items: any[] = data?.items ?? [];
    // The engine can't load a hero the game data doesn't know
    const known = heroes.filter((hero) => this.gameData.heroes[hero.name]);
    const skippedHeroes = heroes.filter((hero) => !this.gameData.heroes[hero.name]).map((hero) => String(hero.name));
    for (const hero of known) {
      // An old bug saved items under a "null" slot beside their real one; the engine then shows all stats as 0
      for (const slot of Object.keys(hero.equipment ?? {})) if (!GEAR_SLOTS.includes(slot)) delete hero.equipment[slot];
    }
    const mark = (step: string) => process.env.HEIRLOOM_TIMING && console.error(`[timing] ${step} ${Math.round(performance.now())}ms`);
    mark("save read");
    // Gear and heroes go at the same time. The engine fills in a hero's skills from the game data, so heroes wait for that.
    await Promise.all([
      this.engine.call("/items/setItems", { items }).then(() => mark("items sent")),
      this.gameSent.then(() => (mark("game data sent"), this.engine.call("/heroes/setHeroes", { heroes: known }))),
    ]);
    return { heroes: known.length, items: items.length, skippedHeroes };
  }

  private async pickFile(window: BrowserWindow | null, title: string): Promise<{ file: string; data: any } | null> {
    const options = { title, buttonLabel: title, defaultPath: ownFolder(), filters: [{ name: "Save files", extensions: ["json"] }], properties: ["openFile" as const] };
    // Development aid: HEIRLOOM_PICK stands in for the file the player would pick, so tests can run unattended
    const stand = process.env.HEIRLOOM_PICK;
    const picked = stand ? { canceled: false, filePaths: [stand] } : window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return null;
    const data = readJson(file);
    if (!data || !Array.isArray(data.items)) throw new Error("That file isn't a Heirloom or Fribbels save.");
    return { file, data };
  }

  /** Writes heroes and gear to a file the player picks. */
  async saveAs(window: BrowserWindow | null): Promise<FileResult> {
    const state = await this.engineState();
    const options = { title: "Save heroes and gear", defaultPath: join(ownFolder(), "heirloom-save.json"), filters: [{ name: "Save files", extensions: ["json"] }] };
    const stand = process.env.HEIRLOOM_PICK;
    const picked = stand ? { canceled: false, filePath: stand } : window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return { cancelled: true };
    writeJsonSafely(picked.filePath, state);
    return { cancelled: false, file: picked.filePath, heroes: state.heroes.length, items: state.items.length };
  }

  /** Writes heroes and gear to the usual save file in the Heirloom folder, replacing the one from last time. */
  async saveCopy(): Promise<FileResult> {
    const state = await this.engineState();
    const file = join(ownFolder(), "heirloom-save.json");
    writeJsonSafely(file, state);
    return { cancelled: false, file, heroes: state.heroes.length, items: state.items.length };
  }

  /** Replaces all heroes and gear with a file's. */
  async loadFile(window: BrowserWindow | null): Promise<FileResult> {
    const picked = await this.pickFile(window, "Load save file");
    if (!picked) return { cancelled: true };
    if (!Array.isArray(picked.data.heroes)) throw new Error("That file has gear but no heroes. Use Add gear from file instead.");
    const applied = await this.apply(picked.data);
    await this.save();
    return { cancelled: false, file: picked.file, ...applied };
  }

  /** Adds a file's gear to what is already here. The pieces come in unequipped, under new ids. */
  async appendGear(window: BrowserWindow | null): Promise<FileResult> {
    const picked = await this.pickFile(window, "Add gear from file");
    if (!picked) return { cancelled: true };
    const items = (picked.data.items as any[]).map((item) => ({ ...item, id: randomUUID(), equippedById: undefined, equippedByName: undefined }));
    await this.engine.call("/items/addItems", { items });
    await this.save();
    return { cancelled: false, file: picked.file, items: items.length };
  }

  async eraseAll(): Promise<void> {
    await this.engine.call("/items/setItems", { items: [] });
    await this.engine.call("/heroes/setHeroes", { heroes: [] });
    await this.save();
  }

  /** Sends the saved settings to the engine again, after one changed. */
  async applySettings(): Promise<void> {
    await this.engine.call("/system/setSettings", this.settings.forEngine());
  }

  private async engineState(): Promise<{ heroes: any[]; items: any[] }> {
    const heroes = (await this.engine.call("/heroes/getAllHeroes", { useReforgeStats: true })) as any;
    const items = (await this.engine.call("/items/getAllItems", undefined)) as any;
    // Never replace a save with an empty or broken reply
    if (!Array.isArray(heroes?.heroes) || !Array.isArray(items?.items)) throw new Error("The engine returned no data to save.");
    return { heroes: heroes.heroes, items: items.items };
  }

  /** The Hero Library's builds for a hero: a recent saved copy, else downloaded, else an old copy marked stale. */
  async libraryBuilds(name: string): Promise<LibraryReply> {
    if (!this.gameData.heroes[name]) throw new Error("Unknown hero.");
    const folder = join(app.getPath("userData"), "hero-library");
    mkdirSync(folder, { recursive: true });
    const file = join(folder, name.replace(/[^A-Za-z0-9]+/g, "_") + ".json");
    const cached = readJson(file);
    if (cached && Date.now() - cached.savedAt < LIBRARY_MAX_AGE_MS) return { rows: cached.rows, stale: false };
    try {
      const response = await net.fetch(LIBRARY_URL, { method: "POST", headers: { "Content-Type": "text/plain" }, body: name, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const rows = ((await response.json()) as any).data ?? [];
      writeJsonSafely(file, { savedAt: Date.now(), rows });
      return { rows, stale: false };
    } catch (error) {
      if (cached) return { rows: cached.rows, stale: true };
      throw error;
    }
  }

  /** Writes everything the engine holds to Heirloom's own save file. */
  async save(): Promise<void> {
    const state = await this.engineState();
    mkdirSync(join(documents(), "Heirloom"), { recursive: true });
    writeJsonSafely(ownSave(), state);
  }
}

/** gw-image://portrait/<file>.png serves a hero picture and gw-image://artifact/<code>_ico.png an artifact icon, downloading it the first time it is asked for. */
export function registerImageProtocol(): void {
  protocol.handle("gw-image", async (request) => {
    const url = new URL(request.url);
    const name = url.pathname.replace(/^\//, "");
    if (!/^[A-Za-z0-9_-]+\.png$/.test(name)) return new Response(null, { status: 400 });
    const source = url.host === "artifact" ? ARTIFACT_IMAGE_SOURCE : IMAGE_SOURCE;
    mkdirSync(imageFolder(), { recursive: true });
    const file = join(imageFolder(), name);
    if (!existsSync(file)) {
      try {
        const response = await net.fetch(source + name, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
        if (!response.ok) return new Response(null, { status: 404 });
        writeFileSync(file, Buffer.from(await response.arrayBuffer()));
      } catch {
        return new Response(null, { status: 404 });
      }
    }
    return new Response(readFileSync(file), { headers: { "Content-Type": "image/png", "Cache-Control": "max-age=31536000" } });
  });
}
