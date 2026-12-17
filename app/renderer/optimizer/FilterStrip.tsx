import { Ban, ChevronDown, Pencil, Target } from "lucide-react";
import type { ReactNode } from "react";
import { FILTER_TIP, RATING_TIP, STAT_TIP } from "./tips";
import type { GameData } from "../../shared/api";
import { heroTargets } from "../heroes/targets";
import { NumberField, Popover, Toggle } from "./controls";
import type { Filters, Range, RatingFilterKey, StatKey } from "./filters";
import { GearIcon, Portrait, SetIcon, STAT_NAME, StatIcon } from "./icons";
import { chipsFromSlots, FOUR_PIECE_SETS, setLabel, stepTwoPiece, toggleFourPiece, TWO_PIECE_SETS } from "./sets";
import { HeroLibraryPanel, type Library } from "./HeroLibrary";
import type { Hero } from "./types";

const STAT_ROWS: { key: StatKey; label: string; name: string; icon: string }[] = [
  { key: "atk", label: "Atk", name: "Attack", icon: "Attack" },
  { key: "def", label: "Def", name: "Defense", icon: "Defense" },
  { key: "hp", label: "Hp", name: "Health", icon: "Health" },
  { key: "spd", label: "Spd", name: "Speed", icon: "Speed" },
  { key: "cr", label: "CRate", name: "Crit chance", icon: "CriticalHitChancePercent" },
  { key: "cd", label: "CDmg", name: "Crit damage", icon: "CriticalHitDamagePercent" },
  { key: "eff", label: "Eff", name: "Effectiveness", icon: "EffectivenessPercent" },
  { key: "res", label: "Res", name: "Effect resistance", icon: "EffectResistancePercent" },
];
const PERCENT_STATS: StatKey[] = ["cr", "cd", "eff", "res"];

// Two columns, in the order of the old app
// Two columns of rating limits, each split into titled sections
const RATING_COLUMNS: { title: string; rows: { key: RatingFilterKey; label: string; name: string }[] }[][] = [
  [
    {
      title: "Damage",
      rows: [
        { key: "dmg", label: "Dmg", name: "Average damage" },
        { key: "dmgps", label: "DmgS", name: "Damage times speed" },
        { key: "mcdmg", label: "Mcd", name: "Max crit damage" },
        { key: "mcdmgps", label: "McdS", name: "Max crit damage times speed" },
        { key: "dmgh", label: "DmgH", name: "Damage from health" },
        { key: "dmgd", label: "DmgD", name: "Damage from defense" },
      ],
    },
    {
      title: "Skills",
      rows: [
        { key: "s1", label: "S1", name: "Skill 1 damage" },
        { key: "s2", label: "S2", name: "Skill 2 damage" },
        { key: "s3", label: "S3", name: "Skill 3 damage" },
      ],
    },
  ],
  [
    {
      title: "Survival",
      rows: [
        { key: "hpps", label: "HpS", name: "Health times speed" },
        { key: "ehp", label: "Ehp", name: "Effective health" },
        { key: "ehpps", label: "EhpS", name: "Effective health times speed" },
      ],
    },
    {
      title: "Gear",
      rows: [
        { key: "score", label: "GS", name: "Gear score" },
        { key: "bs", label: "BS", name: "Build score" },
        { key: "upgrades", label: "Upg", name: "Pieces still to upgrade" },
        { key: "conversions", label: "Conv", name: "Substat conversions" },
        { key: "eq", label: "Eq", name: "Pieces already equipped" },
      ],
    },
  ],
];

const SHARED_MAINS = ["AttackPercent", "HealthPercent", "DefensePercent", "Attack", "Health", "Defense"];
const MAIN_STATS: { slot: "necklace" | "ring" | "boots"; gear: string; stats: string[] }[] = [
  { slot: "necklace", gear: "Necklace", stats: ["CriticalHitChancePercent", "CriticalHitDamagePercent", ...SHARED_MAINS] },
  { slot: "ring", gear: "Ring", stats: ["EffectivenessPercent", "EffectResistancePercent", ...SHARED_MAINS] },
  { slot: "boots", gear: "Boots", stats: ["Speed", ...SHARED_MAINS] },
];

const ENHANCE_LEVELS = [0, 3, 6, 9, 12, 15];
const PRIORITIES = [-1, 0, 1, 2, 3];

const toggled = (list: string[], value: string) => (list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value]);

interface Option {
  value: string;
  name: string;
  icon: ReactNode;
}

/** A dropdown of checkboxes. Its button lists what is ticked. */
function CheckDropdown({ label, placeholder, options, selected, onChange }: { label: string; placeholder: string; options: Option[]; selected: string[]; onChange: (selected: string[]) => void }) {
  const picked = options.filter((option) => selected.includes(option.value));
  return (
    <Popover
      className="pick-list"
      buttonLabel={`${label}: ${picked.length ? picked.map((option) => option.name).join(", ") : placeholder}`}
      button={
        <>
          {picked.length === 0 ? <span className="placeholder">{placeholder}</span> : <span className="picked-text">{picked.map((option) => option.name).join(", ")}</span>}
          <ChevronDown size={13} aria-hidden="true" />
        </>
      }
    >
      {() => (
        <ul className="check-list">
          {options.map((option) => (
            <li key={option.value}>
              <label>
                <input type="checkbox" checked={selected.includes(option.value)} onChange={() => onChange(toggled(selected, option.value))} />
                {option.icon}
                <span>{option.name}</span>
              </label>
            </li>
          ))}
          {picked.length > 0 && (
            <li>
              <button type="button" className="clear-all" onClick={() => onChange([])}>
                Clear
              </button>
            </li>
          )}
        </ul>
      )}
    </Popover>
  );
}

function RangeFields({ range, name, onChange }: { range: Range; name: string; onChange: (range: Range) => void }) {
  return (
    <>
      <NumberField label={`Lowest ${name}`} placeholder="min" value={range.min} onChange={(min) => onChange({ ...range, min })} />
      <NumberField label={`Highest ${name}`} placeholder="max" value={range.max} onChange={(max) => onChange({ ...range, max })} />
    </>
  );
}

interface Props {
  filters: Filters;
  onChange: (filters: Filters) => void;
  hero: Hero | null;
  heroes: Hero[];
  game: GameData;
  onProblem: (message: string) => void;
  library: Library;
  onApplyLibrary: () => void;
  /** Opens the hero's stat targets for editing. */
  onSetTargets: () => void;
  busy: boolean;
}

export function FilterStrip({ filters, onChange, hero, heroes, game, onProblem, library, onApplyLibrary, onSetTargets, busy }: Props) {
  // Substat mods are always searched with reforged stats, so switching them on switches that on too
  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => onChange({ ...filters, [key]: value, ...(key === "substatMods" && value ? { useReforgedStats: true } : {}) });
  const chips = chipsFromSlots(filters.sets);
  // The hero's stat targets, set here or on the Heroes screen, can become the search's minimums
  const targets = heroTargets(hero);
  const targetCount = Object.keys(targets).length;
  const targetsApplied = Object.entries(targets).every(([key, want]) => filters.stats[key as StatKey].min === want);
  const excludedHeroes = heroes.filter((entry) => filters.excludeEquippedBy.includes(entry.id));

  return (
    <div className="filter-strip">
      <HeroLibraryPanel library={library} game={game} onApply={onApplyLibrary} busy={busy} />
      <section className="filter-group pool" aria-labelledby="group-pool">
        <h2 id="group-pool" title="Which of your gear a search may use. Fewer pieces means a faster search.">Gear pool</h2>
        <Toggle label="Use reforged stats" checked={filters.useReforgedStats} disabled={filters.substatMods} title={filters.substatMods ? "Substat mods are always searched with reforged stats" : "Count level 85 gear at the stats it would have after reforging to level 90"} onChange={(value) => set("useReforgedStats", value)} />
        <Toggle label="Use substat mods" checked={filters.substatMods} title="Also try each +15 piece with one substat swapped by a modification gem. Set what to swap under Substat mods in the top bar." onChange={(value) => set("substatMods", value)} />
        <Toggle label="Locked items" title="Also use gear you have locked. Off, locked gear is left alone." checked={filters.allowLocked} onChange={(value) => set("allowLocked", value)} />
        <Toggle label="Equipped items" title="Also use gear other heroes are wearing. Equipping a build then takes it from them." checked={filters.allowEquipped} onChange={(value) => set("allowEquipped", value)} />
        <Toggle label="Keep current" title="Keep the pieces this hero already wears and only fill the empty slots" checked={filters.keepCurrent} onChange={(value) => set("keepCurrent", value)} />
        <Toggle label="Epic gear only" title="Use only Epic (red) gear" checked={filters.epicOnly} onChange={(value) => set("epicOnly", value)} />
        <Toggle label="Craft missing piece" title="Leave one slot open and work out the piece you would need to craft for it. Always keeps every build." checked={filters.craftPiece} onChange={(value) => set("craftPiece", value)} />
        <select className="select" aria-label="Lowest enhance level" title="Leave out gear enhanced below this level" value={filters.enhanceLimit} onChange={(event) => set("enhanceLimit", Number(event.target.value))}>
          {ENHANCE_LEVELS.map((level) => (
            <option key={level} value={level}>
              {level === 15 ? "+15 only" : `+${level} and higher`}
            </option>
          ))}
        </select>
        <Popover
          className="pick-list"
          tip="Leave out the gear these heroes are wearing, so their builds are never broken up"
          button={
            excludedHeroes.length === 0 ? (
              <span className="placeholder">Exclude equipped by…</span>
            ) : (
              <span className="picked">
                {excludedHeroes.slice(0, 6).map((entry) => (
                  <Portrait key={entry.id} code={game.heroes[entry.name]?.code} name={entry.name} size={18} />
                ))}
                <span>{excludedHeroes.length === 1 ? excludedHeroes[0].name : `${excludedHeroes.length} heroes`}</span>
              </span>
            )
          }
        >
          {() => (
            <ul className="check-list">
              {[...heroes]
                .filter((entry) => entry.id !== hero?.id)
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((entry) => (
                  <li key={entry.id}>
                    <label>
                      <input type="checkbox" checked={filters.excludeEquippedBy.includes(entry.id)} onChange={() => set("excludeEquippedBy", toggled(filters.excludeEquippedBy, entry.id))} />
                      <Portrait code={game.heroes[entry.name]?.code} name={entry.name} size={20} />
                      <span>{entry.name}</span>
                    </label>
                  </li>
                ))}
            </ul>
          )}
        </Popover>
      </section>

      <section className="filter-group" aria-labelledby="group-sets">
        <h2 id="group-sets" title="Sets and main stats a build must have. Leave empty to allow anything.">Sets &amp; main stats</h2>
        <div className="sub-label" title="Pick one 4-piece set the build must include">4-piece</div>
        <div className="chip-grid">
          {FOUR_PIECE_SETS.map((entry) => (
            <button key={entry} type="button" className="chip" title={setLabel(entry)} aria-label={setLabel(entry) + " set"} aria-pressed={chips.four === entry} onClick={() => set("sets", toggleFourPiece(filters.sets, entry))}>
              <SetIcon set={entry} />
            </button>
          ))}
        </div>
        <div className="sub-label" title="Pick up to three 2-piece sets the build must include. Click a set again to ask for it twice; right-click to remove one.">2-piece</div>
        <div className="chip-grid">
          {TWO_PIECE_SETS.map((entry) => {
            const count = chips.twos[entry] ?? 0;
            const step = (direction: 1 | -1) => {
              const next = stepTwoPiece(filters.sets, entry, direction);
              if (next) set("sets", next);
              else onProblem("A build only has room for three 2-piece sets.");
            };
            return (
              <button
                key={entry}
                type="button"
                className="chip"
                title={chips.four ? setLabel(entry) : `${setLabel(entry)} (click again for two, right-click to remove one)`}
                aria-label={`${setLabel(entry)} set${count > 1 ? `, ${count} times` : ""}`}
                aria-pressed={count > 0}
                onClick={() => step(1)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  if (count > 0) step(-1);
                }}
              >
                <SetIcon set={entry} />
                {count > 1 && <span className="chip-count">{count}</span>}
              </button>
            );
          })}
        </div>
        {MAIN_STATS.map(({ slot, gear, stats }) => (
          <div className="main-row" key={slot}>
            <span className="row-label" title={`Main stats the ${gear.toLowerCase()} may have. Pick several to allow any of them.`}>
              <GearIcon slot={gear} size={16} /> {gear}
            </span>
            <CheckDropdown
              label={`${gear} main stat`}
              placeholder="Any main stat"
              options={stats.map((stat) => ({ value: stat, name: STAT_NAME[stat], icon: <StatIcon stat={stat} size={13} /> }))}
              selected={filters[slot]}
              onChange={(value) => set(slot, value)}
            />
          </div>
        ))}
        <div className="main-row">
          <span className="row-label" title="Sets no piece of the build may belong to">
            <Ban size={14} aria-hidden="true" /> Exclude
          </span>
          <CheckDropdown
            label="Sets to leave out"
            placeholder="No sets"
            options={[...FOUR_PIECE_SETS, ...TWO_PIECE_SETS].map((entry) => ({ value: entry, name: setLabel(entry), icon: <SetIcon set={entry} size={16} /> }))}
            selected={filters.excludeSets}
            onChange={(value) => set("excludeSets", value)}
          />
        </div>
      </section>

      <section className="filter-group" aria-labelledby="group-stats">
        <h2 id="group-stats" title={FILTER_TIP.stats}>
          Stats
          {hero && (
            <button type="button" className="ghost-button use-targets set-targets" disabled={busy} title="Set the least this hero should have of each stat, with the Hero library's numbers to pick from" onClick={onSetTargets}>
              <Pencil size={12} aria-hidden="true" /> {targetCount === 0 ? "Set targets" : "Edit targets"}
            </button>
          )}
          {hero && (
            <button
              type="button"
              className="ghost-button use-targets"
              disabled={busy || targetCount === 0 || targetsApplied}
              title={targetCount === 0 ? `${hero.name} has no stat targets yet. Press Set targets to add them.` : targetsApplied ? "The minimums already match this hero's stat targets" : "Set the minimums to this hero's stat targets, so every build found meets them"}
              onClick={() => set("stats", { ...filters.stats, ...Object.fromEntries(Object.entries(targets).map(([key, want]) => [key, { ...filters.stats[key as StatKey], min: want }])) })}
            >
              <Target size={12} aria-hidden="true" /> Use targets
            </button>
          )}
        </h2>
        <div className="stat-grid">
          <span />
          <span className="column-label" title={FILTER_TIP.current}>current</span>
          <span className="column-label library-label" title={FILTER_TIP.library}>library</span>
          <span className="column-label" title={FILTER_TIP.min}>min</span>
          <span className="column-label" title={FILTER_TIP.max}>max</span>
          <span className="column-label priority-label" title={FILTER_TIP.priority}>
            Substat priority <span className="hint">-1 to 3</span>
          </span>
          {STAT_ROWS.map(({ key, label, name, icon }) => (
            <div className="grid-row" key={key}>
              <span className="row-label" title={STAT_TIP[key]}>
                <StatIcon stat={icon} /> {label}
              </span>
              <span className="current">{hero ? hero[key].toLocaleString() + (PERCENT_STATS.includes(key) ? "%" : "") : "–"}</span>
              <span className="library-value" data-key={library.importance?.find((entry) => entry.stat === key)?.key || undefined} title={library.value(key) === null ? undefined : `Hero library ${name.toLowerCase()}${library.importance?.find((entry) => entry.stat === key)?.key ? " (a key stat)" : ""}`}>
                {library.value(key) === null ? "" : library.value(key)!.toLocaleString() + (PERCENT_STATS.includes(key) ? "%" : "")}
              </span>
              <RangeFields name={name.toLowerCase()} range={filters.stats[key]} onChange={(range) => set("stats", { ...filters.stats, [key]: range })} />
              <div className="priority-buttons" role="radiogroup" aria-label={`${name} substat priority`}>
                {PRIORITIES.map((value) => (
                  <label key={value}>
                    <input type="radio" name={`priority-${key}`} checked={filters.priority[key] === value} onChange={() => set("priority", { ...filters.priority, [key]: value })} />
                    <span data-set={(value !== 0 && filters.priority[key] === value) || undefined}>{value}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
          <div className="grid-row">
            <span className="row-label" title={RATING_TIP.cp}>
              CP
            </span>
            <span className="current">{hero ? hero.cp.toLocaleString() : "–"}</span>
            <span />
            <RangeFields name="combat power" range={filters.ratings.cp} onChange={(range) => set("ratings", { ...filters.ratings, cp: range })} />
            <label className="top-percent" title={FILTER_TIP.top}>
              <span>Top %</span>
              <input type="range" min={1} max={100} value={filters.topPercent} onChange={(event) => set("topPercent", Number(event.target.value))} />
              <output>{filters.topPercent}</output>
            </label>
          </div>
          <div className="grid-row">
            <span className="row-label" title={FILTER_TIP.itemGs}>
              ItemGS
            </span>
            <span className="current" />
            <span />
            <RangeFields name="gear score per piece" range={filters.itemGs} onChange={(range) => set("itemGs", range)} />
            <span />
          </div>
        </div>
      </section>

      <section className="filter-group" aria-labelledby="group-ratings">
        <h2 id="group-ratings" title={FILTER_TIP.ratings}>Ratings &amp; skills</h2>
        <div className="rating-columns">
          {RATING_COLUMNS.map((column, index) => (
            <div className="rating-grid" key={index}>
              {column.map(({ title, rows }, section) => (
                <div className="grid-row" key={title}>
                  <span className="section-label" data-first={section === 0 || undefined}>
                    {title}
                  </span>
                  <span className="column-label" title={section === 0 ? FILTER_TIP.min : undefined}>{section === 0 ? "min" : ""}</span>
                  <span className="column-label" title={section === 0 ? FILTER_TIP.max : undefined}>{section === 0 ? "max" : ""}</span>
                  {rows.map(({ key, label, name }) => (
                    <div className="grid-row" key={key}>
                      <span className="row-label" title={RATING_TIP[key] ?? name}>
                        {label}
                      </span>
                      <RangeFields name={name.toLowerCase()} range={filters.ratings[key]} onChange={(range) => set("ratings", { ...filters.ratings, [key]: range })} />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      </section>

    </div>
  );
}
