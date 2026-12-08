"use client";
import { useCelebrationStore } from "@/frontend/stores/celebration-store";
import { validHeroEvent, type HeroEvent } from "@/shared/recognition/daily-hero";
const KEY = "arena.daily-hero.started";
const seen = new Set<string>();
function started(id: string) {
  try { return seen.has(id) || (JSON.parse(localStorage.getItem(KEY) || "[]") as string[]).includes(id); } catch { return seen.has(id); }
}
export function receiveHero(hero: HeroEvent) {
  if (!validHeroEvent(hero) || started(hero.id)) return;
  const state = useCelebrationStore.getState();
  if (state.current?.id === hero.id || state.queue.some(e => e.id === hero.id)) return;
  const winner = hero.snapshot.winner!;
  state.enqueue({ id: hero.id, tier: "daily-hero", hero, headline: "HERO OF THE DAY", subline: "Daily Top Scorer", agentId: winner.agentId, agentName: winner.name, teamName: null, teamColor: null, value: winner.validated, createdAt: hero.scheduledAt, preview: false });
}
export function acknowledgeHero(id: string, phase: "started" | "completed" | "interrupted") {
  if (phase === "started") {
    seen.add(id);
    if (seen.size > 40) seen.delete(seen.values().next().value!);
    try {
      const ids = JSON.parse(localStorage.getItem(KEY) || "[]") as string[];
      localStorage.setItem(KEY, JSON.stringify([...new Set([...ids, id])].slice(-40)));
    } catch { /* Memory dedupe still works if storage is blocked. */ }
  }
  void fetch("/api/arena/daily-hero/ack", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, phase }), keepalive: true }).catch(() => {});
}
