import { useEffect, useRef, useState } from "react";
import { STAT_NAME } from "../optimizer/icons";
import { setLabel } from "../optimizer/sets";
import type { Hero, Item } from "../optimizer/types";
import { fixedMain, formFromItem, GEAR_STATS, gearFormProblem, itemFromForm, RANKS, SETS, SLOTS, type GearForm } from "./logic";
import { Toast } from "../shared/Toast";

export type GearDialogMode = "add" | "edit" | "duplicate" | "reforge";
const TITLE: Record<GearDialogMode, string> = { add: "Add gear", edit: "Edit gear", duplicate: "Duplicate gear", reforge: "Reforge gear" };

/** The form for adding, editing, duplicating or reforging one piece. */
export function GearDialog({ mode, item, heroes, onSave, onClose }: { mode: GearDialogMode; item: Item | null; heroes: Hero[]; onSave: (item: Item, equippedById: string) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState<GearForm>(() => formFromItem(item, mode === "reforge"));
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const set = <K extends keyof GearForm>(key: K, value: GearForm[K]) => setForm((current) => ({ ...current, [key]: value }));
  const setSubstat = (index: number, change: Partial<GearForm["substats"][number]>) =>
    setForm((current) => ({
      ...current,
      // Only one substat on a piece can be a modded one
      substats: current.substats.map((substat, at) => (at === index ? { ...substat, ...change } : change.modified ? { ...substat, modified: false } : substat)),
    }));
  const sortedHeroes = [...heroes].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <dialog ref={dialog} closedby="any" className="form-dialog" aria-labelledby="gear-dialog-title" onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          const found = gearFormProblem(form);
          setProblem(found);
          if (!found) onSave(itemFromForm(form, item, mode === "edit" || mode === "reforge"), form.equippedById);
        }}
      >
        <h2 id="gear-dialog-title">{TITLE[mode]}</h2>
        <div className="form-grid">
          <label>
            <span>Type</span>
            <select
              className="select"
              value={form.gear}
              onChange={(event) => {
                const gear = event.target.value as GearForm["gear"];
                const main = fixedMain(gear);
                setForm((current) => ({ ...current, gear, main: main ? { ...current.main, type: main } : current.main }));
              }}
            >
              <option value="">Choose…</option>
              {SLOTS.map((slot) => (
                <option key={slot}>{slot}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Set</span>
            <select className="select" value={form.set} onChange={(event) => set("set", event.target.value)}>
              <option value="">Choose…</option>
              {[...SETS].sort().map((name) => (
                <option key={name} value={name}>
                  {setLabel(name)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Rank</span>
            <select className="select" value={form.rank} onChange={(event) => set("rank", event.target.value)}>
              {RANKS.map((rank) => (
                <option key={rank}>{rank}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Level</span>
            <input className="text-field" inputMode="numeric" value={form.level} onChange={(event) => set("level", event.target.value.replace(/\D/g, "").slice(0, 2))} />
          </label>
          <label>
            <span>Enhance</span>
            <input className="text-field" inputMode="numeric" value={form.enhance} onChange={(event) => set("enhance", event.target.value.replace(/\D/g, "").slice(0, 2))} />
          </label>
          <label>
            <span>Source</span>
            <select className="select" value={form.material} onChange={(event) => set("material", event.target.value)}>
              <option value="">Not set</option>
              <option>Hunt</option>
              <option>Conversion</option>
            </select>
          </label>
          <label className="wide">
            <span>Equipped by</span>
            <select className="select" value={form.equippedById} onChange={(event) => set("equippedById", event.target.value)}>
              <option value="">Nobody</option>
              {sortedHeroes.map((hero) => (
                <option key={hero.id} value={hero.id}>
                  {hero.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="stat-form">
          <span className="stat-form-label">Main stat</span>
          <select className="select" aria-label="Main stat" value={form.main.type} disabled={!!fixedMain(form.gear)} onChange={(event) => set("main", { ...form.main, type: event.target.value })}>
            <option value="">Choose…</option>
            {GEAR_STATS.map((stat) => (
              <option key={stat} value={stat}>
                {STAT_NAME[stat]}
              </option>
            ))}
          </select>
          <input className="text-field" inputMode="numeric" aria-label="Main stat value" value={form.main.value} onChange={(event) => set("main", { ...form.main, value: event.target.value.replace(/\D/g, "").slice(0, 5) })} />
          <span />
          {form.substats.map((substat, index) => (
            <div className="stat-form-row" key={index}>
              <span className="stat-form-label">Substat {index + 1}</span>
              <select className="select" aria-label={`Substat ${index + 1}`} value={substat.type} onChange={(event) => setSubstat(index, { type: event.target.value })}>
                <option value="">None</option>
                {GEAR_STATS.map((stat) => (
                  <option key={stat} value={stat}>
                    {STAT_NAME[stat]}
                  </option>
                ))}
              </select>
              <input className="text-field" inputMode="numeric" aria-label={`Substat ${index + 1} value`} value={substat.value} onChange={(event) => setSubstat(index, { value: event.target.value.replace(/\D/g, "").slice(0, 5) })} />
              <label className="check" title="This substat was put on by a modification gem">
                <input type="checkbox" checked={substat.modified} onChange={(event) => setSubstat(index, { modified: event.target.checked })} /> Modded
              </label>
            </div>
          ))}
        </div>

        <div className="form-checks">
          <label className="check">
            <input type="checkbox" checked={form.locked} onChange={(event) => set("locked", event.target.checked)} /> Locked
          </label>
          <label className="check" title="Leave this piece out of substat mod searches">
            <input type="checkbox" checked={form.disableMods} onChange={(event) => set("disableMods", event.target.checked)} /> Don't mod this piece
          </label>
        </div>

        <Toast problem={problem} onDismiss={() => setProblem(null)} within={dialog.current} />
        <div className="dialog-actions">
          <button type="button" className="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="button primary">
            {mode === "add" || mode === "duplicate" ? "Add" : "Save"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
