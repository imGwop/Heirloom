import { useCallback, useEffect, useState } from "react";
import type { EngineStatus, GameData, LoadResult } from "../../shared/api";
import { engine } from "../optimizer/engine";
import type { Hero, Item } from "../optimizer/types";

export interface Roster {
  state: "loading" | "ready" | "failed";
  message?: string;
  game: GameData | null;
  save: LoadResult["save"] | null;
  heroes: Hero[];
  items: Item[];
  /** Reads heroes and gear back from the engine. */
  refresh(): Promise<void>;
  /** Reads them back and writes the save file: call after anything that changes heroes or gear. */
  commit(): Promise<void>;
}

// What the last screen showed, kept so the next one opens at once instead of showing a loading message. It is
// only a starting point: every screen still reads the engine again as it opens.
const last: { result: LoadResult | null; heroes: Hero[]; items: Item[] } = { result: null, heroes: [], items: [] };

/** What the Optimizer read as the app started, handed over so the other screens open at once without reading it again. */
export function seedRoster(result: LoadResult, heroes: Hero[], items: Item[]): void {
  Object.assign(last, { result, heroes, items });
}

/** The player's heroes and gear as the engine holds them, for the screens that list and edit them. */
export function useRoster(engineStatus: EngineStatus, reforged = true): Roster {
  const [state, setState] = useState<Roster["state"]>(last.result ? "ready" : "loading");
  const [message, setMessage] = useState<string>();
  const [result, setResult] = useState<LoadResult | null>(last.result);
  const [heroes, setHeroes] = useState<Hero[]>(last.heroes);
  const [items, setItems] = useState<Item[]>(last.items);

  const refresh = useCallback(async () => {
    const [allHeroes, allItems] = await Promise.all([engine.heroes(reforged), engine.items()]);
    setHeroes(allHeroes);
    setItems(allItems);
    last.heroes = allHeroes;
    last.items = allItems;
  }, [reforged]);

  const commit = useCallback(async () => {
    await refresh();
    await window.heirloom.data.save();
  }, [refresh]);

  useEffect(() => {
    if (engineStatus.state !== "ready") return;
    let current = true;
    (async () => {
      try {
        // Game data doesn't change while the app runs, so it is fetched once
        const loaded = last.result ?? (await window.heirloom.data.load());
        if (!current) return;
        last.result = loaded;
        setResult(loaded);
        await refresh();
        if (current) setState("ready");
      } catch (error) {
        if (!current) return;
        setMessage(error instanceof Error ? error.message : String(error));
        setState("failed");
      }
    })();
    return () => {
      current = false;
    };
  }, [engineStatus.state, refresh]);

  return { state, message, game: result?.gameData ?? null, save: result?.save ?? null, heroes, items, refresh, commit };
}
