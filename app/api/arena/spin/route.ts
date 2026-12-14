import { NextResponse, type NextRequest } from "next/server";
import { getDbPool } from "@/database/client";
import { spinRequestAllowed } from "@/backend/auth/arena-device";
import { claimKey, requireSpinController, spinDenied } from "@/backend/auth/spin-controller";
import { executeSpin } from "@/backend/spins/execute";
import { SpinError } from "@/backend/spins/ledger";
import { writeAudit, requestIp } from "@/backend/auth/guard";
import { arenaBroadcaster } from "@/backend/events/broadcaster";
import { publishCatalogUpdated } from "@/backend/rewards/catalog";

export const dynamic = "force-dynamic";

const STATUS: Record<SpinError["code"], number> = {
  agent_not_found: 404,
  insufficient_credits: 409,
  invalid_input: 400,
  no_prizes: 409,
  conflict: 409,
  not_authorized: 403,
};

/**
 * Executes one spin for an agent. ONLY the authorized Spin Controller screen may call this
 * (server-checked against PostgreSQL, again inside the spin transaction). The server picks the prize;
 * the wheel animates to `segmentIndex`.
 */
export async function POST(req: NextRequest) {
  if (!spinRequestAllowed(req)) return NextResponse.json({ ok: false, reason: "Cross-site request blocked." }, { status: 403 });
  const pool = getDbPool();
  if (!pool) return NextResponse.json({ ok: false, reason: "Spins are unavailable: the database is not configured." }, { status: 503 });
  const auth = await requireSpinController(req, "spin.execute");
  if (!auth.ok) return spinDenied(auth);

  let body: { userCode?: unknown; idempotencyKey?: unknown; claimOnly?: unknown; displayId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "Invalid request." }, { status: 400 });
  }
  const userCode = typeof body.userCode === "string" ? body.userCode.trim().toUpperCase() : "";
  const key = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
  const claimOnly = body.claimOnly === true;
  const displayId = typeof body.displayId === "string" ? body.displayId.trim() : "";
  if (!/^[A-Z0-9:_.-]{1,64}$/.test(userCode)) return NextResponse.json({ ok: false, reason: "Invalid agent code." }, { status: 400 });

  const actor = { kind: "device" as const, id: auth.deviceId, label: auth.label };
  const tabKey = claimKey(auth.deviceId, displayId);

  try {
    const result = await executeSpin(pool, { userCode, idempotencyKey: key, actor: `${actor.kind}:${actor.id}`, claimOnly, displayId: tabKey, controllerDeviceId: auth.deviceId });
    if (!result.replayed) {
      await writeAudit(pool, {
        adminId: null,
        actor: `${actor.kind}:${actor.label}`.slice(0, 128),
        action: claimOnly ? "spins.claim" : "spins.execute",
        targetType: "agent",
        targetId: userCode,
        details: { spinId: result.spinId, rewardId: result.reward.id, availableLeft: result.availableLeft },
        ip: requestIp(req),
      });
      if (claimOnly) {
        arenaBroadcaster.broadcast("spin.in_progress", { spinId: result.spinId, userCode, availableLeft: result.availableLeft });
      } else {
        arenaBroadcaster.broadcast("spin.completed", { spinId: result.spinId, userCode, reward: result.reward, availableLeft: result.availableLeft });
        // Stock may have run out: displays refetch only if the wheel revision actually changed.
        void publishCatalogUpdated(pool);
      }
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof SpinError) return NextResponse.json({ ok: false, code: err.code, reason: err.message }, { status: STATUS[err.code] });
    return NextResponse.json({ ok: false, reason: "The spin could not be completed. No spin was used." }, { status: 503 });
  }
}
