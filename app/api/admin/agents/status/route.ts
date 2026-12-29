import type { NextRequest } from "next/server";
import { jsonError } from "@/backend/auth/guard";
import { noStore } from "@/backend/security/http";
import { readJson } from "@/backend/spins/http";
import { teamAuth, teamErrorResponse } from "@/backend/teams/http";
import { setAgentStatus } from "@/backend/teams/repo";

export const dynamic = "force-dynamic";

/** Archive or restore a verified agent. Never delete the identity or its history. */
export async function PATCH(req: NextRequest) {
  const auth = await teamAuth(req);
  if (!auth.ok) return auth.response;
  const body = await readJson(req);
  if (!body) return jsonError(400, "Invalid request.");
  try {
    return noStore({ ok: true, ...(await setAgentStatus(auth.pool, body, auth.actor)) });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
