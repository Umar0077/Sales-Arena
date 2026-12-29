import type { NextRequest } from "next/server";
import { jsonError } from "@/backend/auth/guard";
import { syncVerifiedClosers } from "@/backend/safequote/agent-sync";
import { noStore } from "@/backend/security/http";
import { teamAuth, teamErrorResponse } from "@/backend/teams/http";
import { broadcastTeams } from "@/backend/teams/repo";

/** The browser requests a refresh. Agent identities come exclusively from SafeQuote. */
export async function POST(req: NextRequest) {
  const auth = await teamAuth(req);
  if (!auth.ok) return auth.response;
  try {
    const sync = await syncVerifiedClosers(auth.pool, { manualBy: auth.actor });
    if (sync.safeQuote === "skipped") return jsonError(503, "SafeQuote is not configured. No agents were added.");
    if (sync.safeQuote !== "ok") return jsonError(502, "Could not fetch agents from SafeQuote. Please try again.");
    if (sync.created || sync.namesBackfilled) broadcastTeams("agents.sync");
    return noStore({ ok: true, sync });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
