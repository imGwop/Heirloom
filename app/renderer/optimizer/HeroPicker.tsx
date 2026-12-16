import { ChevronDown, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { RTA_EVENT, RTA_LEAGUES, type GameData, type RtaRanking } from "../../shared/api";
import { Popover } from "./controls";
import { ClassIcon, ElementIcon, Portrait } from "./icons";
import type { Hero } from "./types";

const buildCount = (hero: Hero) => {
  const count = hero.builds?.length ?? 0;
  return count === 1 ? "1 build" : `${count} builds`;
};

function HeroLine({ hero, game, size, rta }: { hero: Hero; game: GameData; size: number; rta: { league: string; place: Map<string, number> } }) {
  const place = rta.place.get(game.heroes[hero.name]?.code ?? "");
  return (
    <>
      <Portrait code={game.heroes[hero.name]?.code} name={hero.name} size={size} />
      <span className="hero-text">
        <span className="hero-name">{hero.name}</span>
        <span className="hero-meta">
          <ElementIcon attribute={hero.attribute} size={14} />
          <ClassIcon role={hero.role} size={14} />
          <span>{buildCount(hero)}</span>
          {place !== undefined && <span title={`RTA pick rank: ${RTA_LEAGUES[rta.league] ?? rta.league} league, latest season`}>· RTA #{place}</span>}
        </span>
      </span>
    </>
  );
}

export function HeroPicker({ heroes, game, value, onChange }: { heroes: Hero[]; game: GameData; value: string | null; onChange: (id: string) => void }) {
  const [query, setQuery] = useState("");
  // RTA pick rank by hero code, fetched at most once a day. The picker works the same without it.
  const [rta, setRta] = useState(() => ({ league: "", place: new Map<string, number>() }));
  useEffect(() => {
    const show = (ranking: RtaRanking) => setRta({ league: ranking.league, place: new Map(ranking.codes.map((code, index) => [code, index + 1])) });
    // The Heroes screen sends the ranking when the player sorts by it or picks another league
    const heard = (event: Event) => show((event as CustomEvent<RtaRanking>).detail);
    window.addEventListener(RTA_EVENT, heard);
    void window.heirloom.data.rtaRanking(false).then(
      (ranking) => ranking && window.dispatchEvent(new CustomEvent(RTA_EVENT, { detail: ranking })),
      () => undefined,
    );
    return () => window.removeEventListener(RTA_EVENT, heard);
  }, []);
  const selected = heroes.find((hero) => hero.id === value);
  const sorted = useMemo(() => [...heroes].sort((a, b) => a.name.localeCompare(b.name)), [heroes]);
  const matches = sorted.filter((hero) => hero.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <Popover
      className="hero-picker"
      buttonLabel={selected ? `Hero: ${selected.name}. Choose another` : "Choose a hero"}
      button={
        <>
          {selected ? <HeroLine hero={selected} game={game} size={38} rta={rta} /> : <span className="hero-name">Choose a hero</span>}
          <ChevronDown size={15} aria-hidden="true" />
        </>
      }
    >
      {(close) => (
        <>
          <label className="search-field">
            <Search size={14} aria-hidden="true" />
            <input
              autoFocus
              type="text"
              placeholder="Search heroes"
              aria-label="Search heroes"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && matches[0]) {
                  onChange(matches[0].id);
                  setQuery("");
                  close();
                }
              }}
            />
          </label>
          <ul className="hero-list">
            {matches.map((hero) => (
              <li key={hero.id}>
                <button
                  type="button"
                  className="hero-option"
                  aria-current={hero.id === value || undefined}
                  onClick={() => {
                    onChange(hero.id);
                    setQuery("");
                    close();
                  }}
                >
                  <HeroLine hero={hero} game={game} size={30} rta={rta} />
                </button>
              </li>
            ))}
            {matches.length === 0 && <li className="empty-note">{heroes.length === 0 ? "No heroes yet. Import your gear and heroes first." : "No hero by that name."}</li>}
          </ul>
        </>
      )}
    </Popover>
  );
}
