import { NextResponse, type NextRequest } from "next/server";
import { jsonError, requestIp, requestUserAgent, requireAdmin, writeAudit } from "@/backend/auth/guard";
import { isLoginBlocked, recordLoginAttempt } from "@/backend/auth/rate-limit";
import { sha256 } from "@/backend/auth/session";
import { authorizeDeviceByCode } from "@/backend/auth/spin-controller";
import { screenRegistry } from "@/backend/arena/screen-registry";
import { errorResponse, readJson } from "@/backend/spins/http";

export const dynamic = "force-dynamic";

/**
 * Allow Spins → Enter Device Code. Admin-only, CSRF-protected, rate limited (failed attempts per admin and
 * per IP, stored in PostgreSQL). A code works once, only before it expires, and only the newest batch.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req, { mutating: true });
  if (!auth.ok) return auth.response;
  const body = await readJson<{ code?: unknown }>(req);
  const ip = requestIp(req);
  const bucket = sha256(`spin-authorize:${auth.ctx.admin.id}`);
  try {
    if (await isLoginBlocked(auth.pool, bucket, ip)) {
      await writeAudit(auth.pool, { adminId: auth.ctx.admin.id, action: "spin_device.authorize_blocked", targetType: "arena_device", details: {}, ip });
      return jsonError(429, "Too many incorrect codes. Please wait a few minutes before trying again.");
    }
    const result = await authorizeDeviceByCode(auth.pool, { code: typeof body?.code === "string" ? body.code : "", adminId: auth.ctx.admin.id, ip });
    await recordLoginAttempt(auth.pool, bucket, ip, result.ok);
    if (!result.ok) {
      await writeAudit(auth.pool, { adminId: auth.ctx.admin.id, action: "spin_device.authorize_failed", targetType: "arena_device", details: { reason: result.reason }, ip, userAgent: requestUserAgent(req) });
      return jsonError(result.reason === "conflict" ? 409 : 400, result.reason === "conflict" ? "Another authorization was in progress. Please generate new codes and try again." : "That code is incorrect or has expired. Generate new codes and try again.");
    }
    // Tell the affected screens at once (the database already enforces it for every spin request).
    screenRegistry.sendToDeviceEverywhere(result.device.id, "arena.screen.authorization", { authorized: true, label: result.device.label });
    if (result.previous) screenRegistry.sendToDeviceEverywhere(result.previous.id, "arena.screen.authorization", { authorized: false, label: result.previous.label });
    return NextResponse.json({ ok: true, device: { id: result.device.id, label: result.device.label }, replaced: result.previous?.label ?? null });
  } catch (err) {
    return errorResponse(err, "Could not authorize the device.");
  }
}
