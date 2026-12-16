import { useEffect, useState, type ReactNode } from "react";

/** A button for something that can't be undone: the first click asks, the second within a few seconds does it. */
export function ConfirmButton({ children, confirm, onConfirm, disabled, className = "button", title }: { children: ReactNode; confirm: ReactNode; onConfirm: () => void; disabled?: boolean; className?: string; title?: string }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setAsking(false), 4000);
    return () => clearTimeout(timer);
  }, [asking]);
  return (
    <button
      type="button"
      className={className}
      data-danger={asking || undefined}
      disabled={disabled}
      title={title}
      onBlur={() => setAsking(false)}
      onClick={() => {
        if (!asking) return setAsking(true);
        setAsking(false);
        onConfirm();
      }}
    >
      {asking ? confirm : children}
    </button>
  );
}
