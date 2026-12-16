// Small controls shared by the Optimizer's panels.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export function Toggle({ label, checked, onChange, disabled, title, hideLabel }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; title?: string; hideLabel?: boolean }) {
  return (
    <label className="toggle" title={title} data-disabled={disabled || undefined}>
      <span className={hideLabel ? "sr-only" : undefined}>{label}</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className="toggle-track" aria-hidden="true" />
    </label>
  );
}

/** A whole-number field that is empty when there is no limit. */
export function NumberField({ value, onChange, placeholder, label }: { value: number | undefined; onChange: (value: number | undefined) => void; placeholder: string; label: string }) {
  return (
    <input
      className="number-field"
      type="text"
      inputMode="numeric"
      aria-label={label}
      placeholder={placeholder}
      value={value ?? ""}
      data-filled={value !== undefined || undefined}
      onChange={(event) => {
        const digits = event.target.value.replace(/[^0-9]/g, "").slice(0, 9);
        onChange(digits === "" ? undefined : Number(digits));
      }}
    />
  );
}

/** A button that opens a small panel under it. Closes on Escape, on a click outside, and when focus leaves. */
export function Popover({ button, buttonLabel, className, children, align = "left", tip }: { button: ReactNode; buttonLabel?: string; className?: string; children: (close: () => void) => ReactNode; align?: "left" | "right"; tip?: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className={"popover " + (className ?? "")} ref={root} data-open={open || undefined}>
      <button ref={trigger} type="button" className="popover-button" data-tip={open ? undefined : tip} aria-label={buttonLabel} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {button}
      </button>
      {open && (
        <div className="popover-panel" id={id} data-align={align}>
          {children(() => {
            setOpen(false);
            trigger.current?.focus();
          })}
        </div>
      )}
    </div>
  );
}
