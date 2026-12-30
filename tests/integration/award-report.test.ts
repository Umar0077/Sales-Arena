import { beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/awards/report/route";
import { POST as login } from "@/app/api/admin/auth/login/route";
import * as pdf from "@/backend/rewards/award-report-pdf";
import type { AwardReport } from "@/shared/rewards/award-report";
import { createAdmin, createAgent, createScreen, pool, req, resetDatabase, sessionFrom, setSetting } from "./helpers";

const endpoint = "/api/admin/awards/report";
let cookie: string;
const get = (params: string) => GET(req(`${endpoint}?${params}`, { cookie }));
async function report(params: string): Promise<AwardReport> {
  const response = await get(params);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  return response.json();
}

// Only the isolated *_test database. There are deliberately no validated sales to reconstruct these awards from.
describe("historical award reporting (Admin)", () => {
  beforeAll(async () => {
    await resetDatabase();
    const owner = await createAdmin();
    const admin = await createAdmin("reports@example.com");
    await pool().query("UPDATE admin_users SET role = 'admin' WHERE id = $1", [admin.id]);
    cookie = sessionFrom(await login(req("/api/admin/auth/login", {
      method: "POST", body: { email: admin.email, password: admin.password },
    }))).cookie;
    await setSetting("arena.config", { values: { businessTimezone: "Asia/Karachi", weekStartDay: 1 } });
    await createAgent("TEST-A", "Renamed Agent");
    await createAgent("TEST-B", "Jonathan Joseph");
    await createAgent("TEST-C", "No Monthly Award");
    await pool().query(`
      INSERT INTO reward_programs (id, kind, name, headline, message, reward_line, amount, archived_at)
      SELECT id, kind, 'Changed since award', '', '', '', 1.00, NOW()
      FROM (VALUES ('m20','monthly'), ('m25','monthly'), ('m30','monthly'), ('d','daily'), ('w','weekly')) p(id,kind)`);
    // Two agents with the same historical name. The first received an upgrade after the lower tier was
    // marked paid. The second still has 50,000 payable on a 300,000 entitlement.
    await pool().query(`
      INSERT INTO bonus_awards (
        id, program_id, kind, user_code, agent_name, period_key, n, validated_at_award, sales_required,
        program_name, amount, status, created_at, status_changed_at, tier_policy, supersedes_id, superseded_by, superseded_at,
        previous_amount, increment_amount, payable_amount, source, recovery_reason, recovered_at, recovered_by)
      SELECT id, 'm' || tier, 'monthly', code, 'Jonathan Joseph', 'M:2026-11', 1, tier, tier,
             'November ' || tier, amount, status,
             CASE tier WHEN 20 THEN timestamptz '2026-11-20 08:00Z' WHEN 25 THEN timestamptz '2026-11-25 08:00Z'
                       ELSE timestamptz '2026-12-01 08:00Z' END,
             CASE WHEN tier = 20 THEN timestamptz '2026-11-22 12:00Z' WHEN tier = 30 THEN timestamptz '2026-12-08 12:00Z' END,
             'highest_tier', prior, successor,
             CASE WHEN tier = 20 THEN timestamptz '2026-11-25 08:00Z' WHEN successor = 'a30' THEN timestamptz '2026-12-01 08:00Z' END,
             previous, amount - previous, payable,
             CASE WHEN id = 'a30' THEN 'recovery' ELSE 'automatic' END,
             CASE WHEN id = 'a30' THEN 'Reviewed November records' END,
             CASE WHEN id = 'a30' THEN timestamptz '2026-12-01 08:00Z' END,
             CASE WHEN id = 'a30' THEN $1::uuid END
      FROM (VALUES
        ('a20','TEST-A',20,250000,'paid',   NULL, 'a25',     0,250000),
        ('a25','TEST-A',25,300000,'earned','a20', 'a30',250000,     0),
        ('a30','TEST-A',30,350000,'paid',  'a25', NULL, 300000,100000),
        ('b20','TEST-B',20,250000,'paid',   NULL, 'b25',     0,250000),
        ('b25','TEST-B',25,300000,'earned','b20', NULL, 250000, 50000)
      ) fixture(id,code,tier,amount,status,prior,successor,previous,payable)`, [owner.id]);
    await pool().query(`
      INSERT INTO bonus_awards (
        id, program_id, kind, user_code, agent_name, period_key, n, validated_at_award, sales_required,
        program_name, amount, status, created_at, increment_amount, payable_amount, reward_group, currency)
      SELECT id, lower(left(period,1)), CASE WHEN left(period,1) = 'D' THEN 'daily' ELSE 'weekly' END,
             'TEST-C', 'No Monthly Award', period, 1, 2, 2, 'Stored tier', amount, status,
             '2026-12-09 00:00Z', amount, amount, grp, 'PKR'
      FROM (VALUES
        ('first','D:2026-11-01',   0.10, 'earned',          'default'),
        ('last', 'D:2026-11-30',   0.20, 'approved',        'default'),
        ('void', 'D:2026-11-07',   1.01, 'reversed',        'default'),
        ('week', 'W:2026-11-30',8000.00, 'paid',            'junior'),
        ('stop', 'W:2026-11-09',8000.01, 'cancelled',       'default'),
        ('prev', 'W:2026-10-26',  11.00, 'earned',          'default'),
        ('next', 'D:2026-12-01',  12.00, 'pending_approval','default'),
        ('year', 'D:2025-11-30',  13.00, 'earned',          'default')
      ) fixture(id,period,amount,status,grp)`);
    await pool().query(`
      UPDATE bonus_awards SET status_changed_at = '2026-12-12 12:00Z' WHERE id = 'void';
      INSERT INTO audit_logs (action, target_type, target_id, details, created_at) VALUES
        ('bonus_award.status','bonus_award','void','{"to":"paid"}','2026-12-10 12:00Z'),
        ('bonus_award.status','bonus_award','void','{"to":"reversed"}','2026-12-12 12:00Z')`);
    await pool().query(`
      INSERT INTO agents (id, user_code, name, initials)
      SELECT 'agt_bulk_' || i, 'BULK-' || i, 'Fixture ' || i, 'FX' FROM generate_series(1,1001) i;
      INSERT INTO bonus_awards (id, program_id, kind, user_code, agent_name, period_key, n, validated_at_award,
        sales_required, program_name, amount, increment_amount, payable_amount, status, created_at)
      SELECT 'bulk-' || i, 'd', 'daily', 'BULK-' || i, 'Fixture ' || i, 'D:2026-08-15', 1, 2, 2,
             'Bulk tier', 0.10, 0.10, 0.10, 'earned', '2026-08-15 08:00Z' FROM generate_series(1,1001) i`);
  });

  it("uses stored November monthly awards even when recovered and fulfilled in December", async () => {
    const result = await report("month=2026-11&kind=monthly&status=paid");
    expect(result.awards).toHaveLength(1);
    expect(result.awards[0]).toMatchObject({
      id: "a30", agentName: "Jonathan Joseph", userCode: "TEST-A", periodKey: "M:2026-11", kind: "monthly",
      programName: "November 30", amount: "350000.00", currency: "PKR", status: "paid", displayStatus: "paid",
      source: "recovery", recoveryReason: "Reviewed November records", validatedAtAward: 30, salesRequired: 30,
      createdAt: "2026-12-01T08:00:00.000Z", paidAt: "2026-12-08T12:00:00.000Z",
      supersedesId: "a25", previousAmount: "300000.00", incrementAmount: "50000.00", payableAmount: "100000.00",
    });
    expect(result.totals).toMatchObject({ count: 1, paidCount: 1, paid: "350000.00", paidPayable: "100000.00", outstanding: "0.00" });
    expect((await report("month=2026-12&kind=monthly")).awards).toEqual([]);
  });

  it("preserves superseded rows for audit but counts only the final tier under the agent code", async () => {
    const result = await report("month=2026-11&kind=monthly&userCode=TEST-A&sort=amount&direction=asc");
    expect(result.awards.map(a => [a.id, a.displayStatus, a.supersededBy])).toEqual([
      ["a20", "superseded", "a25"], ["a25", "superseded", "a30"], ["a30", "paid", null],
    ]);
    expect(result.totals).toMatchObject({ count: 3, uniqueAgents: 1, cash: "350000.00", supersededCount: 2, superseded: "550000.00" });
    const prior = await report("month=2026-11&status=superseded");
    expect(prior.totals).toMatchObject({ count: 3, paid: "0.00", cash: "0.00", outstanding: "0.00", superseded: "800000.00" });
  });

  it("matches partial names and codes, keeps same-name agents separate and returns a real zero", async () => {
    const name = await report("month=2026-11&kind=monthly&search=joSEph");
    expect(name.totals).toMatchObject({ count: 5, uniqueAgents: 2, cash: "650000.00" });
    const code = await report("month=2026-11&kind=monthly&search=test-b&status=earned");
    expect(code.awards.map(a => a.id)).toEqual(["b25"]);
    expect(code.totals).toMatchObject({ cash: "300000.00", outstanding: "50000.00", paid: "0.00" });
    const missing = await report("month=2026-11&kind=monthly&userCode=TEST-C");
    expect(missing.awards).toEqual([]);
    expect(missing.totals).toMatchObject({ count: 0, uniqueAgents: 0, cash: "0.00" });
  });

  it("keeps daily boundaries, decimal sums and reversed amounts separate", async () => {
    const day = await report("month=2026-11&kind=daily&sort=period&direction=asc");
    expect(day.awards.map(a => a.id)).toEqual(["first", "void", "last"]);
    expect(day.awards[1]).toMatchObject({ status: "reversed", paidAt: "2026-12-10T12:00:00.000Z", statusChangedAt: "2026-12-12T12:00:00.000Z" });
    expect(day.totals).toMatchObject({ count: 3, outstanding: "0.30", cash: "0.30", reversed: "1.01", reversedCount: 1 });
  });

  it("assigns a cross-month week only to its stored start, without inventing a paid date", async () => {
    const week = await report("month=2026-11&kind=weekly&audience=junior");
    expect(week.awards).toHaveLength(1);
    expect(week.awards[0]).toMatchObject({ id: "week", periodKey: "W:2026-11-30", paidAt: null, source: "automatic" });
    const cancelled = await report("month=2026-11&kind=weekly&status=cancelled&audience=senior");
    expect(cancelled.totals).toMatchObject({ count: 1, cancelled: "8000.01", cancelledCount: 1, cash: "0.00", paid: "0.00", outstanding: "0.00" });
  });

  it("combines all bonus types once, preserving years and the original periods across months", async () => {
    const current = await report("");
    const businessDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date(current.generatedAt));
    expect(current.filters.month).toBe(businessDate.slice(0, 7));
    const all = await report("month=2026-11&kind=all&status=all&audience=all");
    expect(all.years).toEqual(expect.arrayContaining([2025, 2026]));
    expect(all.timezone).toBe("Asia/Karachi");
    expect(all.totals).toMatchObject({ count: 10, uniqueAgents: 3, paidCount: 2, paid: "358000.00", cash: "658000.30", outstanding: "50000.30" });
    expect((await report("month=2025-11")).awards.map(a => a.id)).toEqual(["year"]);
    const range = await report("month=2026-12&months=3");
    expect(range.totals.count).toBe(12);
    expect(range.awards.map(a => a.periodKey)).toEqual(expect.arrayContaining(["W:2026-10-26", "M:2026-11", "D:2026-12-01"]));
  });

  it("rejects unauthenticated downloads and public screen credentials", async () => {
    const screen = await createScreen({ authorized: true });
    for (const path of [endpoint, endpoint + "?month=2026-11&format=pdf"]) {
      for (const session of [null, screen.cookie]) {
        const response = await GET(req(path, { cookie: session }));
        expect(response.status).toBe(401);
        expect(response.headers.get("content-type")).not.toContain("application/pdf");
      }
    }
  });

  it("treats search as literal text and rejects malformed filter and ordering inputs", async () => {
    for (const term of ["%_", "O'Brien"]) {
      expect((await report(`month=2026-11&search=${encodeURIComponent(term)}`)).totals.count).toBe(0);
    }
    for (const bad of ["month=2026-13", "sort=amount%2Cname", "direction=desc%20nulls%20last", "kind=unknown", "page=-1"]) {
      expect((await get(bad)).status).toBe(400);
    }
  });

  it("exports the exact filtered report and leaves every historical award unchanged", async () => {
    const snapshot = async () => (await pool().query("SELECT to_jsonb(a) AS award FROM bonus_awards a ORDER BY id")).rows;
    const before = await snapshot();
    const query = "month=2026-11&kind=monthly&status=paid&userCode=TEST-A&search=joseph&audience=senior";
    const ui = await report(query);
    const render = vi.spyOn(pdf, "renderAwardReport");
    try {
      const response = await get(query + "&format=pdf");
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(response.headers.get("content-type")).toContain("application/pdf");
      expect(response.headers.get("content-disposition")).toContain("attachment");
      expect(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
      const exported = render.mock.calls[0][0];
      expect(exported.totals).toEqual(ui.totals);
      expect(exported.awards).toEqual(ui.awards);
      expect(await snapshot()).toEqual(before);
    } finally {
      render.mockRestore();
    }
  });

  it("paginates tied rows deterministically but exports all 1,001 matching records", async () => {
    const query = "month=2026-08&sort=createdAt&direction=desc&pageSize=25";
    const first = await report(query);
    const second = await report(query + "&page=2");
    const last = await report(query + "&page=41");
    expect(first.awards).toHaveLength(25);
    expect(new Set([...first.awards, ...second.awards].map(a => a.id)).size).toBe(50);
    expect(last.awards).toHaveLength(1);
    expect(last.totals).toMatchObject({ count: 1001, uniqueAgents: 1001, outstanding: "100.10" });
    const render = vi.spyOn(pdf, "renderAwardReport");
    try {
      const response = await get(query + "&page=41&format=pdf");
      expect(response.status).toBe(200);
      const exported = render.mock.calls[0][0];
      expect(exported.totals).toEqual(first.totals);
      expect(new Set(exported.awards.map(a => a.id)).size).toBe(1001);
      expect(exported.awards[0].id).toBe(first.awards[0].id);
      expect(exported.awards[1000].id).toBe(last.awards[0].id);
      const document = Buffer.from(await response.arrayBuffer()).toString("latin1");
      expect((document.match(/\/Type\s*\/Page\b/g) ?? []).length).toBeGreaterThan(1);
    } finally {
      render.mockRestore();
    }
  });
});
