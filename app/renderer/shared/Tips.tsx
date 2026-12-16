import { useEffect, useLayoutEffect, useRef, useState } from "react";

const DELAY_MS = 350;
// After one tooltip has shown, the next appears at once, so sweeping across a row of controls reads them all
const WARM_MS = 600;

/**
 * The app's one tooltip. Any element with a `data-tip` or `title` explains itself on hover and on keyboard focus.
 * A `title` is taken over as soon as it is in the page, so the browser's own slow, unstyled tooltip never shows as well.
 */
export function Tips() {
  const [tip, setTip] = useState<{ text: string; target: Element } | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const bubble = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: Element | null = null;
    let lastShown = 0;

    // Every `title` is taken over the moment it appears, not when it is first hovered: the browser decides to show
    // its own tooltip before a hover event arrives, so waiting until then let both show.
    const adopted = new WeakSet<Element>();
    const adopt = (element: Element) => {
      const title = element.getAttribute("title");
      if (!title) return;
      element.setAttribute("data-tip", title);
      // Still read out by screen readers when nothing else names the element
      if (!element.getAttribute("aria-label") && !element.textContent?.trim()) element.setAttribute("aria-label", title);
      element.removeAttribute("title");
      adopted.add(element);
    };
    const adoptAll = (root: ParentNode) => root.querySelectorAll("[title]").forEach(adopt);
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "childList") {
          for (const node of record.addedNodes) {
            if (!(node instanceof Element)) continue;
            adopt(node);
            adoptAll(node);
          }
        } else if (record.target instanceof Element) {
          // The app gave it a new title, or took its title away
          if (record.target.hasAttribute("title")) adopt(record.target);
          else if (adopted.has(record.target)) record.target.removeAttribute("data-tip");
        }
      }
      // Drop the changes made just above, so they aren't mistaken for the app's
      observer.takeRecords();
    });
    adoptAll(document);
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["title"] });

    const source = (from: EventTarget | null): Element | null => {
      const element = from instanceof Element ? from.closest("[data-tip]") : null;
      return element?.getAttribute("data-tip") ? element : null;
    };
    const hide = () => {
      clearTimeout(timer);
      if (current) lastShown = Date.now();
      current = null;
      setTip(null);
    };
    const show = (element: Element | null) => {
      if (element === current) return;
      clearTimeout(timer);
      if (!element) return hide();
      // Moving straight from one explained control to the next counts as still reading
      if (current) lastShown = Date.now();
      current = element;
      setTip(null);
      const reveal = () => current === element && element.isConnected && setTip({ text: element.getAttribute("data-tip") ?? "", target: element });
      if (Date.now() - lastShown < WARM_MS) reveal();
      else timer = setTimeout(reveal, DELAY_MS);
    };
    const onOver = (event: Event) => show(source(event.target));
    const onFocus = (event: Event) => {
      // Only for focus that came from the keyboard: a click shouldn't leave a tooltip behind
      if (event.target instanceof Element && event.target.matches(":focus-visible")) show(source(event.target));
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && hide();

    document.addEventListener("pointerover", onOver);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", hide);
    document.addEventListener("pointerdown", hide);
    document.addEventListener("click", hide);
    document.addEventListener("keydown", onKey);
    document.addEventListener("scroll", hide, true);
    document.documentElement.addEventListener("pointerleave", hide);
    window.addEventListener("blur", hide);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("pointerdown", hide);
      document.removeEventListener("click", hide);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("scroll", hide, true);
      document.documentElement.removeEventListener("pointerleave", hide);
      window.removeEventListener("blur", hide);
    };
  }, []);

  // Above the element when there is room, otherwise below, and never off the side of the window
  useLayoutEffect(() => {
    if (!tip || !bubble.current) return setPlace(null);
    const target = tip.target.getBoundingClientRect();
    const size = bubble.current.getBoundingClientRect();
    const below = target.top < size.height + 14;
    const left = Math.min(Math.max(8, target.left + target.width / 2 - size.width / 2), window.innerWidth - size.width - 8);
    setPlace({ left, top: below ? target.bottom + 8 : target.top - size.height - 8, below });
  }, [tip]);

  if (!tip) return null;
  return (
    <div ref={bubble} className="tip" role="tooltip" data-ready={place ? "" : undefined} style={{ left: place?.left ?? 0, top: place?.top ?? 0 }}>
      {tip.text}
    </div>
  );
}
