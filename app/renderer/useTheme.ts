import { useEffect, useState } from "react";
import type { ThemeChoice } from "../shared/api";

const STORAGE_KEY = "heirloom.theme";

function stored(): ThemeChoice {
  const value = localStorage.getItem(STORAGE_KEY);
  return value === "dark" || value === "light" ? value : "system";
}

/** The player's theme choice. "system" follows the computer's light or dark setting. */
export function useTheme(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(stored);
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, choice);
    // The window follows the same choice, which also makes "system" resolve through prefers-color-scheme
    void window.heirloom.theme.set(choice);
  }, [choice]);
  return [choice, setChoice];
}
