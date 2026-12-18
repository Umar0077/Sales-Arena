import { creditedMetrics, withCredits } from "@/backend/sales/credited-metrics";
import { NextRequest, NextResponse } from "next/server";
import { getSafeQuoteClient } from "@/backend/safequote/client";
import { SafeQuoteApiError } from "@/backend/safequote/errors";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const from = searchParams.get("from") || undefined;
  const to = searchParams.get("to") || undefined;
  const bypass = searchParams.get("fresh") === "true";

  const client = getSafeQuoteClient();
  if (!client.isConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        mode: "unconfigured",
        message: "SALES_ARENA_API_TOKEN is not configured on the server",
      },
      { status: 503 }
    );
  }

  try {
    const summary = await client.getSummary({ from, to }, bypass);
    const hourly = Boolean(from && from === to && searchParams.get("hourly") === "true");
    const totals = await creditedMetrics({ from, to }, hourly ? "hour" : "all");
    return NextResponse.json({
      ok: true,
      mode: "production",
      data: withCredits(summary, totals.get("all")),
      ...(hourly && { hourlyValidated: Array.from({ length: 24 }, (_, h) => totals.get(String(h))?.rawValidated ?? 0) }),
      isFilteredRange: Boolean(summary.range?.from && summary.range?.to),
    });
  } catch (err: unknown) {
    if (err instanceof SafeQuoteApiError) {
      return NextResponse.json(
        {
          ok: false,
          error: err.message,
          endpoint: err.endpoint,
          isAuthError: err.isAuthError,
          isRateLimited: err.isRateLimited,
        },
        { status: err.status }
      );
    }

    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Internal server error fetching summary",
      },
      { status: 500 }
    );
  }
}
