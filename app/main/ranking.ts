// Which heroes are picked most in RTA (World Arena), from the game's own public hero record: the latest season,
// one league, ordered by pick rate. The Heroes screen sorts by it. Nothing of the player's is sent.

import { app, net } from "electron";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RTA_LEAGUES, type RtaRanking } from "../shared/api";

const API = "https://e7api.onstove.com/gameApi";
/** The service sends ten heroes a page. */
const PAGE_SIZE = 10;
const MAX_PAGES = 60;
const PAGE_PAUSE_MS = 150;
/** The record is updated once a day. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

const file = (league: string) => join(app.getPath("userData"), `rta-ranking-${league}.json`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function saved(league: string): RtaRanking | null {
  try {
    const data = JSON.parse(readFileSync(file(league), "utf8"));
    if (data?.league === league && Array.isArray(data?.codes) && data.codes.every((code: unknown) => typeof code === "string") && typeof data.fetchedAt === "number" && typeof data.season === "string") return data;
  } catch {
    // No copy yet, or unreadable
  }
  return null;
}

async function ask(path: string, query: Record<string, string>): Promise<any> {
  // Development aid: HEIRLOOM_RANKING points at a stand-in for the hero record
  const url = `${process.env.HEIRLOOM_RANKING ?? API}/${path}?${new URLSearchParams(query)}`;
  const response = await net.fetch(url, { method: "POST", headers: { "Content-Type": "application/json;charset=UTF-8" }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`The hero record answered ${response.status}.`);
  const reply: any = await response.json();
  if (reply?.code !== 0) throw new Error("The hero record refused the request.");
  return reply.value;
}

async function download(league: string): Promise<RtaRanking> {
  const seasons = await ask("getSeasonList", { lang: "en" });
  const season = seasons?.result_body?.[0];
  if (!season?.season_code) throw new Error("The hero record listed no season.");
  const codes: string[] = [];
  let total = Infinity;
  pages: for (let page = 1; page <= MAX_PAGES && (page - 1) * PAGE_SIZE < total; page++) {
    if (page > 1) await sleep(PAGE_PAUSE_MS);
    const value = await ask("getPopularHero", { season_code: String(season.season_code), grade_code: league, current_page: String(page), lang: "en" });
    if (!Array.isArray(value?.result_body)) throw new Error("The hero record sent a page that couldn't be read.");
    if (typeof value.total_count === "number") total = value.total_count;
    if (value.result_body.length === 0) break;
    // Ordered by pick rate, so the first hero nobody picked ends the useful part
    for (const entry of value.result_body) {
      if (!(entry?.pick_rate > 0)) break pages;
      if (typeof entry.hero_code === "string" && !codes.includes(entry.hero_code)) codes.push(entry.hero_code);
    }
  }
  if (codes.length === 0) throw new Error("The hero record listed no heroes.");
  return { season: String(season.name || season.season_code), league, codes, fetchedAt: Date.now(), stale: false };
}

/**
 * A league's ranking: the saved copy while it is under a day old, else a fresh download. With `savedOnly` nothing is
 * downloaded, and the answer is null when there is no copy. A failed download falls back to an old copy, marked stale.
 */
export async function rtaRanking(league: string, savedOnly: boolean): Promise<RtaRanking | null> {
  if (!Object.hasOwn(RTA_LEAGUES, league)) throw new Error("Not an RTA league: " + league);
  const copy = saved(league);
  if (savedOnly) return copy && { ...copy, stale: Date.now() - copy.fetchedAt >= MAX_AGE_MS };
  if (copy && Date.now() - copy.fetchedAt < MAX_AGE_MS) return { ...copy, stale: false };
  try {
    const fresh = await download(league);
    mkdirSync(app.getPath("userData"), { recursive: true });
    writeFileSync(file(league) + ".tmp", JSON.stringify(fresh));
    renameSync(file(league) + ".tmp", file(league));
    return fresh;
  } catch (error) {
    if (copy) return { ...copy, stale: true };
    throw error;
  }
}
