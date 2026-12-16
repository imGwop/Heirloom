import { contextBridge, ipcRenderer } from "electron";
import type { EngineStatus, HeirloomApi, ImporterStatus, ShopLogLine, ShopStatus, UpdateStatus } from "../shared/api";

const api: HeirloomApi = {
  updates: {
    status: () => ipcRenderer.invoke("updates:status"),
    onStatus: (listener) => {
      const handler = (_event: unknown, status: UpdateStatus) => listener(status);
      ipcRenderer.on("updates:status", handler);
      return () => ipcRenderer.removeListener("updates:status", handler);
    },
    check: () => ipcRenderer.invoke("updates:check"),
    install: () => ipcRenderer.invoke("updates:install"),
  },
  info: {
    get: () => ipcRenderer.invoke("info:get"),
    show: (which) => ipcRenderer.invoke("info:show", which),
  },
  shop: {
    status: () => ipcRenderer.invoke("shop:status"),
    onStatus: (listener) => {
      const handler = (_event: unknown, status: ShopStatus) => listener(status);
      ipcRenderer.on("shop:status", handler);
      return () => ipcRenderer.removeListener("shop:status", handler);
    },
    log: () => ipcRenderer.invoke("shop:log"),
    onLog: (listener) => {
      const handler = (_event: unknown, line: ShopLogLine) => listener(line);
      ipcRenderer.on("shop:log", handler);
      return () => ipcRenderer.removeListener("shop:log", handler);
    },
    start: (options) => ipcRenderer.invoke("shop:start", options),
    stop: () => ipcRenderer.invoke("shop:stop"),
  },
  importer: {
    status: () => ipcRenderer.invoke("importer:status"),
    onStatus: (listener) => {
      const handler = (_event: unknown, status: ImporterStatus) => listener(status);
      ipcRenderer.on("importer:status", handler);
      return () => ipcRenderer.removeListener("importer:status", handler);
    },
    restart: () => ipcRenderer.invoke("importer:restart"),
    collect: () => ipcRenderer.invoke("importer:collect"),
    clear: () => ipcRenderer.invoke("importer:clear"),
  },
  files: {
    saveAs: () => ipcRenderer.invoke("files:saveAs"),
    saveCopy: () => ipcRenderer.invoke("files:saveCopy"),
    load: () => ipcRenderer.invoke("files:load"),
    appendGear: () => ipcRenderer.invoke("files:appendGear"),
    eraseAll: () => ipcRenderer.invoke("files:eraseAll"),
  },
  settings: {
    get: () => ipcRenderer.invoke("settings:get"),
    set: (changes) => ipcRenderer.invoke("settings:set", changes),
  },
  data: {
    load: () => ipcRenderer.invoke("data:load"),
    save: () => ipcRenderer.invoke("data:save"),
    refreshGameData: () => ipcRenderer.invoke("data:refresh"),
    libraryBuilds: (heroName) => ipcRenderer.invoke("data:library", heroName),
    rtaRanking: (savedOnly) => ipcRenderer.invoke("data:rtaRanking", savedOnly),
  },
  engine: {
    status: () => ipcRenderer.invoke("engine:status"),
    onStatus: (listener) => {
      const handler = (_event: unknown, status: EngineStatus) => listener(status);
      ipcRenderer.on("engine:status", handler);
      return () => ipcRenderer.removeListener("engine:status", handler);
    },
    restart: () => ipcRenderer.invoke("engine:restart"),
    call: (path, body) => ipcRenderer.invoke("engine:call", path, body),
  },
  theme: {
    set: (choice) => ipcRenderer.invoke("theme:set", choice),
  },
  appVersion: () => ipcRenderer.invoke("app:version"),
};

contextBridge.exposeInMainWorld("heirloom", api);
