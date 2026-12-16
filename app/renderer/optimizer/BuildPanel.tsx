import { ArrowRight, Bookmark, BookmarkCheck, Check, Gem, Lock, LockOpen, Pin, PinOff } from "lucide-react";
import type { GameData } from "../../shared/api";
import { GearIcon, Portrait, SetIcon, STAT_NAME } from "./icons";
import { withMod } from "./mods";
import { canReforge, withReforgedValues } from "../gear/logic";
import { setLabel } from "./sets";
import { SLOTS, type CraftedPiece, type Hero, type Item, type ItemMod, type RatingKey, type ResultRow, type Stat } from "./types";

const COMPARED: { key: RatingKey; label: string; percent?: boolean }[] = [
  { key: "atk", label: "Atk" },
  { key: "def", label: "Def" },
  { key: "hp", label: "Hp" },
  { key: "spd", label: "Spd" },
  { key: "cr", label: "CRate", percent: true },
  { key: "cd", label: "CDmg", percent: true },
  { key: "eff", label: "Eff", percent: true },
  { key: "res", label: "Res", percent: true },
  { key: "score", label: "GS" },
];

const isPercent = (type: string) => type.endsWith("Percent");
/** Level 85 gear at +15 can be reforged to level 90 (Gaveleet's can't). */
const needsReforge = (item: Item) => canReforge(item);

const shown = (stat: Stat, reforged: boolean) => {
  const value = reforged && stat.reforgedValue ? stat.reforgedValue : stat.value;
  return value + (isPercent(stat.type) ? "%" : "");
};

/** The piece a build needs crafted: the substats it must have, and how many of its five enhance rolls they take. */
export function CraftedCard({ craft }: { craft: CraftedPiece }) {
  const percent = (type: string) => (isPercent(type) ? "%" : "");
  const open = Math.max(0, 4 - craft.substats.length);
  return (
    <div className="item-card crafted">
      <div className="item-head">
        <GearIcon slot={craft.gear} size={18} />
        <span className="item-enhance">To craft</span>
      </div>
      <div className="item-main">
        <span>{STAT_NAME[craft.mainType] ?? craft.mainType}</span>
        <span>{craft.mainValue + percent(craft.mainType)}</span>
      </div>
      <dl className="item-subs">
        {craft.substats.map((stat, index) => (
          <div key={index} title={`${stat.rolls - 1} enhance ${stat.rolls - 1 === 1 ? "roll" : "rolls"}`}>
            <dt>{STAT_NAME[stat.type] ?? stat.type}</dt>
            <dd>
              {stat.value + percent(stat.type)}
              {stat.rolls > 1 && <span className="rolls"> +{stat.rolls - 1}</span>}
            </dd>
          </div>
        ))}
        {Array.from({ length: open }, (_, index) => (
          <div key={"any" + index} className="any">
            <dt>Any substat</dt>
            <dd />
          </div>
        ))}
      </dl>
      <div className="item-foot">
        {craft.set && <SetIcon set={craft.set} size={16} />}
        <span className="item-set">{craft.set ? setLabel(craft.set) : "Any set"}</span>
        <span className="item-score">Needs {craft.rolls}/5 rolls</span>
      </div>
    </div>
  );
}

/** `compare` marks the card as new when the hero doesn't wear the piece yet, for a build that is being considered. */
export function ItemCard({ item, slot, reforged, heroes, game, heroId, compare }: { item: Item | undefined; slot: string; reforged: boolean; heroes: Hero[]; game: GameData; heroId: string; compare?: boolean }) {
  if (!item) {
    return (
      <div className="item-card empty">
        <GearIcon slot={slot} size={22} />
        <span>No {slot.toLowerCase()}</span>
      </div>
    );
  }
  const wearer = item.equippedById && item.equippedById !== heroId ? heroes.find((hero) => hero.id === item.equippedById) : undefined;
  const isNew = compare && item.equippedById !== heroId;
  // Counted at the stats it gets from reforging, which the player still has to do in the game
  const toReforge = reforged && needsReforge(item);
  const piece = toReforge ? withReforgedValues(item) : item;
  return (
    <div className="item-card" data-new={isNew || undefined}>
      <div className="item-head">
        <GearIcon slot={item.gear} size={18} />
        <span className="item-enhance">+{item.enhance}</span>
        {toReforge ? (
          <span className="item-level" data-reforge title="Shown and counted at its level 90 stats. Reforge this piece in the game to get them.">
            Lv {item.level} <ArrowRight size={10} aria-label="reforged to" /> 90
          </span>
        ) : (
          <span className="item-level">Lv {item.level}</span>
        )}
        {isNew && (
          <span className="item-new" title={wearer ? `Not on this hero yet. Taken from ${wearer.name}` : "Not on this hero yet"}>
            New
          </span>
        )}
        {wearer && (
          <span className="item-marks item-wearer" title={`Equipped by ${wearer.name}`}>
            <Portrait code={game.heroes[wearer.name]?.code} name={wearer.name} size={18} />
          </span>
        )}
      </div>
      <div className="item-main">
        <span>{STAT_NAME[piece.main.type] ?? piece.main.type}</span>
        <span>{shown(piece.main, reforged)}</span>
      </div>
      <dl className="item-subs">
        {piece.substats.map((stat, index) => (
          <div key={index} className={stat.swappedFrom ? "modded" : undefined} title={stat.swappedFrom ? `Substat mod: replaces ${STAT_NAME[stat.swappedFrom.type] ?? stat.swappedFrom.type} ${stat.swappedFrom.value}${isPercent(stat.swappedFrom.type) ? "%" : ""}` : undefined}>
            <dt>
              {STAT_NAME[stat.type] ?? stat.type}
              {stat.swappedFrom && <Gem size={10} aria-label="Substat mod" />}
            </dt>
            <dd>{shown(stat, reforged)}</dd>
          </div>
        ))}
      </dl>
      <div className="item-foot">
        <SetIcon set={item.set} size={16} />
        <span className="item-set">{setLabel(item.set)}</span>
        <span className="item-score" title="Gear score: how good this piece's substats are">
          {Math.round(reforged ? item.reforgedWss : item.wss)}
        </span>
        {item.locked && <Lock className="item-lock" size={12} aria-label="Locked" />}
      </div>
    </div>
  );
}

interface Props {
  hero: Hero;
  row: ResultRow | null;
  itemsById: Map<string, Item>;
  heroes: Hero[];
  game: GameData;
  reforged: boolean;
  busy: boolean;
  onEquip: () => void;
  onSave: () => void;
  onLock: (lock: boolean) => void;
  /** Whether the build is pinned for comparing, and why it can't be when it can't. */
  pinned: boolean;
  pinBlocked: string | null;
  onPin: () => void;
}

/** Tells builds apart by their pieces and the substat mods on them, whatever order the pieces are listed in. */
export function buildKey(build: { items: string[]; mods?: (ItemMod | null)[] }): string {
  return build.items
    .map((id, at) => {
      const mod = build.mods?.[at];
      return mod ? `${id}:${JSON.stringify(mod)}` : id;
    })
    .sort()
    .join("|");
}

export function BuildPanel({ hero, row, itemsById, heroes, game, reforged, busy, onEquip, onSave, onLock, pinned, pinBlocked, onPin }: Props) {
  // With no build picked, the panel shows what the hero wears now
  const items = SLOTS.map((slot) => {
    if (!row) return hero.equipment?.[slot];
    const at = row.items.findIndex((id) => itemsById.get(id)?.gear === slot);
    const item = itemsById.get(row.items[at]);
    return item && withMod(item, row.mods?.[at]);
  });
  const mods = row?.mods?.filter(Boolean).length ?? 0;
  const reforges = row && reforged ? items.filter((item) => item && needsReforge(item)).length : 0;
  const present = items.filter((item): item is Item => !!item);
  const allLocked = present.length > 0 && present.every((item) => item.locked);
  // Saved from this list, or the same pieces and gems as a build the hero already has saved
  const saved = row?.property === "star" || (!!row && !row.craft && (hero.builds ?? []).some((build) => buildKey(build) === buildKey(row)));
  const toSwap = row ? present.filter((item) => item.equippedById !== hero.id).length + (row.craft ? 1 : 0) : 0;

  return (
    <aside className="build-panel" aria-label={row ? "Selected build" : "Current gear"}>
      <h2>
        {row ? "Selected build" : "Current gear"}
        {row && <span className="tag" data-tone={toSwap ? "new" : undefined}>{toSwap === 0 ? "Already equipped" : `${toSwap} new ${toSwap === 1 ? "piece" : "pieces"}`}</span>}
        {reforges > 0 && <span className="tag" data-tone="todo">{reforges} to reforge</span>}
        {mods > 0 && <span className="tag">{mods === 1 ? "1 substat mod" : `${mods} substat mods`}</span>}
        {row && (
          <button type="button" className="icon-button pin-button" aria-pressed={pinned} disabled={!pinned && !!pinBlocked} aria-label={pinned ? "Unpin this build" : "Pin this build to compare"} title={pinned ? "Pinned. Click to take it out of the comparison." : (pinBlocked ?? "Pin this build, then pin others and press Compare to see them side by side")} onClick={onPin}>
            {pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />}
          </button>
        )}
      </h2>
      <dl className="compare">
        {COMPARED.map(({ key, label, percent }) => {
          const now = hero[key] ?? 0;
          const next = row ? (row[key] ?? 0) : now;
          const unit = percent ? "%" : "";
          return (
            <div key={key}>
              <dt>{label}</dt>
              <dd>
                {row && (
                  <>
                    <span className="was">{now.toLocaleString() + unit}</span>
                    <ArrowRight size={10} aria-label="becomes" />
                  </>
                )}
                <span data-change={next > now ? "up" : next < now ? "down" : undefined}>{next.toLocaleString() + unit}</span>
              </dd>
            </div>
          );
        })}
      </dl>
      <div className="item-grid">
        {items.map((item, index) =>
          row?.craft?.gear === SLOTS[index] ? (
            <CraftedCard key={SLOTS[index]} craft={row.craft} />
          ) : (
          <ItemCard key={SLOTS[index]} item={item} slot={SLOTS[index]} reforged={reforged} heroes={heroes} game={game} heroId={hero.id} compare={!!row} />
          ),
        )}
      </div>
      <div className="build-actions">
        <button type="button" className="button primary" disabled={!row || busy} title="Put this build on the hero. Pieces worn by other heroes are taken from them." onClick={onEquip}>
          <Check size={15} aria-hidden="true" /> {row?.craft ? "Equip owned" : "Equip"}
        </button>
        <button type="button" className="button" disabled={!row || busy || saved || !!row.craft} title={row?.craft ? "A build with a piece still to craft can't be saved" : "Keep this build with the hero without equipping it. Saved builds are listed on the Heroes screen."} onClick={onSave}>
          {saved ? <BookmarkCheck size={15} aria-hidden="true" /> : <Bookmark size={15} aria-hidden="true" />} {saved ? "Saved" : "Save"}
        </button>
        <button type="button" className="button" disabled={!row || busy || present.length === 0} title="Lock these pieces so other heroes' searches leave them alone, or unlock them" onClick={() => onLock(!allLocked)}>
          {allLocked ? <LockOpen size={15} aria-hidden="true" /> : <Lock size={15} aria-hidden="true" />} {allLocked ? "Unlock" : "Lock"}
        </button>
      </div>
    </aside>
  );
}
