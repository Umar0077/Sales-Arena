"use client";

import { useEffect } from "react";
import { useScreenAuthStore } from "@/frontend/stores/screen-auth-store";

/**
 * Small, silent popup showing THIS screen's own one-time device code for ~5 seconds when an admin
 * presses Generate Codes. No sound, no animation, pointer-events none, fixed in a corner so live
 * celebrations, the Daily Hero and the leaderboard are never interrupted. The code is read from memory only.
 */
export function DeviceCodePopup() {
  const code = useScreenAuthStore((s) => s.code);
  const clearCode = useScreenAuthStore((s) => s.clearCode);

  useEffect(() => {
    if (!code) return;
    const t = setTimeout(clearCode, Math.max(0, code.until - Date.now()));
    return () => clearTimeout(t);
  }, [code, clearCode]);

  if (!code) return null;
  return (
    <aside
      role="status"
      aria-live="polite"
      data-testid="device-code-popup"
      className="pointer-events-none fixed right-6 top-6 z-[70] w-[min(92vw,26rem)] rounded-2xl border border-secondary/40 bg-[#0B1122]/95 px-6 py-5 text-center shadow-[0_18px_50px_-12px_rgba(0,0,0,0.85)]"
    >
      <p className="text-[11px] font-extrabold uppercase tracking-[0.28em] text-secondary">Sales Arena Device Code</p>
      <p className="mt-2 font-heading text-6xl font-extrabold tabular-nums tracking-[0.12em] text-white" data-testid="device-code-value">
        {code.value}
      </p>
      <p className="mt-3 text-xs italic text-text-muted">Enter this code in Admin → Spin Management → Authorized Spin Devices.</p>
    </aside>
  );
}
