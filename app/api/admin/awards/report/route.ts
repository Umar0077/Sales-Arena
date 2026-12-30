import { NextResponse, type NextRequest } from "next/server";
import { jsonError, requireAdmin } from "@/backend/auth/guard";
import { readAwardReport, ReportFilterError } from "@/backend/rewards/award-report";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One authenticated reporting query. Only the export omits page boundaries. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const sp = req.nextUrl.searchParams;
  const format = sp.get("format") ?? "json";
  if (format !== "json" && format !== "pdf") return jsonError(400, "Choose JSON or PDF.");
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  try {
    const report = await readAwardReport(auth.pool, sp, format === "pdf");
    if (format === "json") return NextResponse.json({ ok: true, ...report }, { headers });
    const { renderAwardReport } = await import("@/backend/rewards/award-report-pdf");
    const pdf = await renderAwardReport(report);
    const { month, months, kind, status } = report.filters;
    const period = months === 3 ? "3-months-ending-" + month : month;
    return new Response(new Uint8Array(pdf), {
      headers: {
        ...headers,
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="FE-Awards-${period}-${kind}-${status}.pdf"`,
      },
    });
  } catch (err) {
    if (err instanceof ReportFilterError) return jsonError(400, err.message);
    console.error("[award-report] Report generation failed", err instanceof Error ? err.name : "unknown");
    return jsonError(503, "Award report unavailable. Try again in a moment.");
  }
}
