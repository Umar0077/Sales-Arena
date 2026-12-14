import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/backend/auth/guard";
import { defaultTtlSeconds, listSpinDevices, PAIRING_POPUP_MS } from "@/backend/auth/spin-controller";
import { screenRegistry } from "@/backend/arena/screen-registry";
import { errorResponse } from "@/backend/spins/http";

export const dynamic = "force-dynamic";

/** Authorized Spin Devices: registered screens, who may spin, presence, and recent audit history. Never any secret. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  try {
    const devices = await listSpinDevices(auth.pool);
    const audit = await auth.pool.query(
      `SELECT l.id, l.action, l.target_id, l.details, l.created_at, COALESCE(u.email, l.actor) AS by
         FROM audit_logs l LEFT JOIN admin_users u ON u.id = l.admin_id
        WHERE l.action LIKE 'spin_device.%' OR l.action IN ('spins.claim_start', 'spins.execute', 'spins.complete')
        ORDER BY l.created_at DESC, l.id DESC LIMIT 40`,
    );
    return NextResponse.json(
      {
        ok: true,
        devices,
        connectedNow: screenRegistry.connectedDeviceIds().length,
        defaultTtlSeconds: defaultTtlSeconds(),
        popupSeconds: PAIRING_POPUP_MS / 1000,
        audit: audit.rows.map((r) => ({ id: String(r.id), action: r.action, targetId: r.target_id, label: r.details?.label ?? null, by: r.by, at: r.created_at })),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return errorResponse(err, "Could not load spin devices.");
  }
}
