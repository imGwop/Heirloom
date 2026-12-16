import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { STAT_NAME } from "./icons";
import { MOD_STATS, type ModSettings } from "./mods";

type ListKey = "keepStats" | "ignoreStats" | "discardStats";
const LISTS: { key: ListKey; title: string; hint: string }[] = [
  { key: "keepStats", title: "Wanted substats", hint: "A gem may add these" },
  { key: "ignoreStats", title: "Don't change", hint: "Never replaced or added" },
  { key: "discardStats", title: "Unwanted substats", hint: "A gem may replace these" },
];
const QUALITIES = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

/** The hero's substat mod options: how gems roll, and which substats may be swapped for which. */
export function ModsDialog({ heroName, settings, onSave, onClose }: { heroName: string; settings: ModSettings; onSave: (settings: ModSettings) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(settings);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<ListKey | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const move = (stat: string, to: ListKey) =>
    setDraft((current) => {
      const next = { ...current };
      for (const { key } of LISTS) next[key] = current[key].filter((entry) => entry !== stat);
      next[to] = [...next[to], stat];
      return next;
    });
  const shift = (stat: string, from: number, by: number) => {
    const target = LISTS[from + by];
    if (target) move(stat, target.key);
  };

  return (
    <dialog ref={dialog} closedby="any" className="mods-dialog" aria-labelledby="mods-title" onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(draft);
        }}
      >
        <h2 id="mods-title">Substat mods for {heroName}</h2>
        <div className="mods-body">
          <div className="mods-options">
            <h3>Options</h3>
            <label>
              <span>Limit rolls</span>
              <select className="select" value={draft.limitRolls} onChange={(event) => setDraft({ ...draft, limitRolls: Number(event.target.value) })}>
                {[1, 2, 3, 4, 5, 6].map((rolls) => (
                  <option key={rolls} value={rolls}>
                    {rolls}
                  </option>
                ))}
              </select>
              <small>Only substats with this many rolls or fewer are replaced. 1 replaces only substats that never got enhanced. More than 2 is rarely worth it and makes the search much bigger.</small>
            </label>
            <label>
              <span>Mod grade</span>
              <select className="select" value={draft.modGrade} onChange={(event) => setDraft({ ...draft, modGrade: event.target.value as ModSettings["modGrade"] })}>
                <option value="lesser">Lesser</option>
                <option value="greater">Greater</option>
              </select>
              <small>Use Greater or Lesser gem values.</small>
            </label>
            <label>
              <span>Roll quality</span>
              <select className="select" value={draft.rollQuality} onChange={(event) => setDraft({ ...draft, rollQuality: Number(event.target.value) })}>
                {QUALITIES.map((quality) => (
                  <option key={quality} value={quality}>
                    {quality === 0 ? "Min" : quality === 100 ? "Max" : `${quality}%`}
                  </option>
                ))}
              </select>
              <small>Where the new substat lands between the gem's lowest and highest roll. In the game it is random.</small>
            </label>
            <label>
              <span>Wanted stats</span>
              <select className="select" value={draft.keepStatOptions} onChange={(event) => setDraft({ ...draft, keepStatOptions: event.target.value as ModSettings["keepStatOptions"] })}>
                <option value="neverReplace">Never replace wanted stats</option>
                <option value="replace">Allow replacing wanted with wanted</option>
              </select>
              <small>When allowed, a wanted substat can be swapped too: a low speed roll for a better one, say.</small>
            </label>
          </div>

          <div className="mods-lists">
            <h3>
              Substat selections <span className="hint">Drag a stat between columns, or use its arrows</span>
            </h3>
            <div className="mods-columns">
              {LISTS.map(({ key, title, hint }, column) => (
                <div
                  key={key}
                  className="mods-column"
                  data-over={over === key || undefined}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setOver(key);
                  }}
                  onDragLeave={() => setOver((current) => (current === key ? null : current))}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (dragged) move(dragged, key);
                    setDragged(null);
                    setOver(null);
                  }}
                >
                  <h4>{title}</h4>
                  <p className="hint">{hint}</p>
                  <ul aria-label={title}>
                    {MOD_STATS.filter((stat) => draft[key].includes(stat)).map((stat) => (
                      <li key={stat} draggable onDragStart={() => setDragged(stat)} onDragEnd={() => (setDragged(null), setOver(null))} data-dragged={dragged === stat || undefined}>
                        <button type="button" className="icon-button" disabled={column === 0} aria-label={`Move ${STAT_NAME[stat] ?? stat} to ${LISTS[column - 1]?.title ?? ""}`} onClick={() => shift(stat, column, -1)}>
                          <ChevronLeft size={14} aria-hidden="true" />
                        </button>
                        <span>{STAT_NAME[stat] ?? stat}</span>
                        <button type="button" className="icon-button" disabled={column === LISTS.length - 1} aria-label={`Move ${STAT_NAME[stat] ?? stat} to ${LISTS[column + 1]?.title ?? ""}`} onClick={() => shift(stat, column, 1)}>
                          <ChevronRight size={14} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="mods-actions">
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
