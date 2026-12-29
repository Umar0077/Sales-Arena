import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as login } from "@/app/api/admin/auth/login/route";
import { POST as sync } from "@/app/api/admin/agents/sync/route";
import { GET as teams } from "@/app/api/admin/teams/route";
import { createAdmin, pool, req, resetDatabase, sessionFrom } from "./helpers";

const upstream = vi.hoisted(() => ({ isConfigured: vi.fn(), getClosers: vi.fn() }));
vi.mock("@/backend/safequote/client", () => ({ getSafeQuoteClient: () => upstream }));

describe("Admin SafeQuote agent refresh", () => {
  const path = "/api/admin/agents/sync";
  let owner: { cookie: string; csrf: string };
  beforeAll(async () => {
    await resetDatabase();
    const { email, password } = await createAdmin();
    owner = sessionFrom(await login(req("/api/admin/auth/login", { method: "POST", body: { email, password } })));
  });
  beforeEach(() => {
    upstream.isConfigured.mockReset().mockReturnValue(true);
    upstream.getClosers.mockReset();
  });

  it("enforces session, CSRF and origin before attempting SafeQuote", async () => {
    expect((await sync(req(path, { method: "POST" }))).status).toBe(401);
    expect((await sync(req(path, { method: "POST", cookie: owner.cookie }))).status).toBe(403);
    expect((await sync(req(path, { method: "POST", ...owner, origin: "https://untrusted.invalid" }))).status).toBe(403);
    expect(upstream.getClosers).not.toHaveBeenCalled();
  });

  it("imports even zero-sales closers by verified code, preserves archived agents and leaves team assignment to Admin", async () => {
    await pool().query(`INSERT INTO agents (id,user_code,name,initials,active,spin_eligible) VALUES
      ('saved','CLS-SAVED','Local name','LN',TRUE,FALSE),
      ('left','CLS-LEFT','CLS-LEFT','CL',FALSE,FALSE),
      ('legacy','cls-legacy','Legacy agent','LA',FALSE,TRUE)`);
    const existing = async () => (await pool().query("SELECT * FROM agents WHERE id IN ('saved','left','legacy') ORDER BY id")).rows;
    const before = await existing();
    upstream.getClosers.mockResolvedValue({ closers: [
      { userCode: "CLS-SAVED", name: "Other name" },
      { userCode: "CLS-LEFT", name: "Former closer" },
      { userCode: "CLS-LEGACY", name: "Legacy agent" },
      { userCode: " cls-new ", name: "New Agent", submitted: 0, validated: 0 },
      { userCode: "CLS-NEW", name: "Duplicate" },
      { userCode: "CLS-SECOND", name: "New Agent", submitted: 0, validated: 0 },
      { userCode: "", name: "No Code" },
      { userCode: "CLS-TEST", name: "Test Bot" },
    ] });
    const refresh = () => sync(req(path, { method: "POST", ...owner, body: { closers: [{ userCode: "INJECTED", name: "Untrusted" }] } }));
    const response = await refresh();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      ok: true, sync: { safeQuote: "ok", discovered: 5, created: 2, createdCodes: ["CLS-NEW", "CLS-SECOND"], namesBackfilled: 0 },
    });
    expect((await (await refresh()).json()).sync.created).toBe(0);
    expect(upstream.getClosers).toHaveBeenCalledTimes(2);
    expect(upstream.getClosers).toHaveBeenCalledWith(undefined, true);
    expect(await existing()).toEqual(before);
    expect((await pool().query("SELECT user_code FROM agents WHERE id NOT IN ('saved','left','legacy') ORDER BY user_code")).rows)
      .toEqual([{ user_code: "CLS-NEW" }, { user_code: "CLS-SECOND" }]);
    expect((await pool().query("SELECT 1 FROM team_memberships")).rowCount).toBe(0);
    const view = await (await teams(req("/api/admin/teams", { cookie: owner.cookie }))).json();
    expect(view.unassigned).toEqual(expect.arrayContaining([
      expect.objectContaining({ userCode: "CLS-NEW" }), expect.objectContaining({ userCode: "CLS-SECOND" }),
    ]));
    const audit = await pool().query("SELECT details FROM audit_logs WHERE action='agents.sync' AND details->>'created'='2'");
    expect(audit.rows[0].details).toMatchObject({ source: "safequote", discovered: 5, created: 2 });
  });

  it("reports missing or unavailable SafeQuote without leaking errors or importing submitted identities", async () => {
    const refresh = () => sync(req(path, { method: "POST", ...owner }));
    const count = async () => (await pool().query("SELECT count(*)::int AS n FROM agents")).rows[0].n;
    const before = await count();
    upstream.isConfigured.mockReturnValueOnce(false);
    expect((await refresh()).status).toBe(503);
    upstream.getClosers.mockRejectedValueOnce(new Error("private upstream detail"));
    const unavailable = await refresh();
    expect(unavailable.status).toBe(502);
    expect(await unavailable.text()).not.toContain("private upstream detail");
    expect(await count()).toBe(before);
  });
});
