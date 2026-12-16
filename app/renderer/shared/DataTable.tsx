import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export interface TableColumn<Row> {
  key: string;
  label: string;
  /** Full name, shown on hover. */
  name?: string;
  /** What the cell shows. Defaults to the sort value. */
  render?: (row: Row) => ReactNode;
  /** A background for the whole cell, such as a tint by value. */
  background?: (row: Row) => string | undefined;
  /** What the column sorts by. Leave out for a column that can't be sorted. */
  value?: (row: Row) => number | string | undefined | null;
  /** How wide a row's cell is next to other rows', when the sort value doesn't say (such as a count of icons). */
  size?: (row: Row) => number;
  align?: "left" | "right" | "center";
  width?: number;
}

interface Props<Row> {
  columns: TableColumn<Row>[];
  rows: Row[];
  rowId: (row: Row) => string;
  selected: Set<string>;
  /** Called with the row and whether Ctrl or Shift was held, for tables that allow picking several. */
  onSelect: (row: Row, event: { ctrl: boolean; shift: boolean; ordered: Row[] }) => void;
  onActivate?: (row: Row) => void;
  empty: ReactNode;
  label: string;
  rowHeight?: number;
  initialSort?: { key: string; order: "asc" | "desc" };
  /** Sorts the table this way each time a new object is passed, as a button outside the table would. */
  sortTo?: { key: string; order: "asc" | "desc" } | null;
  /** A name to remember the sort under, so the table opens sorted as it was left. */
  remember?: string;
}

type Sort = { key: string; order: "asc" | "desc" } | null;
/** The sort a table was left with, or undefined when none was kept. */
function remembered(name: string | undefined): Sort | undefined {
  if (!name) return undefined;
  try {
    const kept = JSON.parse(localStorage.getItem(name) ?? "0");
    if (kept === null) return null;
    return typeof kept?.key === "string" && (kept.order === "asc" || kept.order === "desc") ? { key: kept.key, order: kept.order } : undefined;
  } catch {
    return undefined;
  }
}

const OVERSCAN = 12;

let ruler: CanvasRenderingContext2D | null | undefined;
/** How wide a piece of text is in the face the left-aligned cells use. */
function textWidth(text: string): number {
  if (ruler === undefined) {
    ruler = document.createElement("canvas").getContext("2d");
    if (ruler) ruler.font = '12px "Geist", sans-serif';
  }
  return ruler ? ruler.measureText(text).width : text.length;
}

/** A sortable table that only draws the rows in view, so thousands of rows stay quick. */
export function DataTable<Row>({ columns, rows, rowId, selected, onSelect, onActivate, empty, label, rowHeight = 28, initialSort, sortTo, remember }: Props<Row>) {
  const [sort, setSort] = useState<Sort>(() => {
    const kept = remembered(remember);
    return kept === undefined ? (initialSort ?? null) : kept;
  });
  useEffect(() => {
    if (remember) localStorage.setItem(remember, JSON.stringify(sort));
  }, [remember, sort]);
  useEffect(() => {
    if (sortTo) setSort(sortTo);
  }, [sortTo]);
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 600 });

  const ordered = useMemo(() => {
    const column = sort && columns.find((entry) => entry.key === sort.key);
    if (!column?.value) return rows;
    const direction = sort!.order === "asc" ? 1 : -1;
    const read = column.value;
    return [...rows].sort((a, b) => {
      const left = read(a);
      const right = read(b);
      // Rows with no value always go last
      if (left === undefined || left === null || left === "") return right === undefined || right === null || right === "" ? 0 : 1;
      if (right === undefined || right === null || right === "") return -1;
      if (typeof left === "number" && typeof right === "number") return (left - right) * direction;
      return String(left).localeCompare(String(right)) * direction;
    });
  }, [rows, sort, columns]);

  // Only the rows in view are drawn, so left alone a column would be as wide as whatever is in view and the columns
  // would shift while scrolling. The row with the widest cell in each column is found here and drawn, hidden, in
  // every view to hold the widths still.
  const widest = useMemo(
    () =>
      columns.map((column) => {
        let best: Row | undefined;
        let most = -1;
        for (const row of rows) {
          const value = column.size ? column.size(row) : column.value?.(row);
          // Names are set in a proportional face, where the longest text isn't always the widest, so those are measured
          const size =
            typeof value === "number" && column.size ? value : value === undefined || value === null ? -1 : column.align === "left" ? textWidth(String(value)) : String(value).length;
          if (size > most) {
            most = size;
            best = row;
          }
        }
        return best;
      }),
    [rows, columns],
  );

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => setView({ top: element.scrollTop, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, []);

  const first = Math.max(0, Math.floor(view.top / rowHeight) - OVERSCAN);
  const last = Math.min(ordered.length, Math.ceil((view.top + view.height) / rowHeight) + OVERSCAN);

  // Text columns start high to low only when numeric; clicking again flips, a third click clears
  const cycle = (column: TableColumn<Row>) => {
    if (!column.value) return;
    const numeric = ordered.some((row) => typeof column.value!(row) === "number");
    const start = numeric ? "desc" : "asc";
    if (sort?.key !== column.key) setSort({ key: column.key, order: start });
    else if (sort.order === start) setSort({ key: column.key, order: start === "desc" ? "asc" : "desc" });
    else setSort(null);
  };

  const move = (event: React.KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const at = ordered.findIndex((row) => selected.has(rowId(row)));
    const next = ordered[Math.min(ordered.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)))];
    if (!next) return;
    onSelect(next, { ctrl: false, shift: false, ordered });
    const index = ordered.indexOf(next);
    const element = scroller.current;
    if (!element) return;
    const top = index * rowHeight;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + rowHeight * 2 > element.scrollTop + element.clientHeight) element.scrollTop = top + rowHeight * 2 - element.clientHeight;
  };

  return (
    <div className="data-table" ref={scroller} tabIndex={0} role="group" aria-label={label} onKeyDown={move}>
      <table style={{ ["--row-height" as string]: rowHeight + "px" }}>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} data-align={column.align ?? "right"} style={column.width ? { width: column.width } : undefined} aria-sort={sort?.key === column.key ? (sort.order === "asc" ? "ascending" : "descending") : undefined}>
                {column.value ? (
                  <button type="button" title={column.name} onClick={() => cycle(column)}>
                    {column.label}
                    {sort?.key === column.key && (sort.order === "asc" ? <ChevronUp size={9} strokeWidth={3.5} aria-hidden="true" /> : <ChevronDown size={9} strokeWidth={3.5} aria-hidden="true" />)}
                  </button>
                ) : (
                  <span title={column.name}>{column.label}</span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ordered.length > 0 && (
            <tr className="sizer-row" aria-hidden="true">
              {columns.map((column, index) => {
                const row = widest[index];
                return (
                  <td key={column.key} data-align={column.align ?? "right"}>
                    <div>{row === undefined ? null : column.render ? column.render(row) : (column.value?.(row) ?? "")}</div>
                  </td>
                );
              })}
            </tr>
          )}
          {first > 0 && (
            <tr aria-hidden="true" style={{ height: first * rowHeight }}>
              <td colSpan={columns.length} />
            </tr>
          )}
          {ordered.slice(first, last).map((row) => {
            const id = rowId(row);
            return (
              <tr key={id} aria-selected={selected.has(id)} onClick={(event) => onSelect(row, { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey, ordered })} onDoubleClick={onActivate && (() => onActivate(row))}>
                {columns.map((column) => (
                  <td key={column.key} data-align={column.align ?? "right"} style={column.background && { background: column.background(row) }}>
                    {column.render ? column.render(row) : (column.value?.(row) ?? "")}
                  </td>
                ))}
              </tr>
            );
          })}
          {last < ordered.length && (
            <tr aria-hidden="true" style={{ height: (ordered.length - last) * rowHeight }}>
              <td colSpan={columns.length} />
            </tr>
          )}
        </tbody>
      </table>
      {ordered.length === 0 && <div className="table-empty">{empty}</div>}
    </div>
  );
}
