"use client";

import { useCallback, useSyncExternalStore } from "react";
import { useSettingsStore } from "@/frontend/stores/settings-store";
import type { ArenaCubConfig, CubAge } from "@/shared/cub/config";

// One birthday at midnight in Karachi, independent of the TV's timezone or sales period.
const BIRTHDAY = Date.parse("2027-01-01T00:00:00+05:00");

export function useCubAge(override?: ArenaCubConfig["ageMode"], offsetMs = 0): CubAge {
  const mode = useSettingsStore((s) => override ?? s.arenaCub.ageMode ?? "auto");
  const subscribe = useCallback((notify: () => void) => {
    if (mode !== "auto") return () => {};
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const remaining = BIRTHDAY - (Date.now() + offsetMs);
      // Bound long waits to avoid the browser's signed 32-bit timeout limit.
      if (remaining > 0) timer = setTimeout(check, Math.min(remaining, 86_400_000));
      notify();
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [mode, offsetMs]);

  const grown = useSyncExternalStore(subscribe, () => Date.now() + offsetMs >= BIRTHDAY, () => false);
  return mode === "auto" ? (grown ? "young" : "baby") : mode;
}
