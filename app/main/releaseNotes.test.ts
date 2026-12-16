import { expect, test } from "bun:test";
import { changesIn, releaseChanges } from "./releaseNotes";

const NOTE = `<h2>What&#39;s changed</h2>
<ul>
<li>Settings fits on one screen, in two columns</li>
<li>README: describe the <code>Hero Library</code> &amp; credit Fribbels</li>
</ul>
<p>Full list: <a class="commit-link" href="https://example.test/compare/v0.1.1...v0.1.2"><tt>v0.1.1...v0.1.2</tt></a></p>`;

test("keeps the bullet points and drops headings and links", () => {
  expect(changesIn(NOTE)).toEqual(["Settings fits on one screen, in two columns", "README: describe the Hero Library & credit Fribbels"]);
});

test("a single note belongs to the version being installed", () => {
  expect(releaseChanges(NOTE, "0.1.2")).toEqual([{ version: "0.1.2", changes: changesIn(NOTE) }]);
});

test("several skipped versions each keep their own list, and empty ones are dropped", () => {
  const notes = [
    { version: "0.1.2", note: NOTE },
    { version: "0.1.1", note: "<p>Nothing listed</p>" },
  ];
  expect(releaseChanges(notes, "0.1.2")).toEqual([{ version: "0.1.2", changes: changesIn(NOTE) }]);
});

test("missing notes give an empty list", () => {
  expect(releaseChanges(null, "0.1.2")).toEqual([]);
  expect(releaseChanges(undefined, "0.1.2")).toEqual([]);
});
