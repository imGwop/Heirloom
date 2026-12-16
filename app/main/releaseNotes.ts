// Turns the release notes the updater receives (GitHub's HTML) into plain lines the app can show.
import type { ReleaseChanges } from "../shared/api";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] ?? match)
    .replace(/\s+/g, " ")
    .trim();
}

/** The bullet points of one release's notes. Anything that isn't a list item (headings, links) is left out. */
export function changesIn(html: string): string[] {
  return [...html.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((match) => plainText(match[1])).filter(Boolean);
}

/**
 * What the updater hands over is one HTML string, or one per version when several releases were skipped.
 * Newest version first; versions with nothing listed are dropped.
 */
export function releaseChanges(notes: unknown, version: string): ReleaseChanges[] {
  const entries = typeof notes === "string" ? [{ version, note: notes }] : Array.isArray(notes) ? notes : [];
  return entries
    .map((entry: { version?: unknown; note?: unknown }) => ({ version: String(entry.version ?? version), changes: changesIn(String(entry.note ?? "")) }))
    .filter((entry) => entry.changes.length > 0);
}
