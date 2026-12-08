import { NextResponse, type NextRequest } from "next/server";
import { getDbPool } from "@/database/client";
import { resolveDeviceId } from "@/backend/auth/arena-device";
import { isSameOrigin } from "@/backend/auth/guard";
import { evaluateAccess, deniedResponse } from "@/backend/security/enforce";
export const dynamic = "force-dynamic";
export async function POST(req: NextRequest) {
  const access = await evaluateAccess("/api/arena/daily-hero/ack", new Headers(req.headers));
  if (!access.decision.allowed) return deniedResponse(req.nextUrl.pathname, access.decision.reason);
  if (!isSameOrigin(req)) return NextResponse.json({ ok: false }, { status: 403 });
  const device = await resolveDeviceId(req).catch(() => null);
  const pool = getDbPool();
  if (!device || !pool) return NextResponse.json({ ok: false, reason: "Only paired displays record acknowledgments" }, { status: 202 });
  try {
    const text = await req.text();
    if (text.length > 512) return NextResponse.json({ ok: false }, { status: 413 });
    const body = JSON.parse(text);
    if (typeof body.id !== "string" || !["started", "completed", "interrupted"].includes(body.phase)) return NextResponse.json({ ok: false }, { status: 400 });
    await pool.query(`INSERT INTO daily_hero_acks(ceremony_id,display_id,phase) SELECT id,$2,$3 FROM daily_hero_runs
      WHERE id=$1 AND status='published' AND expires_at+INTERVAL '1 minute'>NOW() AND scheduled_at<=NOW()
      ON CONFLICT DO NOTHING`, [body.id, device, body.phase]);
    return NextResponse.json({ ok: true });
  } catch { return NextResponse.json({ ok: false }, { status: 503 }); }
}
