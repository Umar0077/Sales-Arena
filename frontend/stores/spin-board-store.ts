"use client";

import { create } from "zustand";
import { useArenaStore } from "./arena-store";
import { useSpinFlowStore } from "./spin-flow-store";
import { useScreenAuthStore } from "./screen-auth-store";

export interface PendingSpinAgent {
  user_code: string;
  agent_id: string;
  name: string;
  available: number;
}

export interface InProgressSpin {
  spin_id: string;
  user_code: string;
  name: string;
  created_at: string;
}

export interface RecentSpinWinner {
  id: string;
  user_code: string;
  name: string;
  reward_title: string;
  reward_color: string;
  reward_icon: string;
  mode?: string;
  created_at: string;
}

interface SpinBoardState {
  pending: PendingSpinAgent[];
  inProgress: InProgressSpin[];
  winners: RecentSpinWinner[];
  pendingLoaded: boolean;
  winnersLoaded: boolean;
  lastPendingSyncAt: string | null;
  lastPendingError: string | null;
  pendingSyncCount: number;
  markStarted: (userCode: string) => void;
  refreshPending: () => Promise<void>;
  refreshWinners: () => Promise<void>;
}

/**
 * Authoritative PostgreSQL-backed lists for:
 *  - agents with unconsumed pending spin credits & active in-progress spins (/api/arena/spin/pending)
 *  - recent completed spin prize winners (/api/arena/spin/recent-winners)
 */
export const useSpinBoardStore = create<SpinBoardState>()((set) => ({
  pending: [],
  inProgress: [],
  winners: [],
  pendingLoaded: false,
  winnersLoaded: false,
  lastPendingSyncAt: null,
  lastPendingError: null,
  pendingSyncCount: 0,
  markStarted: (userCode) =>
    set((s) => {
      const code = userCode.trim().toUpperCase();
      const pending = s.pending
        .map((p) => (p.user_code.toUpperCase() === code ? { ...p, available: Math.max(0, p.available - 1) } : p))
        .filter((p) => p.available > 0);
      return { pending };
    }),
  refreshPending: async () => {
    try {
      const readToken = useScreenAuthStore.getState().beginRead();
      const res = await fetch("/api/arena/spin/pending", { cache: "no-store", credentials: "same-origin" });
      const j = await res.json().catch(() => null);
      if (res.ok && j?.ok && Array.isArray(j.pending)) {
        const nextPending = j.pending as PendingSpinAgent[];
        // A stale answer (a revocation/authorization event arrived while this was in flight) is dropped, and so is its list.
        // The list is kept only if it agrees with what this screen now knows about itself.
        if (!useScreenAuthStore.getState().applyRead(readToken, Boolean(j.authorized)) && useScreenAuthStore.getState().authorized !== Boolean(j.authorized)) return;
        set((s) => ({
          pending: nextPending,
          inProgress: Array.isArray(j.inProgress) ? (j.inProgress as InProgressSpin[]) : [],
          pendingLoaded: true,
          lastPendingSyncAt: new Date().toISOString(),
          lastPendingError: null,
          pendingSyncCount: s.pendingSyncCount + 1,
        }));
        // Reconcile any stale achievement prompt if another screen claimed/consumed it (production mode only).
        if (useArenaStore.getState().dataSourceMode === "production") {
          const flow = useSpinFlowStore.getState();
          if (flow.stage === "achievement" && flow.active && !flow.active.demo && flow.active.userCode) {
            const code = flow.active.userCode.toUpperCase();
            if (!nextPending.some((p) => p.user_code.toUpperCase() === code && p.available > 0)) {
              flow.dismissAgent(code);
            }
          }
        }
      } else {
        set({ lastPendingError: j?.error ?? `HTTP ${res.status}` });
      }
    } catch (err) {
      set({ lastPendingError: err instanceof Error ? err.message : "Network error" });
    }
  },
  refreshWinners: async () => {
    try {
      const res = await fetch("/api/arena/spin/recent-winners", { cache: "no-store", credentials: "same-origin" });
      const j = await res.json().catch(() => null);
      if (res.ok && j?.ok && Array.isArray(j.winners)) {
        set({ winners: j.winners as RecentSpinWinner[], winnersLoaded: true });
      }
    } catch {
      // Keep last verified state on transient network error
    }
  },
}));
