import { NextResponse, type NextRequest } from "next/server";
import { requestIp, requestUserAgent, requireAdmin, writeAudit } from "@/backend/auth/guard";
import { clampTtlSeconds, defaultTtlSeconds, generatePairingCodes, formatSpinCode, PAIRING_POPUP_MS } from "@/backend/auth/spin-controller";
import { crossProcessEnabled } from "@/backend/events/pg-bus";
import { screenRegistry } from "@/backend/arena/screen-registry";
import { errorResponse, readJson } from "@/backend/spins/http";

export const dynamic = "force-dynamic";

/**
 * Generate Codes: one distinct, short-lived code for every Arena screen that is connected RIGHT NOW.
 * Each code is written only to its own screen's stream. The HTTP response says how many screens got a code
 * but never contains a code, so the admin must read it off the intended TV.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req, { mutating: true });
  if (!auth.ok) return auth.response;
  const body = await readJson<{ ttlSeconds?: unknown }>(req);
  const ttl = body?.ttlSeconds === undefined ? defaultTtlSeconds() : clampTtlSeconds(body.ttlSeconds);
  try {
    const connected = screenRegistry.connectedDeviceIds();
    if (crossProcessEnabled()) {
      // Several processes: screens on the other ones are known by their heartbeat (every 15 s). Same rule, wider net.
      const { rows } = await auth.pool.query<{ id: string }>(
        `SELECT id FROM arena_devices WHERE kind = 'screen' AND revoked_at IS NULL AND last_seen_at > NOW() - INTERVAL '40 seconds'`,
      );
      for (const r of rows) if (!connected.includes(r.id)) connected.push(r.id);
    }
    const { batchId, expiresAt, issued } = await generatePairingCodes(auth.pool, { adminId: auth.ctx.admin.id, ttlSeconds: ttl, deviceIds: connected });
    const screens: { id: string; label: string; delivered: boolean }[] = [];
    for (const i of issued) {
      const n = screenRegistry.sendToDeviceEverywhere(i.deviceId, "arena.spin.pairing_code", {
        code: formatSpinCode(i.code),
        expiresAt: expiresAt.toISOString(),
        popupMs: PAIRING_POPUP_MS,
      });
      screens.push({ id: i.deviceId, label: i.label, delivered: n > 0 || crossProcessEnabled() });
    }
    await writeAudit(auth.pool, {
      adminId: auth.ctx.admin.id,
      action: "spin_device.codes_generated",
      targetType: "arena_device",
      details: { batchId, screens: issued.length, delivered: screens.filter((s) => s.delivered).length, ttlSeconds: ttl },
      ip: requestIp(req),
      userAgent: requestUserAgent(req),
    });
    if (!issued.length) return NextResponse.json({ ok: true, screens: [], ttlSeconds: ttl, message: "No Arena screens are connected right now." });
    return NextResponse.json({ ok: true, batchId, screens, ttlSeconds: ttl, expiresAt: expiresAt.toISOString() }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, "Could not generate codes.");
  }
}
