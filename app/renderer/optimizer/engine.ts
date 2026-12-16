// The engine calls the Optimizer screen makes, with their replies typed.

import type { ModSettings } from "./mods";
import type { Hero, Item, ResultRow, SavedBuild } from "./types";

const call = <T>(path: string, body?: unknown) => window.heirloom.engine.call<T>(path, body);

export interface HeroDetail {
  hero: Hero;
  baseStats: { atk: number; hp: number; def: number; [stat: string]: any };
}

export const engine = {
  heroes: async (useReforgeStats: boolean) => (await call<{ heroes: Hero[] }>("/heroes/getAllHeroes", { useReforgeStats })).heroes ?? [],
  hero: (id: string, useReforgeStats: boolean) => call<HeroDetail>("/heroes/getHeroById", { id, useReforgeStats }),
  items: async () => (await call<{ items: Item[] }>("/items/getAllItems")).items ?? [],

  saveFilters: (request: Record<string, any>) => call("/heroes/saveOptimizationRequest", { ...request, items: null }),
  prepare: () => call<string>("/optimization/prepareExecution"),
  discard: (executionId: string) => call("/optimization/deleteExecution", { id: executionId }),
  search: (request: Record<string, any>) => call<{ searched: number; results: number }>("/optimization/optimizationRequest", request),
  progress: () => call<{ searched: number; results: number }>("/optimization/getProgress"),
  /** Stops the search into this execution, even if the engine has yet to begin it. */
  cancel: (executionId: string) => call("/system/interrupt", { executionId }),
  rows: (executionId: string, request: Record<string, any>, startRow: number, endRow: number, sortColumn: string | null, sortOrder: "asc" | "desc" | null) =>
    call<{ heroStats: (ResultRow | null)[]; maximum: number }>("/optimization/getResultRows", {
      executionId,
      startRow,
      endRow,
      sortColumn,
      sortOrder,
      optimizationRequest: { ...request, items: null },
    }),

  equip: (heroId: string, itemIds: string[], useReforgeStats: boolean) => call<{ hero: Hero }>("/heroes/equipItemsOnHero", { heroId, itemIds, useReforgeStats }),
  saveBuild: (heroId: string, build: ResultRow | SavedBuild) => call("/heroes/addBuild", { heroId, build }),
  markRow: (executionId: string, index: number, property: string) => call("/optimization/editResultRows", { executionId, index, property }),
  setModSettings: (heroId: string, settings: ModSettings) => call("/heroes/setModStats", { ...settings, heroId }),
  /** The stat goals the player set for a hero. An empty set clears them. */
  setStatTargets: (heroId: string, statTargets: Record<string, number>) => call("/heroes/setStatTargets", Object.keys(statTargets).length > 0 ? { heroId, statTargets } : { heroId }),
  addHero: (hero: Partial<Hero>) => call("/heroes/addHeroes", { heroes: [hero] }),
  removeHero: (id: string) => call("/heroes/removeHeroById", { id }),
  setBonusStats: (body: Record<string, unknown>) => call("/heroes/setBonusStats", body),
  /** Which version of each skill (crit, crushing, a soulburn...) the hero's S1 to S3 ratings are for. */
  setSkillOptions: (body: Record<string, unknown>) => call("/heroes/setSkillOptions", body),
  renameBuild: (heroId: string, build: SavedBuild) => call("/heroes/editBuild", { heroId, build }),
  removeBuild: (heroId: string, build: SavedBuild) => call("/heroes/removeBuild", { heroId, build }),
  unequip: (ids: string[]) => call("/heroes/unequipItems", { ids }),
  addItems: (items: Item[]) => call("/items/addItems", { items }),
  editItems: (items: Item[]) => call("/items/editItems", { items }),
  deleteItems: (ids: string[]) => call("/items/deleteItems", { ids }),
  mergeItems: (items: Item[], enhanceLimit: number) => call("/items/mergeItems", { items, enhanceLimit }),
  setItems: (items: Item[]) => call("/items/setItems", { items }),
  setHeroes: (heroes: Hero[]) => call("/heroes/setHeroes", { heroes }),
  lock: (ids: string[]) => call("/items/lockItems", { ids }),
  unlock: (ids: string[]) => call("/items/unlockItems", { ids }),
};
