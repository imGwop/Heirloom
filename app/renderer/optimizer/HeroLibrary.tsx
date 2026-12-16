import { useEffect, useMemo, useState } from "react";
import type { GameData } from "../../shared/api";
import type { StatKey } from "./filters";
import { SetIcon } from "./icons";
import { artifactName, mostCommon, parseBuilds, percentileOf, statImportance, topShare, type LibraryBuild, type StatImportance } from "./library";
import { setLabel } from "./sets";

const SCOPES = [100, 50, 25, 10, 5, 1];
const PERCENTILES = [50, 25, 10, 5];
const MAX_SET_COMBOS = 6;
const MAX_ARTIFACTS = 3;

interface Choice {
  /** Only the top share of builds by gear score. */
  scope: number;
  percentile: number;
  sets: string | null;
  artifact: string | null;
}
const DEFAULT_CHOICE: Choice = { scope: 25, percentile: 25, sets: null, artifact: null };
const storageKey = (hero: string) => "heirloom.library." + hero;

export interface Library {
  state: "idle" | "loading" | "ready" | "empty" | "failed";
  stale: boolean;
  all: LibraryBuild[];
  /** The builds the choices below narrow it to. */
  builds: LibraryBuild[];
  scoped: LibraryBuild[];
  importance: StatImportance[] | null;
  choice: Choice;
  setChoice: (choice: Choice) => void;
  /** Each stat at the chosen percentile, for the Stats group's library column. */
  value: (stat: StatKey) => number | null;
}

/** Loads the Hero Library's builds for a hero and keeps the player's choices for that hero. */
export function useHeroLibrary(heroName: string | null, game: GameData | null): Library {
  const [loaded, setLoaded] = useState<{ hero: string; state: Library["state"]; stale: boolean; all: LibraryBuild[] }>({ hero: "", state: "idle", stale: false, all: [] });
  const [choice, setChoiceState] = useState<Choice>(DEFAULT_CHOICE);

  useEffect(() => {
    if (!heroName || !game) return;
    let current = true;
    let saved: Partial<Choice> = {};
    try {
      saved = JSON.parse(localStorage.getItem(storageKey(heroName)) ?? "{}");
    } catch {
      // A damaged entry just means the defaults
    }
    setChoiceState({ ...DEFAULT_CHOICE, ...saved });
    setLoaded({ hero: heroName, state: "loading", stale: false, all: [] });
    window.heirloom.data
      .libraryBuilds(heroName)
      .then((reply) => {
        if (!current) return;
        const all = parseBuilds(reply.rows, game, heroName);
        setLoaded({ hero: heroName, state: all.length ? "ready" : "empty", stale: reply.stale, all });
      })
      .catch(() => current && setLoaded({ hero: heroName, state: "failed", stale: false, all: [] }));
    return () => {
      current = false;
    };
  }, [heroName, game]);

  return useMemo(() => {
    const all = loaded.hero === heroName ? loaded.all : [];
    const scoped = all.length ? topShare(all, choice.scope) : [];
    const builds = scoped.filter((build) => (choice.sets === null || build.setsKey === choice.sets) && (choice.artifact === null || build.artifactCode === choice.artifact));
    return {
      state: loaded.hero === heroName ? loaded.state : "idle",
      stale: loaded.stale,
      all,
      scoped,
      builds,
      importance: builds.length ? statImportance(builds) : null,
      choice,
      setChoice: (next) => {
        setChoiceState(next);
        if (heroName) localStorage.setItem(storageKey(heroName), JSON.stringify(next));
      },
      value: (stat) => (builds.length ? percentileOf(builds, stat, choice.percentile) : null),
    };
  }, [loaded, choice, heroName]);
}

const share = (value: number) => Math.round(value * 100) + "%";

export function HeroLibraryPanel({ library, game, onApply, busy }: { library: Library; game: GameData; onApply: () => void; busy: boolean }) {
  const { choice, setChoice } = library;
  // Each list is counted with the other choice applied, so the two narrow each other
  const setCombos = mostCommon(library.scoped.filter((build) => choice.artifact === null || build.artifactCode === choice.artifact), (build) => build.setsKey, MAX_SET_COMBOS, choice.sets);
  const artifacts = mostCommon(library.scoped.filter((build) => choice.sets === null || build.setsKey === choice.sets), (build) => build.artifactCode, MAX_ARTIFACTS, choice.artifact);
  const note = { idle: "", loading: "Loading…", empty: "No builds for this hero yet", failed: "Couldn't reach the Hero Library", ready: "" }[library.state];

  return (
    <section className="filter-group library" aria-labelledby="group-library">
      <h2 id="group-library" title="Builds other players have saved for this hero. Use them to see which sets, artifacts and stats are common, and to fill in the filters.">
        Hero library
        <span className="hint">{library.state === "ready" ? `${library.builds.length.toLocaleString()} builds${library.stale ? " · saved copy" : ""}` : ""}</span>
      </h2>
      <select className="select" aria-label="Which builds to use" title="Which of the players' builds to look at" value={choice.scope} onChange={(event) => setChoice({ ...choice, scope: Number(event.target.value) })}>
        {SCOPES.map((scope) => (
          <option key={scope} value={scope}>
            {scope === 100 ? "All builds" : `Top ${scope}% by GS`}
          </option>
        ))}
      </select>
      {library.state !== "ready" ? (
        <p className="library-note" role="status">
          {note}
        </p>
      ) : (
        <>
          <div className="sub-label" title="The set combinations these builds use most. Click one to ask for it when you apply.">Set combos</div>
          <div className="library-chips">
            {setCombos.map(({ key, share: part }) => {
              const sets = key.split(",").filter(Boolean);
              const name = sets.map(setLabel).join(" + ") || "Broken sets";
              return (
                <button key={key} type="button" className="library-chip" title={`${share(part)} ${name}`} aria-label={`${name}, ${share(part)} of builds`} aria-pressed={choice.sets === key} onClick={() => setChoice({ ...choice, sets: choice.sets === key ? null : key })}>
                  {sets.length ? sets.map((set, index) => <SetIcon key={index} set={set} size={19} />) : <span>Broken</span>}
                  <span className="library-share">{share(part)}</span>
                </button>
              );
            })}
          </div>
          <div className="sub-label" title="The artifacts these builds use most. Click one to look only at builds with it.">Artifacts</div>
          <div className="library-chips three">
            {artifacts.map(({ key, share: part }) => {
              const name = artifactName(game, key) ?? "Unknown artifact";
              return (
                <button key={key} type="button" className="library-chip" title={`${share(part)} ${name}`} aria-label={`${name}, ${share(part)} of builds`} aria-pressed={choice.artifact === key} onClick={() => setChoice({ ...choice, artifact: choice.artifact === key ? null : key })}>
                  <img className="game-icon" src={`gw-image://artifact/${key}_ico.png`} width={19} height={19} alt="" draggable={false} onError={(event) => (event.currentTarget.style.visibility = "hidden")} />
                  <span className="library-share">{share(part)}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
      <div className="library-apply">
        <select className="select" aria-label="How demanding the applied minimums are" title="The library column in Stats shows each stat at this point among the builds" value={choice.percentile} onChange={(event) => setChoice({ ...choice, percentile: Number(event.target.value) })}>
          {PERCENTILES.map((percentile) => (
            <option key={percentile} value={percentile}>
              {percentile === 50 ? "Median" : `${percentile}th pct`}
            </option>
          ))}
        </select>
        <button type="button" className="button apply" disabled={busy || library.builds.length === 0 || !library.importance} onClick={onApply} title="Sets minimums for the key stats, the substat priorities, Top % and the picked sets">
          Apply to filters
        </button>
      </div>
    </section>
  );
}
