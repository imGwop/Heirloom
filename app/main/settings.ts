// The settings kept between runs, in a small file in the app's own data folder.

import { app } from "electron";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SETTINGS, MAX_RESULTS_LIMIT, RTA_LEAGUES, type AppSettings } from "../shared/api";

const file = () => join(app.getPath("userData"), "settings.json");
const clamp = (value: unknown, low: number, high: number, fallback: number) => {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(high, Math.max(low, number)) : fallback;
};

/** Anything missing or out of range falls back to the default, so a damaged file can't break the app. */
function clean(raw: Partial<Record<keyof AppSettings, unknown>>): AppSettings {
  const flag = (key: keyof AppSettings) => (typeof raw[key] === "boolean" ? (raw[key] as boolean) : (DEFAULT_SETTINGS[key] as boolean));
  return {
    unlockOnUnequip: flag("unlockOnUnequip"),
    rageSet: flag("rageSet"),
    penSet: flag("penSet"),
    fervorSet: flag("fervorSet"),
    maxResults: clamp(raw.maxResults, 10_000, MAX_RESULTS_LIMIT, DEFAULT_SETTINGS.maxResults),
    keepBest: [0, 1_000, 10_000, 100_000].includes(Number(raw.keepBest)) ? Number(raw.keepBest) : DEFAULT_SETTINGS.keepBest,
    keepBy: typeof raw.keepBy === "string" && /^[a-z0-9]{1,8}$/.test(raw.keepBy) ? raw.keepBy : DEFAULT_SETTINGS.keepBy,
    penDefense: clamp(raw.penDefense, 0, 10_000, DEFAULT_SETTINGS.penDefense),
    shopBudget: clamp(raw.shopBudget, 0, 1_000_000, DEFAULT_SETTINGS.shopBudget),
    shopFriendship: flag("shopFriendship"),
    shopKeepAlive: flag("shopKeepAlive"),
    importSaveFile: flag("importSaveFile"),
    rtaLeague: typeof raw.rtaLeague === "string" && Object.hasOwn(RTA_LEAGUES, raw.rtaLeague) ? raw.rtaLeague : DEFAULT_SETTINGS.rtaLeague,
  };
}

export class SettingsStore {
  private current: AppSettings | null = null;

  get(): AppSettings {
    if (this.current) return this.current;
    let raw = {};
    try {
      raw = JSON.parse(readFileSync(file(), "utf8"));
    } catch {
      // No file yet, or unreadable: defaults
    }
    return (this.current = clean(raw));
  }

  set(changes: Partial<AppSettings>): AppSettings {
    this.current = clean({ ...this.get(), ...changes });
    mkdirSync(app.getPath("userData"), { recursive: true });
    writeFileSync(file() + ".tmp", JSON.stringify(this.current, null, 2));
    renameSync(file() + ".tmp", file());
    return this.current;
  }

  /** The same settings under the names the engine reads. */
  forEngine() {
    const settings = this.get();
    return {
      settingUnlockOnUnequip: settings.unlockOnUnequip,
      settingRageSet: settings.rageSet,
      settingPenSet: settings.penSet,
      settingFervorSet: settings.fervorSet,
      settingMaxResults: settings.maxResults,
      settingPenDefense: settings.penDefense,
    };
  }
}
