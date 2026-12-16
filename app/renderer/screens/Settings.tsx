import { useEffect, useState } from "react";
import { DEFAULT_SETTINGS, type AppSettings, type EngineStatus, type ThemeChoice, type UpdateStatus } from "../../shared/api";
import { Toggle } from "../optimizer/controls";
import { Toast } from "../shared/Toast";
import { COLUMNS } from "../optimizer/ResultsTable";

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "Match system" },
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
];

const ENGINE_TEXT: Record<EngineStatus["state"], string> = {
  starting: "Starting",
  ready: "Ready",
  failed: "Not running",
  stopped: "Stopped",
};

function updateText(update: UpdateStatus): string {
  switch (update.state) {
    case "checking":
      return "Checking for a newer version…";
    case "current":
      return `You have the latest version. Checked at ${new Date(update.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`;
    case "downloading":
      return `Downloading version ${update.version}: ${update.percent}%`;
    case "ready":
      return "It installs when you close Heirloom, or now if you restart. Your heroes, gear and settings stay.";
    case "failed":
      return update.message;
    case "unavailable":
      return "This is a development run. Only the installed app updates itself.";
    default:
      return "New versions download on their own and install when you close Heirloom.";
  }
}

const SWITCHES: { key: "unlockOnUnequip" | "rageSet" | "penSet" | "fervorSet"; label: string; detail: string }[] = [
  { key: "unlockOnUnequip", label: "Unlock gear when it is unequipped", detail: "A locked piece taken off a hero becomes free for other heroes' searches." },
  { key: "rageSet", label: "Count the Rage set in damage ratings", detail: "Assumes the enemy is debuffed, so the set's bonus damage applies." },
  { key: "penSet", label: "Count the Penetration set in damage ratings", detail: "Rated against the enemy defense set below." },
  { key: "fervorSet", label: "Count the Fervor set in damage ratings", detail: "Assumes the set's bonus is active." },
];

const message = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error));

export function Settings({ theme, onTheme, engine }: { theme: ThemeChoice; onTheme: (choice: ThemeChoice) => void; engine: EngineStatus }) {
  const [version, setVersion] = useState("");
  const [restarting, setRestarting] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [heroCheck, setHeroCheck] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [update, setUpdate] = useState<UpdateStatus>({ state: "idle" });
  useEffect(() => {
    void window.heirloom.updates.status().then(setUpdate);
    return window.heirloom.updates.onStatus(setUpdate);
  }, []);

  useEffect(() => {
    void window.heirloom.appVersion().then(setVersion);
    void window.heirloom.settings.get().then(setSettings);
  }, []);

  async function change(changes: Partial<AppSettings>) {
    setProblem(null);
    // Shown at once; the saved copy, with any out-of-range number corrected, replaces it
    setSettings((current) => current && { ...current, ...changes });
    try {
      setSettings(await window.heirloom.settings.set(changes));
    } catch (error) {
      setProblem(message(error));
    }
  }

  async function restart() {
    setRestarting(true);
    try {
      await window.heirloom.engine.restart();
    } finally {
      setRestarting(false);
    }
  }

  async function checkHeroes() {
    setChecking(true);
    setHeroCheck(null);
    try {
      const before = Object.keys((await window.heirloom.data.load()).gameData.heroes).length;
      const game = await window.heirloom.data.refreshGameData();
      const now = Object.keys(game.heroes).length;
      setHeroCheck(!game.fresh ? "The hero data couldn't be downloaded. Check your connection and try again." : now > before ? `${now - before} new ${now - before === 1 ? "hero" : "heroes"} added. Restart Heirloom to see them everywhere.` : `Up to date: ${now} heroes.`);
    } catch (error) {
      setHeroCheck(message(error));
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="page settings-page">
      <h1>Settings</h1>

      {/* Two columns on a wide window, so nothing needs scrolling to */}
      <div className="settings-columns">
        <div>
          {settings && (
            <section className="setting-group" aria-labelledby="importing-heading">
              <h2 id="importing-heading">Importing</h2>
              <div className="setting-row">
                <span className="setting-text">
                  Save to file after reading from the game
                  <small>Each merge also writes heirloom-save.json to the Heirloom folder in Documents, replacing the one from last time.</small>
                </span>
                <Toggle label="Save to file after reading from the game" hideLabel checked={settings.importSaveFile} onChange={(value) => void change({ importSaveFile: value })} />
              </div>
            </section>
          )}
          {settings && (
            <section className="setting-group" aria-labelledby="search-heading">
              <h2 id="search-heading">Searches</h2>
              {SWITCHES.map(({ key, label, detail }) => (
                <div className="setting-row" key={key}>
                  <span className="setting-text">
                    {label}
                    <small>{detail}</small>
                  </span>
                  <Toggle label={label} hideLabel checked={settings[key]} onChange={(value) => void change({ [key]: value })} />
                </div>
              ))}
              <NumberRow
                label="Enemy defense for the Penetration set"
                detail="0 to 10,000."
                value={settings.penDefense}
                fallback={DEFAULT_SETTINGS.penDefense}
                onCommit={(value) => void change({ penDefense: value })}
              />
              <div className="setting-row">
                <span className="setting-text">
                  Builds a search keeps
                  <small>
                    Every build keeps all that pass your filters, in the order found, up to the limit below. Best keeps only the top builds by the rating you pick: the search still checks every combination, but uses far less memory and
                    can't cut off before the best ones turn up. Top % is different: it limits the gear that goes into a search. Craft missing piece always keeps every build.
                  </small>
                </span>
                <span className="setting-pair">
                  <select className="select" aria-label="Builds a search keeps" value={settings.keepBest} onChange={(event) => void change({ keepBest: Number(event.target.value) })}>
                    {[0, 1_000, 10_000, 100_000].map((option) => (
                      <option key={option} value={option}>
                        {option === 0 ? "Every build" : `Best ${option.toLocaleString()}`}
                      </option>
                    ))}
                  </select>
                  {settings.keepBest > 0 && (
                    <select className="select" aria-label="Rank the best builds by" value={settings.keepBy} onChange={(event) => void change({ keepBy: event.target.value })}>
                      {COLUMNS.filter((column) => !column.lowerIsBetter && column.key !== "eq").map((column) => (
                        <option key={column.key} value={column.key}>
                          by {column.name}
                        </option>
                      ))}
                    </select>
                  )}
                </span>
              </div>
              <NumberRow
                label="Limit when keeping every build"
                detail="10,000 to 5,000,000."
                value={settings.maxResults}
                fallback={DEFAULT_SETTINGS.maxResults}
                onCommit={(value) => void change({ maxResults: value })}
              />
              <Toast problem={problem} onDismiss={() => setProblem(null)} />
            </section>
          )}
        </div>
        <div>
          <section className="setting-group" aria-labelledby="appearance-heading">
            <h2 id="appearance-heading">Appearance</h2>
            <div className="setting-row">
              <span id="theme-label">Theme</span>
              <div className="segmented" role="radiogroup" aria-labelledby="theme-label">
                {THEMES.map(({ value, label }) => (
                  <label key={value}>
                    <input type="radio" name="theme" value={value} checked={theme === value} onChange={() => onTheme(value)} />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>
          </section>

          <section className="setting-group" aria-labelledby="data-heading">
            <h2 id="data-heading">Hero data</h2>
            <div className="setting-row">
              <span className="setting-text">
                Check for new heroes
                <small>{heroCheck ?? "Hero and artifact data is downloaded each time Heirloom starts."}</small>
              </span>
              <button type="button" className="button" disabled={checking || engine.state !== "ready"} onClick={() => void checkHeroes()}>
                {checking ? "Checking…" : "Check now"}
              </button>
            </div>
          </section>

          <section className="setting-group" aria-labelledby="engine-heading">
            <h2 id="engine-heading">Optimizer engine</h2>
            <div className="setting-row">
              <span>Status</span>
              <span className="engine-state" data-state={engine.state} role="status">
                <span className="engine-dot" aria-hidden="true" />
                {ENGINE_TEXT[engine.state]}
              </span>
            </div>
            {engine.message && <p className="problem">{engine.message}</p>}
            <div className="setting-row">
              <span>Restart the engine if searches stop responding. Unsaved search results are lost.</span>
              <button type="button" className="button" onClick={restart} disabled={restarting || engine.state === "starting"}>
                {restarting || engine.state === "starting" ? "Starting…" : "Restart engine"}
              </button>
            </div>
          </section>

          <section className="setting-group" aria-labelledby="update-heading">
            <h2 id="update-heading">Updates</h2>
            <div className="setting-row">
              <span className="setting-text">
                {update.state === "ready" ? `Version ${update.version} is ready` : `Heirloom ${version}`}
                <small role="status">{updateText(update)}</small>
              </span>
              {update.state === "ready" ? (
                <button type="button" className="button primary" onClick={() => void window.heirloom.updates.install()}>
                  Restart and update
                </button>
              ) : (
                <button type="button" className="button" disabled={update.state === "checking" || update.state === "downloading" || update.state === "unavailable"} onClick={() => void window.heirloom.updates.check()}>
                  {update.state === "checking" ? "Checking…" : "Check for updates"}
                </button>
              )}
            </div>
            {(update.state === "ready" || update.state === "downloading") && update.changes.length > 0 && (
              <div className="release-notes" aria-label={`What's new in version ${update.version}`}>
                {update.changes.map((release) => (
                  <div key={release.version}>
                    <h3>What's new in {release.version}</h3>
                    <ul>
                      {release.changes.map((change) => (
                        <li key={change}>{change}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

/** A number that saves when the field is left or Enter is pressed, not on every keystroke. */
function NumberRow({ label, detail, value, fallback, onCommit }: { label: string; detail: string; value: number; fallback: number; onCommit: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const parsed = Number.parseInt(text.replace(/[^0-9]/g, ""), 10);
    const next = Number.isNaN(parsed) ? fallback : parsed;
    if (next !== value) onCommit(next);
    else setText(String(value));
  };
  return (
    <div className="setting-row">
      <label className="setting-text" htmlFor={"setting-" + label}>
        {label}
        <small>{detail}</small>
      </label>
      <input
        id={"setting-" + label}
        className="text-field setting-number"
        inputMode="numeric"
        value={text}
        onChange={(event) => setText(event.target.value.replace(/[^0-9]/g, "").slice(0, 9))}
        onBlur={commit}
        onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
      />
    </div>
  );
}
