import { NextResponse, type NextRequest } from "next/server";
import { getDbPool } from "@/database/client";
import { ensureSpinClaimColumns, recoverStaleSpins } from "@/backend/spins/execute";
import { resolveScreen } from "@/backend/auth/spin-controller";

export const dynamic = "force-dynamic";

/**
 * Returns every agent with at least one unclaimed pending (unconsumed) spin credit.
 * Used by the Live Arena on mount, after spin.unlocked / spin.started / spin.completed
 * events, and on reconnect/reload so all screens stay synchronized.
 * Actionable pending spins are returned ONLY to the authorized Spin Controller screen; every other
 * caller is a spectator and receives an empty `pending` list (it still sees "spin in progress" status).
 */
export async function GET(req: NextRequest) {
  const pool = getDbPool();
  if (!pool)
    return NextResponse.json({ ok: false, error: "Database not configured." }, { status: 503 });

  try {
    const screen = await resolveScreen(req).catch(() => null);
    const authorized = Boolean(screen?.spinAuthorized);
    await ensureSpinClaimColumns(pool);
    await recoverStaleSpins(pool, 90).catch(() => []);
    const [{ rows: pending }, { rows: inProgress }] = await Promise.all([
      !authorized
        ? Promise.resolve({ rows: [] as { user_code: string; agent_id: string; name: string; available: number }[] })
        : pool.query<{
        user_code: string;
        agent_id: string;
        name: string;
        available: number;
      }>(
        `SELECT c.user_code,
                COALESCE(a.id, c.agent_id, 'agt_' || c.user_code) AS agent_id,
                COALESCE(a.name, c.user_code) AS name,
                GREATEST(
                  0,
                  c.available - CASE WHEN c.claimed_by IS NOT NULL AND c.claimed_at > NOW() - INTERVAL '90 seconds' THEN 1 ELSE 0 END
                )::int AS available
           FROM spin_credits c
           LEFT JOIN agents a ON a.user_code = c.user_code
          WHERE GREATEST(
                  0,
                  c.available - CASE WHEN c.claimed_by IS NOT NULL AND c.claimed_at > NOW() - INTERVAL '90 seconds' THEN 1 ELSE 0 END
                ) > 0
          ORDER BY c.updated_at DESC`,
      ),
      pool.query<{
        spin_id: string;
        user_code: string;
        name: string;
        created_at: string;
      }>(
        `SELECT r.id AS spin_id, r.user_code, COALESCE(a.name, r.user_code) AS name, r.created_at
           FROM spin_results r
           LEFT JOIN agents a ON a.user_code = r.user_code
          WHERE r.status = 'in-progress'
            AND r.created_at > NOW() - INTERVAL '10 minutes'
          ORDER BY r.created_at DESC`,
      ),
    ]);
    return NextResponse.json(
      { ok: true, authorized, pending, inProgress, serverTime: new Date().toISOString() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[spin/pending]", err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: "Database unavailable." }, { status: 503 });
  }
}
