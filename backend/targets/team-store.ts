import type { Pool } from "pg";
import { writeAudit } from "@/backend/auth/guard";
import { isValidPeriodKey, type TargetPeriod } from "@/shared/live/targets";
import type { TeamTarget } from "@/shared/teams/targets";
import { TargetError } from "./store";

const columns = `id::text, team_id, period_type, target, effective_from::text, enabled, note, created_at, created_by::text`;
const map = (r: Record<string, any>): TeamTarget => ({
  id: String(r.id), teamId: r.team_id, periodType: r.period_type, target: Number(r.target),
  effectiveFrom: r.effective_from, enabled: r.enabled, note: r.note,
  createdAt: new Date(r.created_at).toISOString(), createdBy: r.created_by,
});

/** Latest effective setting as of a business date; disabled versions suppress older enabled versions. */
export async function readTeamTargets(pool: Pool, period: TargetPeriod, asOf: string) {
  try {
    const { rows } = await pool.query(`SELECT DISTINCT ON (team_id) ${columns} FROM team_sales_targets
      WHERE period_type=$1 AND effective_from <= $2::date ORDER BY team_id, effective_from DESC, id DESC`, [period, asOf]);
    return new Map(rows.map(r => [String(r.team_id), map(r)]));
  } catch (e) {
    // Rolling deployment before the additive migration: existing Arena remains usable.
    if ((e as { code?: string }).code === "42P01") return new Map<string, TeamTarget>();
    throw e;
  }
}

export async function teamTargetHistory(pool: Pool, period: TargetPeriod) {
  const { rows } = await pool.query(`SELECT ${columns} FROM team_sales_targets WHERE period_type=$1 ORDER BY id DESC LIMIT 200`, [period]);
  return rows.map(map);
}

export async function teamTargetVersions(pool: Pool, period: TargetPeriod) {
  const { rows } = await pool.query(`SELECT team_id, MAX(id)::text AS version FROM team_sales_targets WHERE period_type=$1 GROUP BY team_id`, [period]);
  return Object.fromEntries(rows.map(r => [r.team_id, r.version])) as Record<string, string>;
}

export function validateTeamTarget(input: Record<string, unknown>) {
  const { teamId, periodType, effectiveFrom, target, enabled, expectedVersion } = input;
  if (typeof teamId !== "string" || !teamId || teamId.length > 64) throw new TargetError(400, "Choose a team.");
  if (periodType !== "day" && periodType !== "week" && periodType !== "month") throw new TargetError(400, "Choose day, week or month.");
  if (!isValidPeriodKey(effectiveFrom)) throw new TargetError(400, "Choose a valid effective date.");
  if (typeof target !== "number" || !Number.isInteger(target) || target < 1 || target > 1000000) throw new TargetError(400, "Target must be a whole number from 1 to 1,000,000.");
  if (typeof enabled !== "boolean") throw new TargetError(400, "Choose enabled or disabled.");
  if (expectedVersion !== null && (typeof expectedVersion !== "string" || !/^\d+$/.test(expectedVersion))) throw new TargetError(400, "Reload the target before saving.");
  if (input.note !== undefined && (typeof input.note !== "string" || input.note.length > 300)) throw new TargetError(400, "Notes must be at most 300 characters.");
  return { teamId, periodType, effectiveFrom, target, enabled, expectedVersion, note: typeof input.note === "string" ? input.note.trim() || null : null };
}

export async function saveTeamTarget(pool: Pool, input: Record<string, unknown>, actor: { adminId: string; ip: string | null; userAgent: string | null }) {
  const v = validateTeamTarget(input);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('team_target:' || $1 || ':' || $2))`, [v.teamId, v.periodType]);
    if (!(await c.query(`SELECT id FROM teams WHERE id=$1 AND active AND slug IS NOT NULL FOR SHARE`, [v.teamId])).rowCount)
      throw new TargetError(404, "Active team not found.");
    const prev = (await c.query(`SELECT ${columns} FROM team_sales_targets WHERE team_id=$1 AND period_type=$2 ORDER BY id DESC LIMIT 1`, [v.teamId, v.periodType])).rows[0];
    if ((prev ? String(prev.id) : null) !== v.expectedVersion) throw new TargetError(409, "This team target changed. Reload before saving your edit.");
    const { rows } = await c.query(`INSERT INTO team_sales_targets (team_id,period_type,target,effective_from,enabled,note,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${columns}`,
    [v.teamId, v.periodType, v.target, v.effectiveFrom, v.enabled, v.note, actor.adminId]);
    const saved = map(rows[0]);
    await writeAudit(c, { ...actor, action: "team_target.updated", targetType: "team_sales_target", targetId: saved.id,
      details: { previous: prev ? map(prev) : null, next: saved } });
    await c.query("COMMIT");
    return saved;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally { c.release(); }
}
