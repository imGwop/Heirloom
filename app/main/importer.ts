// The auto-importer: a small Python program listens for the game's traffic from the moment Heirloom starts,
// so the player only has to load the game and press Import. What it captured is decoded by Fribbels' online
// service, the only place the captured data is ever sent, and only when the player asks for an import.

import { net } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { ImporterStatus } from "../shared/api";

const DECODER_URL = "https://krivpfvxi0.execute-api.us-west-2.amazonaws.com/dev/getItems";
const DUMP_TIMEOUT_MS = 30_000;
const DECODE_TIMEOUT_MS = 90_000;
// Tried in order: the usual name, then the launcher python.org installs on Windows
const PYTHON_COMMANDS = process.platform === "win32" ? ["python", "py"] : ["python3", "python"];

export class Importer {
  private child: ChildProcess | null = null;
  private status: ImporterStatus = { state: "off", streams: 0, bytes: 0 };
  private waitingForDump: { groups: string[]; done: (groups: string[]) => void } | null = null;
  private stopping = false;

  constructor(
    private readonly folder: string,
    private readonly onStatus: (status: ImporterStatus) => void,
  ) {}

  getStatus(): ImporterStatus {
    return this.status;
  }

  private set(status: Partial<ImporterStatus>): void {
    this.status = { ...this.status, ...status };
    this.onStatus(this.status);
  }

  /** Starts listening. Safe to call again: it restarts the capture. */
  start(): void {
    this.stop();
    this.stopping = false;
    // Development aid: HEIRLOOM_CAPTURE=off keeps the importer from starting; any other value is a script to
    // run in place of the real capture, so tests never listen to the network
    const override = process.env.HEIRLOOM_CAPTURE;
    if (override === "off") return this.set({ state: "off", reason: undefined, message: undefined });
    const script = override ?? join(this.folder, "capture.py");
    if (!existsSync(script)) return this.set({ state: "unavailable", reason: "error", message: "The capture program is missing from this installation." });
    // Development aid: HEIRLOOM_NPCAP=missing shows the Import screen as it looks without Npcap
    if (process.env.HEIRLOOM_NPCAP === "missing") return this.set({ state: "unavailable", reason: "npcap", message: undefined });
    if (!override && process.platform === "win32" && !existsSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "Npcap", "wpcap.dll"))) {
      return this.set({ state: "unavailable", reason: "npcap", message: undefined });
    }
    this.set({ state: "starting", reason: undefined, message: undefined, streams: 0, bytes: 0 });
    this.launch(script, 0);
  }

  private launch(script: string, attempt: number): void {
    // The Python that ships with the app comes first; one installed on the PC is the fallback
    const bundled = join(this.folder, "python", process.platform === "win32" ? "python.exe" : "python");
    const command = [...(existsSync(bundled) ? [bundled] : []), ...PYTHON_COMMANDS][attempt];
    if (!command) return this.set({ state: "unavailable", reason: "python", message: undefined });
    // -W ignore: the capture library's deprecation warnings would otherwise read as errors
    const child = spawn(command, ["-W", "ignore", script], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.child = child;
    let errors = "";
    let listening = false;
    child.stderr!.on("data", (chunk) => (errors = (errors + String(chunk)).slice(-600)));
    child.on("error", () => {
      // The command doesn't exist: try the next name
      if (this.child === child) this.launch(script, attempt + 1);
    });
    createInterface({ input: child.stdout! }).on("line", (line) => {
      if (line.startsWith("DATA ")) this.waitingForDump?.groups.push(line.slice(5).trim());
      else if (line === "DONE") {
        const waiting = this.waitingForDump;
        this.waitingForDump = null;
        waiting?.done(waiting.groups);
      } else if (line.startsWith("SEEN ")) {
        const [streams, bytes] = line.slice(5).split(" ").map(Number);
        this.set({ streams: streams || 0, bytes: bytes || 0 });
      } else if (line === "STATUS listening") {
        listening = true;
        this.set({ state: "listening", since: Date.now() });
      } else if (line.startsWith("STATUS failed")) {
        const text = line.slice("STATUS failed".length).trim();
        const npcap = /pcap|layer 2|winpcap|npcap/i.test(text);
        this.set({ state: "unavailable", reason: npcap ? "npcap" : "error", message: npcap ? undefined : text });
      }
    });
    child.on("exit", (code) => {
      if (this.child !== child) return;
      this.child = null;
      this.waitingForDump?.done([]);
      this.waitingForDump = null;
      if (this.stopping || this.status.state === "unavailable") return;
      // 9009 is what Windows' "python" placeholder returns when Python isn't really installed
      if (!listening && (code === 9009 || /not found|Microsoft Store/i.test(errors))) return this.launch(script, attempt + 1);
      this.set({ state: "unavailable", reason: "error", message: errors.trim().split(/\r?\n/).pop() || `The capture program stopped (code ${code}).` });
    });
  }

  stop(): void {
    this.stopping = true;
    const child = this.child;
    this.child = null;
    if (!child) return;
    try {
      child.stdin?.write("QUIT\n");
    } catch {
      // Already gone
    }
    child.kill();
  }

  /** Forgets what was captured, after a successful import. */
  clear(): void {
    this.child?.stdin?.write("CLEAR\n");
  }

  /** Everything captured so far, decoded: the raw reply of the decoding service, or null when nothing was captured. */
  async collect(): Promise<unknown | null> {
    const child = this.child;
    if (!child || this.status.state !== "listening") throw new Error("The importer isn't listening.");
    if (this.waitingForDump) throw new Error("An import is already running.");
    const groups = await new Promise<string[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waitingForDump = null;
        reject(new Error("The capture program didn't answer."));
      }, DUMP_TIMEOUT_MS);
      this.waitingForDump = {
        groups: [],
        done: (found) => {
          clearTimeout(timer);
          resolve(found);
        },
      };
      child.stdin!.write("DUMP\n");
    });
    const data = groups.filter(Boolean);
    if (data.length === 0) return null;
    // Development aid: HEIRLOOM_DECODER points at a stand-in for the decoding service
    const response = await net.fetch(process.env.HEIRLOOM_DECODER ?? DECODER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data }),
      signal: AbortSignal.timeout(DECODE_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`The decoding service answered with an error (${response.status}).`);
    return await response.json();
  }
}
