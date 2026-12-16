// Game icons: sets, stats, gear slots, hero class and element.

import { setLabel } from "./sets";

const files = import.meta.glob<string>("../assets/game/*.png", { eager: true, query: "?url", import: "default" });
const url = (name: string) => files[`../assets/game/${name}.png`] ?? "";


const STAT_FILE: Record<string, string> = {
  Attack: "statatk",
  AttackPercent: "statatkpercent",
  Defense: "statdef",
  DefensePercent: "statdefpercent",
  Health: "stathp",
  HealthPercent: "stathppercent",
  Speed: "statspd",
  CriticalHitChancePercent: "statcr",
  CriticalHitDamagePercent: "statcd",
  EffectivenessPercent: "stateff",
  EffectResistancePercent: "statres",
};

export const STAT_NAME: Record<string, string> = {
  Attack: "Attack",
  AttackPercent: "Attack %",
  Defense: "Defense",
  DefensePercent: "Defense %",
  Health: "Health",
  HealthPercent: "Health %",
  Speed: "Speed",
  CriticalHitChancePercent: "Crit Chance",
  CriticalHitDamagePercent: "Crit Damage",
  EffectivenessPercent: "Effectiveness",
  EffectResistancePercent: "Effect Resist",
};

export function SetIcon({ set, size = 20 }: { set: string; size?: number }) {
  const file = setLabel(set).toLowerCase();
  return <img className="game-icon" src={url("set" + file)} width={size} height={size} alt={setLabel(set)} draggable={false} />;
}

/** A stat icon drawn in the text colour, so it works on both themes. */
export function StatIcon({ stat, size = 14 }: { stat: string; size?: number }) {
  const file = STAT_FILE[stat];
  if (!file) return <span style={{ width: size }} />;
  return <span className="stat-icon" style={{ width: size, height: size, ["--icon" as string]: `url(${url(file + "_dt")})` }} aria-hidden="true" />;
}

/** A gear slot icon: the game's own. */
export function GearIcon({ slot, size = 18 }: { slot: string; size?: number }) {
  return <img className="game-icon gear-icon" src={url("gear" + slot.toLowerCase())} width={size} height={size} alt={slot} title={slot} draggable={false} />;
}

const CLASS_NAME: Record<string, string> = { manauser: "Soul Weaver", assassin: "Thief", knight: "Knight", mage: "Mage", ranger: "Ranger", warrior: "Warrior" };
const ELEMENT_NAME: Record<string, string> = { wind: "Earth", fire: "Fire", ice: "Ice", light: "Light", dark: "Dark", aether: "Aether" };
// The game data calls the Earth element "wind"
const ELEMENT_FILE: Record<string, string> = { wind: "earth" };

export function ClassIcon({ role, size = 16 }: { role: string; size?: number }) {
  const name = CLASS_NAME[role] ?? role;
  return <img className="game-icon" src={url("class" + role)} width={size} height={size} alt={name} title={name} draggable={false} />;
}

export function ElementIcon({ attribute, size = 16 }: { attribute: string; size?: number }) {
  const name = ELEMENT_NAME[attribute] ?? attribute;
  return <img className="game-icon" src={url("element" + (ELEMENT_FILE[attribute] ?? attribute))} width={size} height={size} alt={name} title={name} draggable={false} />;
}

export function Portrait({ code, name, size = 36 }: { code: string | undefined; name: string; size?: number }) {
  return (
    <span className="portrait" style={{ width: size, height: size }} aria-hidden="true">
      <span>{name.slice(0, 1)}</span>
      {code && <img src={`gw-image://portrait/${code}_s.png`} alt="" loading="lazy" draggable={false} onError={(event) => (event.currentTarget.style.display = "none")} />}
    </span>
  );
}
