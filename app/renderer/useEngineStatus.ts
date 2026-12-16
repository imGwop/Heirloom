import { useEffect, useState } from "react";
import type { EngineStatus } from "../shared/api";

export function useEngineStatus(): EngineStatus {
  const [status, setStatus] = useState<EngineStatus>({ state: "starting" });
  useEffect(() => {
    let current = true;
    void window.heirloom.engine.status().then((initial) => current && setStatus(initial));
    const unsubscribe = window.heirloom.engine.onStatus(setStatus);
    return () => {
      current = false;
      unsubscribe();
    };
  }, []);
  return status;
}
