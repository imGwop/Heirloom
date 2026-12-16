import { ArrowRight } from "lucide-react";
import { GearIcon, SetIcon, STAT_NAME } from "../optimizer/icons";
import { setLabel } from "../optimizer/sets";
import { nothingChanged, type ImportChanges, type PieceNote } from "./changes";

const count = (amount: number, one: string, many = one + "s") => `${amount.toLocaleString()} ${amount === 1 ? one : many}`;
const isPercent = (type: string) => type.endsWith("Percent");

function Piece({ piece, was }: { piece: PieceNote; was?: PieceNote }) {
  return (
    <li className="change-piece">
      <GearIcon slot={piece.gear} size={15} />
      {piece.set && (
        <span title={setLabel(piece.set)}>
          <SetIcon set={piece.set} size={15} />
        </span>
      )}
      <span className="change-level">
        {was && was.enhance !== piece.enhance && (
          <>
            +{was.enhance} <ArrowRight size={10} aria-label="to" />{" "}
          </>
        )}
        +{piece.enhance}
      </span>
      <span className="change-level">
        {was && was.level !== piece.level && (
          <>
            Lv {was.level} <ArrowRight size={10} aria-label="to" />{" "}
          </>
        )}
        {was && was.level !== piece.level ? piece.level : `Lv ${piece.level}`}
      </span>
      <span className="change-main">
        {STAT_NAME[piece.main.type] ?? piece.main.type ?? "Unknown"} {piece.main.value ?? ""}
        {piece.main.type && isPercent(piece.main.type) ? "%" : ""}
      </span>
      {was && was.enhance === piece.enhance && was.level === piece.level && <span className="muted">substats changed</span>}
      <span className="change-score" title="Gear score, with reforged stats">
        {piece.score}
      </span>
      <span className="muted">{piece.wearer ?? ""}</span>
    </li>
  );
}

function Group({ title, total, shown, children }: { title: string; total: number; shown: number; children: React.ReactNode }) {
  if (total === 0) return null;
  return (
    <details className="change-group">
      <summary>{title}</summary>
      <ul>{children}</ul>
      {total > shown && <p className="muted">And {count(total - shown, "more piece")}, lower scored.</p>}
    </details>
  );
}

/** What the last import changed, kept so it can still be read after leaving the screen. */
export function ChangesSummary({ changes }: { changes: ImportChanges }) {
  const when = new Date(changes.at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <div className="import-found import-changes">
      <p>
        <strong>What changed</strong> <span className="muted">in the last import, {when}</span>
      </p>
      {changes.first ? (
        <p>This was the first import, so everything is new: {count(changes.added.count, "piece")} of gear.</p>
      ) : nothingChanged(changes) ? (
        <p>Nothing. Your gear and heroes already matched the game.</p>
      ) : (
        <>
          <Group title={`${count(changes.added.count, "new piece")}`} total={changes.added.count} shown={changes.added.list.length}>
            {changes.added.list.map((piece, index) => (
              <Piece key={index} piece={piece} />
            ))}
          </Group>
          <Group title={`${count(changes.upgraded.count, "piece")} enhanced, reforged or modified`} total={changes.upgraded.count} shown={changes.upgraded.list.length}>
            {changes.upgraded.list.map((entry, index) => (
              <Piece key={index} piece={entry.after} was={entry.before} />
            ))}
          </Group>
          <Group title={`${count(changes.removed.count, "piece")} no longer in the game`} total={changes.removed.count} shown={changes.removed.list.length}>
            {changes.removed.list.map((piece, index) => (
              <Piece key={index} piece={piece} />
            ))}
          </Group>
          {changes.heroes.length > 0 && (
            <details className="change-group">
              <summary>{count(changes.heroes.length, "hero", "heroes")} wearing different gear</summary>
              <ul>
                {changes.heroes.map((entry) => (
                  <li key={entry.name + entry.slots.join()} className="change-piece">
                    <span className="change-hero">{entry.name}</span>
                    {entry.slots.map((slot) => (
                      <span key={slot} title={slot}>
                        <GearIcon slot={slot} size={15} />
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}
