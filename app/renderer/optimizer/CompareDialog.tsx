import { PinOff, X } from "lucide-react";
import { Fragment, useEffect, useRef } from "react";
import type { GameData } from "../../shared/api";
import { buildKey, CraftedCard, ItemCard } from "./BuildPanel";
import { GearIcon, SetIcon } from "./icons";
import { withMod } from "./mods";
import { COLUMNS, type Column } from "./ResultsTable";
import { completedSets } from "./sets";
import { COLUMN_TIP } from "./tips";
import { SLOTS, type Hero, type Item, type ResultRow, type SavedBuild } from "./types";

/** A build kept aside to compare: the row as the search rated it, and whether that was with reforged stats. */
export interface Pin {
  key: string;
  row: ResultRow;
  reforged: boolean;
  /** The search it came from. A pin outlives its search, so its row id may mean another build by now. */
  execution: string | null;
  /** Set for one of the hero's saved builds, which goes by its own name rather than a number. */
  saved?: { name: string };
}

export const MAX_PINS = 3;

/** A saved build as a column of the comparison. */
export function savedPin(build: SavedBuild, reforged: boolean): Pin {
  return { key: buildKey(build), row: { ...build, id: "saved", sets: build.sets ?? [], modIds: [] }, reforged, execution: null, saved: { name: build.name || "Unnamed" } };
}

const GROUPS: { group: Column["group"]; title: string }[] = [
  { group: "stats", title: "Stats" },
  { group: "ratings", title: "Ratings" },
  { group: "damage", title: "Damage" },
];
const PERCENT = new Set(["cr", "cd", "eff", "res"]);

/** A build's piece for a slot, with the substat mod the build puts on it. */
function pieceOf(row: ResultRow, slot: string, itemsById: Map<string, Item>): { item: Item | undefined; id: string } {
  const at = row.items.findIndex((id) => itemsById.get(id)?.gear === slot);
  const item = itemsById.get(row.items[at]);
  const mod = row.mods?.[at];
  return { item: item && withMod(item, mod), id: item ? item.id + (mod ? ":" + JSON.stringify(mod) : "") : "" };
}

interface Props {
  hero: Hero;
  pins: Pin[];
  itemsById: Map<string, Item>;
  heroes: Hero[];
  game: GameData;
  /** Whether what the hero wears now is shown at its reforged stats, as the rest of the screen shows it. */
  reforged: boolean;
  /** The hero's saved builds, offered to add to the comparison. */
  saved?: SavedBuild[];
  onAdd?: (build: SavedBuild) => void;
  /** What Select does with a build, for its tooltip. */
  useTitle?: string;
  onUse: (pin: Pin) => void;
  onUnpin: (pin: Pin) => void;
  onClose: () => void;
}

/** The pinned builds beside each other and beside what the hero wears now: every stat and rating, then the six pieces. */
export function CompareDialog({ hero, pins, itemsById, heroes, game, reforged, saved = [], onAdd, useTitle = "Show this build in the Selected build panel, where it can be equipped, saved or locked", onUse, onUnpin, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const several = pins.length > 1;
  // Saved builds not in the comparison yet
  const shown = new Set(pins.map((pin) => pin.key));
  const addable = onAdd ? saved.filter((build) => !shown.has(buildKey(build))) : [];
  const full = pins.length >= MAX_PINS;
  // Numbers count only the builds that have no name of their own
  let numbered = 0;
  const labels = pins.map((pin) => pin.saved?.name ?? `Build ${++numbered}`);
  return (
    <dialog ref={dialog} closedby="any" className="compare-dialog" aria-labelledby="compare-title" onClose={onClose} style={{ ["--builds" as string]: Math.max(pins.length + 1, 2) }}>
      <header className="compare-head">
        <h2 id="compare-title">
          Compare builds <span className="hint">{hero.name}</span>
        </h2>
        {addable.length > 0 && (
          <select
            className="select compare-add"
            aria-label="Add a saved build to the comparison"
            title={full ? `${MAX_PINS} builds are compared already. Take one out first.` : `Add one of ${hero.name}'s saved builds to the comparison`}
            disabled={full}
            value=""
            onChange={(event) => {
              const build = addable.find((entry) => buildKey(entry) === event.target.value);
              if (build) onAdd?.(build);
            }}
          >
            <option value="">Add saved build…</option>
            {addable.map((build) => (
              <option key={buildKey(build)} value={buildKey(build)}>
                {build.name || "Unnamed"} · {(build.spd ?? 0).toLocaleString()} spd · {(build.cp ?? 0).toLocaleString()} cp
              </option>
            ))}
          </select>
        )}
        <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="compare-scroll">
        <table className="compare-table">
          <thead>
            <tr>
              <td />
              <th scope="col">
                <span className="compare-name">Now</span>
                <span className="compare-note">What {hero.name} wears</span>
              </th>
              {pins.map((pin, index) => {
                const fresh = pin.row.items.filter((id) => itemsById.get(id) && itemsById.get(id)?.equippedById !== hero.id).length + (pin.row.craft ? 1 : 0);
                return (
                  <th key={pin.key} scope="col">
                    <span className="compare-name">
                      <span className="compare-label">{labels[index]}</span>
                      <span className="compare-sets">
                        {completedSets(pin.row.sets ?? []).map((set, at) => (
                          <SetIcon key={at} set={set} size={18} />
                        ))}
                      </span>
                    </span>
                    <span className="compare-note">
                      {pin.saved ? "Saved build · " : ""}
                      {fresh === 0 ? (pin.saved ? "equipped" : "Already equipped") : `${fresh} new ${fresh === 1 ? "piece" : "pieces"}`}
                    </span>
                    <span className="compare-actions">
                      <button type="button" className="button" title={useTitle} onClick={() => onUse(pin)}>
                        Select
                      </button>
                      <button type="button" className="icon-button" aria-label={`Take ${labels[index]} out of the comparison`} title="Take this build out of the comparison" onClick={() => onUnpin(pin)}>
                        <PinOff size={14} aria-hidden="true" />
                      </button>
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {GROUPS.map(({ group, title }) => (
              <Fragment key={group}>
                <tr className="compare-group">
                  <th scope="rowgroup" colSpan={pins.length + 2}>
                    {title}
                  </th>
                </tr>
                {COLUMNS.filter((column) => column.group === group && column.key !== "eq").map((column) => {
                  const now = hero[column.key] ?? 0;
                  const values = pins.map((pin) => pin.row[column.key] ?? 0);
                  const better = (a: number, b: number) => (column.lowerIsBetter ? a < b : a > b);
                  const best = values.reduce((top, value) => (better(value, top) ? value : top), values[0] ?? 0);
                  const differ = values.some((value) => value !== values[0]);
                  const unit = PERCENT.has(column.key) ? "%" : "";
                  return (
                    <tr key={column.key}>
                      <th scope="row" title={COLUMN_TIP[column.key]}>
                        {column.name}
                      </th>
                      <td className="compare-now">{now.toLocaleString() + unit}</td>
                      {values.map((value, index) => (
                        <td key={pins[index].key} data-change={value === now ? undefined : better(value, now) ? "up" : "down"} data-best={(several && differ && value === best) || undefined}>
                          {value.toLocaleString() + unit}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
            <tr className="compare-group">
              <th scope="rowgroup" colSpan={pins.length + 2}>
                Gear
              </th>
            </tr>
            {SLOTS.map((slot) => {
              const pieces = pins.map((pin) => pieceOf(pin.row, slot, itemsById));
              // A piece the hero already wears, unchanged: nothing to do for it, so it steps back and the changes stand out
              const worn = hero.equipment?.[slot]?.id;
              return (
                <tr key={slot} className="compare-gear">
                  <th scope="row">
                    <GearIcon slot={slot} size={16} /> {slot}
                  </th>
                  <td>
                    <ItemCard item={hero.equipment?.[slot]} slot={slot} reforged={reforged} heroes={heroes} game={game} heroId={hero.id} />
                  </td>
                  {pins.map((pin, index) => (
                    <td key={pin.key} data-kept={(pin.row.craft?.gear !== slot && !!worn && pieces[index].id === worn) || undefined} title={pin.row.craft?.gear !== slot && !!worn && pieces[index].id === worn ? "The piece the hero already wears" : undefined}>
                      {pin.row.craft?.gear === slot ? <CraftedCard craft={pin.row.craft} /> : <ItemCard item={pieces[index].item} slot={slot} reforged={pin.reforged} heroes={heroes} game={game} heroId={hero.id} compare />}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </dialog>
  );
}
