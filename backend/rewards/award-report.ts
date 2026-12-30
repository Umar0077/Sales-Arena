import type { Pool, PoolClient } from "pg";
import type { AwardReport, AwardReportFilters, ReportAward } from "@/shared/rewards/award-report";
import { readArenaConfig, calendarFrom } from "../settings/arena-config";
import { periodWindow } from "../spins/rules";
import { likePattern } from "../spins/http";
import { AWARD_SELECT, AWARD_STATUSES, awardRecordFields } from "./awards";

export class ReportFilterError extends Error {}

// SQL identifiers and expressions are chosen exclusively from this list.
const ORDER = {
  createdAt: "h.created_at",
  period: "substring(h.period_key from 3)",
  agent: "lower(h.agent_name)",
  amount: "h.amount",
  status: "CASE WHEN h.superseded_by IS NOT NULL THEN 'superseded' ELSE h.status END",
  kind: "h.kind",
  paidAt: "paid_at",
} satisfies Record<AwardReportFilters["sort"], string>;

export function parseReportFilters(sp: URLSearchParams, currentMonth: string): AwardReportFilters {
  function choice<const T extends string>(name: string, options: readonly T[], fallback: T): T {
    const v = sp.get(name) ?? fallback;
    if (!options.includes(v as T)) throw new ReportFilterError(`Invalid ${name} filter.`);
    return v as T;
  }
  function integer(name: string, fallback: number, max: number) {
    const v = sp.get(name) ?? String(fallback);
    if (!/^[1-9]\d*$/.test(v) || Number(v) > max) throw new ReportFilterError(`Invalid ${name}.`);
    return Number(v);
  }
  const month = sp.get("month") ?? currentMonth;
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) throw new ReportFilterError("Select a reporting month in YYYY-MM format.");
  const search = sp.get("search")?.trim() ?? "";
  const userCode = sp.get("userCode")?.trim().toUpperCase() ?? "";
  if (search.length > 128 || userCode.length > 64 || (search + userCode).includes("\0")) throw new ReportFilterError("Invalid agent name or code.");
  return {
    month,
    months: choice("months", ["1", "3"], "1") === "3" ? 3 : 1,
    kind: choice("kind", ["all", "daily", "weekly", "monthly"], "all"),
    status: choice("status", ["all", ...AWARD_STATUSES, "superseded"], "all"),
    audience: choice("audience", ["all", "junior", "senior"], "all"),
    search, userCode,
    sort: choice("sort", Object.keys(ORDER) as AwardReportFilters["sort"][], "createdAt"),
    direction: choice("direction", ["asc", "desc"], "desc"),
    page: integer("page", 1, 10_000_000),
    pageSize: integer("pageSize", 25, 100),
  };
}

const monthName = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const dayName = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function monthLabel(key: string) {
  return monthName.format(new Date(`${key}-01T00:00:00Z`));
}

function reportRow(r: Record<string, unknown>): ReportAward {
  const a = awardRecordFields(r);
  const key = a.periodKey.slice(2);
  const periodLabel = a.kind === "monthly" ? monthLabel(key)
    : (a.kind === "weekly" ? "Week of " : "") + dayName.format(new Date(`${key}T00:00:00Z`));
  return {
    ...a,
    periodLabel,
    displayStatus: a.supersededBy ? "superseded" : a.status,
    paidAt: r.paid_at ? new Date(r.paid_at as string).toISOString() : null,
    currency: r.is_pkr ? "PKR" : a.currency,
    amount: String(r.amount),
    previousAmount: String(r.previous_amount),
    incrementAmount: String(r.increment_amount),
    payableAmount: String(r.payable_amount),
  };
}

// The reward engine stores D:business-date, W:week-start-date or M:month. In particular,
// the week spanning two months belongs once to the month of its stored start.
const PERIOD = `((a.kind = 'monthly' AND a.period_key ~ '^M:[0-9]{4}-(0[1-9]|1[0-2])$')
  OR (a.kind = 'weekly' AND a.period_key ~ '^W:[0-9]{4}-(0[1-9]|1[0-2])-[0-9]{2}$')
  OR (a.kind = 'daily' AND a.period_key ~ '^D:[0-9]{4}-(0[1-9]|1[0-2])-[0-9]{2}$'))`;
const PKR = `upper(trim(currency)) IN ('PKR', 'RS.', 'RS')`;
const EFFECTIVE = `superseded_by IS NULL AND status NOT IN ('cancelled','reversed')`;
const PAID = `superseded_by IS NULL AND status = 'paid'`;
const CANCELLED = `superseded_by IS NULL AND status = 'cancelled'`;
const REVERSED = `superseded_by IS NULL AND status = 'reversed'`;
const SUPERSEDED = "superseded_by IS NOT NULL";

// No sums in JavaScript. A paid award's face value and the amount assigned to its
// payment step may differ when a lower tier had already been marked paid.
const sum = (condition: string, column = "amount") =>
  `COALESCE(SUM(${column}) FILTER (WHERE reward_type = 'cash' AND ${PKR} AND ${condition}), 0)::numeric(38,2)::text`;
const count = (condition: string) => `COUNT(*) FILTER (WHERE ${condition})::int`;
const SUMMARY = `SELECT COUNT(*)::int AS count, COUNT(DISTINCT user_code)::int AS "uniqueAgents",
  ${count(PAID)} AS "paidCount", ${sum(PAID)} AS paid, ${sum(PAID, "payable_amount")} AS "paidPayable",
  ${sum(EFFECTIVE)} AS cash, ${sum(`${EFFECTIVE} AND status IN ('earned','pending_approval','approved')`, "payable_amount")} AS outstanding,
  ${count(SUPERSEDED)} AS "supersededCount", ${sum(SUPERSEDED)} AS superseded,
  ${count(CANCELLED)} AS "cancelledCount", ${sum(CANCELLED)} AS cancelled,
  ${count(REVERSED)} AS "reversedCount", ${sum(REVERSED)} AS reversed
  FROM bonus_awards a`;

// status_changed_at is the time someone marked the award paid. On a reversal it
// becomes the reversal time, so only an explicit paid audit entry can supply it.
const PAID_AT = `CASE WHEN h.status = 'paid' AND h.status_changed_at IS NOT NULL THEN h.status_changed_at
  WHEN h.status IN ('paid','reversed') THEN (
    SELECT MAX(l.created_at) FROM audit_logs l WHERE l.target_type = 'bonus_award' AND l.target_id = h.id
      AND l.action = 'bonus_award.status' AND l.details->>'to' = 'paid'
  ) END`;

async function selectReport(db: PoolClient, sp: URLSearchParams, full: boolean): Promise<AwardReport> {
  const calendar = calendarFrom((await readArenaConfig(db)).values);
  const generated = new Date();
  const currentMonth = periodWindow("monthly", generated, calendar).key.slice(2);
  const f = parseReportFilters(sp, currentMonth);
  const start = new Date(`${f.month}-01T00:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() + 1 - f.months);
  const first = start.toISOString().slice(0, 7);
  const params: (string | number)[] = [first, f.month];
  const bind = (value: string | number) => "$" + params.push(value);
  const where = [PERIOD, "substring(a.period_key from 3 for 7) BETWEEN $1 AND $2"];
  if (f.kind !== "all") where.push(`a.kind = ${bind(f.kind)}`);
  if (f.status === "superseded") where.push("a.superseded_by IS NOT NULL");
  else if (f.status !== "all") where.push(`a.superseded_by IS NULL AND a.status = ${bind(f.status)}`);
  if (f.audience === "junior") where.push("a.reward_group LIKE 'junior%'");
  if (f.audience === "senior") where.push("a.reward_group NOT LIKE 'junior%'");
  if (f.userCode) where.push(`a.user_code = ${bind(f.userCode)}`);
  if (f.search) {
    const term = bind(likePattern(f.search));
    where.push(`(a.agent_name ILIKE ${term} OR a.user_code ILIKE ${term})`);
  }
  const clause = " WHERE " + where.join(" AND ");
  const totals = (await db.query<AwardReport["totals"]>(SUMMARY + clause, params)).rows[0];
  // A status update can remove the last row from a filtered page.
  f.page = Math.min(f.page, Math.max(1, Math.ceil(totals.count / f.pageSize)));
  const limit = full ? "" : `LIMIT ${bind(f.pageSize)} OFFSET ${bind((f.page - 1) * f.pageSize)}`;
  const rows = await db.query(
    `SELECT h.*, ${PKR} AS is_pkr, ${PAID_AT} AS paid_at FROM (${AWARD_SELECT}${clause}) h
     ORDER BY ${ORDER[f.sort]} ${f.direction === "asc" ? "ASC" : "DESC"} NULLS LAST, h.id ${limit}`, params,
  );
  // Include former agents even if they have left the current roster. Each row still
  // renders the name saved at award time. Equal names never collapse distinct codes.
  const agents = await db.query<AwardReport["agents"][number]>(
    `SELECT * FROM (SELECT DISTINCT ON (user_code) user_code AS "userCode", agent_name AS "agentName"
      FROM bonus_awards a WHERE ${PERIOD} ORDER BY user_code, created_at DESC, id) latest
      ORDER BY "agentName", "userCode"`,
  );
  const years = await db.query<{ year: number }>(
    `SELECT DISTINCT substring(a.period_key from 3 for 4)::int AS year FROM bonus_awards a WHERE ${PERIOD} ORDER BY year DESC`,
  );
  return {
    filters: f, timezone: calendar.timezone, currentMonth, generatedAt: generated.toISOString(),
    periodLabel: first === f.month ? monthLabel(f.month) : `${monthLabel(first)} – ${monthLabel(f.month)}`,
    years: years.rows.map((r) => r.year), agents: agents.rows, awards: rows.rows.map(reportRow), totals,
  };
}

/** All statements see the same award versions, including when a tier is upgraded mid-request. */
export async function readAwardReport(pool: Pool, sp: URLSearchParams, full = false): Promise<AwardReport> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const report = await selectReport(db, sp, full);
    await db.query("COMMIT");
    return report;
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}
