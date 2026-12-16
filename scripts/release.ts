// Publishes the current version as a GitHub release, which is where installed copies look for updates.
// Usage: bump "version" in package.json, commit and push, then `bun run release`. Needs the GitHub CLI (gh),
// signed in. The release notes are the commit subjects since the previous release.
import { $ } from "bun";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { version } from "../package.json";

const tag = `v${version}`;
const files = [`release/Heirloom-Setup-${version}.exe`, `release/Heirloom-Setup-${version}.exe.blockmap`, "release/latest.yml"];

if ((await $`gh release view ${tag}`.quiet().nothrow()).exitCode === 0) {
  console.error(`${tag} is already published. Raise "version" in package.json first.`);
  process.exit(1);
}
if ((await $`git status --porcelain`.text()).trim() !== "") {
  console.error("There are uncommitted changes. Commit and push them first, so the release matches the repository.");
  process.exit(1);
}

// What changed: every commit since the newest published release, leaving out the version bumps themselves
await $`git fetch --tags --quiet`.nothrow();
const previous = (await $`gh release list --limit 1 --json tagName --jq ${".[0].tagName // empty"}`.text()).trim();
const range = previous ? `${previous}..HEAD` : "HEAD";
const subjects = (await $`git log ${range} --format=%s`.text())
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line && !/^Version \d/.test(line));
const repository = (await $`gh repo view --json nameWithOwner --jq .nameWithOwner`.text()).trim();
const notes = [
  "## What's changed",
  "",
  ...(subjects.length ? subjects.map((subject) => `- ${subject}`) : ["- No changes to the app."]),
  "",
  previous ? `Full list: https://github.com/${repository}/compare/${previous}...${tag}` : `Full list: https://github.com/${repository}/commits/${tag}`,
  "",
].join("\n");
mkdirSync("release", { recursive: true });
writeFileSync("release/notes.md", notes);
console.log(notes);

await $`bun run installer`;
for (const file of files) {
  if (!existsSync(file)) {
    console.error(`Missing ${file}: the installer build didn't produce it.`);
    process.exit(1);
  }
}
await $`gh release create ${tag} ${files} --title ${"Heirloom " + version} --notes-file release/notes.md`;
console.log(`Published ${tag}. Installed copies pick it up within six hours, or from Settings > Check for updates.`);
