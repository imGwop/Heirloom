import { useEffect, useRef, useState } from "react";
import type { GameData } from "../../shared/api";
import { artifactStats } from "../optimizer/filters";
import type { Hero } from "../optimizer/types";
import { ArtifactPicker } from "./ArtifactPicker";
import { BONUS_FIELDS, bonusFormFromHero, exclusiveChoices, imprintChoices, SKILL_KEYS, skillChoices, type BonusForm } from "./bonus";

const LEVELS = Array.from({ length: 31 }, (_, index) => String(30 - index));

/** A hero's artifact, imprint, exclusive equipment and any other bonus stats. */
export function BonusDialog({ hero, game, onSave, onClose }: { hero: Hero; game: GameData; onSave: (form: BonusForm) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState<BonusForm>(() => bonusFormFromHero(hero));
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const info = game.heroes[hero.name];
  const imprints = imprintChoices(info);
  const exclusives = exclusiveChoices(info);
  const artifacts = Object.keys(game.artifacts).sort();
  const artifact = form.artifactName !== "None" ? artifactStats(game, form.artifactName, form.artifactLevel) : null;
  const set = <K extends keyof BonusForm>(key: K, value: BonusForm[K]) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <dialog ref={dialog} closedby="any" className="form-dialog wide" aria-labelledby="bonus-title" onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(form);
        }}
      >
        <h2 id="bonus-title">Bonus stats for {hero.name}</h2>
        <div className="bonus-body">
          <div>
            <h3>From the game</h3>
            <div className="form-grid two">
              <div className="field wide">
                <span>Artifact</span>
                <ArtifactPicker artifacts={artifacts} value={form.artifactName} onChange={(name) => set("artifactName", name)} />
              </div>
              <label>
                <span>Artifact level</span>
                <select className="select" value={form.artifactLevel} disabled={form.artifactName === "None"} onChange={(event) => set("artifactLevel", event.target.value)}>
                  {LEVELS.map((level) => (
                    <option key={level}>{level}</option>
                  ))}
                </select>
              </label>
              <p className="muted artifact-gives">{artifact ? `Gives ${Math.round(artifact.attack)} attack, ${Math.round(artifact.health)} health${artifact.defense ? `, ${Math.round(artifact.defense)} defense` : ""}` : "No artifact"}</p>
              <label>
                <span>Imprint</span>
                <select className="select" value={form.imprintNumber} disabled={imprints.length === 0} onChange={(event) => set("imprintNumber", event.target.value)}>
                  <option value="None">None</option>
                  {imprints.map((choice) => (
                    <option key={choice.value} value={choice.value}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Exclusive equipment</span>
                <select className="select" value={form.eeNumber} disabled={exclusives.length === 0} onChange={(event) => set("eeNumber", event.target.value)}>
                  <option value="None">None</option>
                  {exclusives.map((choice) => (
                    <option key={choice.value} value={choice.value}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="wide">
                <span>Stars</span>
                <select className="select" value={form.stars} onChange={(event) => set("stars", event.target.value)}>
                  <option value="6">6 stars, fully awakened</option>
                  <option value="5">5 stars, fully awakened</option>
                </select>
              </label>
              <label className="wide">
                <span>Skill enhancements</span>
                <input className="text-field" inputMode="numeric" placeholder="0" value={form.skillEnhancements} onChange={(event) => set("skillEnhancements", event.target.value.replace(/[^0-9]/g, "").slice(0, 2))} />
              </label>
              <p className="muted skill-hint wide">The +N beside the hero's portrait in game. It raises Combat Power by about 1.3% each; the exact amount depends on the hero and the skill.</p>
            </div>
            <h3>Skill ratings</h3>
            <p className="muted skill-hint">Which version of each skill the S1, S2 and S3 columns rate.</p>
            <div className="form-grid">
              {SKILL_KEYS.map((skill) => {
                const choices = skillChoices(info, skill);
                const chosen = choices.find((choice) => choice.value === form.skills[skill]) ?? choices[0];
                return (
                  <label key={skill} className="skill-choice">
                    <span>{skill}</span>
                    <select className="select" value={chosen?.value ?? ""} disabled={choices.length < 2} onChange={(event) => set("skills", { ...form.skills, [skill]: event.target.value })}>
                      {choices.length === 0 && <option value="">No damage or healing to rate</option>}
                      {choices.map((choice) => (
                        <option key={choice.value} value={choice.value}>
                          {choice.label}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </div>
          </div>
          <div>
            <h3>Anything else to add</h3>
            <div className="form-grid two">
              {BONUS_FIELDS.map((field) => (
                <label key={field.key}>
                  <span>{field.label}</span>
                  <input
                    className="text-field"
                    inputMode={field.decimal ? "decimal" : "numeric"}
                    value={form.typed[field.key]}
                    onChange={(event) => set("typed", { ...form.typed, [field.key]: event.target.value.replace(field.decimal ? /[^0-9.-]/g : /[^0-9-]/g, "").slice(0, 7) })}
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
        <div className="dialog-actions">
          <button type="button" className="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="button primary">
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
