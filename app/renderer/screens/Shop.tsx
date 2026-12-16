import { Play, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DEFAULT_SETTINGS, SHOP_REFRESH_COST, type ShopLogLine, type ShopStatus } from "../../shared/api";
import { Toggle } from "../optimizer/controls";

const NAMES: Record<string, string> = { covenant_bookmark: "Covenant Bookmarks", mystic_medal: "Mystic Medals", friendship_points: "Friendship Bookmarks" };

function useShop() {
  const [status, setStatus] = useState<ShopStatus | null>(null);
  const [log, setLog] = useState<ShopLogLine[]>([]);
  useEffect(() => {
    let current = true;
    const read = () => void window.heirloom.shop.status().then((next) => current && setStatus(next));
    read();
    void window.heirloom.shop.log().then((lines) => current && setLog(lines));
    const offStatus = window.heirloom.shop.onStatus((next) => {
      // A new run starts with an empty log
      if (next.run === "starting") setLog([]);
      setStatus(next);
    });
    const offLog = window.heirloom.shop.onLog((line) => setLog((lines) => [...lines.slice(-499), line]));
    // Asking is what makes Heirloom look again for the game
    const timer = setInterval(read, 3000);
    return () => {
      current = false;
      offStatus();
      offLog();
      clearInterval(timer);
    };
  }, []);
  return { status, log };
}

const clock = (seconds: number) => {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
};

/** Buys bookmarks and medals from the Secret Shop and refreshes it, until a skystone budget is spent. */
export function Shop() {
  const { status, log } = useShop();
  const [budget, setBudget] = useState(String(DEFAULT_SETTINGS.shopBudget));
  const [friendship, setFriendship] = useState(DEFAULT_SETTINGS.shopFriendship);
  const [keepAlive, setKeepAlive] = useState(DEFAULT_SETTINGS.shopKeepAlive);
  useEffect(() => {
    void window.heirloom.settings.get().then((settings) => {
      setBudget(String(settings.shopBudget));
      setFriendship(settings.shopFriendship);
      setKeepAlive(settings.shopKeepAlive);
    });
  }, []);

  const run = status?.run ?? "idle";
  const busy = run !== "idle";
  const amount = Number(budget) || 0;
  const refreshes = Math.floor(amount / SHOP_REFRESH_COST);
  const stats = status?.stats;
  const bought = stats?.bought ?? {};
  const targets = ["covenant_bookmark", "mystic_medal", "friendship_points"];
  const gameState = status?.game === "found" ? "ready" : status?.game === "missing" ? "failed" : "starting";

  return (
    <div className="page settings-page shop-page">
      <h1>Secret Shop</h1>
      <div className="settings-columns">
        <div>
          <section className="setting-group" aria-labelledby="shop-run-heading">
            <h2 id="shop-run-heading">Refresher</h2>
            <p className="muted shop-intro">
              Buys Covenant Bookmarks and Mystic Medals whenever the Secret Shop has them, then refreshes the shop, until the budget is spent. The game can sit behind other windows; your mouse and keyboard stay free.
            </p>
            <div className="setting-row">
              <span className="setting-text">
                Epic Seven
                <small>Open the Secret Shop in the game before you start. Windowed, and not minimized.</small>
              </span>
              <span className="engine-state" data-state={gameState} role="status">
                <span className="engine-dot" aria-hidden="true" />
                {status?.game === "found" ? "Running" : status?.game === "missing" ? "Not running" : "Looking"}
              </span>
            </div>
            <div className="setting-row">
              <label className="setting-text" htmlFor="shop-budget">
                Skystone budget
                <small>
                  {refreshes > 0 ? `${refreshes.toLocaleString()} ${refreshes === 1 ? "refresh" : "refreshes"} at ${SHOP_REFRESH_COST} skystones each.` : `A refresh costs ${SHOP_REFRESH_COST} skystones.`}
                </small>
              </label>
              <input
                id="shop-budget"
                className="text-field setting-number"
                inputMode="numeric"
                value={budget}
                disabled={busy}
                onChange={(event) => setBudget(event.target.value.replace(/[^0-9]/g, "").slice(0, 7))}
              />
            </div>
            <div className="setting-row">
              <span className="setting-text">
                Buy Friendship Bookmarks
                <small>Covenant Bookmarks and Mystic Medals are always bought.</small>
              </span>
              <Toggle label="Buy Friendship Bookmarks" hideLabel checked={friendship} disabled={busy} onChange={setFriendship} />
            </div>
            <div className="setting-row">
              <span className="setting-text">
                Resume when you return to the shop
                <small>On: leaving the Secret Shop pauses the run. Off: leaving ends it.</small>
              </span>
              <Toggle label="Resume when you return to the shop" hideLabel checked={keepAlive} disabled={busy} onChange={setKeepAlive} />
            </div>
            <div className="shop-actions">
              {busy ? (
                <button type="button" className="button" disabled={run === "stopping"} onClick={() => void window.heirloom.shop.stop()}>
                  <Square size={13} aria-hidden="true" /> {run === "stopping" ? "Stopping" : "Stop"}
                </button>
              ) : (
                <button
                  type="button"
                  className="button primary"
                  disabled={status?.game !== "found" || refreshes < 1}
                  onClick={() => void window.heirloom.shop.start({ budget: amount, friendship, keepAlive })}
                >
                  <Play size={13} aria-hidden="true" /> Start
                </button>
              )}
              <span className="muted" role="status">
                {run === "starting"
                  ? "Waiting for Windows. Choose Yes on the administrator prompt."
                  : run === "running"
                    ? "Running."
                    : run === "stopping"
                      ? "Finishing the current step."
                      : status?.game !== "found"
                        ? "Start Epic Seven first."
                        : refreshes < 1
                          ? `Set a budget of at least ${SHOP_REFRESH_COST}.`
                          : "Windows will ask for administrator rights, because the game runs with them."}
              </span>
            </div>
            {status?.message && !busy && <p className="problem">{status.message}</p>}
            <p className="muted info-note">Automating the game may break Epic Seven's terms of service and could put your account at risk. Use it at your own discretion.</p>
          </section>
        </div>

        <div>
          <section className="setting-group" aria-labelledby="shop-stats-heading">
            <h2 id="shop-stats-heading">{busy ? "This run" : "Last run"}</h2>
            <dl className="shop-stats">
              <div>
                <dt>Refreshes</dt>
                <dd>{(stats?.refreshes ?? 0).toLocaleString()}</dd>
              </div>
              <div>
                <dt>Skystones spent</dt>
                <dd>
                  {(stats?.spent ?? 0).toLocaleString()}
                  <small>of {(stats?.budget ?? 0).toLocaleString()}</small>
                </dd>
              </div>
              <div>
                <dt>Elapsed</dt>
                <dd>{clock(stats?.elapsed ?? 0)}</dd>
              </div>
              {targets.map((target) => {
                const count = bought[target] ?? 0;
                return (
                  <div key={target}>
                    <dt>{NAMES[target]}</dt>
                    <dd>
                      {count.toLocaleString()}
                      {count > 0 && <small>{Math.round((stats?.spent ?? 0) / count).toLocaleString()} skystones each</small>}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </section>
          <section className="setting-group" aria-labelledby="shop-log-heading">
            <h2 id="shop-log-heading">Activity</h2>
            <ActivityLog lines={log} />
          </section>
        </div>
      </div>
    </div>
  );
}

const kind = (line: ShopLogLine) => (line.lvl === "ERROR" ? "bad" : line.lvl === "WARNING" ? "warn" : /\bBought\b/.test(line.m) ? "good" : /^Refresh #/.test(line.m) ? "step" : undefined);

function ActivityLog({ lines }: { lines: ShopLogLine[] }) {
  const box = useRef<HTMLOListElement>(null);
  // Follows new lines unless the player has scrolled up to read
  const following = useRef(true);
  useEffect(() => {
    if (following.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);
  return (
    <ol
      className="shop-log"
      ref={box}
      tabIndex={0}
      aria-label="Activity"
      onScroll={(event) => {
        const list = event.currentTarget;
        following.current = list.scrollHeight - list.scrollTop - list.clientHeight < 24;
      }}
    >
      {lines.length === 0 && <li className="empty">Nothing yet. What the refresher does shows up here.</li>}
      {lines.map((line, index) => (
        <li key={index} data-kind={kind(line)}>
          <time>{line.t}</time>
          <span>{line.m}</span>
        </li>
      ))}
    </ol>
  );
}
