import { ChevronDown, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Popover } from "../optimizer/controls";

const NONE = "None";

/** The artifact list with a search box: there are far too many to scroll through. */
export function ArtifactPicker({ artifacts, value, onChange }: { artifacts: string[]; value: string; onChange: (name: string) => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = [NONE, ...artifacts].filter((name) => words.every((word) => name.toLowerCase().includes(word)));
  const at = Math.min(active, matches.length - 1);

  useEffect(() => {
    list.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
  }, [at, query]);

  return (
    <Popover
      className="artifact-picker"
      buttonLabel={`Artifact: ${value}. Choose another`}
      button={
        <>
          <span className="picked-text">{value}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </>
      }
    >
      {(close) => {
        const pick = (name: string) => {
          onChange(name);
          setQuery("");
          setActive(0);
          close();
        };
        return (
          <>
            <label className="search-field">
              <Search size={14} aria-hidden="true" />
              <input
                autoFocus
                type="text"
                placeholder="Search artifacts"
                aria-label="Search artifacts"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault();
                    setActive(Math.max(0, Math.min(matches.length - 1, at + (event.key === "ArrowDown" ? 1 : -1))));
                  } else if (event.key === "Enter") {
                    // Enter picks from the list; it must not save the whole dialog
                    event.preventDefault();
                    if (matches[at]) pick(matches[at]);
                  } else if (event.key === "Escape") {
                    // Escape closes the list only, not the dialog around it
                    event.preventDefault();
                  }
                }}
              />
            </label>
            <ul className="hero-list" ref={list}>
              {matches.map((name, index) => (
                <li key={name}>
                  <button type="button" className="hero-option" tabIndex={-1} aria-current={name === value || undefined} data-active={index === at || undefined} onPointerMove={() => setActive(index)} onClick={() => pick(name)}>
                    {name}
                  </button>
                </li>
              ))}
              {matches.length === 0 && <li className="empty-note">No artifact by that name.</li>}
            </ul>
          </>
        );
      }}
    </Popover>
  );
}
