import { beforeAll, describe, expect, it, vi } from "vitest";
import { POST as login } from "@/app/api/admin/auth/login/route";
import { PATCH as status } from "@/app/api/admin/agents/status/route";
import { GET as agents } from "@/app/api/admin/spins/agents/route";
import { GET as teams } from "@/app/api/admin/teams/route";
import { POST as assign } from "@/app/api/admin/teams/members/route";
import { readSyncState } from "@/backend/live/sync-state";
import { todayBusiness } from "@/backend/teams/repo";
import { createAdmin, createAgent, pool, req, resetDatabase, sessionFrom } from "./helpers";

vi.mock("@/backend/safequote/client", () => ({ getSafeQuoteClient: () => ({ isConfigured: () => false }) }));

describe("Admin agent archive and restore", () => {
  const path = "/api/admin/agents/status";
  let owner: { cookie: string; csrf: string };
  let today: string, tomorrow: string;
  const patch = (body: object) => status(req(path, { method: "PATCH", ...owner, body }));
  const list = async (params: string) => {
    const res = await agents(req("/api/admin/spins/agents?" + params, owner));
    expect(res.status).toBe(200);
    return res.json();
  };
  const roster = async () => (await teams(req("/api/admin/teams", owner))).json();
  const join = (userCode: string, teamId: string, effectiveFrom: string) =>
    assign(req("/api/admin/teams/members", { ...owner, method: "POST", body: { userCode, teamId, effectiveFrom } }));

  beforeAll(async () => {
    await resetDatabase();
    const { email, password } = await createAdmin();
    owner = sessionFrom(await login(req("/api/admin/auth/login", { method: "POST", body: { email, password } })));
    today = await todayBusiness(pool());
    tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
    await pool().query("INSERT INTO teams(id,name,slug) VALUES ('a','Panthers','panthers'),('b','Sigma','sigma')");
  });

  it("requires an authenticated, same-origin, CSRF-protected write and an explicit team check", async () => {
    const body = { userCode: "CLS-MISSING", active: false, expectedTeamId: null };
    expect((await status(req(path, { method: "PATCH", body }))).status).toBe(401);
    expect((await status(req(path, { method: "PATCH", body, cookie: owner.cookie }))).status).toBe(403);
    expect((await status(req(path, { method: "PATCH", body, ...owner, origin: "https://elsewhere.invalid" }))).status).toBe(403);
    expect((await patch({ userCode: "CLS-MISSING", active: false })).status).toBe(400);
    expect((await patch(body)).status).toBe(404);
  });

  it("archives only the selected unassigned identity and restores it without erasing its records", async () => {
    await createAgent("CLS-A", "Same name");
    await createAgent("CLS-B", "Same name");
    await pool().query("INSERT INTO spin_credits (id,user_code,available) VALUES ('credit-A','CLS-A',2)");
    await pool().query("INSERT INTO validated_sales (id,case_id,user_code,carrier,validated_at) VALUES ('s-A','case-A','CLS-A','Gerber Life',NOW())");
    const protectedRecords = async () => (await pool().query(
      "SELECT s.*, c.* FROM validated_sales s JOIN spin_credits c USING (user_code) WHERE s.user_code='CLS-A'",
    )).rows;
    const before = await protectedRecords();
    const fp = (await readSyncState(pool())).fp.teams;
    const archive = () => patch({ userCode: "cls-a", active: false, expectedTeamId: null });
    const attempts = await Promise.all([archive(), archive()]);
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await readSyncState(pool())).fp.teams).not.toBe(fp);
    expect((await list("q=Same")).agents).toMatchObject([{ user_code: "CLS-B" }]);
    expect(await list("q=Same&includeArchived=true&limit=1")).toMatchObject({
      agents: [{ user_code: "CLS-A", active: false, available: 2, validated_sales: 1 }], hasMore: true,
    });
    expect(await list("q=Same&includeArchived=true&limit=1&offset=1")).toMatchObject({
      agents: [{ user_code: "CLS-B", active: true }], hasMore: false,
    });
    const view = await roster();
    expect(view.archived).toContainEqual(expect.objectContaining({ userCode: "CLS-A", active: false }));
    expect(view.unassigned).not.toContainEqual(expect.objectContaining({ userCode: "CLS-A" }));
    expect((await join("CLS-A", "a", today)).status).toBe(409);
    expect((await patch({ userCode: "CLS-A", active: true })).status).toBe(200);
    expect((await roster()).unassigned).toContainEqual(expect.objectContaining({ userCode: "CLS-A", active: true }));
    expect(await protectedRecords()).toEqual(before);
    const audit = await pool().query("SELECT action FROM audit_logs WHERE target_id = 'CLS-A' ORDER BY id");
    expect(audit.rows.map((row) => row.action)).toEqual(["agent.archived", "agent.restored"]);
  });

  it("keeps today's membership intact even if restored immediately, then permits a new assignment tomorrow", async () => {
    await createAgent("CLS-C");
    expect((await join("CLS-C", "a", today)).status).toBe(200);
    expect((await patch({ userCode: "CLS-C", active: false, expectedTeamId: null })).status).toBe(409);
    const response = await patch({ userCode: "CLS-C", active: false, expectedTeamId: "a" });
    expect(await response.json()).toMatchObject({ active: false, teamId: "a", membershipEndsOn: tomorrow });
    expect((await patch({ userCode: "CLS-C", active: true })).status).toBe(200);
    expect((await list("q=CLS-C&includeArchived=true")).agents[0].team_id).toBeNull();
    expect((await join("CLS-C", "b", today)).status).toBe(400);
    expect((await join("CLS-C", "b", tomorrow)).status).toBe(200);
    const history = await pool().query(
      "SELECT team_id, effective_from::text, effective_to::text FROM team_memberships WHERE user_code = 'CLS-C' ORDER BY effective_from",
    );
    expect(history.rows).toEqual([
      { team_id: "a", effective_from: today, effective_to: tomorrow },
      { team_id: "b", effective_from: tomorrow, effective_to: null },
    ]);
    expect((await patch({ userCode: "CLS-C", active: false, expectedTeamId: "b" })).status).toBe(409);
  });

  it("requires leadership handover before archive", async () => {
    await createAgent("CLS-L");
    await pool().query("UPDATE teams SET leader_user_code='CLS-L' WHERE id='a'");
    expect((await patch({ userCode: "CLS-L", active: false, expectedTeamId: null })).status).toBe(409);
    expect((await list("q=CLS-L")).agents[0].active).toBe(true);
  });
});
