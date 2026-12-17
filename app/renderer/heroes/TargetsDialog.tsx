import { useEffect, useRef, useState } from "react";
import type { Hero } from "../optimizer/types";
import { heroTargets, TARGET_STATS, targetsFromForm, type StatTargets, type TargetKey } from "./targets";

/** What other players' builds have, offered as targets in the Optimizer's copy of the dialog. */
export interface LibraryTargets {
  /** Which builds the numbers come from, such as "top 25% by GS, 25th pct, 310 builds". */
  from: string;
  /** A stat's value among those builds, rounded to a clean number. Null when unknown. */
  value: (key: TargetKey) => number | null;
  /** The stats this hero is built around. */
  keyStats: TargetKey[];
}

/** The stat goals for a hero: the least they should have of each stat. Blank means no goal. */
export function TargetsDialog({ hero, library, onSave, onClose }: { hero: Hero; library?: LibraryTargets | null; onSave: (targets: StatTargets) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState<Partial<Record<TargetKey, string>>>(() => Object.fromEntries(Object.entries(heroTargets(hero)).map(([key, want]) => [key, String(want)])));
  useEffect(() => {
    dialog.current?.showModal();
    // Typing starts in the first stat, not on a button
    dialog.current?.querySelector("input")?.focus();
  }, []);
  const filled = Object.values(form).some((text) => text?.trim());
  const fromLibrary = (keys: readonly TargetKey[]) => Object.fromEntries(keys.filter((key) => library?.value(key)).map((key) => [key, String(library!.value(key))]));

  return (
    <dialog ref={dialog} closedby="any" className="form-dialog targets-dialog" data-library={library ? true : undefined} aria-labelledby="targets-title" onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(targetsFromForm(form));
        }}
      >
        <h2 id="targets-title">Stat targets for {hero.name}</h2>
        <p className="muted targets-hint">The least {hero.name} should have of each stat. Leave a stat blank for no target. The Heroes list marks heroes whose gear falls short.</p>
        {library && <p className="muted targets-library">Library: {library.from}</p>}
        <div className="targets-grid">
          <span className="targets-heading" />
          <span className="targets-heading">At least</span>
          <span className="targets-heading">Now</span>
          {library && <span className="targets-heading">Library</span>}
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
              {library &&
                (library.value(key) ? (
                  <button type="button" className="ghost-button targets-take" data-key={library.keyStats.includes(key) || undefined} title={`Use ${library.value(key)!.toLocaleString()}${unit} as the ${name.toLowerCase()} target`} onClick={() => setForm({ ...form, ...fromLibrary([key]) })}>
                    {library.value(key)!.toLocaleString()}
                    {unit}
                  </button>
                ) : (
                  <span />
                ))}
            </label>
          ))}
        </div>
        <div className="dialog-actions">
          <button type="button" className="ghost-button targets-clear" disabled={!filled} onClick={() => setForm({})}>
            Clear all
          </button>
          {library && (
            <button type="button" className="ghost-button targets-fill" disabled={library.keyStats.length === 0} title="Takes the highlighted library numbers. Click one number to take just that stat." onClick={() => setForm({ ...form, ...fromLibrary(library.keyStats) })}>
              Fill key stats
            </button>
          )}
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
