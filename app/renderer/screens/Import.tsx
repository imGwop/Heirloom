import { Download, FileDown, FileUp, FilePlus2, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { EngineStatus, FileResult, ImporterStatus } from "../../shared/api";
import { importChanges, type ImportChanges } from "../importer/changes";
import { ChangesSummary } from "../importer/ChangesSummary";
import { convertScan, type Scan } from "../importer/convert";
import { mergeGear, mergeHeroes, type HeroFilter, type MergeResult } from "../importer/merge";
import { engine } from "../optimizer/engine";
import type { Hero } from "../optimizer/types";
import { ConfirmButton } from "../shared/ConfirmButton";
import { Toast } from "../shared/Toast";

const ENHANCE_LIMIT = "heirloom.import.enhanceLimit";
const HERO_FILTER = "heirloom.import.heroFilter";
const LAST_CHANGES = "heirloom.import.changes";
const HERO_FILTERS: { value: HeroFilter; label: string }[] = [
  { value: "existing", label: "Only heroes I already have here" },
  { value: "sixstar", label: "Every 6★ hero" },
  { value: "fivestar", label: "Every 5★ and 6★ hero" },
];
const message = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error));
const size = (bytes: number) => (bytes >= 1_048_576 ? (bytes / 1_048_576).toFixed(1) + " MB" : Math.max(1, Math.round(bytes / 1024)) + " KB");
const count = (amount: number, one: string, many = one + "s") => `${amount.toLocaleString()} ${amount === 1 ? one : many}`;
const list = (names: string[]) => (names.length > 8 ? names.slice(0, 8).join(", ") + ` and ${names.length - 8} more` : names.join(", "));

function useImporterStatus(): ImporterStatus {
  const [status, setStatus] = useState<ImporterStatus>({ state: "starting", streams: 0, bytes: 0 });
  useEffect(() => {
    void window.heirloom.importer.status().then(setStatus);
    return window.heirloom.importer.onStatus(setStatus);
  }, []);
  // Waiting on Npcap: look again each time the player comes back to this window, which is right after installing it
  const waitingOnNpcap = status.state === "unavailable" && status.reason === "npcap";
  useEffect(() => {
    if (!waitingOnNpcap) return;
    const recheck = () => void window.heirloom.importer.restart();
    window.addEventListener("focus", recheck);
    return () => window.removeEventListener("focus", recheck);
  }, [waitingOnNpcap]);
  return status;
}

export function Import({ engineStatus }: { engineStatus: EngineStatus }) {
  const importer = useImporterStatus();
  const [enhanceLimit, setEnhanceLimit] = useState(() => Number(localStorage.getItem(ENHANCE_LIMIT) ?? 15));
  const [heroFilter, setHeroFilter] = useState<HeroFilter>(() => (localStorage.getItem(HERO_FILTER) as HeroFilter) || "sixstar");
  const [busy, setBusy] = useState<string | null>(null);
  const [scan, setScan] = useState<Scan | null>(null);
  const [result, setResult] = useState<(Partial<MergeResult> & { items: number; savedTo?: string; saveProblem?: string }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // What the last import changed, kept between sessions
  const [changes, setChanges] = useState<ImportChanges | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(LAST_CHANGES) ?? "null");
    } catch {
      return null;
    }
  });
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);

  const ready = engineStatus.state === "ready";

  async function read() {
    setBusy("Reading the game data. This can take half a minute…");
    setProblem(null);
    setResult(null);
    setScan(null);
    try {
      const { gameData } = await window.heirloom.data.load();
      const reply = await window.heirloom.importer.collect();
      if (reply === null) {
        setProblem("No game data has been captured yet. Start the game, or restart it if it was already open, wait for the lobby, then read again.");
        return;
      }
      const found = convertScan(reply, gameData, enhanceLimit);
      if (found.items.length + found.skipped === 0) {
        setProblem("Game traffic was captured, but there was no gear in it. Restart the game so it loads your gear again, then read once you reach the lobby. A VPN can also hide the game's traffic.");
        return;
      }
      setScan(found);
    } catch (error) {
      setProblem(message(error));
    } finally {
      setBusy(null);
    }
  }

  async function merge(withHeroes: boolean) {
    if (!scan) return;
    setBusy(withHeroes ? "Merging gear and heroes…" : "Merging gear…");
    setProblem(null);
    try {
      const { gameData } = await window.heirloom.data.load();
      const before = { items: await engine.items(), heroes: await engine.heroes(true) };
      const items = await mergeGear(scan, enhanceLimit);
      const heroes = withHeroes ? await mergeHeroes(scan, heroFilter, gameData) : {};
      await window.heirloom.data.save();
      // Working out what changed is an extra: a problem with it must not make a finished merge look failed
      try {
        const found = importChanges(before, { items: await engine.items(), heroes: await engine.heroes(true) }, Date.now());
        setChanges(found);
        localStorage.setItem(LAST_CHANGES, JSON.stringify(found));
      } catch {
        setChanges(null);
      }
      await window.heirloom.importer.clear();
      // The merge itself is done and saved; a save file that can't be written is only reported
      const copy: { savedTo?: string; saveProblem?: string } = {};
      if ((await window.heirloom.settings.get()).importSaveFile) {
        try {
          copy.savedTo = (await window.heirloom.files.saveCopy()).file;
        } catch (error) {
          copy.saveProblem = message(error);
        }
      }
      setResult({ items, ...heroes, ...copy });
      setScan(null);
    } catch (error) {
      setProblem(message(error));
    } finally {
      setBusy(null);
    }
  }

  async function removeCopies(copies: Hero[]) {
    setBusy("Removing extra copies…");
    try {
      for (const hero of copies) await engine.removeHero(hero.id);
      await window.heirloom.data.save();
      setResult((current) => current && { ...current, extraCopies: [] });
    } catch (error) {
      setProblem(message(error));
    } finally {
      setBusy(null);
    }
  }

  async function fileAction(action: () => Promise<FileResult | void>, done: (result: FileResult) => string) {
    setFileNote(null);
    setFileProblem(null);
    try {
      const outcome = await action();
      if (outcome && outcome.cancelled) return;
      setFileNote(done(outcome ?? { cancelled: false }));
    } catch (error) {
      setFileProblem(message(error));
    }
  }

  return (
    <div className="page import-page">
      <h1>Import</h1>

      <section className="setting-group" aria-labelledby="game-heading">
        <h2 id="game-heading">From the game</h2>
        <ImporterState status={importer} />

        {importer.state === "listening" && (
          <>
            <ol className="steps">
              <li>Leave Heirloom open. It listens from the moment it starts.</li>
              <li>Start Epic Seven and wait for the lobby. If the game was already running before Heirloom, restart it.</li>
              <li>Read from game, check what was found, then merge it.</li>
            </ol>
            <div className="setting-row">
              <label htmlFor="enhance-limit">Leave out gear enhanced below</label>
              <select id="enhance-limit" className="select" value={enhanceLimit} onChange={(event) => (setEnhanceLimit(Number(event.target.value)), localStorage.setItem(ENHANCE_LIMIT, event.target.value), setScan(null))}>
                {[0, 3, 6, 9, 12, 15].map((level) => (
                  <option key={level} value={level}>
                    {level === 0 ? "Bring in everything" : "+" + level}
                  </option>
                ))}
              </select>
            </div>
            <div className="setting-row">
              <label htmlFor="hero-filter">Heroes to bring in</label>
              <select id="hero-filter" className="select" value={heroFilter} onChange={(event) => (setHeroFilter(event.target.value as HeroFilter), localStorage.setItem(HERO_FILTER, event.target.value))}>
                {HERO_FILTERS.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="setting-row">
              <span>Reading sends the captured game data to Fribbels' online service to be decoded. Nothing is sent until you read.</span>
              <button type="button" className="button primary" disabled={!!busy || !ready} onClick={() => void read()}>
                <Download size={14} aria-hidden="true" /> Read from game
              </button>
            </div>
          </>
        )}

        {busy && (
          <p className="import-note" role="status">
            {busy}
          </p>
        )}

        {scan && !busy && (
          <div className="import-found">
            <p>
              <strong>
                Found {count(scan.items.length, "piece")} of gear and {count(scan.heroes.length, "hero", "heroes")}.
              </strong>
              {scan.skipped > 0 && ` ${count(scan.skipped, "piece")} below +${enhanceLimit} left out.`}
              {scan.unreadable > 0 && ` ${count(scan.unreadable, "piece")} couldn't be read fully and will come in at level 0: fix them on the Gear screen with the Level filter set to Unknown.`}
            </p>
            <p className="muted">Merging keeps your locks and saved builds, adds new gear, and removes gear that is no longer in the game. Merging heroes also re-equips everyone as they are in the game.</p>
            <div className="import-actions">
              <button type="button" className="button primary" onClick={() => void merge(true)}>
                Merge gear and heroes
              </button>
              <button type="button" className="button" onClick={() => void merge(false)}>
                Merge gear only
              </button>
              <button type="button" className="ghost-button" onClick={() => setScan(null)}>
                Discard
              </button>
            </div>
          </div>
        )}

        {result && !busy && (
          <div className="import-found" role="status">
            <p>
              <strong>Merged {count(result.items, "piece")} of gear.</strong>
              {result.savedTo && <> Saved a copy to {result.savedTo}.</>}
              {result.saveProblem && <> The save file couldn't be written: {result.saveProblem}</>}
            </p>
            {result.added && result.added.length > 0 && (
              <p>
                Added {count(result.added.length, "hero", "heroes")}: {list(result.added)}.
              </p>
            )}
            {result.updated && result.updated.length > 0 && (
              <p>
                Updated stars, artifact, imprint, exclusive equipment or skill enhancements for {count(result.updated.length, "hero", "heroes")}: {list(result.updated)}.
              </p>
            )}
            {result.unknownImprints && result.unknownImprints.length > 0 && <p className="muted">Imprint left as it was, because the grade isn't in the hero data: {list(result.unknownImprints)}.</p>}
            {result.extraCopies && result.extraCopies.length > 0 && (
              <div className="import-actions">
                <span>
                  You have more copies of these heroes here than in the game, with no gear or saved builds: {list(result.extraCopies.map((hero) => `${hero.name} (${hero.stars ?? 6}★)`))}.
                </span>
                <ConfirmButton confirm={`Remove ${count(result.extraCopies.length, "copy", "copies")}?`} onConfirm={() => void removeCopies(result.extraCopies!)}>
                  Remove the extra copies
                </ConfirmButton>
              </div>
            )}
          </div>
        )}
        {changes && !busy && !scan && <ChangesSummary changes={changes} />}
      </section>

      <section className="setting-group" aria-labelledby="files-heading">
        <h2 id="files-heading">Save files</h2>
        <p className="muted">Heirloom saves your heroes and gear on its own after every change. These are for backups and for moving between computers. Fribbels optimizer saves load too.</p>
        <div className="setting-row">
          <span>Save a copy of all heroes, gear and saved builds.</span>
          <button type="button" className="button" disabled={!ready} onClick={() => void fileAction(window.heirloom.files.saveAs, (done) => `Saved ${count(done.heroes ?? 0, "hero", "heroes")} and ${count(done.items ?? 0, "piece")} to ${done.file}`)}>
            <FileDown size={14} aria-hidden="true" /> Save to file
          </button>
        </div>
        <div className="setting-row">
          <span>Load a save file. It replaces every hero and piece of gear here.</span>
          <button
            type="button"
            className="button"
            disabled={!ready}
            onClick={() =>
              void fileAction(
                window.heirloom.files.load,
                (done) => `Loaded ${count(done.heroes ?? 0, "hero", "heroes")} and ${count(done.items ?? 0, "piece")}` + (done.skippedHeroes?.length ? `. Not loaded, because the hero data doesn't know them: ${list(done.skippedHeroes)}` : ""),
              )
            }
          >
            <FileUp size={14} aria-hidden="true" /> Load file
          </button>
        </div>
        <div className="setting-row">
          <span>Add the gear from a save file to what is already here. The pieces come in unequipped.</span>
          <button type="button" className="button" disabled={!ready} onClick={() => void fileAction(window.heirloom.files.appendGear, (done) => `Added ${count(done.items ?? 0, "piece")}`)}>
            <FilePlus2 size={14} aria-hidden="true" /> Add gear from file
          </button>
        </div>
        <div className="setting-row">
          <span>Remove every hero, piece of gear and saved build. This can't be undone, so save a copy first.</span>
          <ConfirmButton disabled={!ready} confirm="Erase everything?" onConfirm={() => void fileAction(window.heirloom.files.eraseAll, () => "Everything was erased")}>
            <Trash2 size={14} aria-hidden="true" /> Erase everything
          </ConfirmButton>
        </div>
        <Toast
          problem={problem || fileProblem}
          notice={fileNote}
          onDismiss={() => {
            setProblem(null);
            setFileProblem(null);
            setFileNote(null);
          }}
        />
      </section>
    </div>
  );
}

function ImporterState({ status }: { status: ImporterStatus }) {
  const retry = (
    <button type="button" className="button" onClick={() => void window.heirloom.importer.restart()}>
      <RefreshCw size={14} aria-hidden="true" /> {status.state === "off" ? "Start listening" : "Try again"}
    </button>
  );
  if (status.state === "listening") {
    return (
      <div className="setting-row">
        <span className="engine-state" data-state="ready" role="status">
          <span className="engine-dot" aria-hidden="true" />
          Listening since {new Date(status.since ?? Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </span>
        <span className="muted">{status.bytes > 0 ? `${size(status.bytes)} of game traffic captured` : "No game traffic yet"}</span>
      </div>
    );
  }
  if (status.state === "starting") {
    return (
      <div className="setting-row">
        <span className="engine-state" data-state="starting" role="status">
          <span className="engine-dot" aria-hidden="true" />
          Starting to listen…
        </span>
      </div>
    );
  }
  if (status.state === "unavailable" && status.reason === "npcap") {
    return (
      <div className="npcap-guide" role="status">
        <span className="engine-state" data-state="failed">
          <span className="engine-dot" aria-hidden="true" />
          One more thing to install before Heirloom can read from the game
        </span>
        <p className="muted">Npcap is a free driver that lets Heirloom see the game's network traffic. It has its own licence, so it can't come inside Heirloom's installer.</p>
        <ol>
          <li>
            <a className="button primary" href="https://npcap.com/#download" target="_blank" rel="noreferrer">
              <Download size={14} aria-hidden="true" /> Get Npcap
            </a>
            <span>Opens npcap.com. Download the "Npcap installer".</span>
          </li>
          <li>Run it and keep the options as they are.</li>
          <li>Come back to this window. Heirloom checks again by itself.</li>
        </ol>
        {retry}
      </div>
    );
  }
  const text =
    status.state === "off"
      ? "The importer is off."
      : status.reason === "python"
        ? "The importer needs Python 3, which isn't installed. Install it, ticking “Add python.exe to PATH” in the installer, then try again."
        : status.reason === "npcap"
          ? "The importer needs Npcap to see the game's traffic, and it isn't installed. Install it with the default options, then try again."
          : `The importer couldn't start. ${status.message ?? ""}`;
  const link = status.reason === "python" ? { href: "https://www.python.org/downloads/", label: "Get Python" } : status.reason === "npcap" ? { href: "https://npcap.com/#download", label: "Get Npcap" } : null;
  return (
    <div className="setting-row">
      <span className="engine-state" data-state="failed" role="status">
        <span className="engine-dot" aria-hidden="true" />
        <span>
          {text}{" "}
          {link && (
            <a href={link.href} target="_blank" rel="noreferrer">
              {link.label}
            </a>
          )}
        </span>
      </span>
      {retry}
    </div>
  );
}
