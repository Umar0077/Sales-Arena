import { NextResponse, type NextRequest } from "next/server";
import { getDbPool } from "@/database/client";
import { resolveSpinActor } from "@/backend/auth/arena-device";
import { loadWheelSegments } from "@/backend/spins/execute";

export const dynamic = "force-dynamic";

/**
 * Spin readiness for the Live Arena: every open Live Arena screen is eligible without
 * requiring display pairing. Returns the agent's server-side balance and prize catalog.
 */
export async function GET(req: NextRequest) {
  const pool = getDbPool();
  if (!pool) return NextResponse.json({ ok: false, mode: "no-database" }, { status: 503 });
  try {
    // Optional: keep paired device last_seen_at fresh when a pairing cookie exists, never block if absent.
    await resolveSpinActor(req).catch(() => null);
    const userCode = (req.nextUrl.searchParams.get("userCode") ?? "").trim().toUpperCase();
    let available = 0;
    if (/^[A-Z0-9:_.-]{1,64}$/.test(userCode)) {
      const { rows } = await pool.query(`SELECT available FROM spin_credits WHERE user_code = $1`, [userCode]);
      available = rows[0]?.available ?? 0;
    }
    const segments = await loadWheelSegments(pool);
    return NextResponse.json({ ok: true, authorized: true, available, segments }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Database unavailable." }, { status: 503 });
  }
}
