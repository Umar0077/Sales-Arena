import { randomBytes, randomInt, randomUUID } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { Pool, PoolClient } from "pg";
import { getDbPool } from "@/database/client";
import { SpinError } from "../spins/ledger";
import { deviceCookieName } from "./arena-device";
import { requestIp, writeAudit } from "./guard";
import { secureCookiesEnabled, sha256 } from "./session";
import { screenRegistry } from "../arena/screen-registry";

/**
 * Authorized Spin Devices.
 *
 * Every Live Arena browser holds a random credential in an HttpOnly cookie that maps (by hash) to a
 * server-registered row in `arena_devices`. A screen can run spins ONLY while its row has
 * `spin_authorized = TRUE` and is not revoked — checked on the server, against PostgreSQL, on every spin
 * mutation. localStorage / sessionStorage / client-sent ids are never proof of anything; IP addresses
 * play no part. Authorization is granted only by a signed-in admin redeeming a short-lived, one-time
 * pairing code that was shown on that exact screen.
 */

export const PAIRING_CODE_DEFAULT_TTL_S = 60;
export const PAIRING_CODE_MIN_TTL_S = 15;
export const PAIRING_CODE_MAX_TTL_S = 300;
export const PAIRING_POPUP_MS = 5000;
/** A screen counts as "Live" if it has an open stream, or was seen within this window (3 missed heartbeats). */
export const ONLINE_WINDOW_MS = 45_000;
const MAX_SCREEN_ROWS = 500;
const DEVICE_COOKIE_MAX_AGE_S = 60 * 60 * 24 * 365;

export const hashSpinCode = (digits: string) => sha256(`spin-device-code:${digits}`);

/** "482-917", "482917", " 482 917 " → "482917"; anything else → null. */
export function normalizeSpinCode(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 24) return null;
  const d = input.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(d) ? d : null;
}

export const formatSpinCode = (digits: string) => `${digits.slice(0, 3)}-${digits.slice(3)}`;

/** Cryptographically secure 6-digit code (crypto.randomInt, no modulo bias). */
export function generateSpinCodeDigits(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function clampTtlSeconds(v: unknown): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : PAIRING_CODE_DEFAULT_TTL_S;
  return Math.min(PAIRING_CODE_MAX_TTL_S, Math.max(PAIRING_CODE_MIN_TTL_S, n));
}

export function defaultTtlSeconds(): number {
  const env = Number(process.env.SPIN_PAIRING_CODE_TTL_SECONDS);
  return clampTtlSeconds(Number.isFinite(env) && env > 0 ? env : PAIRING_CODE_DEFAULT_TTL_S);
}

/** Per-tab claim identity. The device part is server-derived; the tab part only separates tabs of one device. */
export function claimKey(deviceId: string, tab: unknown): string {
  const t = typeof tab === "string" ? tab.replace(/[^A-Za-z0-9:_.-]/g, "").slice(0, 64) : "";
  return `${deviceId}:${t || "tab"}`;
}

// ---------------------------------------------------------------------------------------------
// Screen identity (cookie credential → arena_devices row)
// ---------------------------------------------------------------------------------------------

export interface ScreenIdentity {
  id: string;
  label: string;
  kind: "paired" | "screen";
  spinAuthorized: boolean;
}

const validToken = (t: string | undefined | null): t is string => !!t && t.length >= 20 && t.length <= 100;

export async function readScreenByToken(pool: Pool, token: string | undefined | null): Promise<ScreenIdentity | null> {
  if (!validToken(token)) return null;
  const { rows } = await pool.query(
    `SELECT id, label, kind, spin_authorized FROM arena_devices WHERE token_hash = $1 AND revoked_at IS NULL`,
    [sha256(token)],
  );
  const r = rows[0];
  if (!r) return null;
  // Keep "last seen" fresh without writing on every request.
  void pool
    .query(`UPDATE arena_devices SET last_seen_at = NOW() WHERE id = $1 AND (last_seen_at IS NULL OR last_seen_at < NOW() - INTERVAL '10 seconds')`, [r.id])
    .catch(() => {});
  return { id: r.id, label: r.label, kind: r.kind, spinAuthorized: r.spin_authorized };
}

/** The registered screen making this request (from its HttpOnly cookie), or null. */
export async function resolveScreen(req: NextRequest): Promise<ScreenIdentity | null> {
  const pool = getDbPool();
  if (!pool) return null;
  return readScreenByToken(pool, req.cookies.get(deviceCookieName())?.value);
}

/** Registers a brand-new view-only screen identity. Returns null when the registry is full (stay anonymous). */
export async function registerScreen(pool: Pool, meta: { ip?: string | null; userAgent?: string | null }): Promise<{ id: string; label: string; token: string } | null> {
  const count = await pool.query(`SELECT COUNT(*)::int AS n FROM arena_devices WHERE kind = 'screen' AND revoked_at IS NULL AND NOT spin_authorized`);
  if (Number(count.rows[0]?.n ?? 0) >= MAX_SCREEN_ROWS) {
    // Housekeeping so a flood of throw-away identities cannot lock registration forever.
    await pool.query(`DELETE FROM arena_devices WHERE kind = 'screen' AND NOT spin_authorized AND COALESCE(last_seen_at, created_at) < NOW() - INTERVAL '7 days'`).catch(() => {});
    const again = await pool.query(`SELECT COUNT(*)::int AS n FROM arena_devices WHERE kind = 'screen' AND revoked_at IS NULL AND NOT spin_authorized`);
    if (Number(again.rows[0]?.n ?? 0) >= MAX_SCREEN_ROWS) return null;
  } else if (Math.random() < 0.02) {
    await pool.query(`DELETE FROM arena_devices WHERE kind = 'screen' AND NOT spin_authorized AND COALESCE(last_seen_at, created_at) < NOW() - INTERVAL '30 days'`).catch(() => {});
  }
  const token = randomBytes(32).toString("base64url");
  const label = `Arena Screen ${randomBytes(2).toString("hex").toUpperCase()}`;
  const { rows } = await pool.query(
    `INSERT INTO arena_devices (label, token_hash, kind, last_seen_at, first_seen_ip, user_agent)
     VALUES ($1, $2, 'screen', NOW(), $3, $4) RETURNING id`,
    [label, sha256(token), meta.ip ?? null, meta.userAgent?.slice(0, 256) ?? null],
  );
  return { id: rows[0].id, label, token };
}

export function setScreenCookie(res: NextResponse, token: string): void {
  res.cookies.set(deviceCookieName(), token, {
    httpOnly: true,
    secure: secureCookiesEnabled(),
    sameSite: "lax",
    path: "/",
    maxAge: DEVICE_COOKIE_MAX_AGE_S,
  });
}

// ---------------------------------------------------------------------------------------------
// Server-side spin authorization (the gate every spin mutation passes through)
// ---------------------------------------------------------------------------------------------

export type ControllerAuth =
  | { ok: true; deviceId: string; label: string }
  | { ok: false; status: 401 | 403 | 503; message: string };

const deniedSeen = new Map<string, number>();

/**
 * The caller must present the credential of a registered, unrevoked screen that is the authorized Spin
 * Controller. An admin session alone is NOT enough on these public endpoints (admins authorize devices;
 * they do not spin from an arbitrary browser).
 */
export async function requireSpinController(req: NextRequest, action: string): Promise<ControllerAuth> {
  const pool = getDbPool();
  if (!pool) return { ok: false, status: 503, message: "Spins are unavailable: the database is not configured." };
  let screen: ScreenIdentity | null;
  try {
    screen = await readScreenByToken(pool, req.cookies.get(deviceCookieName())?.value);
  } catch {
    return { ok: false, status: 503, message: "Database unavailable." };
  }
  if (!screen) {
    void auditDenied(pool, req, action, null);
    return { ok: false, status: 401, message: "This screen is not registered. Spins can only be run from an authorized Spin Controller screen." };
  }
  if (!screen.spinAuthorized) {
    void auditDenied(pool, req, action, screen);
    return { ok: false, status: 403, message: "This screen is view-only. Ask an admin to authorize it in Spin Management → Authorized Spin Devices." };
  }
  return { ok: true, deviceId: screen.id, label: screen.label };
}

async function auditDenied(pool: Pool, req: NextRequest, action: string, screen: ScreenIdentity | null) {
  const ip = requestIp(req);
  const k = `${screen?.id ?? ip ?? "?"}:${action}`;
  const now = Date.now();
  if ((deniedSeen.get(k) ?? 0) > now - 60_000) return; // at most one audit row per screen/action per minute
  deniedSeen.set(k, now);
  if (deniedSeen.size > 2000) deniedSeen.clear();
  await writeAudit(pool, { actor: "arena-screen", action: "spin_device.denied", targetType: "arena_device", targetId: screen?.id ?? null, details: { attempted: action, registered: Boolean(screen) }, ip }).catch(() => {});
}

export function spinDenied(a: Extract<ControllerAuth, { ok: false }>) {
  return NextResponse.json(
    { ok: false, code: "not_authorized", error: a.message, reason: a.message },
    { status: a.status, headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Re-checks authorization INSIDE the spin transaction and holds a shared row lock, so a revocation or
 * controller replacement (which needs an exclusive lock on the row) is serialized with in-flight spins:
 * a spin is either wholly before the revocation or refused.
 */
export async function assertSpinControllerTx(client: PoolClient, deviceId: string): Promise<void> {
  const r = await client.query(`SELECT 1 FROM arena_devices WHERE id = $1 AND spin_authorized AND revoked_at IS NULL FOR SHARE`, [deviceId]);
  if (!r.rowCount) throw new SpinError("not_authorized", "This screen is no longer authorized to run spins.");
}

// ---------------------------------------------------------------------------------------------
// Admin operations
// ---------------------------------------------------------------------------------------------

export interface IssuedCode {
  deviceId: string;
  label: string;
  code: string; // 6 digits — handed to the screen registry only, never returned over HTTP
}

/**
 * One distinct code per connected, registered, unrevoked screen. Any still-open earlier codes are
 * superseded so only the newest batch can be redeemed.
 */
export async function generatePairingCodes(
  pool: Pool,
  args: { adminId: string; ttlSeconds: number; deviceIds: string[] },
): Promise<{ batchId: string; expiresAt: Date; issued: IssuedCode[] }> {
  const ttl = clampTtlSeconds(args.ttlSeconds);
  const batchId = randomUUID();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(584120801)`);
    const live = args.deviceIds.length
      ? (await client.query(`SELECT id, label FROM arena_devices WHERE id = ANY($1::uuid[]) AND revoked_at IS NULL`, [args.deviceIds])).rows
      : [];
    await client.query(`UPDATE arena_spin_pairing_codes SET superseded_at = NOW() WHERE consumed_at IS NULL AND superseded_at IS NULL`);
    const expiresAt = new Date(Date.now() + ttl * 1000);
    const used = new Set<string>();
    const issued: IssuedCode[] = [];
    for (const d of live as { id: string; label: string }[]) {
      let digits = generateSpinCodeDigits();
      while (used.has(digits)) digits = generateSpinCodeDigits();
      used.add(digits);
      await client.query(
        `INSERT INTO arena_spin_pairing_codes (batch_id, device_id, code_hash, requested_by, expires_at) VALUES ($1, $2, $3, $4, $5)`,
        [batchId, d.id, hashSpinCode(digits), args.adminId, expiresAt],
      );
      issued.push({ deviceId: d.id, label: d.label, code: digits });
    }
    await client.query(`DELETE FROM arena_spin_pairing_codes WHERE expires_at < NOW() - INTERVAL '1 day'`);
    await client.query("COMMIT");
    return { batchId, expiresAt, issued };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export type AuthorizeResult =
  | { ok: true; device: { id: string; label: string }; previous: { id: string; label: string } | null }
  | { ok: false; reason: "invalid" | "conflict" };

/**
 * Redeems a code (once) and makes its screen the one Spin Controller. In ONE transaction:
 * consume the code → demote the previous controller → release the previous controller's unspun claims
 * (the pending queue is untouched) → promote the new one.
 */
export async function authorizeDeviceByCode(pool: Pool, args: { code: string; adminId: string; ip?: string | null }): Promise<AuthorizeResult> {
  const digits = normalizeSpinCode(args.code);
  if (!digits) return { ok: false, reason: "invalid" };
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const used = await client.query(
      `UPDATE arena_spin_pairing_codes SET consumed_at = NOW(), consumed_by = $2
        WHERE code_hash = $1 AND consumed_at IS NULL AND superseded_at IS NULL AND expires_at > NOW()
        RETURNING id, device_id`,
      [hashSpinCode(digits), args.adminId],
    );
    if (used.rowCount !== 1) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "invalid" };
    }
    const deviceId: string = used.rows[0].device_id;
    const dev = await client.query(`SELECT id, label FROM arena_devices WHERE id = $1 AND revoked_at IS NULL FOR UPDATE`, [deviceId]);
    if (!dev.rowCount) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "invalid" };
    }
    const prev = await client.query(
      `UPDATE arena_devices SET spin_authorized = FALSE, spin_authorized_at = NULL WHERE spin_authorized AND id <> $1 RETURNING id, label`,
      [deviceId],
    );
    for (const p of prev.rows) await releaseDeviceClaims(client, p.id);
    await client.query(`UPDATE arena_devices SET spin_authorized = TRUE, spin_authorized_at = NOW(), spin_authorized_by = $2 WHERE id = $1`, [deviceId, args.adminId]);
    await writeAudit(client, { adminId: args.adminId, action: "spin_device.authorized", targetType: "arena_device", targetId: deviceId, details: { label: dev.rows[0].label, replaced: prev.rows[0]?.id ?? null }, ip: args.ip });
    if (prev.rows[0]) {
      await writeAudit(client, { adminId: args.adminId, action: "spin_device.controller_replaced", targetType: "arena_device", targetId: prev.rows[0].id, details: { label: prev.rows[0].label, replacedBy: deviceId }, ip: args.ip });
    }
    await client.query("COMMIT");
    return { ok: true, device: { id: deviceId, label: dev.rows[0].label }, previous: prev.rows[0] ? { id: prev.rows[0].id, label: prev.rows[0].label } : null };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if ((err as { code?: string }).code === "23505") return { ok: false, reason: "conflict" }; // lost a race with another authorization
    throw err;
  } finally {
    client.release();
  }
}

/** Frees spin claims (not yet consumed) held by a device's tabs, so the queued spins stay available to the next controller. */
async function releaseDeviceClaims(client: PoolClient | Pool, deviceId: string): Promise<void> {
  await client.query(`UPDATE spin_credits SET claimed_by = NULL, claimed_at = NULL WHERE claimed_by LIKE $1`, [`${deviceId}:%`]).catch(() => {});
}

/** Revokes the device's credential and spin permission at once. Its browser must register as a brand-new view-only screen. */
export async function revokeSpinDevice(pool: Pool, args: { deviceId: string; adminId: string; ip?: string | null }): Promise<{ label: string; wasController: boolean } | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const cur = await client.query(`SELECT label, spin_authorized FROM arena_devices WHERE id = $1 AND revoked_at IS NULL FOR UPDATE`, [args.deviceId]);
    if (!cur.rowCount) {
      await client.query("ROLLBACK");
      return null;
    }
    await client.query(
      `UPDATE arena_devices SET revoked_at = NOW(), token_hash = NULL, pairing_code_hash = NULL, spin_authorized = FALSE, spin_authorized_at = NULL WHERE id = $1`,
      [args.deviceId],
    );
    await client.query(`UPDATE arena_spin_pairing_codes SET superseded_at = NOW() WHERE device_id = $1 AND consumed_at IS NULL AND superseded_at IS NULL`, [args.deviceId]);
    await releaseDeviceClaims(client, args.deviceId);
    await writeAudit(client, { adminId: args.adminId, action: "spin_device.revoked", targetType: "arena_device", targetId: args.deviceId, details: { label: cur.rows[0].label, wasController: cur.rows[0].spin_authorized }, ip: args.ip });
    await client.query("COMMIT");
    return { label: cur.rows[0].label, wasController: cur.rows[0].spin_authorized };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function renameSpinDevice(pool: Pool, args: { deviceId: string; label: string; adminId: string; ip?: string | null }): Promise<boolean> {
  const res = await pool.query(`UPDATE arena_devices SET label = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING id`, [args.deviceId, args.label]);
  if (!res.rowCount) return false;
  await writeAudit(pool, { adminId: args.adminId, action: "spin_device.renamed", targetType: "arena_device", targetId: args.deviceId, details: { label: args.label }, ip: args.ip });
  return true;
}

export interface SpinDeviceRow {
  id: string;
  label: string;
  kind: "paired" | "screen";
  spinAuthorized: boolean;
  spinAuthorizedAt: string | null;
  lastSeenAt: string | null;
  createdAt: string;
  online: boolean;
}

/** Admin view. Never includes tokens, hashes or codes. */
export async function listSpinDevices(pool: Pool): Promise<SpinDeviceRow[]> {
  const { rows } = await pool.query(
    `SELECT id, label, kind, spin_authorized, spin_authorized_at, last_seen_at, created_at
       FROM arena_devices
      WHERE revoked_at IS NULL AND (kind = 'paired' OR spin_authorized OR last_seen_at > NOW() - INTERVAL '7 days')
      ORDER BY spin_authorized DESC, last_seen_at DESC NULLS LAST, created_at DESC
      LIMIT 200`,
  );
  const now = Date.now();
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    kind: r.kind,
    spinAuthorized: r.spin_authorized,
    spinAuthorizedAt: r.spin_authorized_at ? new Date(r.spin_authorized_at).toISOString() : null,
    lastSeenAt: r.last_seen_at ? new Date(r.last_seen_at).toISOString() : null,
    createdAt: new Date(r.created_at).toISOString(),
    online: screenRegistry.isConnected(r.id) || (r.last_seen_at ? now - new Date(r.last_seen_at).getTime() < ONLINE_WINDOW_MS : false),
  }));
}
