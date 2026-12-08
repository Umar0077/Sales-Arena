import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin, jsonError, requestIp, requestUserAgent } from "@/backend/auth/guard";
import { errorResponse, readJson } from "@/backend/spins/http";
import { readTeamTargets, saveTeamTarget, teamTargetHistory, teamTargetVersions } from "@/backend/targets/team-store";
import { TargetError } from "@/backend/targets/store";
import { calendarFrom, readArenaConfig } from "@/backend/settings/arena-config";
import { businessToday } from "@/shared/time/business";
import { isValidPeriodKey, periodStartFor, periodEndFor, type TargetPeriod } from "@/shared/live/targets";
import { teamValidatedCounts } from "@/backend/teams/validated-counts";
import { invalidateStandingsCache } from "@/backend/teams/standings";
import { __resetSyncState } from "@/backend/live/sync-state";
import { arenaBroadcaster } from "@/backend/events/broadcaster";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const p = req.nextUrl.searchParams;
  const period = p.get("period") ?? "day";
  if (!["day", "week", "month"].includes(period)) return jsonError(400, "Choose day, week or month.");
  try {
    const clock = calendarFrom((await readArenaConfig(auth.pool)).values);
    const today = businessToday(clock);
    const date = p.get("date") ?? today;
    if (!isValidPeriodKey(date)) return jsonError(400, "Choose a valid business date.");
    const from = periodStartFor(period as TargetPeriod, date, clock.weekStartDay);
    const end = periodEndFor(period as TargetPeriod, date, clock.weekStartDay);
    const to = date < today ? date : today;
    const [teams, targets, counts, history, versions] = await Promise.all([
      auth.pool.query(`SELECT id, name FROM teams WHERE active AND slug IS NOT NULL ORDER BY display_order,name`),
      readTeamTargets(auth.pool, period as TargetPeriod, date),
      from > today ? Promise.resolve(new Map<string, number>()) : teamValidatedCounts(auth.pool, from, to, clock.timezone),
      teamTargetHistory(auth.pool, period as TargetPeriod),
      teamTargetVersions(auth.pool, period as TargetPeriod),
    ]);
    return NextResponse.json({ ok: true, period, date, from, to: from > today ? end : to, timezone: clock.timezone,
      teams: teams.rows.map(t => ({ ...t, rawValidated: counts.get(t.id) ?? 0, target: targets.get(t.id) ?? null, version: versions[t.id] ?? null })), history,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) { return errorResponse(e, "Team targets unavailable. Check the database and migration 014."); }
}

export async function PUT(req: NextRequest) {
  const auth = await requireAdmin(req, { mutating: true });
  if (!auth.ok) return auth.response;
  const body = await readJson<Record<string, unknown>>(req);
  if (!body) return jsonError(400, "Invalid request.");
  try {
    const target = await saveTeamTarget(auth.pool, body, { adminId: auth.ctx.admin.id, ip: requestIp(req), userAgent: requestUserAgent(req) });
    invalidateStandingsCache();
    __resetSyncState();
    arenaBroadcaster.broadcast("teams.updated", { reason: "target", teamId: target.teamId, period: target.periodType });
    return NextResponse.json({ ok: true, target });
  } catch (e) {
    if (e instanceof TargetError) return jsonError(e.status, e.message);
    return errorResponse(e);
  }
}
