# Developing Heirloom

Everything the short README leaves out: project layout, development switches, packaging and the engine.

## Layout

- `optimizer/` is the optimizer engine (Rust): it holds the roster, works out stats and ratings, and runs the search.
  - `src/calc.rs` is the stat and rating maths, shared by hero display and the search.
  - `src/search/` is the search: set rules, pruning, best-N, result storage and sorting.
  - `src/items.rs`, `src/heroes.rs`, `src/roster.rs` are the gear and hero operations.
- `app/` is the desktop app.
- `importer/` is the auto-importer's capture program (Python), with the scapy library it uses.
- `shop/` is the Secret Shop helper (Python). It runs on the Python bundled in `importer/python`.

## Tools

JavaScript and TypeScript run on [Bun](https://bun.sh) only: `bun install`, `bun run <script>`, `bun <file>`.

## App

The desktop app is Electron with a React interface, in `app/`:

- `app/main` runs outside the window: it starts the engine and passes the interface's calls to it.
- `app/preload` is the bridge. The interface has no direct access to files, processes or the network; it gets only
  what `app/shared/api.ts` lists.
- `app/renderer` is the interface.

Build the engine and its runtime first (below), then:

```
bun install
bun run start
```

`bun run typecheck` checks the TypeScript. For development, `HEIRLOOM_THEME=light` or `dark` forces a theme for
one run, `HEIRLOOM_START=settings` opens on a given screen, `HEIRLOOM_SCREENSHOT=<file>` saves a picture of the
window and quits, and `HEIRLOOM_SELFCHECK=1` makes one engine call through the bridge and quits.

`bun run test` runs the unit tests. To try the app without touching your real saves, point it at other folders with
`HEIRLOOM_DOCUMENTS=<folder>` (where saves are read and written) and `HEIRLOOM_USERDATA=<folder>` (downloaded game
data and portraits). `HEIRLOOM_SIZE=1100x700` opens the window at a given size, and `HEIRLOOM_SCRIPT=<file>` runs
a JavaScript file in the page and quits; a line `//SHOT <file>` in it saves a picture of the window at that point.

On first start the app reads the old optimizer's save (`Documents/FribbelsOptimizerSaves/autosave.json`) and never
writes to it. Its own save goes to `Documents/Heirloom/autosave.json`, and once that exists it is the one loaded.

## Packaging

```
bun run installer
```

Builds the app and writes two things into `release/`:

- `Heirloom-Setup-<version>.exe`, the Windows installer (per user, no admin prompt, with a choice of folder).
- `win-unpacked/`, the same app as a plain folder, handy for testing without installing.

Both carry the engine (one program of about 1 MB), so they run on a Windows machine with nothing else installed. `bun run installer` builds the engine first. Settings are in `electron-builder.yml`; electron-builder runs on Bun.

To keep the download small, `build/after-pack.cjs` removes Electron's WebGPU shader compiler, which no screen
uses. The installer is compressed at the maximum setting, which makes the build slower.

### Updates

The installed app looks for newer versions in this repository's GitHub releases: ten seconds after it starts, every six
hours, and from Settings > Check for updates. A newer version downloads in the background and installs when the app
closes. To publish one, raise `version` in `package.json`, commit and push, and run:

```
bun run release
```

It builds the installer and uploads it with `latest.yml` (what installed copies read) as release `v<version>`, using
the GitHub CLI. The release notes are a "What's changed" list of the commit subjects since the previous
release, so write commit subjects a player can read. The repository has to be public for installed copies to reach the releases.

Not done yet: the installer is unsigned, so Windows SmartScreen warns on first run, and the auto-importer still needs Npcap on the player's machine.

## Importer

The auto-importer listens for the game's traffic from the moment the app starts (`importer/capture.py`, run by
`app/main/importer.ts`). It runs on the Python in `importer/python`, which ships with the app, and falls back to a
Python on the PATH when that folder is missing. On Windows it also needs [Npcap](https://npcap.com), which can't be
bundled; the Import screen says when it is missing. Captured traffic stays in memory until the player presses Read from game; only then
is it sent to Fribbels' online decoding service, the one place it ever goes.

`importer/scapy` is scapy 2.5.0, copied from the old app, under the GPL version 2 (`importer/SCAPY-LICENSE`).

`bun importer/python.ts` downloads python.org's embeddable package and the four libraries the Secret Shop helper
needs (each checked against a pinned SHA-256) and unpacks them into `importer/python`. Run it once before
building the installer.

For development, `HEIRLOOM_NPCAP=missing` shows the Import screen as it looks without Npcap,
`HEIRLOOM_CAPTURE=off` keeps the importer from starting and `HEIRLOOM_CAPTURE=<script>` runs a
stand-in for the capture program; `HEIRLOOM_DECODER=<url>` points at a stand-in for the decoding service. With
both set, an import can be tested end to end without listening to the network or sending anything out.

## Secret Shop

`shop/` is the helper behind the Secret Shop screen (`shop/README.md`). Epic Seven runs as administrator, so
`app/main/shop.ts` starts the helper as administrator (one Windows prompt per run) and talks to it over a local
connection that the helper opens back to Heirloom, proved with a one-time token.

For development, `HEIRLOOM_SHOP=look` runs the real helper without administrator rights in its look-only mode: it
reports what it recognises on the game's screen and clicks nothing. `HEIRLOOM_SHOP=<script>` runs a stand-in for
the helper, so the screen can be tested without the game.

## Engine

Build and test. Needs Rust (stable); the three small libraries it uses are fetched by cargo.

```
bun run build:engine
bun run test:engine
```

How the app talks to it. The app starts `heirloom-engine.exe` and writes requests to its standard input, one JSON
object per line; answers come back on its standard output, as they finish. Nothing listens on the network.

```
app -> engine   {"id": 7, "op": "/items/getAllItems", "body": null}
engine -> app   {"id": 7, "ok": true, "result": {...}}    or    {"id": 7, "ok": false, "error": "..."}
```

The first line the engine writes is `{"ready": true}`. A search runs on its own thread, so progress readings and
`/system/interrupt` are answered while it runs. Results are numbered in the order builds are enumerated, so the
same search gives the same rows whatever the number of processor threads.

One search runs at a time: asking for a second stops the first and waits for it to end. `/system/interrupt` with
`{"executionId": "..."}` stops the search into that execution, even one the engine has yet to begin; with no body
it stops whichever search is running. When the app goes away (the engine's input closes), a running search ends.

Numbers. Stats are worked out in 32-bit floats in a fixed order, because save files and saved builds were made
with those exact values. Combat Power is an estimate from stats alone and reads lower than the game's own figure.

Best-N search. A search request may carry `inputBestN` (a count), `inputBestNColumn` (a result column such as
`cp`, `spd`, `dmg`) and `inputBestNOrder` (`desc` by default, or `asc`). The engine then keeps only the best N
builds by that column instead of every passing build, and never stops early at the result cap. The reply's
`results` is still the number of builds that passed. It does not apply to Craft missing piece.
