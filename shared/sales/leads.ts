import type { Agent, Sale, SaleStatus } from "@/shared/types";
import type { ArenaData } from "@/shared/mock-api/schema";
import { hashString } from "@/shared/utils";
import { getCompanySaleWeight, addCredits } from "@/shared/sales/weighting";

/**
 * Single source of truth for lead counts.
 * Every lead the dialer sends is a Sale record for today. Only "approved" leads are
 * validated sales; pending, rejected and duplicate leads are submitted but never
 * validated. Leaderboard, closed rate and spin eligibility all read these counts.
 */

export function isValidated(sale: Pick<Sale, "status">): boolean {
  return sale.status === "approved";
}

export interface LeadCounts {
  /** Every lead submitted today, whatever its status. */
  submitted: number;
  /** Approved / validated sales. The only leads that earn spins. */
  validated: number;
  pending: number;
  rejected: number;
  duplicate: number;
}

const empty = (): LeadCounts => ({ submitted: 0, validated: 0, pending: 0, rejected: 0, duplicate: 0 });

/** Per-agent lead counts. Records with a repeated id are counted once. */
export function leadCountsByAgent(sales: Sale[]): Map<string, LeadCounts> {
  const map = new Map<string, LeadCounts>();
  const seen = new Set<string>();
  for (const s of sales) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    let c = map.get(s.agentId);
    if (!c) map.set(s.agentId, (c = empty()));
    c.submitted++;
    if (s.status === "approved") {
      c.validated = addCredits(c.validated, getCompanySaleWeight(s.carrier, s.product));
    } else {
      c[s.status]++;
    }
  }
  return map;
}

/**
 * Lead counts for a period: today's records plus the past `daysBack` days of history.
 * Same rules as today: only validated (approved) sales count as validated.
 */
export function periodLeadCounts(
  data: Pick<ArenaData, "sales" | "history" | "historySubmitted">,
  daysBack: number,
): Map<string, LeadCounts> {
  const map = leadCountsByAgent(data.sales);
  if (daysBack <= 0) return map;
  const ids = new Set([...Object.keys(data.history ?? {}), ...map.keys()]);
  for (const id of ids) {
    const v = (data.history?.[id] ?? []).slice(0, daysBack).reduce((t, n) => addCredits(t, n), 0);
    const sub = (data.historySubmitted?.[id] ?? []).slice(0, daysBack).reduce((t, n) => t + n, 0);
    if (v === 0 && sub === 0) continue;
    const c = map.get(id) ?? empty();
    c.validated = addCredits(c.validated, v);
    c.submitted += Math.max(sub, Math.ceil(v));
    map.set(id, c);
  }
  return map;
}

/** Policy closed rate: validated ÷ submitted × 100 (0 when nothing was submitted). */
export function closedRate(c: Pick<LeadCounts, "submitted" | "validated">): number {
  return c.submitted > 0 ? (c.validated / c.submitted) * 100 : 0;
}

/** Stable, readable closer ID shown under the name, e.g. "CLS-FF485B25". */
export function closerCode(agent: Pick<Agent, "id">): string {
  const a = hashString(agent.id) >>> 0;
  const b = hashString(`${agent.id}:cls`) >>> 0;
  return `CLS-${((a ^ (b << 7)) >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

export interface CloserRow {
  /** Distinct validated cases. counts.validated remains the weighted ranking score. */
  rawValidated?: number;
  agent: Agent;
  code: string;
  teamId: string;
  counts: LeadCounts;
  rate: number;
  rank: number;
}

export interface CloserFilter {
  teamId?: string | null;
  campaignId?: string | null;
  limit?: number;
  /** Past days to include before today (0 = today only). */
  daysBack?: number;
}

/** Closers for today (or a longer period via daysBack): validated sales first, then submitted leads, then name. Agents with no leads are left out. */
export function rankClosers(
  data: Pick<ArenaData, "agents" | "sales"> & Partial<Pick<ArenaData, "history" | "historySubmitted">>,
  filter: CloserFilter = {},
): CloserRow[] {
  const counts = filter.daysBack
    ? periodLeadCounts({ sales: data.sales, history: data.history ?? {}, historySubmitted: data.historySubmitted ?? {} }, filter.daysBack)
    : leadCountsByAgent(data.sales);
  const rows = data.agents
    .filter(
      (a) =>
        a.active &&
        (!filter.teamId || a.teamId === filter.teamId) &&
        (!filter.campaignId || a.campaignId === filter.campaignId) &&
        (counts.get(a.id)?.submitted ?? 0) > 0,
    )
    .map((agent) => {
      const c = counts.get(agent.id)!;
      return { agent, code: closerCode(agent), teamId: agent.teamId, counts: c, rate: closedRate(c), rank: 0 };
    })
    .sort(
      (x, y) =>
        y.counts.validated - x.counts.validated ||
        y.counts.submitted - x.counts.submitted ||
        x.agent.name.localeCompare(y.agent.name),
    );
  rows.forEach((r, i) => (r.rank = i + 1));
  return filter.limit ? rows.slice(0, filter.limit) : rows;
}
