import { Columns3, Gem, History, Play, RotateCcw, SlidersHorizontal, Square } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { EngineStatus, LoadResult } from "../../shared/api";
import { Toast } from "../shared/Toast";
import { seedRoster } from "../shared/useRoster";
import { bonusRequest, skillOptionsRequest, type BonusForm } from "../heroes/bonus";
import { BonusDialog } from "../heroes/BonusDialog";
import { BuildPanel, buildKey } from "../optimizer/BuildPanel";
import { CompareDialog, MAX_PINS, savedPin, type Pin } from "../optimizer/CompareDialog";
import { engine, type HeroDetail } from "../optimizer/engine";
import { recordEquip, setLastEquip, undoSteps, useLastEquip } from "../heroes/equipUndo";
import { buildRequest, craftPermutations, defaultFilters, filterItems, filtersFromSaved, permutations, toParams, type Filters } from "../optimizer/filters";
import { FilterStrip } from "../optimizer/FilterStrip";
import { useHeroLibrary } from "../optimizer/HeroLibrary";
import { HeroPicker } from "../optimizer/HeroPicker";
import { modBuildName, modSettings, type ModSettings } from "../optimizer/mods";
import { ModsDialog } from "../optimizer/ModsDialog";
import { applyLibrary, MAX_APPLY_PERMUTATIONS, roundFilterValue, TOP_PERCENT_BY_PERCENTILE } from "../optimizer/library";
import type { StatTargets } from "../heroes/targets";
import { TargetsDialog, type LibraryTargets } from "../heroes/TargetsDialog";
import { fitZoom, MIN_ZOOM } from "../shared/fit";
import { PAGE_SIZE, ResultsTable, type ColumnView, type Sort } from "../optimizer/ResultsTable";
import { isCraftedId, SLOTS, type Hero, type Item, type ResultRow } from "../optimizer/types";

type Search =
  | { phase: "idle" }
  | { phase: "running"; total: number; searched: number; results: number }
  | { phase: "done"; total: number; searched: number; results: number; stopped: boolean };

const VIEWS: { value: ColumnView; label: string }[] = [
  { value: "all", label: "All" },
  { value: "stats", label: "Stats" },
  { value: "ratings", label: "Ratings" },
  { value: "damage", label: "Damage" },
];
// The engine stops keeping builds at this many unless Settings says otherwise
// Until the saved setting is read
const DEFAULT_RESULT_CAP = 5_000_000;
const SELECTED_HERO = "heirloom.optimizer.hero";

const count = (value: number) => value.toLocaleString();
const message = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error));

export function Optimizer({ engineStatus, active, requestedHero, onOpenImport }: { engineStatus: EngineStatus; active: boolean; requestedHero?: { id: string; at: number } | null; onOpenImport: () => void }) {
  const [load, setLoad] = useState<{ state: "loading" } | { state: "ready"; result: LoadResult } | { state: "failed"; message: string }>({ state: "loading" });
  /** Set when the engine died under a search, so the reload after its restart can say what happened. */
  const interrupted = useRef(false);
  /** The execution of the search that is running and still wanted. */
  const wanted = useRef<string | null>(null);
  const [heroes, setHeroes] = useState<Hero[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [heroId, setHeroId] = useState<string | null>(null);
  const [detail, setDetail] = useState<HeroDetail | null>(null);
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  // How many builds a search keeps, and judged by what: chosen in Settings
  const [keep, setKeep] = useState({ best: 0, by: "cp" });
  const [search, setSearch] = useState<Search>({ phase: "idle" });
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [rowTotal, setRowTotal] = useState(0);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<Sort | null>(null);
  const [view, setView] = useState<ColumnView>("all");
  const [selected, setSelected] = useState<ResultRow | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [modsOpen, setModsOpen] = useState(false);
  const [bonusOpen, setBonusOpen] = useState(false);
  const [targetsOpen, setTargetsOpen] = useState(false);
  // Builds kept aside to compare. They outlive the search they came from, but not the hero.
  const [pins, setPins] = useState<Pin[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  /** The search the selected build came from, when it was picked from the comparison rather than the table. */
  const selectedFrom = useRef<string | null>(null);
  useEffect(() => {
    setPins([]);
    setCompareOpen(false);
  }, [heroId]);

  // What the current results belong to. Refs, because a search outlives the render that started it.
  const execution = useRef<{ id: string; request: Record<string, any> } | null>(null);
  const currentHero = useRef<string | null>(null);
  const stopRequested = useRef(false);
  currentHero.current = heroId;

  const game = load.state === "ready" ? load.result.gameData : null;
  const reforged = filters.useReforgedStats;

  const clearResults = useCallback(() => {
    // A search still running is for what was on screen before (another hero was picked): nobody wants its builds
    if (wanted.current) void engine.cancel(wanted.current).catch(() => {});
    wanted.current = null;
    if (execution.current) void engine.discard(execution.current.id).catch(() => {});
    execution.current = null;
    setSearch({ phase: "idle" });
    setRows([]);
    setRowTotal(0);
    setPage(0);
    setSelected(null);
  }, []);

  const selectHero = useCallback(
    async (id: string, useSaved = true) => {
      setHeroId(id);
      localStorage.setItem(SELECTED_HERO, id);
      setProblem(null);
      setNotice(null);
      clearResults();
      // Read with reforged stats first only to get the saved filters; the effect below then reads what they ask for
      const response = await engine.hero(id, true);
      if (currentHero.current !== id) return;
      // The two switches that aren't saved with a hero stay as they are
      if (useSaved) setFilters((previous) => ({ ...filtersFromSaved(response.hero?.optimizationRequest), epicOnly: previous.epicOnly, craftPiece: previous.craftPiece }));
    },
    [clearResults],
  );

  // The most builds a search keeps is a setting, and can change while another screen is open
  const [resultCap, setResultCap] = useState(DEFAULT_RESULT_CAP);
  useEffect(() => {
    if (active) void window.heirloom.settings.get().then((settings) => {
        setResultCap(settings.maxResults);
        setKeep({ best: settings.keepBest, by: settings.keepBy });
      });
  }, [active]);

  // "Optimize" on the Heroes screen opens that hero here
  useEffect(() => {
    if (requestedHero && load.state === "ready" && requestedHero.id !== currentHero.current) void selectHero(requestedHero.id);
  }, [requestedHero, load.state, selectHero]);

  // Game data and the save, once the engine is up (and again after it restarts, when it has forgotten everything)
  useEffect(() => {
    if (engineStatus.state !== "ready") return;
    let current = true;
    setLoad({ state: "loading" });
    (async () => {
      try {
        const result = await window.heirloom.data.load();
        const [allHeroes, allItems] = await Promise.all([engine.heroes(true), engine.items()]);
        if (!current) return;
        seedRoster(result, allHeroes, allItems);
        setHeroes(allHeroes);
        setItems(allItems);
        setLoad({ state: "ready", result });
        // A restarted engine has forgotten its searches, so no pinned build is in a list any more
        setPins((list) => list.map((pin) => ({ ...pin, execution: null })));
        selectedFrom.current = null;
        const remembered = localStorage.getItem(SELECTED_HERO);
        const first = allHeroes.find((hero) => hero.id === remembered) ?? allHeroes[0];
        if (first) await selectHero(first.id);
        // Said after the hero is back on screen, which clears older messages
        if (current && interrupted.current) setProblem("The optimizer engine stopped during the search and was restarted. That search's results are lost: press Start to search again.");
        interrupted.current = false;
      } catch (error) {
        if (current) setLoad({ state: "failed", message: message(error) });
      }
    })();
    return () => {
      current = false;
    };
  }, [engineStatus.state, selectHero]);

  // Back from another screen: heroes and gear may have changed there
  const wasActive = useRef(active);
  useEffect(() => {
    const returning = active && !wasActive.current;
    wasActive.current = active;
    if (!returning || load.state !== "ready") return;
    void Promise.all([engine.heroes(true), engine.items()]).then(([allHeroes, allItems]) => {
      setHeroes(allHeroes);
      setItems(allItems);
      if (!allHeroes.some((entry) => entry.id === currentHero.current)) {
        if (allHeroes[0]) void selectHero(allHeroes[0].id);
        else setHeroId(null);
      }
    });
  }, [active, load.state, selectHero]);

  // The hero's stats as geared now, with or without predicted reforges
  useEffect(() => {
    if (!heroId || load.state !== "ready") return;
    let current = true;
    void engine.hero(heroId, reforged).then((response) => current && setDetail(response.hero ? response : null));
    return () => {
      current = false;
    };
  }, [heroId, reforged, load.state, items]);

  const pool = useMemo(() => {
    if (!detail || detail.hero.id !== heroId) return null;
    return filterItems(items, filters, detail.hero, detail.baseStats);
  }, [items, filters, detail, heroId]);
  const sizeOf = (list: Item[], hero: Hero) => (filters.craftPiece ? craftPermutations(list, hero, filters.keepCurrent) : permutations(list));
  const poolSize = pool && detail ? sizeOf(pool, detail.hero) : 0;
  const heroName = heroes.find((entry) => entry.id === heroId)?.name ?? null;
  const library = useHeroLibrary(heroName, game);

  // The library's numbers as the targets editor offers them: the same builds and point as the panel shows
  const libraryTargets = useMemo<LibraryTargets | null>(() => {
    if (library.builds.length === 0) return null;
    const { scope, percentile, sets, artifact } = library.choice;
    // The set combo and artifact picked in the panel narrow the builds, so the line says so
    const picked = sets !== null || artifact !== null ? " matching your picks" : "";
    return {
      from: `${scope === 100 ? "all builds" : `top ${scope}% by GS`}, ${percentile === 50 ? "median" : `${percentile}th pct`}, ${library.builds.length.toLocaleString()} builds${picked}`,
      value: (key) => {
        const value = library.value(key);
        return value === null ? null : roundFilterValue(value, key);
      },
      keyStats: (library.importance ?? []).filter((entry) => entry.key).map((entry) => entry.stat),
    };
  }, [library]);

  /** Sets the filters from the Hero Library builds picked in its panel, and saves them for this hero. */
  async function applyLibraryToFilters() {
    if (!detail || !game) return;
    const applied = applyLibrary(filters, library.builds, library.choice.percentile, library.choice.sets);
    if (!applied) {
      setProblem(`The game data has no base stats for ${detail.hero.name}, so the library can't tell which stats matter.`);
      return;
    }
    // Top % starts at the most this percentile allows and comes down until the search is a reasonable size
    const most = TOP_PERCENT_BY_PERCENTILE[library.choice.percentile] ?? 40;
    let top = most;
    while (top > 1 && permutations(filterItems(items, { ...applied, topPercent: top }, detail.hero, detail.baseStats)) > MAX_APPLY_PERMUTATIONS) top--;
    const next = { ...applied, topPercent: top };
    setFilters(next);
    setProblem(null);
    const keyStats = (library.importance ?? []).filter((entry) => entry.key).sort((a, b) => b.value - a.value).map((entry) => entry.stat);
    setNotice(`Applied from ${library.builds.length.toLocaleString()} builds. Key stats: ${keyStats.join(", ")}. Top ${top}%${top < most ? ` (lowered from ${most}% to keep the search small)` : ""}.`);
    try {
      await engine.saveFilters(buildRequest(game, detail.hero, detail.baseStats, null, next));
      await window.heirloom.data.save();
    } catch (error) {
      setProblem(message(error));
    }
  }

  // The screen is laid out for a window of FIT_WIDTH by FIT_HEIGHT (shared/fit.ts) and shrunk as a whole to fit a smaller one,
  // so nothing wraps, gets cut off or needs scrolling. Below MIN_ZOOM it stops shrinking and scrolls instead.
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const [fit, setFit] = useState({ zoom: 1, width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!frame) return;
    const measure = () => {
      // The frame's own size, which the content inside it can't change
      const { width, height } = frame.getBoundingClientRect();
      // Hidden behind another screen, the frame measures as nothing: keep the last size, or coming back would
      // show the screen shrunk for a moment
      if (width === 0 || height === 0) return;
      const zoom = fitZoom(width, height);
      const next = { zoom, width: Math.floor(width / zoom), height: Math.floor(height / zoom) };
      setFit((current) => (current.zoom === next.zoom && current.width === next.width && current.height === next.height ? current : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
    // Measured again on coming back, before anything is drawn, in case the window changed size meanwhile
  }, [frame, active]);

  const itemsById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  async function start() {
    if (!game || !heroId) return;
    setProblem(null);
    setNotice(null);
    try {
      toParams(filters);
      const [allItems, heroResponse] = await Promise.all([engine.items(), engine.hero(heroId, reforged)]);
      setItems(allItems);
      if (filters.substatMods && modSettings(heroResponse.hero).keepStats.length === 0) {
        setProblem("Substat mods are on, but this hero has no wanted substats yet. Open Substat mods in the top bar and choose some.");
        return;
      }
      const searchPool = filterItems(allItems, filters, heroResponse.hero, heroResponse.baseStats);
      const total = sizeOf(searchPool, heroResponse.hero);
      if (total === 0) {
        const missing = SLOTS.filter((slot) => !searchPool.some((item) => item.gear === slot));
        setProblem(missing.length ? `No ${missing.join(", ").toLowerCase()} passes the gear pool, set and main stat filters. Loosen them and try again.` : "There is no slot to craft for: with Keep current on, only empty slots are crafted.");
        return;
      }
      const request = buildRequest(game, heroResponse.hero, heroResponse.baseStats, searchPool, filters);
      // A craft search keeps every build: the engine has no keep-best for it
      if (keep.best > 0 && !filters.craftPiece) Object.assign(request, { inputBestN: keep.best, inputBestNColumn: keep.by, inputBestNOrder: "desc" });

      // Saved before searching, so the filters survive if the search runs the engine out of memory
      await engine.saveFilters(request);
      await window.heirloom.data.save();

      clearResults();
      const id = await engine.prepare();
      request.executionId = id;
      wanted.current = id;
      stopRequested.current = false;
      setSearch({ phase: "running", total, searched: 0, results: 0 });
      const timer = setInterval(() => {
        void engine.progress().then(
          (progress) => setSearch((state) => (state.phase === "running" ? { ...state, searched: progress.searched, results: progress.results } : state)),
          () => {}, // A missed reading is not worth a message; a dead engine fails the search itself
        );
      }, 200);
      let summary;
      try {
        summary = await engine.search(request);
      } finally {
        clearInterval(timer);
      }
      // Another hero was picked while this ran, which stopped it: these results aren't theirs
      if (wanted.current !== id || currentHero.current !== heroId) {
        void engine.discard(id).catch(() => {});
        return;
      }
      wanted.current = null;
      execution.current = { id, request: { ...request, items: null } };
      // A Stop that came as the search finished by itself stopped nothing
      setSearch({ phase: "done", total, searched: summary.searched, results: summary.results, stopped: stopRequested.current && summary.searched < total });
      setSort(keep.best > 0 && !filters.craftPiece ? { key: keep.by as Sort["key"], order: "desc" } : null);
      setPage(0);
      setRowTotal(summary.results);
      void engine.heroes(true).then(setHeroes);
    } catch (error) {
      setSearch({ phase: "idle" });
      setProblem(message(error));
      // The engine died under the search: it restarts by itself, and the reload that follows says so
      if (/engine stopped/.test(message(error))) interrupted.current = true;
    }
  }

  /** Saves the hero's substat mod options and reads the hero back, so the pool is rebuilt with them. */
  async function saveModSettings(settings: ModSettings) {
    if (!heroId) return;
    setModsOpen(false);
    try {
      await engine.setModSettings(heroId, settings);
      const response = await engine.hero(heroId, reforged);
      if (currentHero.current === heroId && response.hero) setDetail(response);
      await window.heirloom.data.save();
      setProblem(null);
    } catch (error) {
      setProblem(message(error));
    }
  }

  /** Saves the hero's artifact, imprint and other bonus stats. Builds found with the old ones no longer add up. */
  async function saveBonusStats(form: BonusForm) {
    if (!heroId || !hero || !game) return;
    setBonusOpen(false);
    try {
      await engine.setBonusStats(bonusRequest(form, heroId, game.heroes[hero.name], game));
      await engine.setSkillOptions(skillOptionsRequest(form, heroId, game.heroes[hero.name]));
      clearResults();
      const response = await engine.hero(heroId, reforged);
      if (currentHero.current === heroId && response.hero) setDetail(response);
      void engine.heroes(true).then(setHeroes);
      await window.heirloom.data.save();
      setProblem(null);
      setNotice("Bonus stats saved");
    } catch (error) {
      setProblem(message(error));
    }
  }

  /** Saves the hero's stat targets, set here from the Hero Library's numbers or by hand. */
  async function saveTargets(targets: StatTargets) {
    if (!heroId) return;
    setTargetsOpen(false);
    try {
      await engine.setStatTargets(heroId, targets);
      const response = await engine.hero(heroId, reforged);
      if (currentHero.current === heroId && response.hero) setDetail(response);
      void engine.heroes(true).then(setHeroes);
      await window.heirloom.data.save();
      setProblem(null);
      setNotice(Object.keys(targets).length > 0 ? "Targets saved" : "Targets cleared");
    } catch (error) {
      setProblem(message(error));
    }
  }

  async function stop() {
    if (!wanted.current) return;
    stopRequested.current = true;
    await engine.cancel(wanted.current);
  }

  // The page of builds on screen
  const done = search.phase === "done";
  // Warnings appear as toasts, each once: when a search fills the cap, and when the save names heroes the game data lacks
  const capped = done && keep.best === 0 && search.results >= resultCap;
  useEffect(() => {
    if (capped) setProblem(`Only the first ${count(resultCap)} passing builds were kept, so better ones may be missing. Tighten the filters, or keep only the best builds (in Settings).`);
  }, [capped, resultCap]);
  const skipped = load.state === "ready" ? load.result.save.skippedHeroes : null;
  useEffect(() => {
    if (!skipped?.length) return;
    setProblem(`${skipped.length === 1 ? "One hero in your save isn't" : `${skipped.length} heroes in your save aren't`} in the game data yet and couldn't be loaded: ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? "…" : ""}`);
  }, [skipped]);
  useEffect(() => {
    const current = execution.current;
    if (!done || !current) return;
    let live = true;
    setRowsLoading(true);
    engine
      .rows(current.id, current.request, page * PAGE_SIZE, (page + 1) * PAGE_SIZE, sort?.key ?? null, sort?.order ?? null)
      .then((response) => {
        if (!live) return;
        setRows((response.heroStats ?? []).filter((row): row is ResultRow => !!row));
        setRowTotal(response.maximum);
      })
      .catch((error) => live && setProblem(message(error)))
      .finally(() => live && setRowsLoading(false));
    return () => {
      live = false;
    };
  }, [done, page, sort]);

  async function refreshAfterChange() {
    const [allHeroes, allItems] = await Promise.all([engine.heroes(true), engine.items()]);
    setHeroes(allHeroes);
    setItems(allItems);
    await window.heirloom.data.save();
  }

  async function act(label: string, action: (row: ResultRow, hero: Hero) => Promise<void>) {
    if (!selected || !detail) return;
    setBusy(true);
    setNotice(null);
    setProblem(null);
    try {
      await action(selected, detail.hero);
      await refreshAfterChange();
      setNotice(label);
    } catch (error) {
      setProblem(message(error));
    } finally {
      setBusy(false);
    }
  }

  async function markSaved(row: ResultRow, hero: Hero) {
    // A build that relies on substat mods is saved under a name that says which gems it assumes
    await engine.saveBuild(hero.id, row.mods?.some(Boolean) ? { ...row, name: modBuildName(modSettings(hero)) } : row);
    // A build picked from the comparison may be from an earlier search, whose row ids mean other builds now
    const listed = !!execution.current && selectedFrom.current === execution.current.id;
    if (listed) await engine.markRow(execution.current!.id, Number(row.id), "star");
    const starred = { ...row, property: "star" };
    if (listed) setRows((list) => list.map((entry) => (entry.id === row.id ? starred : entry)));
    setSelected(starred);
  }

  const equip = () =>
    act(`Equipped on ${detail?.hero.name}`, async (row, hero) => {
      // Of a build with a piece still to craft, only the owned pieces are equipped and it isn't saved
      const owned = row.items.filter((id) => !isCraftedId(id));
      // Who wears what is read from the engine, in case another screen moved gear since this one last looked
      const record = recordEquip(await engine.items(), hero.id, hero.name, owned);
      await engine.equip(hero.id, owned, reforged);
      setLastEquip(record);
      // An equipped build is also kept in the hero's saved builds, as the old app did
      if (!row.craft) await markSaved(row, hero);
    });
  const lastEquip = useLastEquip();
  /** Puts the gear back as it was before the last equip. The build the equip saved stays saved. */
  const undoEquip = async () => {
    if (!lastEquip) return;
    setLastEquip(null);
    setNotice(null);
    setProblem(null);
    setBusy(true);
    try {
      const steps = undoSteps(lastEquip, await engine.items());
      if (!steps) throw new Error("Gear has changed since that equip, so it can't be undone.");
      if (steps.unequip.length > 0) await engine.unequip(steps.unequip);
      for (const { heroId: wearer, ids } of steps.equip) await engine.equip(wearer, ids, reforged);
      if (steps.lock.length > 0) await engine.lock(steps.lock);
      await refreshAfterChange();
      if (heroId) {
        const response = await engine.hero(heroId, reforged);
        if (currentHero.current === heroId && response.hero) setDetail(response);
      }
      setNotice(`Gear put back as it was before equipping ${lastEquip.heroName}`);
    } catch (error) {
      setProblem(message(error));
    } finally {
      setBusy(false);
    }
  };
  const save = () => act("Build saved", markSaved);
  const lock = (locking: boolean) => act(locking ? "Gear locked" : "Gear unlocked", (row) => {
      const owned = row.items.filter((id) => !isCraftedId(id));
      return (locking ? engine.lock(owned) : engine.unlock(owned)).then(() => {});
    });

  if (engineStatus.state !== "ready" || load.state === "loading") {
    return (
      <div className="screen-message" role="status">
        {engineStatus.state === "failed" || engineStatus.state === "stopped" ? "The optimizer engine isn't running. Open Settings to restart it." : "Loading your heroes and gear…"}
      </div>
    );
  }
  if (load.state === "failed" || !game) {
    return (
      <div className="screen-message" role="alert">
        Your heroes and gear couldn't be loaded. {load.state === "failed" ? load.message : ""}
      </div>
    );
  }

  const pinnedKeys = new Set(pins.map((pin) => pin.key));
  const selectedPinned = !!selected && pinnedKeys.has(buildKey(selected));
  const togglePin = () => {
    if (!selected) return;
    const key = buildKey(selected);
    setPins((list) => (list.some((pin) => pin.key === key) ? list.filter((pin) => pin.key !== key) : list.length >= MAX_PINS ? list : [...list, { key, row: selected, reforged, execution: selectedFrom.current }]));
  };

  const save_ = load.result.save;
  const hero = detail && detail.hero.id === heroId ? detail.hero : null;
  const savedBuilds = hero?.builds ?? [];
  const running = search.phase === "running";

  let status = "";
  if (running) status = `${count(search.searched)} of ${count(search.total)} searched · ${count(search.results)} found`;
  else if (done) status = `${search.stopped ? "Stopped at " : ""}${count(search.searched)} of ${count(search.total)} searched`;
  else if (pool) status = `${count(poolSize)} combinations to search`;

  let empty: React.ReactNode = "Pick a hero, set the filters, then press Start.";
  if (save_.unreadable) empty = "Your save file couldn't be read, so no heroes or gear are loaded.";
  else if (heroes.length === 0)
    empty = (
      <>
        No heroes or gear yet.{" "}
        <button type="button" className="link" onClick={onOpenImport}>
          Import them from the game
        </button>
      </>
    );
  else if (running) empty = "Searching…";
  else if (done && search.results === 0) empty = search.stopped ? "Stopped before any build passed the filters." : "No build passes these filters. Lower a minimum, raise a maximum, or widen the gear pool.";
  else if (rowsLoading) empty = "Loading builds…";

  return (
    <div className="optimizer-frame" ref={setFrame} data-scroll={fit.zoom <= MIN_ZOOM || undefined}>
    <div className="optimizer" style={{ zoom: fit.zoom, width: fit.width || undefined, height: fit.height || undefined }}>
      <header className="opt-bar">
        <HeroPicker heroes={heroes} game={game} value={heroId} onChange={(id) => void selectHero(id)} />
        <button type="button" className="ghost-button" disabled={!hero || running} onClick={() => setBonusOpen(true)} title="Set this hero's artifact, imprint, exclusive equipment and other bonus stats">
          <SlidersHorizontal size={14} aria-hidden="true" /> Bonus stats
        </button>
        <button type="button" className="ghost-button" disabled={!hero || running} onClick={() => setModsOpen(true)} title="Choose which substats modification gems may swap for this hero">
          <Gem size={14} aria-hidden="true" /> Substat mods
        </button>
        <button type="button" className="ghost-button" disabled={!heroId || running} onClick={() => heroId && void selectHero(heroId)} title="Bring back the filters this hero was last searched with">
          <History size={14} aria-hidden="true" /> Load last
        </button>
        <button type="button" className="ghost-button" disabled={running} onClick={() => setFilters(defaultFilters())} title="Clear every filter back to the defaults">
          <RotateCcw size={14} aria-hidden="true" /> Reset
        </button>
        <span className="opt-status" role="status">
          {status}
        </span>
        {running ? (
          <button type="button" className="button" title="Stop the search and keep the builds found so far" onClick={() => void stop()}>
            <Square size={13} aria-hidden="true" /> Stop
          </button>
        ) : (
          <button type="button" className="button primary" disabled={!hero} title="Search your gear for builds that pass the filters" onClick={() => void start()}>
            <Play size={13} aria-hidden="true" /> Start
          </button>
        )}
        {running && <progress className="opt-progress" max={search.total} value={search.searched} aria-label="Search progress" />}
      </header>

      {/* Shown only while this screen is in front: it stays loaded behind the others */}
      {active && (
        <Toast
          problem={problem}
          notice={notice}
          action={lastEquip && notice?.startsWith("Equipped on") ? { label: "Undo", title: "Put the gear back as it was before this equip", run: () => void undoEquip() } : null}
          onDismiss={() => {
            setProblem(null);
            setNotice(null);
          }}
        />
      )}
      <FilterStrip filters={filters} onChange={setFilters} hero={hero} heroes={heroes} game={game} onProblem={setProblem} library={library} onApplyLibrary={() => void applyLibraryToFilters()} onSetTargets={() => setTargetsOpen(true)} busy={running} />

      <div className="opt-body">
        <section className="opt-results" aria-label="Builds">
          <div className="results-head">
            <h2>{done ? `${count(rowTotal)} ${rowTotal === 1 ? "build" : "builds"}` : "Builds"}</h2>
            <div className="segmented small" role="radiogroup" aria-label="Columns shown">
              {VIEWS.map(({ value, label }) => (
                <label key={value}>
                  <input type="radio" name="column-view" checked={view === value} onChange={() => setView(value)} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <button type="button" className="ghost-button compare-open" disabled={pins.length === 0 && savedBuilds.length === 0} title={pins.length > 0 ? "See the pinned builds side by side, with what the hero wears now" : savedBuilds.length > 0 ? "Compare this hero's saved builds with what they wear now. Pin builds from a search to add them." : "Pin builds with the pin button on the Selected build panel, then compare them here"} onClick={() => setCompareOpen(true)}>
              <Columns3 size={14} aria-hidden="true" /> Compare{pins.length > 0 && <span className="count">{pins.length}</span>}
            </button>
          </div>
          <ResultsTable rows={rows} total={rowTotal} page={page} onPage={setPage} sort={sort} onSort={(next) => (setSort(next), setPage(0))} view={view} hero={hero} selectedId={selected && selectedFrom.current === (execution.current?.id ?? null) ? selected.id : null} onSelect={(row) => ((selectedFrom.current = execution.current?.id ?? null), setSelected(row))} loading={rowsLoading} empty={empty} isPinned={(row) => pinnedKeys.size > 0 && pinnedKeys.has(buildKey(row))} />
        </section>
        {hero && <BuildPanel hero={hero} row={selected} itemsById={itemsById} heroes={heroes} game={game} reforged={reforged} busy={busy} onEquip={() => void equip()} onSave={() => void save()} onLock={(locking) => void lock(locking)} pinned={selectedPinned} pinBlocked={pins.length >= MAX_PINS ? `${MAX_PINS} builds are pinned already. Unpin one first.` : null} onPin={togglePin} />}
      </div>
      {targetsOpen && hero && <TargetsDialog hero={hero} library={libraryTargets} onSave={(targets) => void saveTargets(targets)} onClose={() => setTargetsOpen(false)} />}
      {bonusOpen && hero && game && <BonusDialog hero={hero} game={game} onSave={(form) => void saveBonusStats(form)} onClose={() => setBonusOpen(false)} />}
      {compareOpen && hero && game && (pins.length > 0 || savedBuilds.length > 0) && (
        <CompareDialog
          hero={hero}
          pins={pins}
          saved={savedBuilds}
          onAdd={(build) => setPins((list) => (list.length >= MAX_PINS ? list : [...list, savedPin(build, reforged)]))}
          itemsById={itemsById}
          heroes={heroes}
          game={game}
          reforged={reforged}
          onUnpin={(pin) => {
            // With the last build unpinned there is nothing left to compare, unless a saved build could be added
            if (pins.length <= 1 && savedBuilds.length === 0) setCompareOpen(false);
            setPins((list) => list.filter((entry) => entry.key !== pin.key));
          }}
          onUse={(pin) => {
            selectedFrom.current = pin.execution;
            setSelected(pin.row);
            setCompareOpen(false);
          }}
          onClose={() => setCompareOpen(false)}
        />
      )}
      {modsOpen && hero && <ModsDialog heroName={hero.name} settings={modSettings(hero)} onSave={(settings) => void saveModSettings(settings)} onClose={() => setModsOpen(false)} />}
    </div>
    </div>
  );
}
