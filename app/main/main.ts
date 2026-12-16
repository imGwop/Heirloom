import { app, BrowserWindow, ipcMain, nativeTheme, shell, screen } from "electron";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { ENGINE_PATH, type AppSettings, type LoadResult, type ShopOptions, type ThemeChoice } from "../shared/api";
import { Data, ownSave, registerImageProtocol } from "./data";
import { Engine } from "./engine";
import { Importer } from "./importer";
import { rtaRanking } from "./ranking";
import { Shop } from "./shop";
import { SettingsStore } from "./settings";
import { Updater } from "./updater";

// In a packaged app the engine sits beside the app's files; in development it is the one cargo built in optimizer/
const engineProgram = app.isPackaged
  ? join(process.resourcesPath, "engine", "heirloom-engine.exe")
  : join(app.getAppPath(), "optimizer", "target", "release", "heirloom-engine.exe");

// Built files. Not __dirname: the bundler replaces that with the source folder's path
const builtFolder = join(app.getAppPath(), "dist");

let window: BrowserWindow | null = null;
const settings = new SettingsStore();
const engine = new Engine(engineProgram, (status) => {
  // A newly started engine is empty, whether it was restarted from Settings or after a crash
  if (status.state === "starting") loading = null;
  window?.webContents.send("engine:status", status);
});
const updater = new Updater((status) => window?.webContents.send("updates:status", status));
const importer = new Importer(app.isPackaged ? join(process.resourcesPath, "importer") : join(app.getAppPath(), "importer"), (status) => window?.webContents.send("importer:status", status));

const resource = (name: string) => (app.isPackaged ? join(process.resourcesPath, name) : join(app.getAppPath(), name));
const shop = new Shop(
  resource("shop"),
  join(resource("importer"), "python"),
  () => join(app.getPath("userData"), "shop"),
  (status) => window?.webContents.send("shop:status", status),
  (line) => window?.webContents.send("shop:log", line),
);
const data = new Data(engine, settings);
// One load per engine start, shared by every caller. A restarted engine is empty, so it loads again.
let loading: Promise<LoadResult> | null = null;

const devSize = process.env.HEIRLOOM_SIZE?.split("x").map(Number);

// Where the window was when it last closed, so it reopens the same
type WindowPlace = { x: number; y: number; width: number; height: number; maximized: boolean };
const placeFile = () => join(app.getPath("userData"), "window.json");

function savedPlace(): WindowPlace | null {
  try {
    const place = JSON.parse(readFileSync(placeFile(), "utf8")) as WindowPlace;
    if (![place.x, place.y, place.width, place.height].every(Number.isFinite)) return null;
    // Only if it still lands on a connected screen: a monitor may have been unplugged since
    const area = screen.getDisplayMatching(place).workArea;
    const visible = place.x < area.x + area.width - 100 && place.x + place.width > area.x + 100 && place.y >= area.y - 10 && place.y < area.y + area.height - 60;
    return visible ? place : null;
  } catch {
    return null;
  }
}

function createWindow(): void {
  // Wide enough to show the Optimizer at full size, on screens that have the room
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const place = devSize ? null : savedPlace();
  window = new BrowserWindow({
    x: place?.x,
    y: place?.y,
    // Development aid: HEIRLOOM_SIZE=1100x680 opens the window at that size
    width: devSize?.[0] ?? place?.width ?? Math.min(1660, workArea.width),
    height: devSize?.[1] ?? place?.height ?? Math.min(980, workArea.height),
    minWidth: 1100,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    // A packaged app takes its icon from the program file; in development it is set here
    icon: app.isPackaged ? undefined : join(app.getAppPath(), "build", "icon.png"),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#15171a" : "#f6f7f8",
    webPreferences: {
      preload: join(builtFolder, "main", "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  if (place?.maximized) window.maximize();
  window.once("ready-to-show", () => window?.show());
  window.on("close", () => {
    if (!window || devSize) return;
    try {
      // The size it has when not maximized, so un-maximizing later gives a sensible window
      writeFileSync(placeFile(), JSON.stringify({ ...window.getNormalBounds(), maximized: window.isMaximized() }));
    } catch {
      // Not worth interrupting the close for
    }
  });
  window.on("closed", () => (window = null));

  // Errors from the interface show up in the terminal the app was started from
  window.webContents.on("console-message", (event) => {
    if (event.level === "error" || event.level === "warning") console.error(`[ui ${event.level}] ${event.message}`);
  });
  window.webContents.on("preload-error", (_event, path, error) => console.error(`[preload] ${path}: ${error.message}`));

  // The window only ever shows the app's own page. Links open in the player's browser, and only web links.
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });

  void window.loadFile(join(builtFolder, "renderer", "index.html"), { hash: process.env.HEIRLOOM_START ?? "" });

  // Development aid: ask the engine for its items through the same bridge the interface uses, print the reply's
  // size, then quit. Proves the whole path from interface to engine.
  if (process.env.HEIRLOOM_SELFCHECK) {
    window.webContents.once("did-finish-load", async () => {
      try {
        const wait = `new Promise((resolve) => { const poll = async () => (await window.heirloom.engine.status()).state === "ready" ? resolve() : setTimeout(poll, 200); poll(); })`;
        const reply = await window!.webContents.executeJavaScript(`${wait}.then(() => window.heirloom.engine.call("/items/getAllItems"))`);
        console.log("SELFCHECK ok: engine returned " + (reply?.items?.length ?? "no") + " items");
      } catch (error) {
        console.log("SELFCHECK failed: " + String(error));
      }
      app.quit();
    });
  }

  // Development aid: save a picture of the window to the given file, then quit
  const screenshot = process.env.HEIRLOOM_SCREENSHOT;
  const capture = async (file: string) => writeFileSync(file, (await window!.webContents.capturePage()).toPNG());
  if (screenshot) {
    window.webContents.once("did-finish-load", () => {
      setTimeout(async () => {
        await capture(screenshot);
        app.quit();
      }, Number(process.env.HEIRLOOM_SCREENSHOT_DELAY ?? 2500));
    });
  }

  // Development aid: drive the interface from a script file, then quit. The file is JavaScript run in the page,
  // in steps: a line "//SHOT <file>" ends a step and saves a picture of the window. Each step's result is printed.
  const script = process.env.HEIRLOOM_SCRIPT;
  if (script) {
    window.webContents.once("did-finish-load", async () => {
      let step = "";
      const run = async () => {
        if (!step.trim()) return;
        try {
          const result = await window!.webContents.executeJavaScript(`(async () => { ${step}\n})()`, true);
          if (result !== undefined) console.log("SCRIPT " + JSON.stringify(result));
        } catch (error) {
          console.log("SCRIPT failed: " + String(error));
        }
        step = "";
      };
      for (const line of readFileSync(script, "utf8").split(/\r?\n/)) {
        const shot = /^\/\/SHOT (.+)$/.exec(line);
        if (!shot) {
          step += line + "\n";
          continue;
        }
        await run();
        await capture(shot[1].trim());
      }
      await run();
      app.quit();
    });
  }
}

ipcMain.handle("engine:status", () => engine.getStatus());
ipcMain.handle("engine:restart", () => {
  loading = null;
  return engine.restart();
});
ipcMain.handle("data:load", () => (loading ??= data.load().catch((error) => {
  loading = null;
  throw error;
})));
ipcMain.handle("data:save", () => data.save());
ipcMain.handle("data:refresh", () => data.refreshGameData());
ipcMain.handle("data:library", (_event, name: unknown) => data.libraryBuilds(String(name)));
ipcMain.handle("data:rtaRanking", (_event, savedOnly: unknown) => rtaRanking(settings.get().rtaLeague, savedOnly === true));
ipcMain.handle("engine:call", (_event, path: unknown, body: unknown) => {
  if (typeof path !== "string" || !ENGINE_PATH.test(path)) throw new Error("Not an engine call: " + String(path));
  // A search waits for the engine's settings, which loading sends without waiting for
  if (path.startsWith("/optimization/")) return data.whenSettled().then(() => engine.call(path, body));
  return engine.call(path, body);
});
ipcMain.handle("app:version", () => app.getVersion());
ipcMain.handle("info:get", () => ({ version: app.getVersion(), saveFile: normalize(ownSave()), dataFolder: normalize(app.getPath("userData")) }));
ipcMain.handle("info:show", (_event, which: unknown) => {
  // Only these two places, whatever the page asks for
  if (which === "data") return void shell.openPath(app.getPath("userData"));
  const save = ownSave();
  if (existsSync(save)) shell.showItemInFolder(save);
  else void shell.openPath(existsSync(dirname(save)) ? dirname(save) : dirname(dirname(save)));
});
ipcMain.handle("updates:status", () => updater.getStatus());
ipcMain.handle("updates:check", () => updater.check());
ipcMain.handle("updates:install", () => updater.install());
ipcMain.handle("shop:status", () => shop.getStatus());
ipcMain.handle("shop:log", () => shop.getLog());
ipcMain.handle("shop:start", (_event, options: Partial<ShopOptions>) => {
  // What the player chose is also what the next run starts with
  const saved = settings.set({ shopBudget: Number(options?.budget), shopFriendship: options?.friendship === true, shopKeepAlive: options?.keepAlive !== false });
  shop.start({ budget: saved.shopBudget, friendship: saved.shopFriendship, keepAlive: saved.shopKeepAlive });
});
ipcMain.handle("shop:stop", () => shop.stop());
ipcMain.handle("importer:status", () => importer.getStatus());
ipcMain.handle("importer:restart", () => importer.start());
ipcMain.handle("importer:collect", () => importer.collect());
ipcMain.handle("importer:clear", () => importer.clear());
ipcMain.handle("files:saveAs", () => data.saveAs(window));
ipcMain.handle("files:saveCopy", () => data.saveCopy());
ipcMain.handle("files:load", () => data.loadFile(window));
ipcMain.handle("files:appendGear", () => data.appendGear(window));
ipcMain.handle("files:eraseAll", () => data.eraseAll());
ipcMain.handle("settings:get", () => settings.get());
ipcMain.handle("settings:set", async (_event, changes: Partial<AppSettings>) => {
  const saved = settings.set(changes && typeof changes === "object" ? changes : {});
  // Engine settings take effect at once; the memory limit when the engine next starts
  if (engine.getStatus().state === "ready") await data.applySettings();
  return saved;
});
// Development aid: HEIRLOOM_THEME=light|dark forces a theme for this run, whatever is saved
const forcedTheme = process.env.HEIRLOOM_THEME;
if (forcedTheme === "light" || forcedTheme === "dark") nativeTheme.themeSource = forcedTheme;
ipcMain.handle("theme:set", (_event, choice: ThemeChoice) => {
  if (forcedTheme) return;
  if (choice === "system" || choice === "dark" || choice === "light") nativeTheme.themeSource = choice;
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  void app.whenReady().then(() => {
    registerImageProtocol();
    engine.start();
    data.prepare();
    importer.start();
    updater.start();
    createWindow();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => {
    engine.stop();
    importer.stop();
    shop.shutDown();
    updater.stop();
  });
}
