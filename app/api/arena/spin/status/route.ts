import { NextResponse, type NextRequest } from "next/server";
import { getDbPool } from "@/database/client";
import { resolveScreen } from "@/backend/auth/spin-controller";
import { loadWheelSegments } from "@/backend/spins/execute";

export const dynamic = "force-dynamic";

/**
 * Spin readiness for the Live Arena. `authorized` is the real server-side answer for THIS caller
 * (true only for the authorized Spin Controller). The balance and the wheel segments are read-only
 * public data; they grant no ability to spin.
 */
export async function GET(req: NextRequest) {
  const pool = getDbPool();
  if (!pool) return NextResponse.json({ ok: false, mode: "no-database" }, { status: 503 });
  try {
    const screen = await resolveScreen(req).catch(() => null);
    const userCode = (req.nextUrl.searchParams.get("userCode") ?? "").trim().toUpperCase();
    let available = 0;
    if (/^[A-Z0-9:_.-]{1,64}$/.test(userCode)) {
      const { rows } = await pool.query(`SELECT available FROM spin_credits WHERE user_code = $1`, [userCode]);
      available = rows[0]?.available ?? 0;
    }
    const segments = await loadWheelSegments(pool);
    return NextResponse.json({ ok: true, authorized: Boolean(screen?.spinAuthorized), available, segments }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "Database unavailable." }, { status: 503 });
  }
}
