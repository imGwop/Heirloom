import type { EngineStatus } from "../shared/api";

const LABELS: Record<EngineStatus["state"], string> = {
  starting: "Optimizer engine is starting",
  ready: "Optimizer engine is ready",
  failed: "Optimizer engine has a problem",
  stopped: "Optimizer engine is stopped",
};

/** A small light at the foot of the sidebar. Opens Settings, where the engine can be restarted. */
export function EngineBadge({ status, onOpenSettings }: { status: EngineStatus; onOpenSettings: () => void }) {
  return (
    <button type="button" className="engine-badge" data-state={status.state} data-side-tip={LABELS[status.state]} aria-label={LABELS[status.state]} onClick={onOpenSettings}>
      <span className="engine-dot" aria-hidden="true" />
    </button>
  );
}
