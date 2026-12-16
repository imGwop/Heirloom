// Merges a scan into the player's gear and heroes. Ported from the old app's importer.
//
// Gear: the engine matches each scanned piece to one it already has (by the game's id, else by identical stats),
// keeps that piece's lock and saved builds, adds the new ones and removes pieces no longer in the game.
// Heroes: each game hero is paired with one here, its game gear is equipped, and its stars, artifact, imprint and
// exclusive equipment are brought up to date. Bonus stats typed in by hand are kept.

import type { GameData, HeroInfo } from "../../shared/api";
import { augment } from "../gear/augment";
import { bonusFormFromHero, bonusRequest } from "../heroes/bonus";
import { engine } from "../optimizer/engine";
import type { Hero, Item } from "../optimizer/types";
import { gameStatValue, type Scan, type ScannedHero } from "./convert";

export type HeroFilter = "existing" | "sixstar" | "fivestar";

export interface MergeResult {
  items: number;
  /** Heroes added because the game has them and the filter asked for them. */
  added: string[];
  /** Heroes whose stars, artifact, imprint or exclusive equipment changed. */
  updated: string[];
  /** Heroes whose imprint grade the app's data doesn't list, left as they were. */
  unknownImprints: string[];
  /** Copies the game no longer has, with no gear or saved builds: safe to remove, but the player decides. */
  extraCopies: Hero[];
}

const isUnknown = (item: Item) => !item.level || !item.main || !item.main.value;
const signature = (item: Item) =>
  [
    item.gear,
    item.set,
    item.rank,
    item.enhance,
    (item.substats ?? [])
      .map((stat) => stat.type + ":" + Math.round(stat.value))
      .sort()
      .join(","),
  ].join("|");

/**
 * Pieces the scan couldn't identify come in at level 0 with no main stat. If the player already fixed that piece by
 * hand, its level and main stat are copied over so the fix survives the merge.
 */
export function fillUnknownItems(scanned: Item[], existing: Item[]): number {
  const unknown = scanned.filter(isUnknown);
  if (unknown.length === 0) return 0;
  const fixed = existing.filter((item) => !isUnknown(item));
  const byGameId = new Map(fixed.filter((item) => item.ingameId != null).map((item) => [String(item.ingameId), item]));
  // Fixed pieces whose game id isn't in this scan any more are matched by their stats instead
  const scannedIds = new Set(scanned.map((item) => String(item.ingameId)));
  const orphans = new Map<string, Item[]>();
  for (const item of fixed) {
    if (item.ingameId != null && scannedIds.has(String(item.ingameId))) continue;
    orphans.set(signature(item), [...(orphans.get(signature(item)) ?? []), item]);
  }
  let filled = 0;
  for (const item of unknown) {
    let match = byGameId.get(String(item.ingameId));
    if (!match) {
      // Only trust a stat match when it's the only one
      const candidates = orphans.get(signature(item));
      if (candidates?.length === 1) match = candidates.pop();
    }
    if (!match) continue;
    if (!item.level) item.level = match.level;
    if (!item.main || !item.main.value) item.main = { ...match.main };
    if (!item.gear) item.gear = match.gear;
    if (!item.set) item.set = match.set;
    if (!item.rank) item.rank = match.rank;
    filled++;
  }
  return filled;
}

/** Merges the scan's gear. Returns how many pieces went in. */
export async function mergeGear(scan: Scan, enhanceLimit: number): Promise<number> {
  const items = scan.items.map((item) => ({ ...item, main: { ...item.main }, substats: item.substats.map((stat) => ({ ...stat })) }));
  fillUnknownItems(items, await engine.items());
  augment(items);
  await engine.mergeItems(items, enhanceLimit);
  return items.length;
}

const GRADES = ["D", "C", "B", "A", "S", "SS", "SSS"];

/**
 * The imprint value for the game's grade number, which counts up from the hero's lowest grade. A number past the
 * app's highest grade is that top grade. Undefined when the hero's grades aren't known.
 */
export function imprintValue(info: HeroInfo, gradeNumber: number | undefined): string | undefined {
  if (!info.imprint) return undefined;
  if (!gradeNumber) return "None";
  const names = GRADES.filter((grade) => grade in info.imprint!.grades);
  if (names.length === 0) return undefined;
  return "" + gameStatValue(info.imprint.type, info.imprint.grades[names[Math.min(gradeNumber, names.length) - 1]]);
}

// The imprint only gives the hero stats in concentration mode. The mode is the tens digit of opt: 2 is
// concentration. Scans without opt are treated as concentration.
const isConcentration = (hero: ScannedHero) => hero.opt === undefined || hero.opt === null || Math.floor(hero.opt / 10) % 10 === 2;
// Artifacts are leveled to their limit break cap: 15, plus 3 per limit break, up to 30
const artifactLevel = (limitBreaks: number) => "" + Math.min(30, 15 + 3 * (limitBreaks || 0));

/** What a paired hero's bonus stats should become, or null when the game agrees with what is saved. */
export function heroUpdate(hero: Hero, scanned: ScannedHero, info: HeroInfo, game: GameData): { request: Record<string, unknown>; unknownImprint: boolean } | null {
  const form = bonusFormFromHero(hero);
  const before = JSON.stringify([hero.stars === 5 ? "5" : "6", form.imprintNumber, form.eeNumber, form.artifactName, form.artifactName === "None" ? "None" : form.artifactLevel, Number(form.skillEnhancements) || 0]);
  let unknownImprint = false;

  if (scanned.stars === 5 || scanned.stars === 6) form.stars = String(scanned.stars);
  const imprint = isConcentration(scanned) ? imprintValue(info, scanned.d) : "None";
  if (imprint !== undefined) form.imprintNumber = imprint;
  else if (scanned.d) unknownImprint = true;
  if ("ingameEe" in scanned) form.eeNumber = scanned.ingameEe ? "" + Math.round(gameStatValue(scanned.ingameEe.type, scanned.ingameEe.value)) : "None";
  if ("ingameArtifact" in scanned) {
    if (!scanned.ingameArtifact) form.artifactName = "None";
    else {
      const name = Object.keys(game.artifacts).find((entry) => game.artifacts[entry].code === scanned.ingameArtifact!.code);
      if (name) {
        form.artifactName = name;
        form.artifactLevel = artifactLevel(scanned.ingameArtifact.limitBreaks);
      }
    }
  }
  if (scanned.skillEnhancements !== undefined) form.skillEnhancements = String(scanned.skillEnhancements);
  const after = JSON.stringify([form.stars, form.imprintNumber, form.eeNumber, form.artifactName, form.artifactName === "None" ? "None" : form.artifactLevel, Number(form.skillEnhancements) || 0]);
  if (before === after) return unknownImprint ? { request: {}, unknownImprint } : null;
  return { request: bonusRequest(form, hero.id, info, game), unknownImprint };
}

/** The game hero whose gear a hero here is wearing, from an earlier import. */
function linkedHero(hero: Hero, byId: Map<string, ScannedHero>): ScannedHero | null {
  const counts = new Map<string, number>();
  for (const item of Object.values(hero.equipment ?? {})) {
    const scanned = item && byId.get(String(item.ingameEquippedId));
    if (scanned && scanned.name === hero.name) counts.set(String(scanned.id), (counts.get(String(scanned.id)) ?? 0) + 1);
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  return best ? (byId.get(best[0]) ?? null) : null;
}

/**
 * Pairs heroes here with the game's and equips each one's game gear. The game can hold several copies of a hero, so
 * each game hero pairs with one here: the one already wearing its gear, otherwise one of the same name not yet
 * paired (highest stars first). With a star filter, unpaired game heroes that pass it are added; otherwise only
 * other geared copies of heroes already here.
 */
export async function mergeHeroes(scan: Scan, filter: HeroFilter, game: GameData): Promise<Omit<MergeResult, "items">> {
  const scannedHeroes = scan.heroes.filter((hero) => game.heroes[hero.name]);
  const minStars = filter === "sixstar" ? 6 : filter === "fivestar" ? 5 : 0;
  const passes = (hero: ScannedHero) => !minStars || (hero.stars || 0) >= minStars;

  const byId = new Map(scannedHeroes.map((hero) => [String(hero.id), hero]));
  const byName = new Map<string, ScannedHero[]>();
  for (const hero of scannedHeroes) byName.set(hero.name, [...(byName.get(hero.name) ?? []), hero]);
  for (const list of byName.values()) list.sort((a, b) => (b.stars || 0) - (a.stars || 0));

  const paired = new Set<ScannedHero>();
  const scannedByHeroId = new Map<string, ScannedHero>();
  const pair = (heroId: string, scanned: ScannedHero) => {
    paired.add(scanned);
    scannedByHeroId.set(heroId, scanned);
  };

  const heroes = await engine.heroes(true);
  const unlinked: Hero[] = [];
  for (const hero of heroes) {
    const scanned = linkedHero(hero, byId);
    if (scanned && !paired.has(scanned)) pair(hero.id, scanned);
    else unlinked.push(hero);
  }
  for (const hero of unlinked) {
    const scanned = (byName.get(hero.name) ?? []).find((entry) => !paired.has(entry));
    if (scanned) pair(hero.id, scanned);
  }

  const itemIdsByWearer = new Map<string, string[]>();
  for (const item of await engine.items()) {
    if (!item.ingameEquippedId) continue;
    itemIdsByWearer.set(String(item.ingameEquippedId), [...(itemIdsByWearer.get(String(item.ingameEquippedId)) ?? []), item.id]);
  }
  const gearOf = (scanned: ScannedHero) => itemIdsByWearer.get(String(scanned.id)) ?? [];

  // Without a star filter, spare copies with no gear (fodder) stay out
  const names = new Set(heroes.map((hero) => hero.name));
  const isNew = minStars ? passes : (scanned: ScannedHero) => names.has(scanned.name) && gearOf(scanned).length > 0;
  const added: string[] = [];
  for (const scanned of scannedHeroes) {
    if (paired.has(scanned) || !isNew(scanned)) continue;
    const info = game.heroes[scanned.name];
    const id = crypto.randomUUID();
    await engine.addHero({ id, name: scanned.name, rarity: info.rarity, attribute: info.attribute, role: info.role, path: scanned.name, stars: scanned.stars === 5 ? 5 : 6 });
    pair(id, scanned);
    added.push(scanned.name);
  }

  for (const [heroId, scanned] of scannedByHeroId) {
    if (passes(scanned)) await engine.equip(heroId, gearOf(scanned), true);
  }

  const updated: string[] = [];
  const unknownImprints: string[] = [];
  const after = await engine.heroes(true);
  for (const hero of after) {
    const scanned = scannedByHeroId.get(hero.id);
    const info = game.heroes[hero.name];
    if (!scanned || !info) continue;
    const update = heroUpdate(hero, scanned, info, game);
    if (!update) continue;
    if (update.unknownImprint) unknownImprints.push(hero.name);
    if (Object.keys(update.request).length === 0) continue;
    await engine.setBonusStats(update.request);
    updated.push(hero.name);
  }

  // Heroes here in more copies than the game has, e.g. a duplicate fed or sold. Heroes the game has no copy of at
  // all are kept: they may have been added by hand.
  const gameCount = new Map<string, number>();
  for (const scanned of scannedHeroes) gameCount.set(scanned.name, (gameCount.get(scanned.name) ?? 0) + 1);
  const copies = new Map<string, Hero[]>();
  for (const hero of after) copies.set(hero.name, [...(copies.get(hero.name) ?? []), hero]);
  const extraCopies: Hero[] = [];
  for (const [name, list] of copies) {
    const extra = list.length - (gameCount.get(name) ?? 0);
    if (!gameCount.get(name) || extra <= 0) continue;
    const details = await Promise.all(list.filter((hero) => !scannedByHeroId.has(hero.id) && Object.keys(hero.equipment ?? {}).length === 0).map((hero) => engine.hero(hero.id, true)));
    extraCopies.push(
      ...details
        .map((detail) => detail.hero)
        .filter((hero) => hero && !(hero.builds ?? []).length)
        .sort((a, b) => (a.stars || 0) - (b.stars || 0))
        .slice(0, extra),
    );
  }

  return { added, updated, unknownImprints, extraCopies };
}
