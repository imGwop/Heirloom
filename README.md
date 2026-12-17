<div align="center">
  <img src="build/icon.png" alt="" width="88">
  <h1>Heirloom</h1>
  <p>Gear optimizer and companion for Epic Seven</p>
  <p>
    <a href="https://github.com/imGwop/Heirloom/releases"><b>Download</b></a> ·
    <a href="#getting-started">Getting started</a> ·
    <a href="#optimizer">Optimizer</a> ·
    <a href="#gear">Gear</a> ·
    <a href="#heroes">Heroes</a> ·
    <a href="#import">Import</a> ·
    <a href="#secret-shop">Secret Shop</a> ·
    <a href="#troubleshooting">Troubleshooting</a>
  </p>
</div>

![The Optimizer with a finished search and a build selected](docs/screenshots/optimizer.png)

Heirloom finds the best builds for your heroes from the gear you own. It follows the
[Fribbels Epic 7 Optimizer](https://github.com/fribbels/Fribbels-Epic-7-Optimizer) in what it does and reads
the same save files, with its own search engine and interface.

## Features

- **[Optimizer](#optimizer):** searches every combination of your gear for a hero, with stat, set
  and rating filters, reforged stats and substat mods.
- **[Hero library](#hero-library):** shows the sets, artifacts and stats other players use on the
  same hero, and fills in the filters from them.
- **[Compare builds](#compare-builds):** put up to three builds, found by a search or saved, side by side with
  what the hero wears now.
- **[Craft missing piece](#craft-missing-piece):** works out the one piece you would need to
  craft to reach a build your gear can't.
- **[Gear](#gear):** browse, filter, edit, reforge and lock every piece you own, with a
  [list of spares you could sell](#surplus-spares).
- **[Heroes](#heroes):** every hero's stats in one table, [stat targets](#stat-targets) per hero, the gear each
  still has to reforge or enhance, saved builds per hero, and an order by RTA pick rate.
- **[Import](#import):** reads your gear and heroes straight from the game and tells you what changed, or loads
  a Fribbels save file.
- **[Secret Shop](#secret-shop):** buys Covenant Bookmarks and Mystic Medals and refreshes the
  shop for you, up to a skystone budget.

Every screen and control is explained below. Hovering any label in the app shows a short explanation too.

## Install

Download `Heirloom-Setup-<version>.exe` from [Releases](https://github.com/imGwop/Heirloom/releases) and run it.
The installer is unsigned, so Windows SmartScreen warns on first run. The app updates itself after that.

Reading from the game also needs [Npcap](https://npcap.com), a free network capture driver. The Import screen
says when it is missing.

## Getting started

1. **Bring in your account.** Open Import with Heirloom running, start Epic Seven, wait for the lobby, then
   press **Read from game**. Check what was found and merge it. A Fribbels save file loads from the same screen.
2. **Pick a hero in the Optimizer.** The Hero library panel shows what other players build; **Apply to
   filters** fills in stat minimums, substat priorities and sets from those builds.
3. **Press Start.** Every combination of your gear that passes the filters is listed, with its stats and
   ratings.
4. **Choose a build.** Click a row to see its six pieces against what the hero wears now, then **Equip** it
   in Heirloom, **Save** it as a named build, or **Lock** its pieces so other heroes' searches leave them alone.
5. **Move the gear in the game.** Heirloom never changes your account; it tells you what to equip.

Your heroes and gear are saved to `Documents/Heirloom/autosave.json` after every change.

## Optimizer

The top bar picks the hero and holds **Bonus stats**, **Substat mods**, **Load last** (the filters this hero
was last searched with), **Reset** and **Start**. Below it are five filter panels, then the builds found on
the left and the selected build on the right.

### Hero library

Builds other players have saved for this hero, from the
[Fribbels Hero Library](https://fribbels.github.io/e7/hero-library.html).

<img src="docs/screenshots/optimizer-hero-library.png" alt="Hero library panel" width="224">

- **Which builds to look at:** for example the top 25% by gear score.
- **Set combos and artifacts:** the most common ones, with the share of builds using each. Click a set combo to
  ask for it when you apply; click an artifact to look only at builds that use it.
- **Library column:** the Stats panel shows each stat among those builds beside your own, at the point you
  choose (25th percentile, median and so on).
- **Apply to filters:** sets minimums for the hero's key stats, the substat priorities, Top % and the picked
  sets.

Only the hero's name is sent to the Hero Library, and each hero's builds are kept on your PC for three days.

### Gear pool

Which of your gear a search may use. Fewer pieces means a faster search.

<img src="docs/screenshots/optimizer-gear-pool.png" alt="Gear pool and set filters" width="472">

| Switch | What it does |
|---|---|
| Use reforged stats | Counts level 85 gear at the stats it would have after reforging to level 90. Always on, and greyed out, while Use substat mods is on. |
| Use substat mods | Also tries each +15 piece with one substat swapped by a modification gem. What may be swapped is set under [Substat mods](#substat-mods). |
| Locked items | Also uses gear you have locked. Off, locked gear is left alone. |
| Equipped items | Also uses gear other heroes are wearing. Equipping a build then takes it from them. |
| Keep current | Keeps the pieces this hero already wears and only fills the empty slots. |
| Epic gear only | Uses only Epic (red) gear. |
| Craft missing piece | Leaves one slot open and works out the piece you would need to craft for it. See [Craft missing piece](#craft-missing-piece). |

Below the switches you can leave out gear under an enhance level, and leave out the gear of heroes whose
builds must never be broken up.

### Sets and main stats

What a build must have; leave them empty to allow anything. The panel is on the right of the picture above.

- **4-piece and 2-piece sets:** pick one 4-piece set and up to three 2-piece sets. Click a set again to ask
  for it twice, right-click to remove one.
- **Necklace, Ring, Boots:** the main stats allowed on each.
- **Exclude:** sets no piece may belong to.

### Stats and substat priority

<img src="docs/screenshots/optimizer-stats.png" alt="Stat limits and substat priority" width="529">

- **Stats:** limits on the hero's final stats. The left box is the least a build must have, the right box the
  most. The **current** column is the hero as geared now and **library** is what other players' builds have.
- **Set targets** (or **Edit targets**)**:** opens the hero's [stat targets](#stat-targets) without leaving the
  Optimizer. A Library column shows what other players' builds have, from the builds picked in the Hero library
  panel: click a number to take it, or **Fill key stats** to take the hero's key stats at once.
- **Use targets:** fills the least boxes from the hero's [stat targets](#stat-targets), so every build found
  meets them. It is greyed out for a hero with no targets.
- **Substat priority:** tells the search which substats matter for this hero, from -1 to 3. Every piece is
  scored by its rolls in each substat times the number you give it.
- **Top %:** searches only the best share of each slot's gear, ranked by those priorities. At 30, each slot's
  top 30% of pieces are tried. Lower is much faster but can miss builds that use a lower-ranked piece.

### Ratings and skills

Ratings don't appear in the game: they are numbers worked out from the stats to help choose between builds.
Each takes a least and a most, like the stat boxes.

<img src="docs/screenshots/optimizer-ratings.png" alt="Rating limits" width="404">

| Rating | Meaning |
|---|---|
| Dmg | Average damage: attack × crit damage, weighted by crit chance |
| DmgS | Average damage × speed |
| Mcd | Max crit damage: attack × crit damage, as if every hit crits |
| McdS | Max crit damage × speed |
| DmgH | Health × crit damage, for health-scaling bruisers |
| DmgD | Defense × crit damage, for defense-scaling bruisers |
| HpS | Health × speed |
| Ehp | Effective health: health × (defense ÷ 300 + 1) |
| EhpS | Effective health × speed |
| S1, S2, S3 | Damage of each skill, from the hero's own multipliers |
| GS | Gear score of the whole build |
| BS | Build score: everything the gear adds to the hero as one number |
| Upg | Pieces that still need enhancing or reforging |
| Conv | Pieces that are conversion gear |
| Eq | Pieces another hero is wearing right now |

### Results

![Builds found by a search](docs/screenshots/optimizer-results.png)

Each row is one build; the **now** row is the hero as geared. Click a column to sort by it, and switch
between All, Stats, Ratings and Damage columns at the top right. Cells are tinted by how each value compares
with the other builds shown.

A search keeps every passing build up to a limit, or only the best builds by a rating you pick; both are set
in [Settings](#settings).

### Selected build

Clicking a build shows its stats against the hero's current ones and its six pieces.

<img src="docs/screenshots/optimizer-build.png" alt="The selected build's six pieces" width="420">

- **NEW** marks a piece the hero isn't wearing yet.
- A level shown as `85 → 90` is counted at its reforged stats; reforge that piece in the game to get them.
- The number at the bottom right of each card is the piece's gear score.
- **Equip** puts the build on the hero in Heirloom, taking pieces from other heroes if needed. The message
  that follows has an **Undo** button, which gives every piece back to whoever wore it; the Heroes screen
  keeps an **Undo equip** button after the message has gone. Only the latest equip can be undone, and not
  once gear has changed since.
- **Save** keeps it as a saved build for the hero.
- **Lock** and unlock its pieces.

### Compare builds

Pin builds you are choosing between and look at them next to each other.

<img src="docs/screenshots/compare-stats.png" alt="Two pinned builds and a saved build compared stat by stat" width="760">

- **Pin:** the pin button at the top right of the Selected build panel keeps that build aside. Up to three can
  be pinned, and pinned builds carry a pin mark in the results.
- **Compare:** the button beside the column switcher opens the comparison, with what the hero wears now in the
  first column.
- **Stats, ratings and damage:** green is better than now, red is worse, and the best of the pinned builds is
  highlighted in each row.
- **Gear:** the six pieces of each build, slot by slot. Pieces the hero already wears are faded, so the ones
  that would change stand out.
- **Select** puts a build back in the Selected build panel to equip, save or lock. The crossed-out pin takes it
  out of the comparison.

<img src="docs/screenshots/compare-gear.png" alt="The pieces of two pinned builds and a saved build side by side" width="760">

Pins stay through new searches, so builds found with different filters can be compared. They clear when you
pick another hero.

**Saved builds** can be compared too. In the comparison, **Add saved build** puts one of the hero's saved
builds beside the pinned ones, under its own name. On the [Heroes](#heroes) screen, **Compare** in the saved
builds bar opens the same view with the hero's saved builds.

### Craft missing piece

For when your gear can't reach the stats you want. With **Craft missing piece** on in the Gear pool, a search
builds every combination from five pieces you own plus one piece you don't have yet, and works out what that
piece would need.

<img src="docs/screenshots/craft-missing-piece.png" alt="A build with one piece still to craft" width="420">

- The piece appears as a dashed **To craft** card: its slot, set, main stat and the substats it needs.
- **+1**, **+2** beside a substat is how many enhance rolls must land on it, and **Needs 3/5 rolls** is how
  many of the piece's five rolls the build depends on. Fewer is easier to craft.
- Builds that need a crafted piece carry that slot's icon in the results.
- **Equip owned** equips the five pieces you have. A build with a piece to craft can't be saved.

In the picture, the fastest build found ends with boots to craft: Health set, Speed main stat, and three
rolls into Health % and Effectiveness.

### Bonus stats

Everything that changes a hero's stats besides gear: artifact and its level, imprint, exclusive equipment,
stars and awakening, and skill enhancements. Reading from the game fills these in. You can add any other
flat or percent stats on the right, and choose which version of each skill the S1, S2 and S3 columns rate.

<img src="docs/screenshots/bonus-stats.png" alt="Bonus stats dialog" width="760">

### Substat mods

With **Use substat mods** on, a search also tries each +15 piece with one substat replaced by a modification
gem. This dialog sets the rules per hero.

<img src="docs/screenshots/substat-mods.png" alt="Substat mods dialog" width="760">

- **Wanted substats** are what a gem may add, **Unwanted substats** are what it may replace, and the middle
  column is never touched. Drag a stat between columns or use its arrows.
- **Limit rolls:** only substats with this many rolls or fewer are replaced.
- **Mod grade** and **Roll quality:** which gem values to use, and where the new substat lands between the
  gem's lowest and highest roll.

## Gear

![The Gear screen](docs/screenshots/gear.png)

Every piece you own, with its substats in columns and four scores:

| Column | Meaning |
|---|---|
| score | Gear score: how good the piece's substats are |
| dscore | Damage score: attack, speed and crit |
| sscore | Support score: health, defense, speed and resist |
| cscore | Combat score: everything but effectiveness and resist |

The bar above the table searches, filters and changes gear:

![Gear filters](docs/screenshots/gear-filters.png)

- **Search** takes any mix of slot, set, stat, hero, rank, +enhance or level, such as `speed boots +15` or
  `hp% 85 unequipped`. Every word has to match.
- **Filters** narrow by type, set, main stat and substats, level, enhance, equipped or locked state,
  and pieces that could gain a substat from a modification gem.
- **Add, Edit, Duplicate, Remove** change pieces by hand; **Reforge** turns level 85 gear at +15 into its
  level 90 version.
- **Unequip, Lock, Unlock** work on everything selected. Ctrl-click or Shift-click selects several pieces;
  double-click edits one.
- **Sorting:** click a column's name. A small mark above the name means lowest first, below it highest first.

<img src="docs/screenshots/gear-edit.png" alt="Edit gear dialog" width="560">

### Surplus spares

Cleanup advice for a full inventory. Under **More**, set the last dropdown to **Surplus spares** to list the
spare pieces least worth keeping.

![The Gear screen showing surplus spares](docs/screenshots/gear-surplus.png)

- Only finished spares are judged: +15, not worn by anyone, not locked, and in no saved build.
- A piece is compared with your other unworn pieces of the same type, set and main stat.
- It is surplus when at least five of those are better by gear score, by damage score, by support score, by
  combat score and by speed alike. A piece near the top in any one of them is kept.
- Selecting a piece says how many spares it was compared with and how many beat it.

This is a suggestion, not a guarantee: it doesn't search builds for every hero. Look over the list before you
sell or extract anything, and lock the pieces you want left out of it.

## Heroes

![The Heroes screen](docs/screenshots/heroes.png)

Every hero with the stats and ratings of the gear they wear now.

- **Filters:** search by name, or filter by element and class.
- **RTA order:** sorts by pick rate in the latest RTA season for the league you choose, from the game's
  public hero record. The rank also shows in the Optimizer's hero picker.
- **Use reforged stats:** shows level 85 gear at its level 90 stats.
- **to do:** the last column counts the gear a hero wears that still needs work in the game. A hammer is pieces
  ready to reforge (level 85 at +15); arrows are pieces below +15. A target mark means the hero is short of a
  [stat target](#stat-targets). Click the column's name to bring those heroes to the top. The selected hero's
  panel says the same in words.
- **Side panel:** the selected hero's six pieces, with **Optimize**, **Bonus stats**, **Substat mods**,
  **Unequip**, **Lock** and **Unlock**. The bin removes the hero and asks first; their gear stays.
- **Saved builds:** keep what the hero wears as a build, and equip, rename or remove saved ones. Builds saved
  from the Optimizer land here too. **Compare** shows them [side by side](#compare-builds).
- The list opens sorted the way you left it.

### Stat targets

Goals for a hero, such as 280 speed and 100% crit chance, so you can see who still needs work.

<img src="docs/screenshots/stat-targets.png" alt="A hero's stat targets in the side panel" width="420">

- **Set** or **Edit**, beside Targets in the side panel, takes the least the hero should have of each stat.
  Leave a stat blank for no target.

  <img src="docs/screenshots/stat-targets-edit.png" alt="Setting a hero's stat targets" width="400">

- **In the side panel**, each target shows what the hero has now over the goal: amber when short, a green tick
  when met.
- **In the list**, a stat below its target is shown in amber, and the **to do** column carries a target mark.
  Sorting by that column brings those heroes up.
- **In the Optimizer**, **Set targets** edits them with the Hero library's numbers to pick from, and
  **Use targets** turns them into the search's minimums.

Targets are kept in your save file with the hero.

## Import

<img src="docs/screenshots/import.png" alt="The Import screen" width="730">

**From the game.** Heirloom listens to the game's network traffic on your PC from the moment it starts.

1. Leave Heirloom open.
2. Start Epic Seven and wait for the lobby. If the game was already running before Heirloom, restart it.
3. Press **Read from game**, check what was found, then merge it.

A read brings in your gear and who wears it, and for each hero their stars, artifact and its
level, imprint, exclusive equipment and skill enhancements, so their stats match the game without typing
anything in.

You can leave out gear under an enhance level and choose which heroes to bring in. Merging keeps each
piece's lock and saved builds, and any bonus stats you typed in by hand. By default each merge also writes
`heirloom-save.json` to `Documents/Heirloom` as a backup.

Pressing Read from game sends the captured game data to Fribbels' online service to be decoded. Nothing is
sent until you press it.

**What changed.** After a merge, the screen lists what the import changed, and keeps it until the next one:

<img src="docs/screenshots/import-changes.png" alt="What the last import changed" width="656">

- new pieces, best first
- pieces enhanced, reforged or modified, with their level before and after
- pieces no longer in the game, and who wore them
- heroes wearing different gear, with the slots that changed

**Save files.** Save a copy of everything, load a save file (Heirloom's or a Fribbels optimizer one), add only
the gear from a file, or erase everything.

## Secret Shop

![The Secret Shop screen](docs/screenshots/secret-shop.png)

Buys Covenant Bookmarks and Mystic Medals whenever the Secret Shop has them, then refreshes the shop, until
the skystone budget is spent. Friendship Bookmarks are optional.

1. Open the Secret Shop in the game, windowed and not minimized.
2. Set the skystone budget (3 skystones per refresh).
3. Press **Start**. Windows asks for administrator rights, because the game runs with them.

The game can sit behind other windows, and your mouse and keyboard stay free. Leaving the Secret Shop pauses
the run, or ends it if you turn that switch off. The screen keeps a count of refreshes, skystones spent and
what was bought.

If the game stops responding, the run ends and says so. Every run is also written to a file (`run-<date>-<time>.log`)
in the `shop` folder of Heirloom's data folder, which the Info screen opens; the newest ten are kept. After an
overnight run it shows how far the run got and why it ended.

> Automating the game may break Epic Seven's terms of service and could put your account at risk. Use it at
> your own discretion.

## Settings

![The Settings screen](docs/screenshots/settings.png)

- **Importing:** whether each merge from the game also writes a save file.
- **Searches:** unlock gear when it is unequipped; whether the Rage, Penetration and Fervor sets count in
  damage ratings, and the enemy defense the Penetration set is rated against.
- **Builds a search keeps:** every passing build up to a limit (10,000 to 5,000,000), or only the best builds
  by a rating, which uses far less memory.
- **Appearance:** dark, light or matching Windows.
- **Hero data, engine and updates:** check for new heroes, restart the optimizer engine, and check for a new
  version.

## What Heirloom sends and fetches

Your heroes and gear leave your PC at one moment only: when you press Read from game, to be decoded. Apart
from that, the only thing of yours that goes out is the name of a hero you open, to the Hero Library. Your save
file, saved builds and settings are never uploaded. The Info screen in the app lists the same things:

| When | What happens |
|---|---|
| Read from game | The game traffic captured on your PC, which holds your heroes and gear, is sent to Fribbels' decoding service. Only when you press the button. |
| Opening a hero in the Optimizer | The hero's name is sent to the Fribbels Hero Library to fetch other players' builds. |
| RTA order | At most once a day, the game's public hero record is asked which heroes are picked most. Nothing of yours is sent. |
| Starting Heirloom | Hero and artifact data is downloaded, with portraits and artifact pictures as they are first shown. Nothing of yours is sent. |
| Updates | Heirloom asks GitHub whether a newer version exists and downloads it. Nothing of yours is sent. |

Your data lives in two places, both on your PC, and updating or uninstalling Heirloom leaves them alone:
`Documents/Heirloom` for heroes, gear and saved builds, and Heirloom's settings folder for settings and
downloaded game data. The Info screen opens either one.

## Troubleshooting

- **Windows warns about the installer.** It is unsigned. Choose "More info", then "Run anyway".
- **Import says Npcap is missing.** Install [Npcap](https://npcap.com) and come back to Heirloom; it looks
  again by itself.
- **Read from game finds nothing.** The game has to start after Heirloom. Restart Epic Seven, wait for the
  lobby, and read again.
- **A search stops responding.** Restart the optimizer engine from Settings. Results of the running search
  are lost; your heroes and gear are not.
- **A search warns that only the first builds were kept.** Tighten the filters, lower Top %, or switch
  Settings to keep only the best builds.

## Build from source

Needs [Bun](https://bun.sh) and [Rust](https://rustup.rs) (for the optimizer engine).

```
bun install
bun run build:engine
bun importer/python.ts
bun run start
```

`bun run installer` builds the Windows installer into `release/`. [DEVELOPMENT.md](DEVELOPMENT.md) has the project
layout, test switches, releasing and engine details.

## Credits

Heirloom follows the [Fribbels Epic 7 Optimizer](https://github.com/fribbels/Fribbels-Epic-7-Optimizer) in what
it does and reads its save files. The game-data decoding service, the hero data and the Hero Library with its
player build data are Fribbels' work, used as online services. The optimizer engine uses the Rust libraries
serde_json and rayon (MIT or Apache 2.0). `importer/scapy` is scapy 2.5.0 under the GPL
version 2 (`importer/SCAPY-LICENSE`). The installer includes [Python](https://www.python.org) under the PSF licence, with NumPy (BSD), OpenCV (Apache 2.0), pywin32 (PSF) and windows-capture (MIT) for the Secret Shop. Epic Seven and its art belong to Smilegate. Heirloom is a fan project and is
not affiliated with them.
