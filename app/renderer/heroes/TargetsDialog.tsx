import { useEffect, useRef, useState } from "react";
import type { Hero } from "../optimizer/types";
import { heroTargets, TARGET_STATS, targetsFromForm, type StatTargets, type TargetKey } from "./targets";

/** The stat goals for a hero: the least they should have of each stat. Blank means no goal. */
export function TargetsDialog({ hero, onSave, onClose }: { hero: Hero; onSave: (targets: StatTargets) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState<Partial<Record<TargetKey, string>>>(() => Object.fromEntries(Object.entries(heroTargets(hero)).map(([key, want]) => [key, String(want)])));
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const filled = Object.values(form).some((text) => text?.trim());

  return (
    <dialog ref={dialog} closedby="any" className="form-dialog targets-dialog" aria-labelledby="targets-title" onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(targetsFromForm(form));
        }}
      >
        <h2 id="targets-title">Stat targets for {hero.name}</h2>
        <p className="muted targets-hint">The least {hero.name} should have of each stat. Leave a stat blank for no target. The Heroes list marks heroes whose gear falls short.</p>
        <div className="targets-grid">
          <span className="targets-heading" />
          <span className="targets-heading">At least</span>
          <span className="targets-heading">Now</span>
          {TARGET_STATS.map(({ key, name, unit }) => (
            <label key={key}>
              <span>{name}</span>
              <input
                className="text-field"
                inputMode="numeric"
                placeholder="No target"
                value={form[key] ?? ""}
                onChange={(event) => setForm({ ...form, [key]: event.target.value.replace(/[^0-9]/g, "").slice(0, 6) })}
              />
              <span className="targets-now">
                {(Number(hero[key]) || 0).toLocaleString()}
                {unit}
              </span>
            </label>
          ))}
        </div>
        <div className="dialog-actions">
          <button type="button" className="ghost-button targets-clear" disabled={!filled} onClick={() => setForm({})}>
            Clear all
          </button>
          <button type="button" className="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="button primary">
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
