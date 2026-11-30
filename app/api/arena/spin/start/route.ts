import { NextResponse, type NextRequest } from "next/server";
import { getDbPool } from "@/database/client";
import { resolvePublicSpinCaller, spinRequestAllowed } from "@/backend/auth/arena-device";
import { claimSpinStart, releaseSpinClaim } from "@/backend/spins/execute";
import { SpinError } from "@/backend/spins/ledger";
import { writeAudit, requestIp } from "@/backend/auth/guard";
import { arenaBroadcaster } from "@/backend/events/broadcaster";

export const dynamic = "force-dynamic";

const STATUS: Record<SpinError["code"], number> = {
  agent_not_found: 404,
  insufficient_credits: 409,
  invalid_input: 400,
  no_prizes: 409,
  conflict: 409,
};

/**
 * Atomically claims a pending spin when any open Live Arena screen clicks "SPIN NOW".
 * Ensures only one screen can open the wheel & run the spin; immediately broadcasts
 * `spin.started` so all other screens clear the pending popup.
 * No display pairing is required.
 */
export async function POST(req: NextRequest) {
  if (!spinRequestAllowed(req)) {
    return NextResponse.json({ ok: false, reason: "Cross-site request blocked." }, { status: 403 });
  }
  const pool = getDbPool();
  if (!pool) {
    return NextResponse.json({ ok: false, reason: "Database unavailable." }, { status: 503 });
  }

  let body: { userCode?: unknown; displayId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "Invalid request." }, { status: 400 });
  }

  const userCode = typeof body.userCode === "string" ? body.userCode.trim().toUpperCase() : "";
  const rawDisplayId = typeof body.displayId === "string" ? body.displayId.trim() : "";
  if (!/^[A-Z0-9:_.-]{1,64}$/.test(userCode)) {
    return NextResponse.json({ ok: false, reason: "Invalid agent code." }, { status: 400 });
  }

  const actor = await resolvePublicSpinCaller(req, rawDisplayId);
  const claimDisplayId = rawDisplayId || `${actor.kind}:${actor.id}`;

  try {
    const claim = await claimSpinStart(pool, { userCode, displayId: claimDisplayId });
    await writeAudit(pool, {
      adminId: actor.kind === "admin" ? actor.id : null,
      actor: `${actor.kind}:${actor.label}`.slice(0, 128),
      action: "spins.claim_start",
      targetType: "agent",
      targetId: userCode,
      details: { claimedBy: claim.claimedBy, available: claim.available },
      ip: requestIp(req),
    }).catch(() => {});

    arenaBroadcaster.broadcast("spin.started", {
      userCode: claim.userCode,
      closerName: claim.closerName,
      claimedBy: claim.claimedBy,
      claimedAt: claim.claimedAt,
      available: claim.available,
      availableLeft: Math.max(0, claim.available - 1),
    });

    return NextResponse.json({ ok: true, ...claim }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof SpinError) {
      return NextResponse.json({ ok: false, code: err.code, reason: err.message }, { status: STATUS[err.code] });
    }
    return NextResponse.json({ ok: false, reason: "Could not claim spin." }, { status: 503 });
  }
}

/** Releases an unspun claim if the screen closes before spinning. */
export async function DELETE(req: NextRequest) {
  if (!spinRequestAllowed(req)) {
    return NextResponse.json({ ok: false, reason: "Cross-site request blocked." }, { status: 403 });
  }
  const pool = getDbPool();
  if (!pool) return NextResponse.json({ ok: false, reason: "Database unavailable." }, { status: 503 });

  let body: { userCode?: unknown; displayId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "Invalid request." }, { status: 400 });
  }
  const userCode = typeof body.userCode === "string" ? body.userCode.trim().toUpperCase() : "";
  const rawDisplayId = typeof body.displayId === "string" ? body.displayId.trim() : "";
  if (!/^[A-Z0-9:_.-]{1,64}$/.test(userCode)) {
    return NextResponse.json({ ok: false, reason: "Invalid agent code." }, { status: 400 });
  }
  const actor = await resolvePublicSpinCaller(req, rawDisplayId);
  const claimDisplayId = rawDisplayId || `${actor.kind}:${actor.id}`;
  const res = await releaseSpinClaim(pool, { userCode, displayId: claimDisplayId });
  if (res.released) {
    arenaBroadcaster.broadcast("spin.released", { userCode, available: res.available });
  }
  return NextResponse.json({ ok: true, ...res }, { headers: { "Cache-Control": "no-store" } });
}
