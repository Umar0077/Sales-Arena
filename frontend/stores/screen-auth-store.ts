"use client";

import { create } from "zustand";

/**
 * What THIS Arena screen knows about itself, as reported by the server (SSE `ready`, targeted
 * `arena.screen.authorization`, and /api/arena/spin/pending). It only drives the UI: the server
 * independently refuses every spin request from a screen that is not the authorized Spin Controller.
 * Default is spectator (view-only) until the server says otherwise.
 */
interface ScreenAuthState {
  authorized: boolean;
  label: string | null;
  /** A pairing code currently on screen. Held in memory only for the popup's few seconds; never persisted or logged. */
  code: { value: string; until: number } | null;
  /** A server PUSH (SSE ready / targeted event): always applied, and it outranks any read already in flight. */
  setAuth: (authorized: boolean, label?: string | null) => void;
  /** Starts a read of the server's view (poll / pending / status). Apply the result with applyRead(token, ...). */
  beginRead: () => ReadToken;
  /** Applies a read unless a push or a newer read happened since it started (a stale answer never restores revoked access). */
  applyRead: (t: ReadToken, authorized: boolean, label?: string | null) => boolean;
  showCode: (value: string, ms: number) => void;
  clearCode: () => void;
}

export interface ReadToken {
  push: number;
  seq: number;
}
let pushEpoch = 0;
let readSeq = 0;

export const useScreenAuthStore = create<ScreenAuthState>()((set, get) => ({
  authorized: false,
  label: null,
  code: null,
  setAuth: (authorized, label) => {
    pushEpoch++;
    set((s) => ({ authorized, label: label === undefined ? s.label : label }));
  },
  beginRead: () => ({ push: pushEpoch, seq: ++readSeq }),
  applyRead: (t, authorized, label) => {
    if (t.push !== pushEpoch || t.seq !== readSeq) return false;
    if (get().authorized !== authorized || (label !== undefined && get().label !== label))
      set((s) => ({ authorized, label: label === undefined ? s.label : label }));
    return true;
  },
  showCode: (value, ms) => set({ code: { value, until: Date.now() + Math.max(1000, Math.min(15000, ms)) } }),
  clearCode: () => set({ code: null }),
}));

/**
 * Asks the server whether this screen is the Spin Controller. Safe to call often (one tiny read, no writes);
 * it is called on load, after every stream (re)connect, on focus / visibility / coming online, and by the
 * background sync. Returns true when the answer was applied. When this screen has just become the controller
 * the caller gets `becameAuthorized` so it can load the pending spin list at once.
 */
export async function refreshScreenAuth(): Promise<{ applied: boolean; changed: boolean }> {
  const st = useScreenAuthStore.getState();
  const before = st.authorized;
  const token = st.beginRead();
  try {
    const res = await fetch("/api/arena/screen/status", { cache: "no-store", credentials: "same-origin" });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) return { applied: false, changed: false };
    const applied = useScreenAuthStore.getState().applyRead(token, Boolean(j.authorized), j.label ?? null);
    return { applied, changed: applied && before !== Boolean(j.authorized) };
  } catch {
    return { applied: false, changed: false }; // keep what we know; the next trigger retries
  }
}
