// Starts the optimizer engine (Heirloom's own program, built from optimizer/) and talks to it.
//
// The engine reads requests on its standard input and writes answers on its standard output, one JSON object per
// line: {"id", "op", "body"} in, {"id", "ok", "result" | "error"} out. Its first line is {"ready": true}. Answers
// come back as they finish, so a long search does not hold up a progress reading. Nothing listens on the network.

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import type { EngineStatus } from "../shared/api";

const START_TIMEOUT_MS = 15_000;
// A running engine is asked every few seconds whether it still answers. Several misses in a row mean it is stuck.
const PULSE_MS = 5_000;
const PULSE_TIMEOUT_MS = 8_000;
const PULSE_MISSES = 3;
// An engine that keeps dying is not restarted forever
const MAX_CRASHES = 3;
const CRASH_WINDOW_MS = 120_000;
const STOPPED_MESSAGE = "The optimizer engine stopped while working and is restarting. Your saved data is loaded again; search again in a moment.";

interface Waiting {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

export class Engine {
  private child: ChildProcess | null = null;
  private ready = false;
  private status: EngineStatus = { state: "stopped" };
  private stopping = false;
  private crashes: number[] = [];
  private pulse: ReturnType<typeof setInterval> | null = null;
  private misses = 0;
  private nextId = 1;
  private waiting = new Map<number, Waiting>();

  constructor(
    /** Full path of the engine program. */
    private readonly program: string,
    private readonly onStatus: (status: EngineStatus) => void,
  ) {}

  getStatus(): EngineStatus {
    return this.status;
  }

  start(): void {
    if (this.child) return;
    if (!existsSync(this.program)) {
      this.setStatus({ state: "failed", message: "The optimizer engine is missing from this install. Reinstall Heirloom." });
      return;
    }
    this.stopping = false;
    this.ready = false;
    if (process.env.HEIRLOOM_TIMING) console.error(`[timing] engine spawn ${Math.round(performance.now())}ms`);
    this.setStatus({ state: "starting" });

    const child = spawn(this.program, [], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.child = child;

    const timeout = setTimeout(() => {
      if (this.child === child && !this.ready) {
        this.fail("The optimizer engine did not start in time. Restart it from Settings.");
        child.kill();
      }
    }, START_TIMEOUT_MS);

    const lines = createInterface({ input: child.stdout! });
    lines.on("line", (line) => {
      if (this.child !== child || !line.trim()) return;
      let reply: { ready?: boolean; id?: number; ok?: boolean; result?: unknown; error?: string };
      try {
        reply = JSON.parse(line);
      } catch {
        return;
      }
      if (reply.ready) {
        this.ready = true;
        clearTimeout(timeout);
        if (process.env.HEIRLOOM_TIMING) console.error(`[timing] engine ready ${Math.round(performance.now())}ms`);
        this.setStatus({ state: "ready" });
        this.watch(child);
        return;
      }
      const waiting = typeof reply.id === "number" ? this.waiting.get(reply.id) : undefined;
      if (!waiting) return;
      this.waiting.delete(reply.id!);
      if (reply.ok) waiting.resolve(reply.result);
      else waiting.reject(new Error(reply.error || "The optimizer engine could not do that."));
    });
    // A pipe that breaks when the engine dies is reported by its exit below, not as an uncaught error
    lines.on("error", () => {});
    child.stdout!.on("error", () => {});
    child.stdin!.on("error", () => {});
    child.stderr!.on("data", (chunk: Buffer) => console.error("[engine] " + chunk.toString().trimEnd()));
    child.on("error", () => {
      clearTimeout(timeout);
      if (this.child === child) this.fail("The optimizer engine could not be started. Restart it from Settings.");
    });
    child.on("exit", () => {
      clearTimeout(timeout);
      if (this.child !== child) return;
      this.child = null;
      this.ready = false;
      this.unwatch();
      this.abandon();
      if (this.stopping) this.setStatus({ state: "stopped" });
      else if (this.status.state !== "failed") this.recover();
    });
  }

  /** After a crash the engine starts again by itself, unless it keeps crashing. */
  private recover(): void {
    const now = Date.now();
    this.crashes = [...this.crashes.filter((at) => now - at < CRASH_WINDOW_MS), now];
    if (this.crashes.length > MAX_CRASHES) {
      this.fail("The optimizer engine keeps stopping. Restart it from Settings.");
      return;
    }
    console.error("[engine] stopped unexpectedly, starting it again");
    this.start();
  }

  /** Ends an engine that no longer answers; its exit then starts a new one. */
  private watch(child: ChildProcess): void {
    this.unwatch();
    this.misses = 0;
    this.pulse = setInterval(() => {
      if (this.child !== child || !this.ready) return;
      let timer: ReturnType<typeof setTimeout>;
      const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("late")), PULSE_TIMEOUT_MS)));
      Promise.race([this.call("/optimization/inProgress", undefined), late])
        .then(
          () => (this.misses = 0),
          () => {
            if (this.child !== child || ++this.misses < PULSE_MISSES) return;
            console.error("[engine] not answering, ending it");
            child.kill();
          },
        )
        .finally(() => clearTimeout(timer));
    }, PULSE_MS);
  }

  private unwatch(): void {
    if (this.pulse) clearInterval(this.pulse);
    this.pulse = null;
  }

  /** Requests still unanswered when the engine goes away will never be answered. */
  private abandon(): void {
    const waiting = [...this.waiting.values()];
    this.waiting.clear();
    for (const { reject } of waiting) reject(new Error(STOPPED_MESSAGE));
  }

  stop(): void {
    this.stopping = true;
    this.unwatch();
    this.child?.kill();
  }

  async restart(): Promise<void> {
    const child = this.child;
    if (child) {
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      this.stop();
      await exited;
    }
    this.start();
  }

  call(path: string, body: unknown): Promise<unknown> {
    const child = this.child;
    if (!child || !this.ready) return Promise.reject(new Error("The optimizer engine is not running."));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      child.stdin!.write(JSON.stringify({ id, op: path, body: body === undefined ? null : body }) + "\n", (error) => {
        if (error && this.waiting.delete(id)) reject(new Error(STOPPED_MESSAGE));
      });
    });
  }

  private fail(message: string): void {
    this.child = null;
    this.ready = false;
    this.abandon();
    this.setStatus({ state: "failed", message });
  }

  private setStatus(status: EngineStatus): void {
    this.status = status;
    this.onStatus(status);
  }
}
