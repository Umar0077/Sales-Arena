import { getDbPool } from "@/database/client";
import { nextHeroOccurrence } from "@/shared/recognition/daily-hero";
import { runDailyHero } from "./daily-hero";
import { startPgEventBus } from "../events/pg-bus";

const KEY = Symbol.for("sales_arena.daily_hero_scheduler");
/** Runs inside the existing systemd-managed Node service, never a browser or build. */
export function startDailyHeroScheduler() {
  const global = globalThis as unknown as { [KEY]?: boolean };
  const pool = getDbPool();
  if (global[KEY] || !pool) return;
  global[KEY] = true;
  void startPgEventBus();
  async function tick() {
    let error: string | null = null;
    try { await runDailyHero(pool!); }
    catch (e) { error = e instanceof Error ? e.message.slice(0, 300) : "Scheduler failure"; }
    await pool!.query("INSERT INTO daily_hero_health(id,heartbeat_at,error) VALUES(TRUE,NOW(),$1) ON CONFLICT(id) DO UPDATE SET heartbeat_at=NOW(),error=$1", [error]).catch(() => {});
    const delay = Math.max(1, Math.min(30_000, nextHeroOccurrence(new Date()).getTime() - Date.now()));
    setTimeout(() => void tick(), delay).unref();
  }
  void tick();
}
