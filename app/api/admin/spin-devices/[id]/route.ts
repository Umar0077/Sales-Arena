import { NextResponse, type NextRequest } from "next/server";
import { jsonError, requestIp, requireAdmin } from "@/backend/auth/guard";
import { renameSpinDevice, revokeSpinDevice } from "@/backend/auth/spin-controller";
import { screenRegistry } from "@/backend/arena/screen-registry";
import { errorResponse, readJson } from "@/backend/spins/http";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f-]{36}$/i;

/** Rename a screen ("Office Main TV"). */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(req, { mutating: true });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!UUID.test(id)) return jsonError(400, "Invalid device id.");
  const body = await readJson<{ label?: unknown }>(req);
  const label = typeof body?.label === "string" ? body.label.trim().replace(/\s+/g, " ").slice(0, 64) : "";
  if (label.length < 2) return jsonError(400, "Give the device a name of at least 2 characters.");
  try {
    if (!(await renameSpinDevice(auth.pool, { deviceId: id, label, adminId: auth.ctx.admin.id, ip: requestIp(req) }))) return jsonError(404, "Device not found.");
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Revoke Access: kills the device credential and its spin permission immediately. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(req, { mutating: true });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!UUID.test(id)) return jsonError(400, "Invalid device id.");
  try {
    const res = await revokeSpinDevice(auth.pool, { deviceId: id, adminId: auth.ctx.admin.id, ip: requestIp(req) });
    if (!res) return jsonError(404, "Device not found or already revoked.");
    screenRegistry.sendToDeviceEverywhere(id, "arena.screen.authorization", { authorized: false, label: res.label });
    screenRegistry.closeDeviceEverywhere(id); // its browser reconnects and registers as a brand-new view-only screen
    return NextResponse.json({ ok: true, label: res.label });
  } catch (err) {
    return errorResponse(err);
  }
}
