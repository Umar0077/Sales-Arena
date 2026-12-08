import type { Pool, PoolClient } from "pg";
import sharp from "sharp";
import { getSafeQuoteClient } from "../safequote/client";
import { calendarFrom, readArenaConfig } from "../settings/arena-config";
import { sqlCarrierWeight } from "@/shared/sales/weighting";
import { arenaBroadcaster } from "../events/broadcaster";
import { writeAudit } from "../auth/guard";
import { DEFAULT_HERO, HERO_KEY, HERO_EVENT, HERO_WINDOW_MS, heroOccurrence, heroReportingDate, nextHeroOccurrence, rankHeroes, type HeroConfig, type HeroSnapshot, type HeroCandidate, type HeroEvent } from "@/shared/recognition/daily-hero";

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
  return { enabled: v.enabled, duration: v.duration, trumpet: v.trumpet, crown: v.crown, cutoff: v.cutoff };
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
export type HeroClosers = (date: string) => Promise<Array<{ userCode: string; name: string; submitted: number; validated?: number }>>;
const fetchClosers: HeroClosers = async date => (await getSafeQuoteClient().getClosers({ from: date, to: date }, true)).closers;

export async function artworkBounds(content: Buffer): Promise<HeroCandidate["bounds"]> {
  const { data, info } = await sharp(content).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let left = info.width, top = info.height, right = -1, bottom = -1;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    if (data[(y * info.width + x) * 4 + 3] > 32) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y); }
  }
  return right < 0 ? null : { x: left / info.width, y: top / info.height, width: (right - left + 1) / info.width, height: (bottom - top + 1) / info.height, aspect: info.width / info.height };
}
/** Read-only, date-filtered upstream submissions; DB validations and registered stable identities. */
export async function calculateHero(pool: Pool, scheduled: Date, config: HeroConfig, opts: { db?: Db; closers?: HeroClosers; now?: Date } = {}): Promise<HeroSnapshot> {
  const db = opts.db ?? pool;
  const settings = (await readArenaConfig(pool)).values;
  const { timezone } = calendarFrom(settings);
  const date = heroReportingDate(scheduled, timezone, config.cutoff);
  const interval = (await db.query("SELECT $1::date::timestamp AT TIME ZONE $2 AS start, ($1::date+1)::timestamp AT TIME ZONE $2 AS end", [date, timezone])).rows[0];
  const upstream = await (opts.closers ?? fetchClosers)(date);
  const identities = new Map<string, { name: string; submitted: number; validated?: number }>();
  for (const row of upstream) {
    const code = row.userCode.trim().toUpperCase();
    if (!code) continue;
    if (!Number.isSafeInteger(row.submitted) || row.submitted < 0) throw new Error("Invalid submitted total from SafeQuote");
    const previous = identities.get(code);
    if (previous && (previous.submitted !== row.submitted || previous.validated !== row.validated)) throw new Error("Conflicting duplicate SafeQuote identity");
    identities.set(code, row); // Never sum repeated aggregate rows.
  }
  const { rows } = await db.query(`SELECT a.id, a.user_code, a.name, COUNT(DISTINCT s.case_id)::int AS validated,
    SUM(${sqlCarrierWeight("s.carrier")}) AS credited, e.asset_id,
    MAX(s.created_at) AS latest
    FROM agents a JOIN validated_sales s ON UPPER(TRIM(s.user_code))=UPPER(TRIM(a.user_code))
    LEFT JOIN agent_emoji_assignments e ON e.agent_id=a.id
    WHERE s.status='validated' AND s.validated_at >= $1 AND s.validated_at < $2
      AND ($3::text IS NULL OR a.campaign_id=$3)
    GROUP BY a.id, e.asset_id`, [interval.start, interval.end, settings.leaderboardCampaignId || null]);
  const codes = new Set<string>();
  const candidates: HeroCandidate[] = [];
  for (const row of rows) {
    const code = row.user_code.trim().toUpperCase();
    if (codes.has(code)) throw new Error("Ambiguous registered user_code; no winner finalized");
    codes.add(code);
    const source = identities.get(code);
    if (!source) throw new Error("Validated agent missing from verified SafeQuote period response; retry required");
    if (source.validated !== undefined && source.validated !== row.validated) throw new Error("Validated totals are not synchronized with SafeQuote; winner not finalized");
    candidates.push({ agentId: row.id, userCode: code, name: row.name, submitted: source.submitted, validated: row.validated, credited: Number(row.credited), emojiUrl: row.asset_id ? `/api/arena/agent-emojis/${row.asset_id}` : null, bounds: null });
  }
  // A successful HTTP response alone does not prove local discovery has caught up.
  for (const [code, source] of identities) {
    if (!source.validated || codes.has(code)) continue;
    const agent = (await db.query("SELECT campaign_id FROM agents WHERE UPPER(TRIM(user_code))=$1", [code])).rows[0];
    if (settings.leaderboardCampaignId && agent?.campaign_id !== settings.leaderboardCampaignId) continue;
    throw new Error("SafeQuote has validated sales missing from the registered local reporting totals; retry required");
  }
  const ranked = rankHeroes(candidates);
  if (ranked[0]?.emojiUrl) {
    const asset = (await db.query("SELECT content FROM agent_emoji_assets WHERE id=$1", [ranked[0].emojiUrl.split("/").pop()])).rows[0];
    if (asset) ranked[0].bounds = await artworkBounds(asset.content).catch(() => null);
  }
  const now = opts.now ?? new Date();
  return { date, timezone, start: interval.start.toISOString(), end: interval.end.toISOString(), calculatedAt: now.toISOString(), candidates: ranked, winner: ranked[0] ?? null,
    tieBreak: "Exact carrier-weighted credits descending (Daily Arena priority), submitted descending, normalized user_code ascending for deterministic ties. Validated display is unique raw transactions.",
    freshness: { upstreamFetchedAt: now.toISOString(), lastStoredSale: rows.reduce((last: string | null, r) => r.latest && (!last || r.latest.toISOString() > last) ? r.latest.toISOString() : last, null) } };
}

function eventFrom(row: Record<string, any>): HeroEvent { // DB JSON snapshot is produced only by calculateHero.
  return { id: row.id, scheduledAt: new Date(row.scheduled_at).toISOString(), expiresAt: new Date(row.expires_at).toISOString(), snapshot: row.snapshot, config: row.config };
}
/** Durable outbox + transactional NOTIFY. Repeat transport is harmless: identity is the scheduled occurrence. */
export async function runDailyHero(pool: Pool, now = new Date(), opts: { closers?: HeroClosers } = {}) {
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
    if (!config.enabled || !config.enabledAt || scheduled < new Date(config.enabledAt)) { await db.query("COMMIT"); return "disabled-or-before-activation"; }
    const previous = (await db.query("SELECT status FROM daily_hero_runs WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (previous && previous.status !== "failed") { await db.query("COMMIT"); return "duplicate-suppressed"; }
    await db.query(`INSERT INTO daily_hero_runs(id,scheduled_at,status,config,attempted_at,expires_at) VALUES($1,$2,'pending',$3,$4,$5)
      ON CONFLICT(id) DO UPDATE SET status='pending',config=$3,attempted_at=$4,attempts=daily_hero_runs.attempts+1,error=NULL`, [id, scheduled, JSON.stringify(config), now, expires]);
    if (now >= expires) {
      await db.query("UPDATE daily_hero_runs SET status='skipped',reason='Missed delivery window; no stale announcement' WHERE id=$1", [id]);
    } else {
      const snapshot = await calculateHero(pool, scheduled, config, { db, closers: opts.closers, now });
      // Slow upstream calls must not extend the intended delivery window.
      const expired = now.getTime() + (performance.now() - started) >= expires.getTime();
      const status = !snapshot.winner || expired ? "skipped" : "published";
      await db.query("UPDATE daily_hero_runs SET snapshot=$2,status=$3,generated_at=$4,published_at=CASE WHEN $3='published' THEN $4::timestamptz ELSE NULL END,reason=$5 WHERE id=$1", [id, JSON.stringify(snapshot), status, now, !snapshot.winner ? "No Eligible Winner" : expired ? "Delivery window expired during calculation" : null]);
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
export async function heroDiagnostics(pool: Pool, now = new Date()) {
  const config = await readHeroConfig(pool);
  const [health, history] = await Promise.all([
    pool.query("SELECT * FROM daily_hero_health WHERE id=TRUE"),
    pool.query(`SELECT r.*, (SELECT jsonb_agg(a) FROM (SELECT phase,COUNT(*)::int AS displays FROM daily_hero_acks WHERE ceremony_id=r.id GROUP BY phase) a) AS acknowledgments FROM daily_hero_runs r ORDER BY scheduled_at DESC LIMIT 30`),
  ]);
  let calculation: HeroSnapshot | null = null, calculationError: string | null = null;
  try { calculation = await calculateHero(pool, heroOccurrence(now), config); } catch (e) { calculationError = e instanceof Error ? e.message : "Calculation unavailable"; }
  const heartbeat = health.rows[0];
  return { config, now: now.toISOString(), nextRun: nextHeroOccurrence(now).toISOString(), health: heartbeat ?? null,
    status: heartbeat?.error ? "Error" : heartbeat && now.getTime() - new Date(heartbeat.heartbeat_at).getTime() < 90_000 ? "Healthy" : "Warning",
    calculation, calculationError, history: history.rows, deliveryNote: "Published means committed to the outbox and PostgreSQL relay. Acknowledgments are browser reports, not verified physical TV/audio playback. One occurrence ID; duplicate deliveries suppressed per display." };
}
