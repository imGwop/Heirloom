// The Secret Shop refresher: a helper program that watches the Epic Seven window, buys bookmarks and medals
// when they are in stock, and refreshes the shop until a skystone budget is spent.
//
// Epic Seven runs as administrator and Windows ignores clicks from ordinary programs, so the helper is started
// as administrator: one Windows prompt per run. A program started that way can't be given the usual pipes, so
// Heirloom listens on a local port and the helper connects to it (see shop/service.py for the messages).

import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { ShopLogLine, ShopOptions, ShopStatus } from "../shared/api";

const GAME = "EpicSeven.exe";
const LOG_LINES = 500;
const GAME_CHECK_MS = 2_500;
// Long enough to read and answer the Windows prompt
const CONNECT_TIMEOUT_MS = 120_000;
const STOP_TIMEOUT_MS = 8_000;

const noStats = (budget = 0): ShopStatus["stats"] => ({ refreshes: 0, spent: 0, budget, bought: {}, elapsed: 0 });

export class Shop {
  private status: ShopStatus = { game: "unknown", run: "idle", stats: noStats() };
  private log: ShopLogLine[] = [];
  private server: Server | null = null;
  private socket: Socket | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private checkedGameAt = 0;
  private checkingGame = false;

  constructor(
    private readonly folder: string,
    private readonly pythonFolder: string,
    private readonly debugFolder: () => string,
    private readonly onStatus: (status: ShopStatus) => void,
    private readonly onLog: (line: ShopLogLine) => void,
  ) {}

  /** The current state. Asking also refreshes whether the game is running, at most every few seconds. */
  getStatus(): ShopStatus {
    this.checkGame();
    return this.status;
  }

  getLog(): ShopLogLine[] {
    return this.log;
  }

  private set(changes: Partial<ShopStatus>): void {
    this.status = { ...this.status, ...changes };
    this.onStatus(this.status);
  }

  private say(lvl: ShopLogLine["lvl"], m: string, t = new Date().toTimeString().slice(0, 8)): void {
    const line = { t, lvl, m };
    this.log.push(line);
    if (this.log.length > LOG_LINES) this.log.splice(0, this.log.length - LOG_LINES);
    this.onLog(line);
  }

  private checkGame(): void {
    if (process.platform !== "win32" || this.checkingGame || Date.now() - this.checkedGameAt < GAME_CHECK_MS) return;
    this.checkingGame = true;
    execFile("tasklist", ["/FI", `IMAGENAME eq ${GAME}`, "/FO", "CSV", "/NH"], { windowsHide: true }, (error, output) => {
      this.checkingGame = false;
      this.checkedGameAt = Date.now();
      const game = !error && output.toLowerCase().includes(GAME.toLowerCase()) ? "found" : "missing";
      if (game !== this.status.game) this.set({ game });
    });
  }

  start(options: ShopOptions): void {
    if (this.status.run !== "idle") return;
    const script = join(this.folder, "service.py");
    // Development aid: HEIRLOOM_SHOP=look runs the real helper without administrator rights in its look-only
    // mode (it clicks nothing); any other value is a script to run in place of the helper
    const override = process.env.HEIRLOOM_SHOP;
    const python = join(this.pythonFolder, override ? "python.exe" : "pythonw.exe");
    if (process.platform !== "win32") return this.fail("The Secret Shop refresher only works on Windows.");
    if (!existsSync(python) || (!override && !existsSync(script))) return this.fail("The Secret Shop helper is missing from this installation. Reinstall Heirloom.");

    const budget = Math.max(0, Math.round(Number(options.budget) || 0));
    this.log = [];
    this.set({ run: "starting", message: undefined, stats: noStats(budget) });

    const token = randomBytes(24).toString("hex");
    const server = createServer((socket) => this.accept(socket, token, { ...options, budget }));
    this.server = server;
    server.on("error", () => this.fail("Could not open a local connection for the helper."));
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const args = ["--port", String(port), "--token", token];
      if (override) {
        const child = spawn(python, override === "look" ? [script, ...args, "--dry-run"] : [override, ...args], { stdio: "ignore", windowsHide: true });
        child.on("error", () => this.fail("The Secret Shop helper could not be started."));
        child.on("exit", () => this.helperGone());
      } else {
        // Start-Process -Verb RunAs is what raises the Windows prompt. The values travel in the environment so
        // that no path, whatever characters it has, needs quoting inside the command.
        const command = "Start-Process -FilePath $env:HEIRLOOM_SHOP_EXE -ArgumentList $env:HEIRLOOM_SHOP_ARGS -Verb RunAs -WindowStyle Hidden";
        const env = { ...process.env, HEIRLOOM_SHOP_EXE: python, HEIRLOOM_SHOP_ARGS: [`"${script}"`, ...args].join(" ") };
        execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { env, windowsHide: true }, (error) => {
          if (!error || this.socket) return;
          if (this.status.run === "starting") this.fail("Windows didn't start the helper. It needs you to choose Yes on the administrator prompt.");
          else this.helperGone();
        });
      }
      this.timer = setTimeout(() => this.fail("The helper didn't start. Press Start to try again."), CONNECT_TIMEOUT_MS);
    });
  }

  private accept(socket: Socket, token: string, options: ShopOptions): void {
    socket.setEncoding("utf8");
    let trusted = false;
    // A helper that goes away abruptly resets the connection. That is reported twice, by the connection and by
    // the line reader; the close that follows is what ends the run.
    socket.on("error", () => {});
    const lines = createInterface({ input: socket });
    lines.on("error", () => {});
    lines.on("line", (line) => {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (!trusted) {
        // Anything that connects without the one-time token is not the helper
        if (message.hello !== token || this.socket) return void socket.destroy();
        trusted = true;
        this.socket = socket;
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        socket.write(JSON.stringify({ config: { budget: options.budget, friendship: options.friendship, keepAlive: options.keepAlive, debugFolder: this.debugFolder() } }) + "\n");
        // Stop was pressed while the Windows prompt was still up
        if (this.status.run === "stopping") socket.write(JSON.stringify({ stop: true }) + "\n");
        else this.set({ run: "running" });
        return;
      }
      if (message.log && typeof message.log === "object") {
        const entry = message.log as Record<string, unknown>;
        const lvl = entry.lvl === "WARNING" || entry.lvl === "ERROR" ? entry.lvl : "INFO";
        this.say(lvl, String(entry.m ?? ""), String(entry.t ?? ""));
      } else if (message.stats && typeof message.stats === "object") {
        const stats = message.stats as Record<string, unknown>;
        const bought: Record<string, number> = {};
        if (stats.bought && typeof stats.bought === "object") for (const [name, count] of Object.entries(stats.bought)) bought[name] = Number(count) || 0;
        this.set({ stats: { ...this.status.stats, refreshes: Number(stats.refreshes) || 0, spent: Number(stats.spent) || 0, elapsed: Number(stats.elapsed) || 0, bought } });
      } else if (typeof message.error === "string") {
        this.fail(message.error);
      }
    });
    socket.on("close", () => {
      if (this.socket === socket) this.helperGone();
    });
  }

  /** The helper finished, was stopped, or went away. */
  private helperGone(): void {
    if (this.status.run === "idle") return;
    this.cleanUp();
    this.set({ run: "idle" });
  }

  private fail(message: string): void {
    this.cleanUp();
    this.say("ERROR", message);
    this.set({ run: "idle", message });
  }

  private cleanUp(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const socket = this.socket;
    this.socket = null;
    socket?.destroy();
    this.server?.close();
    this.server = null;
  }

  stop(): void {
    if (this.status.run === "idle" || this.status.run === "stopping") return;
    const socket = this.socket;
    this.set({ run: "stopping" });
    if (!socket) return; // Still waiting on the Windows prompt: the helper is told to stop the moment it connects
    socket.write(JSON.stringify({ stop: true }) + "\n");
    // A helper that doesn't wind down is cut off; losing the connection ends its run
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.helperGone(), STOP_TIMEOUT_MS);
  }

  /** On quit: closing the connection ends any run. */
  shutDown(): void {
    this.cleanUp();
  }
}
