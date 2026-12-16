import { Copy, Hammer, Lock, LockOpen, Pencil, Plus, Search, Trash2, UserMinus, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { EngineStatus } from "../../shared/api";
import { BETTER_SPARES_NEEDED, surplusSpares } from "../gear/cleanup";
import { GearDialog, type GearDialogMode } from "../gear/GearDialog";
import { canReforge, ENHANCE_FILTERS, GEAR_STATS, LEVEL_FILTERS, matchesGear, noGearFilters, SETS, SHORT_STAT, SLOTS, STAT_COLUMNS, type GearFilters } from "../gear/logic";
import { ItemCard } from "../optimizer/BuildPanel";
import { engine } from "../optimizer/engine";
import { GearIcon, SetIcon, STAT_NAME } from "../optimizer/icons";
import { setLabel } from "../optimizer/sets";
import type { Item } from "../optimizer/types";
import { ConfirmButton } from "../shared/ConfirmButton";
import { DataTable, type TableColumn } from "../shared/DataTable";
import { Toast } from "../shared/Toast";
import { useRoster } from "../shared/useRoster";

const message = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error));
const scoreTone = (score: number) => (score >= 70 ? "high" : score >= 60 ? "mid" : "low");

export function Gear({ engineStatus }: { engineStatus: EngineStatus }) {
  const roster = useRoster(engineStatus);
  const [filters, setFilters] = useState<GearFilters>(noGearFilters);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ mode: GearDialogMode; item: Item | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Cleanup advice: the spares least worth keeping
  const surplus = useMemo(() => surplusSpares(roster.items, roster.heroes), [roster.items, roster.heroes]);
  const shown = useMemo(() => roster.items.filter((item) => matchesGear(item, filters, surplus)), [roster.items, filters, surplus]);
  const chosen = useMemo(() => roster.items.filter((item) => selected.has(item.id)), [roster.items, selected]);
  const one = chosen.length === 1 ? chosen[0] : null;
  const focus = roster.items.find((item) => item.id === anchor) ?? one;
  const filtered = shown.length !== roster.items.length;

  // Largest value of each stat among the rows shown, for the cell tint
  const maxima = useMemo(() => {
    const most: Record<string, number> = {};
    for (const item of shown) for (const stat of STAT_COLUMNS) most[stat] = Math.max(most[stat] ?? 0, Number(item.augmentedStats?.[stat]) || 0);
    return most;
  }, [shown]);

  const columns = useMemo<TableColumn<Item>[]>(
    () => [
      { key: "set", label: "set", name: "Set", align: "center", width: 40, value: (item) => item.set, render: (item) => (item.set ? <SetIcon set={item.set} size={18} /> : null) },
      { key: "gear", label: "gear", name: "Gear type", align: "center", width: 44, value: (item) => SLOTS.indexOf(item.gear), render: (item) => <GearIcon slot={item.gear} size={16} /> },
      { key: "rank", label: "rank", name: "Rank", align: "left", value: (item) => item.rank },
      { key: "level", label: "lv", name: "Level", value: (item) => item.level },
      { key: "enhance", label: "enh", name: "Enhance", value: (item) => item.enhance, render: (item) => "+" + item.enhance },
      { key: "main", label: "main", name: "Main stat", align: "left", value: (item) => STAT_NAME[item.main?.type] ?? item.main?.type },
      { key: "mainValue", label: "value", name: "Main stat value", value: (item) => item.main?.value },
      ...STAT_COLUMNS.map<TableColumn<Item>>((stat) => ({
        key: stat,
        label: SHORT_STAT[stat].toLowerCase(),
        name: STAT_NAME[stat],
        width: 52,
        value: (item) => Number(item.augmentedStats?.[stat]) || undefined,
        // Tinted like the Optimizer's results: the whole cell, stronger the closer to the best value shown
        background: (item) => {
          const share = (Number(item.augmentedStats?.[stat]) || 0) / ((maxima[stat] ?? 0) || 1);
          return share > 0.3 ? `rgb(var(--heat-good) / ${(((share - 0.3) / 0.7) * 0.24).toFixed(3)})` : undefined;
        },
        render: (item) => <span className="stat-value">{Number(item.augmentedStats?.[stat]) || null}</span>,
      })),
      { key: "score", label: "score", name: "Gear score, with reforged stats", value: (item) => item.reforgedWss, render: (item) => <span data-score={scoreTone(item.reforgedWss)}>{item.reforgedWss}</span> },
      { key: "dps", label: "dscore", name: "Damage score: attack, speed and crit", value: (item) => item.dpsWss },
      { key: "support", label: "sscore", name: "Support score: health, defense, speed and resist", value: (item) => item.supportWss },
      { key: "combat", label: "cscore", name: "Combat score: everything but effectiveness and resist", value: (item) => item.combatWss },
      { key: "equipped", label: "equipped", name: "Equipped by", align: "left", value: (item) => item.equippedByName },
      { key: "locked", label: "lock", name: "Locked", align: "center", width: 40, value: (item) => (item.locked ? 1 : undefined), render: (item) => (item.locked ? <Lock size={12} aria-label="Locked" /> : null) },
    ],
    [maxima],
  );

  function pick(item: Item, event: { ctrl: boolean; shift: boolean; ordered: Item[] }) {
    if (event.shift && anchor) {
      const from = event.ordered.findIndex((entry) => entry.id === anchor);
      const to = event.ordered.indexOf(item);
      if (from > -1) {
        setSelected(new Set(event.ordered.slice(Math.min(from, to), Math.max(from, to) + 1).map((entry) => entry.id)));
        return;
      }
    }
    setAnchor(item.id);
    if (event.ctrl) {
      const next = new Set(selected);
      if (!next.delete(item.id)) next.add(item.id);
      setSelected(next);
    } else setSelected(new Set([item.id]));
  }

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

  const ids = chosen.map((item) => item.id);
  const pieces = (count: number) => (count === 1 ? "1 piece" : `${count.toLocaleString()} pieces`);

  async function saveFromDialog(item: Item, equippedById: string) {
    const current = dialog;
    setDialog(null);
    if (!current) return;
    const adding = current.mode === "add" || current.mode === "duplicate";
    await act(adding ? "Piece added" : current.mode === "reforge" ? "Piece reforged" : "Piece saved", async () => {
      if (adding) await engine.addItems([item]);
      else await engine.editItems([item]);
      if (equippedById) {
        if (adding || equippedById !== current.item?.equippedById) await engine.equip(equippedById, [item.id], true);
      } else if (!adding && current.item?.equippedById) await engine.unequip([item.id]);
      setSelected(new Set([item.id]));
      setAnchor(item.id);
    });
  }

  if (engineStatus.state !== "ready" || roster.state === "loading") {
    return (
      <div className="screen-message" role="status">
        {engineStatus.state === "failed" || engineStatus.state === "stopped" ? "The optimizer engine isn't running. Open Settings to restart it." : "Loading your gear…"}
      </div>
    );
  }
  if (roster.state === "failed" || !roster.game) {
    return (
      <div className="screen-message" role="alert">
        Your gear couldn't be loaded. {roster.message}
      </div>
    );
  }

  const toggle = <K extends keyof GearFilters>(key: K, value: GearFilters[K]) => setFilters((current) => ({ ...current, [key]: current[key] === value ? null : value }));

  return (
    <div className="list-screen">
      <header className="list-bar">
        <h1>Gear</h1>
        <span className="list-count" role="status">
          <span>{filtered ? `${shown.length.toLocaleString()} of ${roster.items.length.toLocaleString()}` : pieces(roster.items.length)}</span>
          {/* Holds the width of the longest count, so the search box doesn't shift as the count changes */}
          <span className="sizer" aria-hidden="true">
            {roster.items.length.toLocaleString()} of {roster.items.length.toLocaleString()}
          </span>
          <span className="sizer" aria-hidden="true">
            {pieces(roster.items.length)}
          </span>
          {chosen.length > 0 && ` · ${chosen.length.toLocaleString()} selected`}
        </span>
        <label className="search-field wide" title="Type any mix of slot, set, stat, hero, rank, +enhance or level, such as: speed boots +15, crit atk% ras, hp% 85 unequipped. Every word has to match.">
          <Search size={14} aria-hidden="true" />
          <input type="search" placeholder="Search, e.g. speed boots +15" aria-label="Search gear" value={filters.search} onChange={(event) => setFilters((current) => ({ ...current, search: event.target.value }))} />
        </label>
        <span className="bar-space" />
        <button type="button" className="button" disabled={busy} onClick={() => setDialog({ mode: "add", item: null })}>
          <Plus size={14} aria-hidden="true" /> Add
        </button>
        <button type="button" className="button" disabled={busy || !one} onClick={() => setDialog({ mode: "edit", item: one })}>
          <Pencil size={14} aria-hidden="true" /> Edit
        </button>
        <button type="button" className="button" disabled={busy || !one || !canReforge(one)} title="Level 85 gear at +15 can be reforged to level 90" onClick={() => setDialog({ mode: "reforge", item: one })}>
          <Hammer size={14} aria-hidden="true" /> Reforge
        </button>
        <button type="button" className="button" disabled={busy || !one} onClick={() => setDialog({ mode: "duplicate", item: one })}>
          <Copy size={14} aria-hidden="true" /> Duplicate
        </button>
        <span className="bar-rule" aria-hidden="true" />
        <button type="button" className="button" disabled={busy || !chosen.some((item) => item.equippedById)} onClick={() => void act(`Unequipped ${pieces(ids.length)}`, () => engine.unequip(ids))}>
          <UserMinus size={14} aria-hidden="true" /> Unequip
        </button>
        <button type="button" className="button" disabled={busy || !chosen.some((item) => !item.locked)} onClick={() => void act(`Locked ${pieces(ids.length)}`, () => engine.lock(ids))}>
          <Lock size={14} aria-hidden="true" /> Lock
        </button>
        <button type="button" className="button" disabled={busy || !chosen.some((item) => item.locked)} onClick={() => void act(`Unlocked ${pieces(ids.length)}`, () => engine.unlock(ids))}>
          <LockOpen size={14} aria-hidden="true" /> Unlock
        </button>
        <ConfirmButton
          disabled={busy || chosen.length === 0}
          confirm={`Remove ${pieces(ids.length)}?`}
          onConfirm={() =>
            void act(`Removed ${pieces(ids.length)}`, async () => {
              await engine.deleteItems(ids);
              setSelected(new Set());
              setAnchor(null);
            })
          }
        >
          <Trash2 size={14} aria-hidden="true" /> Remove
        </ConfirmButton>
      </header>

      <div className="gear-filters" role="group" aria-label="Gear filters">
        <section className="gear-filter">
          <h2>Type</h2>
          <div className="icon-toggles type" role="group" aria-label="Gear type">
            {SLOTS.map((slot) => (
              <button key={slot} type="button" title={slot} aria-label={slot} aria-pressed={filters.slot === slot} onClick={() => toggle("slot", slot)}>
                <GearIcon slot={slot} size={17} />
              </button>
            ))}
          </div>
        </section>
        <section className="gear-filter">
          <h2>Set</h2>
          <div className="icon-toggles sets" role="group" aria-label="Set">
            {SETS.map((name) => (
              <button key={name} type="button" title={setLabel(name)} aria-label={setLabel(name)} aria-pressed={filters.set === name} onClick={() => toggle("set", name)}>
                <SetIcon set={name} size={18} />
              </button>
            ))}
          </div>
        </section>
        <section className="gear-filter">
          <h2>Main stat</h2>
          <div className="chip-toggles" role="group" aria-label="Main stat">
            {STAT_COLUMNS.map((stat) => (
              <button key={stat} type="button" title={STAT_NAME[stat]} aria-pressed={filters.main === stat} onClick={() => toggle("main", stat)}>
                {SHORT_STAT[stat]}
              </button>
            ))}
          </div>
        </section>
        <section className="gear-filter">
          <h2>
            Substats <span className="hint">has all of</span>
          </h2>
          <div className="chip-toggles" role="group" aria-label="Has substats">
            {STAT_COLUMNS.map((stat) => (
              <button
                key={stat}
                type="button"
                title={`Has ${STAT_NAME[stat]}`}
                aria-pressed={filters.substats.includes(stat)}
                onClick={() => setFilters((current) => ({ ...current, substats: current.substats.includes(stat) ? current.substats.filter((entry) => entry !== stat) : [...current.substats, stat] }))}
              >
                {SHORT_STAT[stat]}
              </button>
            ))}
          </div>
        </section>
        <section className="gear-filter more">
          <h2>
            More
            <button type="button" className="ghost-button" disabled={!filtered} onClick={() => setFilters(noGearFilters())}>
              <X size={13} aria-hidden="true" /> Clear all
            </button>
          </h2>
          {/* Each dropdown names itself in its first option, so no label has to fit beside it */}
          <div className="select-grid">
            <label title="Gear level">
              <select className="select" aria-label="Level" value={filters.level ?? ""} onChange={(event) => setFilters((current) => ({ ...current, level: (event.target.value || null) as GearFilters["level"] }))}>
                <option value="">Any level</option>
                {LEVEL_FILTERS.map((level) => (
                  <option key={level} value={level}>
                    {level === "0" ? "Unknown level" : level === "<85" ? "Below level 85" : `Level ${level}`}
                  </option>
                ))}
              </select>
            </label>
            <label title="Enhance level">
              <select className="select" aria-label="Enhance" value={filters.enhance ?? ""} onChange={(event) => setFilters((current) => ({ ...current, enhance: event.target.value === "" ? null : Number(event.target.value) }))}>
                <option value="">Any enhance</option>
                {ENHANCE_FILTERS.map((level) => (
                  <option key={level} value={level}>
                    {level === 15 ? "+15" : `+${level} to +${level + 2}`}
                  </option>
                ))}
              </select>
            </label>
            <label title={`Show only equipped, unequipped or locked gear. Surplus spares are cleanup candidates: finished pieces nobody wears, not locked and in no saved build, where at least ${BETTER_SPARES_NEEDED} other unworn pieces of the same type, set and main stat are better by gear score, damage, support, combat and speed alike.`}>
              <select className="select" aria-label="Show" value={filters.status ?? ""} onChange={(event) => setFilters((current) => ({ ...current, status: (event.target.value || null) as GearFilters["status"] }))}>
                <option value="">All gear</option>
                <option value="equipped">Equipped</option>
                <option value="unequipped">Not equipped</option>
                <option value="locked">Locked</option>
                <option value="surplus">Surplus spares ({surplus.size.toLocaleString()})</option>
              </select>
            </label>
            <label title="Pieces that could gain this substat from a modification gem">
              <select className="select" aria-label="Can mod to" value={filters.modTo ?? ""} onChange={(event) => setFilters((current) => ({ ...current, modTo: event.target.value || null }))}>
                <option value="">Any mod</option>
                {GEAR_STATS.map((stat) => (
                  <option key={stat} value={stat}>
                    Mod to {STAT_NAME[stat]}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>
      </div>

      <Toast
        problem={problem}
        notice={notice}
        onDismiss={() => {
          setProblem(null);
          setNotice(null);
        }}
      />

      <div className="list-body">
        <DataTable
          label="Gear"
          columns={columns}
          rows={shown}
          rowId={(item) => item.id}
          selected={selected}
          onSelect={pick}
          onActivate={(item) => setDialog({ mode: "edit", item })}
          initialSort={{ key: "score", order: "desc" }}
          empty={roster.items.length === 0 ? "No gear yet. Import it from the game, or add a piece." : "No gear matches these filters."}
        />
        <aside className="side-panel narrow" aria-label="Selected piece">
          <h2>{chosen.length > 1 ? `${chosen.length.toLocaleString()} pieces selected` : "Selected piece"}</h2>
          {focus ? (
            <>
              <ItemCard item={focus} slot={focus.gear} reforged={false} heroes={roster.heroes} game={roster.game} heroId="" />
              {focus.name && focus.name !== "Unknown" && <p className="muted">{focus.name}</p>}
              {canReforge(focus) && <p className="muted">Reforged to level 90, this piece scores {focus.reforgedWss}.</p>}
              {surplus.has(focus.id) && (
                <p className="cleanup-note">
                  Surplus: of your {surplus.get(focus.id)!.spares} unworn pieces of this type, set and main stat, at least {surplus.get(focus.id)!.better} are better whether you go by gear score, damage, support, combat or speed. A candidate to sell or extract.
                </p>
              )}
              <p className="muted">Ctrl-click or Shift-click to select several pieces. Double-click a piece to edit it.</p>
            </>
          ) : (
            <p className="muted">Select a piece to see it here.</p>
          )}
        </aside>
      </div>

      {dialog && <GearDialog mode={dialog.mode} item={dialog.item} heroes={roster.heroes} onSave={(item, equippedById) => void saveFromDialog(item, equippedById)} onClose={() => setDialog(null)} />}
    </div>
  );
}
