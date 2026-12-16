import { Download, Info as InfoIcon, Settings as SettingsIcon, Shield, Store, Users, WandSparkles, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EngineBadge } from "./EngineBadge";
import { Gear } from "./screens/Gear";
import { Heroes } from "./screens/Heroes";
import { Import } from "./screens/Import";
import { Info } from "./screens/Info";
import { Shop } from "./screens/Shop";
import { useFitVariable } from "./shared/fit";
import { Tips } from "./shared/Tips";
import { Optimizer } from "./screens/Optimizer";
import { Settings } from "./screens/Settings";
import { useEngineStatus } from "./useEngineStatus";
import { useTheme } from "./useTheme";

type ScreenId = "optimizer" | "gear" | "heroes" | "import" | "shop" | "settings" | "info";

const SCREENS: { id: ScreenId; label: string; icon: LucideIcon }[] = [
  { id: "optimizer", label: "Optimizer", icon: WandSparkles },
  { id: "gear", label: "Gear", icon: Shield },
  { id: "heroes", label: "Heroes", icon: Users },
  { id: "shop", label: "Secret Shop", icon: Store },
  { id: "import", label: "Import", icon: Download },
  { id: "settings", label: "Settings", icon: SettingsIcon },
  { id: "info", label: "Info", icon: InfoIcon },
];

function screenFromHash(): ScreenId {
  const id = window.location.hash.replace(/^#\/?/, "");
  return SCREENS.some((screen) => screen.id === id) ? (id as ScreenId) : "optimizer";
}

export function App() {
  const [screen, setScreen] = useState<ScreenId>(screenFromHash);
  const [theme, setTheme] = useTheme();
  const engine = useEngineStatus();
  const main = useRef<HTMLElement>(null);
  useFitVariable(main);
  // A hero another screen asked the Optimizer to open
  const [requested, setRequested] = useState<{ id: string; at: number } | null>(null);
  // A downloaded update puts a dot on Settings, where the restart button is
  const [updateReady, setUpdateReady] = useState(false);
  useEffect(() => {
    void window.heirloom.updates.status().then((status) => setUpdateReady(status.state === "ready"));
    return window.heirloom.updates.onStatus((status) => setUpdateReady(status.state === "ready"));
  }, []);

  useEffect(() => {
    window.location.hash = "/" + screen;
  }, [screen]);

  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Screens">
        <svg className="logo" viewBox="0 0 100 100" aria-hidden="true">
          <defs>
            <linearGradient id="logo-star" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="#63efa1" />
              <stop offset=".48" stopColor="#73e6d9" />
              <stop offset="1" stopColor="#56a4ff" />
            </linearGradient>
          </defs>
          <rect width="100" height="100" rx="23" fill="#10213b" />
          <path fill="url(#logo-star)" d="M50 9Q54 46 91 50Q54 54 50 91Q46 54 9 50Q46 46 50 9" />
          <path fill="#10213b" d="M50 41L56 50L50 59L44 50Z" />
        </svg>
        <ul className="nav">
          {SCREENS.map(({ id, label, icon: Icon }) => (
            <li key={id}>
              <button
                type="button"
                className="nav-button"
                aria-label={id === "settings" && updateReady ? "Settings: an update is ready" : label}
                aria-current={screen === id ? "page" : undefined}
                data-side-tip={id === "settings" && updateReady ? "Settings: update ready" : label}
                data-dot={(id === "settings" && updateReady) || undefined}
                onClick={() => setScreen(id)}
              >
                <Icon size={19} strokeWidth={2} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        <EngineBadge status={engine} onOpenSettings={() => setScreen("settings")} />
      </nav>
      <main className="screen" ref={main}>
        {/* The Optimizer stays loaded while other screens are open, so a search and its results survive a visit elsewhere */}
        <div className="screen-layer" hidden={screen !== "optimizer"}>
          <Optimizer engineStatus={engine} active={screen === "optimizer"} requestedHero={requested} onOpenImport={() => setScreen("import")} />
        </div>
        {screen === "info" ? (
          <Info />
        ) : screen === "shop" ? (
          <Shop />
        ) : screen === "settings" ? (
          <Settings theme={theme} onTheme={setTheme} engine={engine} />
        ) : screen === "gear" ? (
          <Gear engineStatus={engine} />
        ) : screen === "heroes" ? (
          <Heroes
            engineStatus={engine}
            onOptimize={(id) => {
              setRequested({ id, at: Date.now() });
              setScreen("optimizer");
            }}
          />
        ) : screen === "import" ? (
          <Import engineStatus={engine} />
        ) : null}
      </main>
      <Tips />
    </div>
  );
}
