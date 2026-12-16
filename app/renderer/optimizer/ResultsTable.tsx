import { ArrowDown, ArrowUp, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Pin } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { GearIcon, SetIcon } from "./icons";
import { completedSets } from "./sets";
import type { Hero, RatingKey, ResultRow } from "./types";

export interface Column {
  key: RatingKey;
  label: string;
  name: string;
  group: "stats" | "ratings" | "damage";
  /** True when a lower number is the better one. */
  lowerIsBetter?: boolean;
}

import { COLUMN_TIP } from "./tips";

export const COLUMNS: Column[] = [
  { key: "atk", label: "atk", name: "Attack", group: "stats" },
  { key: "def", label: "def", name: "Defense", group: "stats" },
  { key: "hp", label: "hp", name: "Health", group: "stats" },
  { key: "spd", label: "spd", name: "Speed", group: "stats" },
  { key: "cr", label: "cr", name: "Crit chance", group: "stats" },
  { key: "cd", label: "cd", name: "Crit damage", group: "stats" },
  { key: "eff", label: "eff", name: "Effectiveness", group: "stats" },
  { key: "res", label: "res", name: "Effect resistance", group: "stats" },
  { key: "cp", label: "cp", name: "Combat power", group: "ratings" },
  { key: "hpps", label: "hps", name: "Health times speed", group: "ratings" },
  { key: "ehp", label: "ehp", name: "Effective health", group: "ratings" },
  { key: "ehpps", label: "ehps", name: "Effective health times speed", group: "ratings" },
  { key: "dmg", label: "dmg", name: "Average damage", group: "damage" },
  { key: "dmgps", label: "dmgs", name: "Damage times speed", group: "damage" },
  { key: "mcdmg", label: "mcd", name: "Max crit damage", group: "damage" },
  { key: "mcdmgps", label: "mcds", name: "Max crit damage times speed", group: "damage" },
  { key: "dmgh", label: "dmgh", name: "Damage from health", group: "damage" },
  { key: "dmgd", label: "dmgd", name: "Damage from defense", group: "damage" },
  { key: "s1", label: "s1", name: "Skill 1 damage", group: "damage" },
  { key: "s2", label: "s2", name: "Skill 2 damage", group: "damage" },
  { key: "s3", label: "s3", name: "Skill 3 damage", group: "damage" },
  { key: "score", label: "gs", name: "Gear score", group: "ratings" },
  { key: "bs", label: "bs", name: "Build score", group: "ratings" },
  { key: "eq", label: "eq", name: "Pieces already equipped", group: "ratings" },
  { key: "upgrades", label: "upg", name: "Pieces still to upgrade", group: "ratings", lowerIsBetter: true },
];

export type ColumnView = "all" | Column["group"];
export interface Sort {
  key: RatingKey;
  order: "asc" | "desc";
}

export const PAGE_SIZE = 500;

/** Green for the best of a column on this page, red for the worst; the middle stays plain so the ends stand out. */
function tint(value: number, range: { min: number; max: number } | undefined, lowerIsBetter: boolean | undefined): string | undefined {
  if (!range || range.min === range.max) return undefined;
  let share = (value - range.min) / (range.max - range.min);
  if (lowerIsBetter) share = 1 - share;
  if (share > 0.6) return `rgb(var(--heat-good) / ${(((share - 0.6) / 0.4) * 0.24).toFixed(3)})`;
  if (share < 0.3) return `rgb(var(--heat-bad) / ${(((0.3 - share) / 0.3) * 0.14).toFixed(3)})`;
  return undefined;
}

interface Props {
  rows: ResultRow[];
  total: number;
  page: number;
  onPage: (page: number) => void;
  sort: Sort | null;
  onSort: (sort: Sort | null) => void;
  view: ColumnView;
  hero: Hero | null;
  selectedId: string | null;
  onSelect: (row: ResultRow | null) => void;
  loading: boolean;
  empty: React.ReactNode;
  /** True for a build that is pinned for comparing. */
  isPinned: (row: ResultRow) => boolean;
}

export function ResultsTable({ rows, total, page, onPage, sort, onSort, view, hero, selectedId, onSelect, loading, empty, isPinned }: Props) {
  const columns = view === "all" ? COLUMNS : COLUMNS.filter((column) => column.group === view);
  const body = useRef<HTMLTableSectionElement>(null);
  const ranges = useMemo(() => {
    const result: Partial<Record<RatingKey, { min: number; max: number }>> = {};
    for (const column of COLUMNS) {
      let min = Infinity;
      let max = -Infinity;
      for (const row of rows) {
        const value = row[column.key] ?? 0;
        if (value < min) min = value;
        if (value > max) max = value;
      }
      if (rows.length) result[column.key] = { min, max };
    }
    return result;
  }, [rows]);

  useEffect(() => {
    body.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const cycleSort = (key: RatingKey) => {
    // Best first, then worst first, then back to the engine's order
    if (sort?.key !== key) onSort({ key, order: "desc" });
    else if (sort.order === "desc") onSort({ key, order: "asc" });
    else onSort(null);
  };
  const move = (step: number) => {
    const index = rows.findIndex((row) => row.id === selectedId);
    const next = rows[Math.min(rows.length - 1, Math.max(0, index + step))];
    if (next) onSelect(next);
  };

  return (
    <div className="results">
      <div
        className="table-scroll"
        tabIndex={0}
        aria-label="Builds found. Use the arrow keys to move between them."
        data-loading={loading || undefined}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") move(1);
          else if (event.key === "ArrowUp") move(-1);
          else return;
          event.preventDefault();
        }}
      >
        <table>
          <thead>
            <tr>
              <th className="sets-cell" scope="col">
                sets
              </th>
              {columns.map((column) => (
                <th key={column.key} scope="col" aria-sort={sort?.key === column.key ? (sort.order === "asc" ? "ascending" : "descending") : undefined}>
                  <button type="button" title={`${column.name}. Click to sort.\n\n${COLUMN_TIP[column.key] ?? ""}`.trim()} onClick={() => cycleSort(column.key)}>
                    {column.label}
                    {sort?.key === column.key && (sort.order === "desc" ? <ArrowDown size={11} aria-hidden="true" /> : <ArrowUp size={11} aria-hidden="true" />)}
                  </button>
                </th>
              ))}
            </tr>
            {hero && (
              <tr className="current-row" title="The hero as geared now">
                <th className="sets-cell" scope="row">
                  now
                </th>
                {columns.map((column) => (
                  <td key={column.key}>{column.key === "eq" ? "" : (hero[column.key] ?? 0)}</td>
                ))}
              </tr>
            )}
          </thead>
          <tbody ref={body}>
            {rows.map((row) => (
              <tr key={row.id} aria-selected={row.id === selectedId} onClick={() => onSelect(row)}>
                <td className="sets-cell">
                  {completedSets(row.sets ?? []).map((set, index) => (
                    <SetIcon key={index} set={set} size={18} />
                  ))}
                  {row.craft && (
                    <span className="craft-mark" title={`Needs a crafted ${row.craft.gear.toLowerCase()}`}>
                      <GearIcon slot={row.craft.gear} size={14} />
                    </span>
                  )}
                  {/* Always there, so pinning a build doesn't widen the column */}
                  <span className="pin-mark" title={isPinned(row) ? "Pinned to compare" : undefined}>
                    {isPinned(row) && <Pin size={12} aria-label="Pinned" />}
                  </span>
                </td>
                {columns.map((column) => (
                  <td key={column.key} style={{ background: tint(row[column.key] ?? 0, ranges[column.key], column.lowerIsBetter) }}>
                    {row[column.key] ?? 0}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <div className="table-empty">{empty}</div>}
      </div>
      <div className="pager">
        <span role="status">{total === 0 ? "" : `${(page * PAGE_SIZE + 1).toLocaleString()} to ${Math.min(total, (page + 1) * PAGE_SIZE).toLocaleString()} of ${total.toLocaleString()}`}</span>
        <button type="button" className="icon-button" aria-label="First page" disabled={page === 0} onClick={() => onPage(0)}>
          <ChevronFirst size={15} aria-hidden="true" />
        </button>
        <button type="button" className="icon-button" aria-label="Previous page" disabled={page === 0} onClick={() => onPage(page - 1)}>
          <ChevronLeft size={15} aria-hidden="true" />
        </button>
        <span>
          Page {(page + 1).toLocaleString()} of {pages.toLocaleString()}
        </span>
        <button type="button" className="icon-button" aria-label="Next page" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>
          <ChevronRight size={15} aria-hidden="true" />
        </button>
        <button type="button" className="icon-button" aria-label="Last page" disabled={page >= pages - 1} onClick={() => onPage(pages - 1)}>
          <ChevronLast size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
