// Fetches new versions from the project's GitHub releases. A new version downloads in the background and is
// installed when the app closes, or straight away when the player asks.
import { app } from "electron";
import { autoUpdater } from "electron-updater";
import type { ReleaseChanges, UpdateStatus } from "../shared/api";
import { releaseChanges } from "./releaseNotes";

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const FIRST_CHECK_MS = 10_000;

export class Updater {
  private status: UpdateStatus = { state: "idle" };
  private timer: NodeJS.Timeout | null = null;
  private changes: ReleaseChanges[] = [];

  constructor(private readonly onStatus: (status: UpdateStatus) => void) {}

  getStatus(): UpdateStatus {
    return this.status;
  }

  private set(status: UpdateStatus): void {
    this.status = status;
    this.onStatus(status);
  }

  /** Only an installed copy can update itself; a development run reports that and does nothing. */
  start(): void {
    // Development aid: HEIRLOOM_UPDATE_PREVIEW shows Settings as it looks with an update waiting
    if (!app.isPackaged && process.env.HEIRLOOM_UPDATE_PREVIEW) {
      return this.set({ state: "ready", version: "9.9.9", changes: [{ version: "9.9.9", changes: ["Settings fits on one screen, in two columns", "Releases now list what changed"] }, { version: "9.9.8", changes: ["Searchable artifact list in Bonus stats"] }] });
    }
    if (!app.isPackaged) return this.set({ state: "unavailable" });
    autoUpdater.autoDownload = true;
    // Someone who skipped versions sees what each of them changed, not only the newest
    autoUpdater.fullChangelog = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on("checking-for-update", () => this.set({ state: "checking" }));
    autoUpdater.on("update-not-available", () => this.set({ state: "current", checkedAt: Date.now() }));
    autoUpdater.on("update-available", (info) => {
      this.changes = releaseChanges(info.releaseNotes, info.version);
      this.set({ state: "downloading", version: info.version, percent: 0, changes: this.changes });
    });
    autoUpdater.on("download-progress", (progress) => {
      if (this.status.state === "downloading") this.set({ ...this.status, percent: Math.round(progress.percent) });
    });
    autoUpdater.on("update-downloaded", (info) => this.set({ state: "ready", version: info.version, changes: this.changes }));
    autoUpdater.on("error", (error) => {
      // A ready update stays ready: a later failed check doesn't undo the download
      if (this.status.state !== "ready") this.set({ state: "failed", message: plain(error) });
    });
    setTimeout(() => void this.check(), FIRST_CHECK_MS);
    this.timer = setInterval(() => void this.check(), CHECK_EVERY_MS);
  }

  async check(): Promise<void> {
    if (!app.isPackaged || this.status.state === "checking" || this.status.state === "downloading" || this.status.state === "ready") return;
    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      this.set({ state: "failed", message: plain(error) });
    }
  }

  /** Closes the app, installs the downloaded version and opens it again. */
  install(): void {
    if (this.status.state === "ready" && app.isPackaged) autoUpdater.quitAndInstall(true, true);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}

function plain(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET|ERR_NAME_NOT_RESOLVED|net::/i.test(text)) return "Couldn't reach the update server. Check your connection and try again.";
  if (/404|latest\.yml|No published versions/i.test(text)) return "No published version was found to compare against.";
  return "The update check failed: " + text.split("\n")[0].slice(0, 160);
}
