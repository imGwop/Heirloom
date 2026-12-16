import { useLayoutEffect, type RefObject } from "react";

// Every screen is designed for a content area of FIT_WIDTH by FIT_HEIGHT and shrinks to suit a smaller window.
// The Optimizer zooms as a whole. The other screens zoom their headers, filters and side panels by the same
// amount and leave their tables at a fixed text size, so a bigger window still shows more rows.
export const FIT_WIDTH = 1570;
export const FIT_HEIGHT = 940;
export const MIN_ZOOM = 0.7;

export const fitZoom = (width: number, height: number) => Math.max(MIN_ZOOM, Math.min(1, width / FIT_WIDTH, height / FIT_HEIGHT));

/** Keeps `--fit` on the element set to the zoom its size calls for. Styles read it as `zoom: var(--fit)`. */
export function useFitVariable(element: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const target = element.current;
    if (!target) return;
    const measure = () => {
      const { width, height } = target.getBoundingClientRect();
      if (width > 0 && height > 0) target.style.setProperty("--fit", String(fitZoom(width, height)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => observer.disconnect();
  }, [element]);
}
