import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin, jsonError } from "@/backend/auth/guard";
import { heroDiagnostics, saveHeroConfig } from "@/backend/recognition/daily-hero";
export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  try { return NextResponse.json({ ok: true, ...await heroDiagnostics(auth.pool) }, { headers: { "Cache-Control": "no-store" } }); }
  catch { return jsonError(503, "Daily Hero diagnostics unavailable. Check migration 015 and database connectivity."); }
}
export async function PUT(req: NextRequest) {
  const auth = await requireAdmin(req, { mutating: true });
  if (!auth.ok) return auth.response;
  try {
    const config = await saveHeroConfig(auth.pool, await req.json(), auth.ctx.admin.id);
    return NextResponse.json({ ok: true, config }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) { return jsonError(400, e instanceof Error ? e.message : "Unable to save settings"); }
}
