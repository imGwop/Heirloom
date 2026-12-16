import { ExternalLink, FolderOpen } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppInfo } from "../../shared/api";

const REPOSITORY = "https://github.com/imGwop/Heirloom";

/** What Heirloom is, where it keeps the player's data, what it sends out, and whose work it builds on. */
export function Info() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    void window.heirloom.info.get().then(setInfo);
  }, []);

  return (
    <div className="page settings-page">
      <h1>Info</h1>
      <div className="settings-columns">
        <div>
          <section className="setting-group" aria-labelledby="about-heading">
            <h2 id="about-heading">About</h2>
            <div className="setting-row">
              <span className="setting-text">
                Heirloom {info?.version}
                <small>A gear optimizer and companion for Epic Seven. A fan project, not affiliated with Smilegate.</small>
              </span>
              <span className="link-row">
                <Link href={REPOSITORY}>Source</Link>
                <Link href={REPOSITORY + "/releases"}>Releases</Link>
                <Link href={REPOSITORY + "/issues"}>Report a problem</Link>
              </span>
            </div>
          </section>

          <section className="setting-group" aria-labelledby="files-heading">
            <h2 id="files-heading">Your data</h2>
            <div className="setting-row">
              <span className="setting-text">
                Heroes, gear and saved builds
                <small className="path">{info?.saveFile}</small>
              </span>
              <button type="button" className="button" onClick={() => void window.heirloom.info.show("save")}>
                <FolderOpen size={14} aria-hidden="true" /> Show
              </button>
            </div>
            <div className="setting-row">
              <span className="setting-text">
                Settings and downloaded game data
                <small className="path">{info?.dataFolder}</small>
              </span>
              <button type="button" className="button" onClick={() => void window.heirloom.info.show("data")}>
                <FolderOpen size={14} aria-hidden="true" /> Show
              </button>
            </div>
            <p className="muted info-note">Both stay on this PC. Updating or uninstalling Heirloom leaves them alone.</p>
          </section>
        </div>

        <div>
          <section className="setting-group" aria-labelledby="network-heading">
            <h2 id="network-heading">What Heirloom sends and fetches</h2>
            <dl className="info-list">
              <div>
                <dt>Reading from the game</dt>
                <dd>The game traffic captured on this PC, which holds your heroes and gear, is sent to Fribbels' decoding service. Only when you press Read from game.</dd>
              </div>
              <div>
                <dt>Hero Library</dt>
                <dd>The name of the hero you open is sent to the Fribbels Hero Library to fetch other players' builds.</dd>
              </div>
              <div>
                <dt>RTA ranking</dt>
                <dd>At most once a day, when the Optimizer opens or you press RTA order on Heroes, the game's public hero record is asked which heroes are picked most. Nothing of yours is sent.</dd>
              </div>
              <div>
                <dt>Hero and artifact data</dt>
                <dd>Downloaded when Heirloom starts, with hero portraits and artifact pictures as they are first shown. Nothing of yours is sent.</dd>
              </div>
              <div>
                <dt>Updates</dt>
                <dd>Heirloom asks GitHub whether a newer version exists and downloads it. Nothing of yours is sent.</dd>
              </div>
            </dl>
            <p className="muted info-note">Your heroes and gear leave this PC only when you press Read from game, to be decoded. Your save file, saved builds and settings are never uploaded.</p>
          </section>

          <section className="setting-group" aria-labelledby="credits-heading">
            <h2 id="credits-heading">Credits</h2>
            <dl className="info-list">
              <div>
                <dt>
                  <Link href="https://github.com/fribbels/Fribbels-Epic-7-Optimizer">Fribbels Epic 7 Optimizer</Link>
                </dt>
                <dd>The optimizer Heirloom follows and whose saves it reads. Its game-data decoding service, hero data and Hero Library, with its player build data, are used as online services.</dd>
              </div>
              <div>
                <dt>Open-source parts</dt>
                <dd>scapy (GPL version 2) and Python (PSF licence) for importing; NumPy (BSD), OpenCV (Apache 2.0), pywin32 (PSF) and windows-capture (MIT) for the Secret Shop; serde_json and rayon (MIT or Apache 2.0) in the optimizer engine; the Geist typeface (SIL Open Font License) and Lucide icons (ISC).</dd>
              </div>
              <div>
                <dt>Epic Seven</dt>
                <dd>The game, its heroes and its artwork belong to Smilegate.</dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}

function Link({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
      <ExternalLink size={12} aria-hidden="true" />
    </a>
  );
}
