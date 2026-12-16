import { Bookmark, Check, ChevronsUp, Columns3, Gem, Hammer, Lock, LockOpen, Pencil, Plus, Search, SlidersHorizontal, Swords, Target, Trash2, Undo2, UserMinus, WandSparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { DEFAULT_SETTINGS, RTA_EVENT, RTA_LEAGUES, type EngineStatus, type GameData, type RtaRanking } from "../../shared/api";
import { bonusRequest, imprintChoices, skillOptionsRequest, type BonusForm } from "../heroes/bonus";
import { BonusDialog } from "../heroes/BonusDialog";
import { recordEquip, setLastEquip, undoSteps, useLastEquip } from "../heroes/equipUndo";
import { checkTargets, heroTargets, type TargetCheck, type TargetKey } from "../heroes/targets";
import { TargetsDialog } from "../heroes/TargetsDialog";
import { describeWork, gearWorkByHero, type GearWork } from "../gear/todo";
import { buildKey as gearKey, ItemCard } from "../optimizer/BuildPanel";
import { CompareDialog, MAX_PINS, savedPin } from "../optimizer/CompareDialog";
import { Popover, Toggle } from "../optimizer/controls";
import { engine } from "../optimizer/engine";
import { ClassIcon, ElementIcon, Portrait, SetIcon } from "../optimizer/icons";
import { modSettings, withMod, type ModSettings } from "../optimizer/mods";
import { ModsDialog } from "../optimizer/ModsDialog";
import { COLUMNS } from "../optimizer/ResultsTable";
import { completedSets, ENGINE_SET_ORDER } from "../optimizer/sets";
import { SLOTS, type Hero, type Item, type SavedBuild } from "../optimizer/types";
import { ConfirmButton } from "../shared/ConfirmButton";
import { DataTable, type TableColumn } from "../shared/DataTable";
import { Toast } from "../shared/Toast";
import { useRoster } from "../shared/useRoster";

/** Where the hero this screen last showed is kept, and where the Optimizer keeps its own. */
const SELECTED_HERO = "heirloom.heroes.hero";
const OPTIMIZER_HERO = "heirloom.optimizer.hero";
const ELEMENTS = ["fire", "ice", "wind", "light", "dark", "aether"];
const ELEMENT_NAME: Record<string, string> = { fire: "Fire", ice: "Ice", wind: "Earth", light: "Light", dark: "Dark", aether: "Aether" };
const ROLES = ["knight", "warrior", "assassin", "mage", "manauser", "ranger"];
const ROLE_NAME: Record<string, string> = { knight: "Knight", warrior: "Warrior", assassin: "Thief", mage: "Mage", manauser: "Soul Weaver", ranger: "Ranger" };
const message = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error));

/** A hero's equipped gear still to reforge (hammer) or enhance to +15 (arrows), as counts. */
function WorkMarks({ work, targets }: { work: GearWork | undefined; targets: TargetCheck[] }) {
  const short = targets.filter((check) => !check.met).length;
  if (!work && short === 0) return null;
  return (
    <span className="work-marks" title={[describeWork(work), short > 0 ? `${short} stat ${short === 1 ? "target" : "targets"} short` : ""].filter(Boolean).join(". ")}>
      {short > 0 && (
        <span>
          <Target size={11} aria-label={`${short} stat ${short === 1 ? "target" : "targets"} short`} />
        </span>
      )}
      {!!work && work.reforge > 0 && (
        <span>
          <Hammer size={11} aria-label="To reforge" /> {work.reforge}
        </span>
      )}
      {!!work && work.enhance > 0 && (
        <span>
          <ChevronsUp size={13} aria-label="To enhance" /> {work.enhance}
        </span>
      )}
    </span>
  );
}

const setsOfGear = (hero: Hero) => completedSets(ENGINE_SET_ORDER.map((name) => SLOTS.filter((slot) => hero.equipment?.[slot]?.set === name).length));
const SetIcons = ({ sets }: { sets: string[] }) => (
  <span className="set-icons">
    {sets.map((name, index) => (
      <SetIcon key={index} set={name} size={17} />
    ))}
  </span>
);
const buildKey = (build: SavedBuild) => build.items.join(",") + "|" + (build.name ?? "");
// "upgrades" is left out too: the hero list shows it as its own "to do" column, split into reforge and enhance
const RATING_COLUMNS = COLUMNS.filter((column) => !["eq", "bs", "s1", "s2", "s3", "upgrades"].includes(column.key));

export function Heroes({ engineStatus, onOptimize }: { engineStatus: EngineStatus; onOptimize: (heroId: string) => void }) {
  const [reforged, setReforged] = useState(true);
  const roster = useRoster(engineStatus, reforged);
  const [search, setSearch] = useState("");
  const [element, setElement] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [heroId, setHeroId] = useState<string | null>(null);
  // Saved builds, with the hero they belong to so another hero's are never shown while the next ones load
  const [loadedBuilds, setLoadedBuilds] = useState<{ heroId: string; builds: SavedBuild[] } | null>(null);
  const [buildId, setBuildId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  // The saved builds being compared, by key, while the comparison is open
  const [comparing, setComparing] = useState<string[] | null>(null);
  const [dialog, setDialog] = useState<"bonus" | "mods" | "targets" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // How often each hero is picked in RTA. A copy saved by an earlier run shows straight away; the button fetches.
  const [ranking, setRanking] = useState<RtaRanking | null>(null);
  const [rankingBusy, setRankingBusy] = useState(false);
  const [sortTo, setSortTo] = useState<{ key: string; order: "asc" | "desc" } | null>(null);
  const [league, setLeague] = useState(DEFAULT_SETTINGS.rtaLeague);
  useEffect(() => {
    void window.heirloom.settings.get().then((settings) => setLeague(settings.rtaLeague), () => undefined);
    void window.heirloom.data.rtaRanking(true).then((saved) => saved && setRanking((current) => current ?? saved), () => undefined);
    // The Optimizer's hero picker fetches the ranking when the app opens, and sends it here
    const heard = (event: Event) => setRanking((event as CustomEvent<RtaRanking>).detail);
    window.addEventListener(RTA_EVENT, heard);
    return () => window.removeEventListener(RTA_EVENT, heard);
  }, []);
  const rtaPlace = useMemo(() => new Map((ranking?.codes ?? []).map((code, index) => [code, index + 1])), [ranking]);

  const game = roster.game;
  const hero = roster.heroes.find((entry) => entry.id === heroId) ?? null;
  const itemsById = useMemo(() => new Map(roster.items.map((item) => [item.id, item])), [roster.items]);
  // Equipped pieces the player still has to reforge or enhance in the game, per hero
  const gearWork = useMemo(() => gearWorkByHero(roster.items), [roster.items]);

  useEffect(() => {
    if (heroId) {
      localStorage.setItem(SELECTED_HERO, heroId);
      return;
    }
    if (!roster.heroes.length) return;
    // Start on the hero this screen last showed, else the one the Optimizer last had, else the first by name
    const remembered = [localStorage.getItem(SELECTED_HERO), localStorage.getItem(OPTIMIZER_HERO)].find((id) => roster.heroes.some((entry) => entry.id === id));
    setHeroId(remembered ?? [...roster.heroes].sort((a, b) => a.name.localeCompare(b.name))[0].id);
  }, [heroId, roster.heroes]);

  // Saved builds come with the single hero, not with the list
  useEffect(() => {
    if (!heroId || roster.state !== "ready") return;
    let current = true;
    void engine.hero(heroId, reforged).then((response) => {
      if (current) setLoadedBuilds({ heroId, builds: response.hero?.builds ?? [] });
    });
    return () => {
      current = false;
    };
  }, [heroId, reforged, roster.heroes, roster.state]);

  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return roster.heroes.filter((entry) => (!element || entry.attribute === element) && (!role || entry.role === role) && words.every((word) => entry.name.toLowerCase().includes(word)));
  }, [roster.heroes, search, element, role]);

  const heroColumns = useMemo<TableColumn<Hero>[]>(
    () => [
      // Shown once a ranking is known. Heroes nobody picks have no place and sort last.
      ...(rtaPlace.size > 0 ? [{ key: "rta", label: "rta", name: "RTA pick rank", width: 44, value: (entry: Hero) => rtaPlace.get(game?.heroes[entry.name]?.code ?? "") } satisfies TableColumn<Hero>] : []),
      {
        key: "name",
        label: "hero",
        align: "left",
        value: (entry) => entry.name,
        render: (entry) => (
          <span className="hero-cell">
            <Portrait code={game?.heroes[entry.name]?.code} name={entry.name} size={24} />
            {entry.name}
          </span>
        ),
      },
      { key: "element", label: "elem", name: "Element", align: "center", width: 44, value: (entry) => ELEMENTS.indexOf(entry.attribute), render: (entry) => <ElementIcon attribute={entry.attribute} size={16} /> },
      { key: "role", label: "class", name: "Class", align: "center", width: 44, value: (entry) => ROLES.indexOf(entry.role), render: (entry) => <ClassIcon role={entry.role} size={16} /> },
      { key: "sets", label: "sets", align: "left", size: (entry) => setsOfGear(entry).length, render: (entry) => <SetIcons sets={setsOfGear(entry)} /> },
      ...RATING_COLUMNS.map<TableColumn<Hero>>((column) => ({
        key: column.key,
        label: column.label,
        name: column.name,
        value: (entry) => Number(entry[column.key]) || 0,
        // A stat below the hero's target for it stands out, so the list shows which stat is short
        render: (entry) => {
          const have = Number(entry[column.key]) || 0;
          const want = heroTargets(entry)[column.key as TargetKey];
          return want !== undefined && have < want ? (
            <span className="short-stat" title={`Below the target of ${want.toLocaleString()}`}>
              {have}
            </span>
          ) : (
            have
          );
        },
      })),
      {
        key: "work",
        label: "to do",
        name: "A target mark when the hero's gear falls short of a stat target, and equipped gear still to reforge (hammer) or enhance to +15 (arrows) in the game",
        // Roughly how wide the marks are, so the column is sized for the row with the most of them
        size: (entry) => {
          const work = gearWork.get(entry.id);
          return (checkTargets(entry).some((check) => !check.met) ? 2 : 0) + (work?.reforge ? 3 + String(work.reforge).length : 0) + (work?.enhance ? 3 + String(work.enhance).length : 0);
        },
        value: (entry) => {
          const work = gearWork.get(entry.id);
          return (work ? work.reforge + work.enhance : 0) + checkTargets(entry).filter((check) => !check.met).length;
        },
        render: (entry) => <WorkMarks work={gearWork.get(entry.id)} targets={checkTargets(entry)} />,
      },
    ],
    [game, rtaPlace, gearWork],
  );
  const buildColumns = useMemo<TableColumn<SavedBuild>[]>(
    () => [
      { key: "name", label: "build", align: "left", value: (build) => build.name || "Unnamed" },
      { key: "sets", label: "sets", align: "left", size: (build) => completedSets(build.sets ?? []).length, render: (build) => <SetIcons sets={completedSets(build.sets ?? [])} /> },
      ...COLUMNS.filter((column) => column.key !== "eq").map<TableColumn<SavedBuild>>((column) => ({
        key: column.key,
        label: column.label,
        name: column.name,
        value: (build) => Number((build as unknown as Record<string, unknown>)[column.key]) || 0,
      })),
    ],
    [],
  );

  const builds = loadedBuilds && loadedBuilds.heroId === heroId ? loadedBuilds.builds : [];
  const checks = hero ? checkTargets(hero) : [];
  const build = builds.find((entry) => buildKey(entry) === buildId) ?? null;
  // The side panel shows the picked saved build, or what the hero wears now
  const pieces: (Item | undefined)[] = SLOTS.map((slot) => {
    if (!build) return hero?.equipment?.[slot];
    const at = build.items.findIndex((id) => itemsById.get(id)?.gear === slot);
    const item = itemsById.get(build.items[at]);
    return item && withMod(item, build.mods?.[at] ?? undefined);
  });
  const present = pieces.filter((item): item is Item => !!item);
  const ids = present.map((item) => item.id);

  async function act(done: string, action: () => Promise<unknown>) {
    setBusy(true);
    setProblem(null);
    setNotice(null);
    try {
      await action();
      await roster.commit();
      setNotice(done);
    } catch (error) {
      setProblem(message(error));
    } finally {
      setBusy(false);
    }
  }

  const lastEquip = useLastEquip();
  /** Puts the gear back as it was before the last equip. */
  const undoEquip = () => {
    if (!lastEquip) return;
    setLastEquip(null);
    void act(`Gear put back as it was before equipping ${lastEquip.heroName}`, async () => {
      // Judged against the gear as the engine has it now, not as this screen last read it
      const steps = undoSteps(lastEquip, await engine.items());
      if (!steps) throw new Error("Gear has changed since that equip, so it can't be undone.");
      if (steps.unequip.length > 0) await engine.unequip(steps.unequip);
      for (const { heroId, ids } of steps.equip) await engine.equip(heroId, ids, reforged);
      if (steps.lock.length > 0) await engine.lock(steps.lock);
    });
  };

  /** Sorts the list by RTA pick rank, fetching the ranking first when there is none saved from today. */
  async function rtaOrder(change?: string) {
    setRankingBusy(true);
    setProblem(null);
    try {
      if (change) setLeague((await window.heirloom.settings.set({ rtaLeague: change })).rtaLeague);
      const fresh = await window.heirloom.data.rtaRanking(false);
      if (!fresh) return;
      window.dispatchEvent(new CustomEvent(RTA_EVENT, { detail: fresh }));
      setSortTo({ key: "rta", order: "asc" });
      setNotice(`Sorted by ${fresh.season} ${RTA_LEAGUES[fresh.league]} pick rate` + (fresh.stale ? ", from an older copy: the hero record couldn't be reached" : ""));
    } catch (error) {
      setProblem("Couldn't load the RTA ranking: " + (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error)));
    } finally {
      setRankingBusy(false);
    }
  }

  async function addHero(name: string) {
    const info = game?.heroes[name];
    if (!info) return;
    const id = crypto.randomUUID();
    await act(`${name} added`, async () => {
      await engine.addHero({ id, name, rarity: info.rarity, attribute: info.attribute, role: info.role, path: name, stars: 6 });
      setHeroId(id);
      setBuildId(null);
    });
  }

  if (engineStatus.state !== "ready" || roster.state === "loading") {
    return (
      <div className="screen-message" role="status">
        {engineStatus.state === "failed" || engineStatus.state === "stopped" ? "The optimizer engine isn't running. Open Settings to restart it." : "Loading your heroes…"}
      </div>
    );
  }
  if (roster.state === "failed" || !game) {
    return (
      <div className="screen-message" role="alert">
        Your heroes couldn't be loaded. {roster.message}
      </div>
    );
  }

  const count = roster.heroes.length;

  return (
    <div className="list-screen">
      <header className="list-bar">
        <h1>Heroes</h1>
        <span className="list-count" role="status">
          <span>{shown.length !== count ? `${shown.length} of ${count}` : count === 1 ? "1 hero" : `${count} heroes`}</span>
          {/* Holds the width of the longest count, so the search box doesn't shift as the count changes */}
          <span className="sizer" aria-hidden="true">
            {count} of {count}
          </span>
          <span className="sizer" aria-hidden="true">
            {count} heroes
          </span>
        </span>
        <label className="search-field">
          <Search size={14} aria-hidden="true" />
          <input type="search" placeholder="Search heroes" aria-label="Search heroes" value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <div className="icon-toggles" role="group" aria-label="Element">
          {ELEMENTS.map((entry) => (
            <button key={entry} type="button" title={ELEMENT_NAME[entry]} aria-label={ELEMENT_NAME[entry]} aria-pressed={element === entry} onClick={() => setElement(element === entry ? null : entry)}>
              <ElementIcon attribute={entry} size={22} />
            </button>
          ))}
        </div>
        <div className="icon-toggles divided" role="group" aria-label="Class">
          {ROLES.map((entry) => (
            <button key={entry} type="button" title={ROLE_NAME[entry]} aria-label={ROLE_NAME[entry]} aria-pressed={role === entry} onClick={() => setRole(role === entry ? null : entry)}>
              <ClassIcon role={entry} size={22} />
            </button>
          ))}
        </div>
        <div className="rta-order divided">
          <button
            type="button"
            className="button"
            disabled={rankingBusy}
            title={`Sorts by ${RTA_LEAGUES[league]} pick rate in the latest RTA season, from the game's hero record`}
            onClick={() => void rtaOrder()}
          >
            <Swords size={14} aria-hidden="true" /> RTA order
          </button>
          <select className="select" aria-label="RTA league to rank by" title="The league whose pick rates rank the heroes" disabled={rankingBusy} value={league} onChange={(event) => void rtaOrder(event.target.value)}>
            {Object.entries(RTA_LEAGUES).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <span className="bar-space" />
        <Toggle label="Use reforged stats" checked={reforged} onChange={setReforged} />
        <AddHero game={game} disabled={busy} onAdd={(name) => void addHero(name)} />
      </header>
      <span />
      <span />
      <Toast
        problem={problem}
        notice={notice}
        action={lastEquip && notice?.startsWith("Equipped on") ? { label: "Undo", title: "Put the gear back as it was before this equip", run: undoEquip } : null}
        onDismiss={() => {
          setProblem(null);
          setNotice(null);
        }}
      />

      <div className="list-body">
        <div className="hero-tables">
          <DataTable
            label="Heroes"
            columns={heroColumns}
            rows={shown}
            rowId={(entry) => entry.id}
            selected={new Set(heroId ? [heroId] : [])}
            onSelect={(entry) => {
              setHeroId(entry.id);
              setBuildId(null);
              setRenaming(null);
            }}
            onActivate={(entry) => onOptimize(entry.id)}
            rowHeight={32}
            initialSort={{ key: "name", order: "asc" }}
            sortTo={sortTo}
            remember="heirloom.heroes.sort"
            empty={count === 0 ? "No heroes yet. Import them from the game, or add one." : "No hero matches."}
          />
          <section className="builds" aria-label="Saved builds">
            <div className="builds-head">
              <h2>{hero ? `Saved builds for ${hero.name}` : "Saved builds"}</h2>
              {renaming !== null && build && hero ? (
                <form
                  className="rename"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const renamed = { ...build, name: renaming.trim() };
                    void act("Build renamed", async () => {
                      await engine.renameBuild(hero.id, renamed);
                      setBuildId(buildKey(renamed));
                      setRenaming(null);
                    });
                  }}
                >
                  <input className="text-field" autoFocus aria-label="Build name" value={renaming} maxLength={40} onChange={(event) => setRenaming(event.target.value)} />
                  <button type="submit" className="button primary">
                    Save name
                  </button>
                  <button type="button" className="button" onClick={() => setRenaming(null)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    className="button"
                    disabled={builds.length === 0}
                    title="See saved builds side by side, with what the hero wears now"
                    onClick={() => setComparing([...(build ? [build] : []), ...builds.filter((entry) => entry !== build)].map(gearKey).filter((key, at, keys) => keys.indexOf(key) === at).slice(0, MAX_PINS))}
                  >
                    <Columns3 size={14} aria-hidden="true" /> Compare
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={busy || !hero || present.length < 6 || !!build}
                    title="Keep what the hero wears now as a saved build"
                    onClick={() => void act("Build saved", () => engine.saveBuild(hero!.id, { ...hero!, equipment: undefined, builds: undefined, optimizationRequest: undefined, items: ids } as unknown as SavedBuild))}
                  >
                    <Bookmark size={14} aria-hidden="true" /> Save current gear
                  </button>
                  <button type="button" className="button" disabled={busy || !build || build.items.some((id) => !itemsById.has(id))} onClick={() => {
                      void act(`Equipped on ${hero!.name}`, async () => {
                        const record = recordEquip(await engine.items(), hero!.id, hero!.name, build!.items);
                        await engine.equip(hero!.id, build!.items, reforged);
                        setLastEquip(record);
                      });
                    }}
                  >
                    <Check size={14} aria-hidden="true" /> Equip build
                  </button>
                  <button type="button" className="button" disabled={busy || !build} onClick={() => setRenaming(build?.name ?? "")}>
                    <Pencil size={14} aria-hidden="true" /> Rename
                  </button>
                  <ConfirmButton
                    disabled={busy || !build}
                    confirm="Remove this build?"
                    onConfirm={() =>
                      void act("Build removed", async () => {
                        await engine.removeBuild(hero!.id, build!);
                        setBuildId(null);
                      })
                    }
                  >
                    <Trash2 size={14} aria-hidden="true" /> Remove
                  </ConfirmButton>
                </>
              )}
            </div>
            <DataTable
              label="Saved builds"
              columns={buildColumns}
              rows={builds}
              rowId={buildKey}
              selected={new Set(buildId ? [buildId] : [])}
              onSelect={(entry) => setBuildId(buildKey(entry) === buildId ? null : buildKey(entry))}
              empty={hero ? "No saved builds. Save one from the Optimizer, or keep the current gear." : "Select a hero."}
            />
          </section>
        </div>

        <aside className="side-panel" aria-label="Selected hero">
          {hero ? (
            <>
              <div className="hero-head">
                <Portrait code={game.heroes[hero.name]?.code} name={hero.name} size={44} />
                <div>
                  <h2>{hero.name}</h2>
                  <p className="muted">
                    {hero.artifactName && hero.artifactName !== "None" ? `${hero.artifactName} +${hero.artifactLevel}` : "No artifact set"}
                    {hero.imprintNumber && hero.imprintNumber !== "None" ? ` · imprint ${imprintChoices(game.heroes[hero.name]).find((choice) => choice.value === String(hero.imprintNumber))?.label ?? hero.imprintNumber}` : ""}
                  </p>
                </div>
              </div>
              <div className="panel-actions hero-actions">
                <button type="button" className="button primary" onClick={() => onOptimize(hero.id)}>
                  <WandSparkles size={14} aria-hidden="true" /> Optimize
                </button>
                <button type="button" className="button" disabled={busy} onClick={() => setDialog("bonus")}>
                  <SlidersHorizontal size={14} aria-hidden="true" /> Bonus stats
                </button>
                <button type="button" className="button" disabled={busy} onClick={() => setDialog("mods")}>
                  <Gem size={14} aria-hidden="true" /> Substat mods
                </button>
                <ConfirmButton
                  className="button remove-hero"
                  disabled={busy}
                  title={`Remove ${hero.name} from the app. Their gear stays.`}
                  confirm={<Trash2 size={14} aria-label={`Click again to remove ${hero.name}`} />}
                  onConfirm={() =>
                    void act(`${hero.name} removed`, async () => {
                      await engine.removeHero(hero.id);
                      localStorage.removeItem(SELECTED_HERO);
                      setHeroId(null);
                      setBuildId(null);
                    })
                  }
                >
                  <Trash2 size={14} aria-label="Remove hero" />
                </ConfirmButton>
              </div>
              <div className="targets-block">
                <h2 className="panel-label">
                  Targets
                  {checks.some((check) => !check.met) && <span className="work-note">{checks.filter((check) => !check.met).length} short</span>}
                  {checks.length > 0 && checks.every((check) => check.met) && <span className="targets-met">all met</span>}
                  {checks.length === 0 && <span className="targets-none">none set</span>}
                  <button type="button" className="ghost-button" disabled={busy} title="Set the least this hero should have of each stat" onClick={() => setDialog("targets")}>
                    {checks.length === 0 ? "Set" : "Edit"}
                  </button>
                </h2>
                {checks.length > 0 && (
                  <dl className="targets-list">
                    {checks.map((check) => (
                      <div key={check.key} data-met={check.met || undefined} title={check.met ? `${check.name}: target met` : `${check.name}: ${(check.want - check.have).toLocaleString()}${check.unit} short of the target`}>
                        <dt>{check.name}</dt>
                        <dd>
                          <b>
                            {check.have.toLocaleString()}
                            {check.unit}
                          </b>
                          {" / "}
                          {check.want.toLocaleString()}
                          {check.unit}
                          {check.met && <Check size={12} aria-label="met" />}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
              <h2 className="panel-label">
                {build ? `Build: ${build.name || "Unnamed"}` : "Current gear"}
                {!build && gearWork.has(hero.id) && (
                  <span className="work-note" title="Do these in the game, then import again or edit the piece on the Gear screen">
                    {describeWork(gearWork.get(hero.id))}
                  </span>
                )}
              </h2>
              <div className="item-grid">
                {pieces.map((item, index) => (
                  <ItemCard key={SLOTS[index]} item={item} slot={SLOTS[index]} reforged={reforged} heroes={roster.heroes} game={game} heroId={hero.id} />
                ))}
              </div>
              <div className="panel-actions">
                <button type="button" className="button" disabled={busy || !present.some((item) => item.equippedById)} onClick={() => void act("Gear unequipped", () => engine.unequip(ids))}>
                  <UserMinus size={14} aria-hidden="true" /> Unequip
                </button>
                <button type="button" className="button" disabled={busy || !present.some((item) => !item.locked)} onClick={() => void act("Gear locked", () => engine.lock(ids))}>
                  <Lock size={14} aria-hidden="true" /> Lock
                </button>
                <button type="button" className="button" disabled={busy || !present.some((item) => item.locked)} onClick={() => void act("Gear unlocked", () => engine.unlock(ids))}>
                  <LockOpen size={14} aria-hidden="true" /> Unlock
                </button>
              </div>
              {lastEquip && (
                <button type="button" className="ghost-button undo-equip" disabled={busy} title="Put the gear back as it was before the last equip: every piece returns to who wore it" onClick={undoEquip}>
                  <Undo2 size={14} aria-hidden="true" /> Undo equip on {lastEquip.heroName}
                </button>
              )}
            </>
          ) : (
            <p className="muted">Select a hero to see their gear and saved builds.</p>
          )}
        </aside>
      </div>

      {comparing && hero && (
        <CompareDialog
          hero={hero}
          pins={comparing.flatMap((key) => builds.filter((entry) => gearKey(entry) === key).slice(0, 1)).map((entry) => savedPin(entry, reforged))}
          saved={builds}
          itemsById={itemsById}
          heroes={roster.heroes}
          game={game}
          reforged={reforged}
          useTitle="Pick this build in the saved builds list, where it can be equipped, renamed or removed"
          onAdd={(entry) => setComparing((keys) => keys && (keys.length >= MAX_PINS ? keys : [...keys, gearKey(entry)]))}
          onUnpin={(pin) => setComparing((keys) => keys && keys.filter((key) => key !== pin.key))}
          onUse={(pin) => {
            const picked = builds.find((entry) => gearKey(entry) === pin.key);
            setBuildId(picked ? buildKey(picked) : null);
            setRenaming(null);
            setComparing(null);
          }}
          onClose={() => setComparing(null)}
        />
      )}
      {dialog === "targets" && hero && (
        <TargetsDialog
          hero={hero}
          onClose={() => setDialog(null)}
          onSave={(targets) => {
            setDialog(null);
            void act(Object.keys(targets).length > 0 ? "Targets saved" : "Targets cleared", () => engine.setStatTargets(hero.id, targets));
          }}
        />
      )}
      {dialog === "bonus" && hero && (
        <BonusDialog
          hero={hero}
          game={game}
          onClose={() => setDialog(null)}
          onSave={(form: BonusForm) => {
            setDialog(null);
            void act("Bonus stats saved", async () => {
              await engine.setBonusStats(bonusRequest(form, hero.id, game.heroes[hero.name], game));
              await engine.setSkillOptions(skillOptionsRequest(form, hero.id, game.heroes[hero.name]));
            });
          }}
        />
      )}
      {dialog === "mods" && hero && (
        <ModsDialog
          heroName={hero.name}
          settings={modSettings(hero)}
          onClose={() => setDialog(null)}
          onSave={(settings: ModSettings) => {
            setDialog(null);
            void act("Substat mods saved", () => engine.setModSettings(hero.id, settings));
          }}
        />
      )}
    </div>
  );
}

function AddHero({ game, disabled, onAdd }: { game: GameData; disabled: boolean; onAdd: (name: string) => void }) {
  const [text, setText] = useState("");
  const names = useMemo(() => Object.keys(game.heroes).sort(), [game]);
  const matches = names.filter((name) => name.toLowerCase().includes(text.toLowerCase())).slice(0, 60);
  return (
    <Popover
      className="add-hero"
      align="right"
      button={
        <>
          <Plus size={14} aria-hidden="true" /> Add hero
        </>
      }
    >
      {(close) => (
        <>
          <label className="search-field">
            <Search size={14} aria-hidden="true" />
            <input type="search" autoFocus placeholder="Hero name" aria-label="Hero name" value={text} onChange={(event) => setText(event.target.value)} />
          </label>
          <ul className="hero-options">
            {matches.map((name) => (
              <li key={name}>
                <button
                  type="button"
                  className="hero-option"
                  disabled={disabled}
                  onClick={() => {
                    onAdd(name);
                    close();
                  }}
                >
                  <Portrait code={game.heroes[name].code} name={name} size={28} />
                  <span className="hero-name">{name}</span>
                  <ElementIcon attribute={game.heroes[name].attribute} size={15} />
                  <ClassIcon role={game.heroes[name].role} size={15} />
                </button>
              </li>
            ))}
            {matches.length === 0 && <li className="muted">No hero by that name.</li>}
          </ul>
        </>
      )}
    </Popover>
  );
}
