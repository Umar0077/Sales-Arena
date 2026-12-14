import { NextResponse, type NextRequest } from "next/server";
import { resolveScreen } from "@/backend/auth/spin-controller";

export const dynamic = "force-dynamic";

/**
 * "Is THIS screen the authorized Spin Controller right now?" One indexed read, no writes, no registration.
 * Used by the Arena to recover from a missed authorization / revocation event (page load, reconnect, focus,
 * visibility). Informational for the UI only: every spin endpoint re-checks the credential server-side.
 * Reveals nothing but this caller's own state.
 */
export async function GET(req: NextRequest) {
  const screen = await resolveScreen(req).catch(() => null);
  return NextResponse.json(
    { ok: true, authorized: Boolean(screen?.spinAuthorized), label: screen?.label ?? null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
