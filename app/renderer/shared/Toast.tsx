import { CircleCheck, TriangleAlert, X } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";

const NOTICE_MS = 4000;
// A notice that offers something to press stays long enough to reach it
const ACTION_MS = 12000;

/**
 * A message that floats over the bottom of the window instead of pushing the screen down. A problem stays until
 * it is dismissed or replaced; a notice goes away by itself.
 */
/**
 * `within` is for a message raised inside an open dialog: a modal dialog sits above the whole page, so the toast
 * has to be placed inside it to be seen.
 */
export function Toast({ problem, notice, onDismiss, within, action }: { problem?: string | null; notice?: string | null; onDismiss: () => void; within?: Element | null; action?: { label: string; title?: string; run: () => void } | null }) {
  const text = problem || notice;
  useEffect(() => {
    if (problem || !notice) return;
    const timer = setTimeout(onDismiss, action ? ACTION_MS : NOTICE_MS);
    return () => clearTimeout(timer);
    // onDismiss changes every render; only the message decides when the timer restarts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problem, notice]);
  if (!text) return null;
  return createPortal(
    <div className="toast" data-kind={problem ? "problem" : "notice"} role={problem ? "alert" : "status"} key={text}>
      {problem ? <TriangleAlert size={16} aria-hidden="true" /> : <CircleCheck size={16} aria-hidden="true" />}
      <span>{text}</span>
      {!problem && action && (
        <button type="button" className="toast-action" title={action.title} onClick={action.run}>
          {action.label}
        </button>
      )}
      <button type="button" aria-label="Dismiss" onClick={onDismiss}>
        <X size={14} aria-hidden="true" />
      </button>
    </div>,
    within ?? document.body,
  );
}
