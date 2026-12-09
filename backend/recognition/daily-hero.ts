import type { Pool, PoolClient } from "pg";
import { arenaBroadcaster } from "../events/broadcaster";
import { writeAudit } from "../auth/guard";
import { DEFAULT_HERO, HERO_KEY, HERO_EVENT, HERO_WINDOW_MS, heroOccurrence, localDateTime, shiftDate, type HeroConfig, type HeroSnapshot, type HeroEvent } from "@/shared/recognition/daily-hero";

import { inspectNightSession, type NightSource } from "./night-calculation";
import { OFFICIAL_NIGHT_SCHEDULE, currentNightSession, nightSession, surroundingNightSessions } from "@/shared/recognition/night-session";
export { artworkBounds } from "./hero-calculation";
export type { HeroClosers } from "./hero-calculation";

type Db = Pool | PoolClient;
export async function readHeroConfig(db: Db): Promise<HeroConfig> {
  const row = (await db.query("SELECT value FROM admin_settings WHERE key=$1", [HERO_KEY])).rows[0];
  if (!row) return { ...DEFAULT_HERO };
  try { return { ...validateHeroConfig(row.value), enabledAt: typeof row.value.enabledAt === "string" ? row.value.enabledAt : null }; }
  catch { return { ...DEFAULT_HERO }; }
}
export function validateHeroConfig(value: unknown): Omit<HeroConfig, "enabledAt"> {
  const v = value as HeroConfig;
  if (!v || typeof v.enabled !== "boolean" || typeof v.trumpet !== "boolean" || typeof v.crown !== "boolean" || !Number.isInteger(v.duration) || v.duration < 10 || v.duration > 30 || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.cutoff)) throw new Error("Invalid settings: duration 10-30 seconds and cutoff HH:MM required.");
  const sessionStart = v.sessionStart ?? OFFICIAL_NIGHT_SCHEDULE.startTime;
  nightSession("2026-12-09", sessionStart); // validates an explicit evening start
  // Interpret legacy proposed 18:00 settings using the now-confirmed official schedule.
  // This is read-time normalization only: enabled and stored settings are unchanged.
  const scheduleConfirmed = sessionStart === OFFICIAL_NIGHT_SCHEDULE.startTime || v.scheduleConfirmed === true;
  if (v.enabled && !scheduleConfirmed) throw new Error("Confirm the actual business session start before enabling automatic Hero.");
  return { enabled: v.enabled, duration: v.duration, trumpet: v.trumpet, crown: v.crown, cutoff: v.cutoff, sessionStart, scheduleConfirmed };
}
export async function saveHeroConfig(pool: Pool, input: unknown, adminId: string) {
  const value = validateHeroConfig(input);
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(584120815)");
    const old = await readHeroConfig(db);
    const config = { ...value, enabledAt: value.enabled ? (old.enabled ? old.enabledAt : new Date().toISOString()) : null };
    await db.query("INSERT INTO admin_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=$2,updated_at=NOW()", [HERO_KEY, JSON.stringify(config)]);
    await writeAudit(db, { adminId, action: "recognition.daily_hero.settings", targetType: "settings", targetId: HERO_KEY, details: { old, config } });
    await db.query("COMMIT");
    return config;
  } catch (e) { await db.query("ROLLBACK"); throw e; } finally { db.release(); }
}
/** Scheduler calculation remains tied to its actual occurrence, never to an Admin preview selection. */
export async function calculateHero(pool: Pool, scheduled: Date, config: HeroConfig, opts: { db?: Db; source?: NightSource; now?: Date } = {}): Promise<HeroSnapshot> {
  const date = shiftDate(localDateTime(scheduled,"Asia/Karachi").date,-1);
  const session = nightSession(date,config.sessionStart??"18:00");
  if(!session || session.end!==scheduled.toISOString()) throw new Error("Not a scheduled night-session cutoff");
  const report = await inspectNightSession(pool,date,config,{db:opts.db,source:opts.source,now:opts.now??scheduled});
  if (report.error) throw new Error(report.error);
  return report.snapshot;
}

function eventFrom(row: Record<string, any>): HeroEvent { // DB JSON snapshot is produced only by calculateHero.
  return { id: row.id, scheduledAt: new Date(row.scheduled_at).toISOString(), expiresAt: new Date(row.expires_at).toISOString(), snapshot: row.snapshot, config: row.config };
}
/** Durable outbox + transactional NOTIFY. Repeat transport is harmless: identity is the scheduled occurrence. */
export async function runDailyHero(pool: Pool, now = new Date(), opts: { source?: NightSource } = {}) {
  const started = performance.now();
  const scheduled = heroOccurrence(now);
  const id = `daily-hero:${scheduled.toISOString()}`;
  const expires = new Date(scheduled.getTime() + HERO_WINDOW_MS);
  const db = await pool.connect();
  let config = DEFAULT_HERO;
  let event: HeroEvent | null = null;
  let locked = false;
  try {
    await db.query("BEGIN");
    locked = (await db.query("SELECT pg_try_advisory_xact_lock(584120815) AS locked")).rows[0].locked;
    if (!locked) { await db.query("ROLLBACK"); return "busy"; }
    config = await readHeroConfig(db);
    if (!config.enabled || !config.scheduleConfirmed || !config.enabledAt || scheduled < new Date(config.enabledAt)) { await db.query("COMMIT"); return "disabled-or-before-activation"; }
    const previous = (await db.query("SELECT status FROM daily_hero_runs WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (previous && previous.status !== "failed") { await db.query("COMMIT"); return "duplicate-suppressed"; }
    await db.query(`INSERT INTO daily_hero_runs(id,scheduled_at,status,config,attempted_at,expires_at) VALUES($1,$2,'pending',$3,$4,$5)
      ON CONFLICT(id) DO UPDATE SET status='pending',config=$3,attempted_at=$4,attempts=daily_hero_runs.attempts+1,error=NULL`, [id, scheduled, JSON.stringify(config), now, expires]);
    if (now >= expires) {
      await db.query("UPDATE daily_hero_runs SET status='skipped',reason='Missed delivery window; no stale announcement' WHERE id=$1", [id]);
    } else {
      const snapshot = await calculateHero(pool, scheduled, config, { db, source: opts.source, now });
      // Slow upstream calls must not extend the intended delivery window.
      const expired = now.getTime() + (performance.now() - started) >= expires.getTime();
      const status = !snapshot.winner || expired ? "skipped" : "published";
      const generatedAt = new Date(now.getTime() + performance.now() - started);
      await db.query("UPDATE daily_hero_runs SET snapshot=$2,status=$3,generated_at=$4,published_at=CASE WHEN $3='published' THEN $4::timestamptz ELSE NULL END,reason=$5 WHERE id=$1", [id, JSON.stringify(snapshot), status, generatedAt, !snapshot.winner ? "No Eligible Winner" : expired ? "Delivery window expired during calculation" : null]);
      if (status === "published") {
        // Keep NOTIFY small; complete snapshot remains durable and is loaded by the SSE delivery path.
        await db.query("SELECT pg_notify('sales_arena_events',$1)", [JSON.stringify({ o: "daily-hero-outbox", t: HERO_EVENT, p: { id } })]);
        event = { id, scheduledAt: scheduled.toISOString(), expiresAt: expires.toISOString(), snapshot, config };
      }
    }
    await writeAudit(db, { actor: "daily-hero-scheduler", action: "recognition.daily_hero.finalized", targetType: "recognition", targetId: id, details: { scheduledAt: scheduled.toISOString(), published: Boolean(event) } });
    await db.query("COMMIT");
    if (event) arenaBroadcaster.deliverLocal(HERO_EVENT, { id });
    return event ? "published" : "skipped";
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    // Persist failure under the same coordination lock: never overwrite another worker's final result.
    if (locked && config.enabled) await pool.query(`INSERT INTO daily_hero_runs(id,scheduled_at,status,config,attempted_at,expires_at,error)
      VALUES($1,$2,'failed',$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET error=$6,attempted_at=$4,attempts=daily_hero_runs.attempts+1 WHERE daily_hero_runs.status='failed'`, [id, scheduled, JSON.stringify(config), now, expires, e instanceof Error ? e.message.slice(0, 300) : "Calculation failed"]).catch(() => {});
    throw e;
  } finally { db.release(); }
}

export async function activeHero(pool: Pool, now = new Date()): Promise<HeroEvent | null> {
  const cfg = await readHeroConfig(pool);
  if (!cfg.enabled) return null;
  const row = (await pool.query("SELECT * FROM daily_hero_runs WHERE status='published' AND expires_at>$1 AND scheduled_at<=$1 ORDER BY scheduled_at DESC LIMIT 1", [now])).rows[0];
  return row ? eventFrom(row) : null;
}
export class HeroPreviewDateError extends Error {}
export async function heroDiagnostics(pool: Pool, now = new Date(), opts: { previewDate?: string; source?: NightSource } = {}) {
  const config = await readHeroConfig(pool);
  const startTime=config.sessionStart??"18:00";
  const currentSession=currentNightSession(now,startTime);
  const latestPreviewDate=localDateTime(now,"Asia/Karachi").date;
  const previewDate=opts.previewDate??currentSession?.startingDate??"";
  if(previewDate && (previewDate>latestPreviewDate || !nightSession(previewDate,startTime))) throw new HeroPreviewDateError("Choose a Monday–Saturday session starting date, not a future date.");
  const sessions=surroundingNightSessions(now,startTime);
  const nextAutomatic={...sessions.next,date:sessions.next.startingDate,scheduledAt:sessions.next.end};
  const previousAutomatic={...sessions.previous,date:sessions.previous.startingDate,scheduledAt:sessions.previous.end};
  const [health,history]=await Promise.all([
    pool.query("SELECT * FROM daily_hero_health WHERE id=TRUE"),
    pool.query(`SELECT r.*, (SELECT jsonb_agg(a) FROM (SELECT phase,COUNT(*)::int AS displays FROM daily_hero_acks WHERE ceremony_id=r.id GROUP BY phase) a) AS acknowledgments FROM daily_hero_runs r ORDER BY scheduled_at DESC LIMIT 30`),
  ]);
  const inspection=previewDate?await inspectNightSession(pool,previewDate,config,{source:opts.source,now}):null;
  const heartbeat=health.rows[0];
  return {config,now:now.toISOString(),currentSession,nextRun:nextAutomatic.end,nextAutomatic,previousAutomatic,previewDate,latestPreviewDate,inspection,health:heartbeat??null,
    status:heartbeat?.error?"Error":heartbeat&&now.getTime()-new Date(heartbeat.heartbeat_at).getTime()<90_000?"Healthy":"Warning",
    calculation:inspection?.snapshot??null,calculationError:inspection?.error??null,history:history.rows,
    deliveryNote:"Cutoff 05:50 PKT Tue–Sun; first attempt at cutoff, retries within 10 minutes only. Snapshots contain records verified when calculated, not a promise of future upstream completeness. Published snapshots never change. Preview publishes nothing."};
}
