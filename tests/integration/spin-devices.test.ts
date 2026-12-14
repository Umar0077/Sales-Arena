import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { allocateManualSpins } from "@/backend/spins/ledger";
import { executeSpin } from "@/backend/spins/execute";
import { POST as spinApi } from "@/app/api/arena/spin/route";
import { POST as spinStartApi, DELETE as spinReleaseApi } from "@/app/api/arena/spin/start/route";
import { POST as spinCompleteApi } from "@/app/api/arena/spin/complete/route";
import { GET as pendingApi } from "@/app/api/arena/spin/pending/route";
import { GET as statusApi } from "@/app/api/arena/spin/status/route";
import { GET as screenStatusApi } from "@/app/api/arena/screen/status/route";
import { GET as streamApi } from "@/app/api/arena/stream/route";
import { GET as listApi } from "@/app/api/admin/spin-devices/route";
import { POST as codesApi } from "@/app/api/admin/spin-devices/codes/route";
import { POST as authorizeApi } from "@/app/api/admin/spin-devices/authorize/route";
import { PATCH as renameApi, DELETE as revokeApi } from "@/app/api/admin/spin-devices/[id]/route";
import { POST as login } from "@/app/api/admin/auth/login/route";
import { deviceCookieName } from "@/backend/auth/arena-device";
import { generateSpinCodeDigits, normalizeSpinCode, formatSpinCode, clampTtlSeconds } from "@/backend/auth/spin-controller";
import { screenRegistry } from "@/backend/arena/screen-registry";
import { startPgEventBus } from "@/backend/events/pg-bus";
import { createAdmin, createAgent, createScreen, pool, req, resetDatabase, restartPool, sessionFrom } from "./helpers";

type Sess = ReturnType<typeof sessionFrom>;
let admin: { id: string };
let sess: Sess;
const key = (s: string) => `devtest-${s}-${Math.random().toString(36).slice(2, 10)}`;
const balance = async (u: string) => (await pool().query(`SELECT available FROM spin_credits WHERE user_code = $1`, [u])).rows[0]?.available ?? 0;
const codeRe = /^\d{3}-\d{3}$/;

async function addPrize(id = "rw_dev", quantity: number | null = null) {
  await pool().query(
    `INSERT INTO rewards_catalog (id, title, icon, color, active, quantity, weight, display_order) VALUES ($1, $1, 'gift', '#FFC857', TRUE, $2, 1, 0) ON CONFLICT (id) DO NOTHING`,
    [id, quantity],
  );
}

// ---- tiny SSE client over the real stream route handler --------------------------------------
interface Tab {
  cookie: string;
  setCookie: string | null;
  buf: string;
  close: () => void;
  waitFor: (needle: string | (() => boolean), ms?: number) => Promise<string>;
  events: (name: string) => unknown[];
  drain: (ms?: number) => Promise<void>;
}
const open: Tab[] = [];
async function openStream(cookie?: string): Promise<Tab> {
  const ac = new AbortController();
  const headers: Record<string, string> = { host: "arena.test" };
  if (cookie) headers.cookie = cookie;
  const res = await streamApi(new NextRequest("http://arena.test/api/arena/stream", { headers, signal: ac.signal }));
  const set = res.headers.get("set-cookie");
  const m = set?.match(new RegExp(`${deviceCookieName()}=([^;]+)`));
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  // One outstanding read at a time: a timed-out race must not swallow the next chunk.
  let pendingRead: Promise<ReadableStreamReadResult<Uint8Array>> | null = null;
  let ended = false;
  const pull = async (ms: number): Promise<boolean> => {
    if (ended) return false;
    pendingRead ??= reader.read();
    const r = await Promise.race([pendingRead, new Promise<null>((res) => setTimeout(() => res(null), ms))]);
    if (r === null) return false; // nothing yet; the same read stays pending
    pendingRead = null;
    if (r.done) {
      ended = true;
      return false;
    }
    tab.buf += dec.decode(r.value);
    return true;
  };
  const tab: Tab = {
    cookie: cookie ?? (m ? `${deviceCookieName()}=${m[1]}` : ""),
    setCookie: set,
    buf: "",
    close: () => ac.abort(),
    async waitFor(needle, ms = 3000) {
      const end = Date.now() + ms;
      const done = () => (typeof needle === "string" ? tab.buf.includes(needle) : needle());
      while (!done()) {
        const left = end - Date.now();
        if (left <= 0 || (ended && !done())) throw new Error(`timed out/closed waiting for ${String(needle)}; got: ${tab.buf.slice(0, 300)}`);
        await pull(left);
      }
      return tab.buf;
    },
    async drain(ms = 60) {
      while (await pull(ms)) {
        /* keep reading whatever is already queued */
      }
    },
    events(name) {
      return [...tab.buf.matchAll(new RegExp(`event: ${name}\\ndata: (.*)\\n\\n`, "g"))].map((x) => JSON.parse(x[1]));
    },
  };
  open.push(tab);
  await tab.waitFor("event: ready");
  return tab;
}
const deviceIdOf = async (tab: Tab) =>
  (await pool().query(`SELECT id FROM arena_devices WHERE token_hash = encode(sha256($1::bytea), 'hex')`, [tab.cookie.split("=")[1]])).rows[0]?.id as string | undefined;

const adminReq = (path: string, method: string, body?: unknown) => req(path, { method, body, cookie: sess.cookie, csrf: sess.csrf });
async function generate(ttlSeconds?: number) {
  return codesApi(adminReq("/api/admin/spin-devices/codes", "POST", ttlSeconds ? { ttlSeconds } : {}));
}
async function authorize(code: string) {
  return authorizeApi(adminReq("/api/admin/spin-devices/authorize", "POST", { code }));
}
/** Generates codes and returns the code each given tab received on its OWN stream. */
async function codesFor(tabs: Tab[]): Promise<string[]> {
  const before = tabs.map((t) => t.events("arena.spin.pairing_code").length);
  const res = await generate();
  expect(res.status).toBe(200);
  const out: string[] = [];
  for (let i = 0; i < tabs.length; i++) {
    await tabs[i].waitFor(() => tabs[i].events("arena.spin.pairing_code").length > before[i]);
    await tabs[i].drain(); // pick up anything already queued (e.g. an older batch this tab had not read yet)
    const ev = tabs[i].events("arena.spin.pairing_code");
    out.push((ev[ev.length - 1] as { code: string }).code);
  }
  return out;
}
async function makeController(tab: Tab): Promise<void> {
  const [code] = await codesFor([tab]);
  expect((await authorize(code)).status).toBe(200);
}

describe("authorized spin devices", () => {
  beforeAll(async () => {
    await resetDatabase();
    admin = await createAdmin();
  });
  beforeEach(async () => {
    await pool().query(
      `TRUNCATE arena_spin_pairing_codes, spin_credit_transactions, manual_spin_allocations, automatic_spin_awards, spin_results, spin_credits, rewards_catalog, arena_devices, audit_logs, admin_sessions, admin_login_attempts RESTART IDENTITY CASCADE`,
    );
    await createAgent("AL1", "Ali Khan");
    await createAgent("BO2", "Bo Lee");
    sess = sessionFrom(await login(req("/api/admin/auth/login", { method: "POST", body: { email: "owner@example.com", password: "Correct-Horse-Battery-9" } })));
  });
  afterEach(() => {
    while (open.length) open.pop()!.close();
  });

  // ---- code primitives ------------------------------------------------------------------------
  it("codes are 6 digits, cryptographically random, normalized safely, and the TTL is clamped", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const c = generateSpinCodeDigits();
      expect(c).toMatch(/^\d{6}$/);
      seen.add(c);
    }
    expect(seen.size).toBeGreaterThan(380); // not a constant / tiny range
    expect(formatSpinCode("482917")).toBe("482-917");
    expect(normalizeSpinCode("482-917")).toBe("482917");
    expect(normalizeSpinCode(" 482 917 ")).toBe("482917");
    for (const bad of ["12345", "1234567", "abcdef", "482-91x", "", null, undefined, 482917, "4".repeat(40)]) expect(normalizeSpinCode(bad as never)).toBeNull();
    expect([clampTtlSeconds(1), clampTtlSeconds(60), clampTtlSeconds(99999), clampTtlSeconds(NaN)]).toEqual([15, 60, 300, 60]);
  });

  // ---- registration, identity, refresh --------------------------------------------------------
  it("each browser gets its own server-registered, view-only identity; a refresh keeps it; cleared cookies or another browser never inherit authorization", async () => {
    const a = await openStream();
    expect(a.setCookie).toMatch(new RegExp(`${deviceCookieName()}=`));
    expect(a.setCookie?.toLowerCase()).toContain("httponly");
    expect(a.buf).toContain('"authorized":false');
    const idA = await deviceIdOf(a);
    expect(idA).toBeTruthy();
    expect((await pool().query(`SELECT kind, spin_authorized, token_hash FROM arena_devices WHERE id = $1`, [idA])).rows[0]).toMatchObject({ kind: "screen", spin_authorized: false });
    // the secret is only a hash at rest, and the page never receives the token in the stream
    expect(a.buf).not.toContain(a.cookie.split("=")[1]);

    await makeController(a);
    // Refresh / reconnect with the same credential: still the same device, still authorized, no duplicate row.
    const a2 = await openStream(a.cookie);
    expect(a2.setCookie).toBeNull();
    expect(a2.buf).toContain('"authorized":true');
    expect((await pool().query(`SELECT COUNT(*)::int n FROM arena_devices`)).rows[0].n).toBe(1);

    // Cleared browser data / a different browser => a NEW identity that is view-only.
    const other = await openStream();
    expect(other.buf).toContain('"authorized":false');
    expect(await deviceIdOf(other)).not.toBe(idA);
    expect((await pool().query(`SELECT COUNT(*)::int n FROM arena_devices WHERE spin_authorized`)).rows[0].n).toBe(1);
  });

  // ---- generate codes -------------------------------------------------------------------------
  it("Generate Codes: a different code per connected screen, delivered only to its own stream; disconnected screens get none; the API response never contains a code", async () => {
    const t1 = await openStream();
    const t2 = await openStream();
    const t3 = await openStream();
    const gone = await openStream();
    gone.close(); // stale / disconnected
    await new Promise((r) => setTimeout(r, 20));
    expect(screenRegistry.connectedDeviceIds().length).toBe(3);

    const res = await generate();
    const body = await res.json();
    const bodyText = JSON.stringify(body);
    expect(body.screens.every((x: object) => !("code" in x))).toBe(true);
    expect(body.screens).toHaveLength(3);
    expect(body.screens.every((s: { delivered: boolean }) => s.delivered)).toBe(true);

    const codes: string[] = [];
    for (const t of [t1, t2, t3]) {
      await t.waitFor("event: arena.spin.pairing_code");
      const ev = t.events("arena.spin.pairing_code");
      expect(ev).toHaveLength(1); // exactly one code, its own
      const p = ev[0] as { code: string; popupMs: number; expiresAt: string };
      expect(p.code).toMatch(codeRe);
      expect(p.popupMs).toBe(5000); // silent popup shown for ~5 seconds
      expect(new Date(p.expiresAt).getTime() - Date.now()).toBeGreaterThan(50_000); // valid ~60s, longer than the popup
      codes.push(p.code);
    }
    expect(new Set(codes).size).toBe(3); // unique per screen
    for (const c of codes) expect(bodyText).not.toContain(c.replace("-", "")); // no code in the HTTP response
    // Nobody saw anyone else's code.
    for (const t of [t1, t2, t3]) for (const c of codes) if (!t.buf.includes(c)) expect(codes.filter((x) => t.buf.includes(x))).toHaveLength(1);
    expect(t1.buf).not.toContain(codes[1]);
    expect(t1.buf).not.toContain(codes[2]);
    // Stored hashed only (no plaintext code at rest), one open row per connected screen.
    const rows = (await pool().query(`SELECT * FROM arena_spin_pairing_codes`)).rows;
    expect(rows).toHaveLength(3);
    expect(JSON.stringify(rows)).not.toContain(codes[0].replace("-", ""));
    // Not broadcast on the shared bus: the shared event types never carry codes.
    expect((await pool().query(`SELECT details FROM audit_logs WHERE action = 'spin_device.codes_generated'`)).rows[0].details).not.toHaveProperty("code");
    const auditText = JSON.stringify((await pool().query(`SELECT details FROM audit_logs`)).rows);
    for (const c of codes) {
      expect(auditText).not.toContain(c);
      expect(auditText).not.toContain(c.replace("-", ""));
    }
  });

  it("Generate Codes needs an admin session + CSRF, and with no screens connected says so without error", async () => {
    expect((await codesApi(req("/api/admin/spin-devices/codes", { method: "POST", body: {} }))).status).toBe(401);
    expect((await codesApi(req("/api/admin/spin-devices/codes", { method: "POST", body: {}, cookie: sess.cookie }))).status).toBe(403); // no CSRF token
    const res = await generate();
    expect(res.status).toBe(200);
    expect((await res.json()).screens).toEqual([]);
  });

  // ---- redeem ---------------------------------------------------------------------------------
  it("Authorize: valid code authorizes exactly the screen that showed it, confirmation returned, code becomes unusable immediately (one-time, replay refused)", async () => {
    const tv = await openStream();
    const other = await openStream();
    const [code] = await codesFor([tv]); // only tv shown
    const ok = await authorize(code);
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body).toMatchObject({ ok: true });
    expect(body.device.id).toBe(await deviceIdOf(tv));
    await tv.waitFor('"authorized":true'); // authorization pushed live to the TV
    expect(tv.events("arena.screen.authorization").at(-1)).toMatchObject({ authorized: true });
    expect(other.events("arena.screen.authorization")).toHaveLength(0);
    expect(await (await statusApi(req("/api/arena/spin/status?userCode=AL1", { cookie: tv.cookie }))).json()).toMatchObject({ authorized: true });
    expect(await (await statusApi(req("/api/arena/spin/status?userCode=AL1", { cookie: other.cookie }))).json()).toMatchObject({ authorized: false });

    // Replay of the same code: refused and nothing changes.
    expect((await authorize(code)).status).toBe(400);
    expect((await pool().query(`SELECT COUNT(*)::int n FROM arena_devices WHERE spin_authorized`)).rows[0].n).toBe(1);
    expect((await pool().query(`SELECT consumed_at FROM arena_spin_pairing_codes WHERE consumed_at IS NOT NULL`)).rowCount).toBe(1);
    const audit = (await pool().query(`SELECT action FROM audit_logs ORDER BY id`)).rows.map((r) => r.action);
    expect(audit).toContain("spin_device.authorized");
  });

  it("incorrect, malformed, expired and superseded (regenerated) codes are rejected", async () => {
    const tv = await openStream();
    const [c1] = await codesFor([tv]);
    const wrong = c1 === "000-000" ? "111-111" : "000-000";
    expect((await authorize(wrong)).status).toBe(400);
    expect((await authorize("12ab")).status).toBe(400);
    expect((await authorize("")).status).toBe(400);

    // Regenerate: the earlier code can no longer be used, only the newest.
    const [c2] = await codesFor([tv]);
    expect((await authorize(c1)).status).toBe(c1 === c2 ? 200 : 400);
    if (c1 !== c2) {
      // expired
      await pool().query(`UPDATE arena_spin_pairing_codes SET expires_at = NOW() - INTERVAL '1 second' WHERE superseded_at IS NULL`);
      expect((await authorize(c2)).status).toBe(400);
      expect((await pool().query(`SELECT COUNT(*)::int n FROM arena_devices WHERE spin_authorized`)).rows[0].n).toBe(0);
    }
  });

  it("rate limits wrong codes (5 per admin) even for a correct code afterwards, and audits the block", async () => {
    const tv = await openStream();
    const [good] = await codesFor([tv]);
    const wrong = good === "000-000" ? "111-111" : "000-000";
    for (let i = 0; i < 5; i++) expect((await authorize(wrong)).status).toBe(400);
    const blocked = await authorize(good);
    expect(blocked.status).toBe(429);
    expect((await pool().query(`SELECT COUNT(*)::int n FROM arena_devices WHERE spin_authorized`)).rows[0].n).toBe(0);
    expect((await pool().query(`SELECT 1 FROM audit_logs WHERE action = 'spin_device.authorize_blocked'`)).rowCount).toBe(1);
  });

  it("Authorize requires admin + CSRF; an authorized screen cannot authorize another screen", async () => {
    const a = await openStream();
    const b = await openStream();
    await makeController(a);
    const [codeB] = await codesFor([b]);
    // The controller's own credential is not an admin session.
    expect((await authorizeApi(req("/api/admin/spin-devices/authorize", { method: "POST", body: { code: codeB }, cookie: a.cookie }))).status).toBe(401);
    expect((await authorizeApi(req("/api/admin/spin-devices/authorize", { method: "POST", body: { code: codeB }, cookie: sess.cookie }))).status).toBe(403); // CSRF
    for (const [fn, path, m] of [[codesApi, "/api/admin/spin-devices/codes", "POST"], [listApi, "/api/admin/spin-devices", "GET"]] as const) {
      expect((await fn(req(path, { method: m, cookie: a.cookie }) as never)).status).toBe(401);
    }
    const idB = (await deviceIdOf(b))!;
    expect((await revokeApi(req(`/api/admin/spin-devices/${idB}`, { method: "DELETE", cookie: a.cookie }), { params: Promise.resolve({ id: idB }) })).status).toBe(401);
    expect((await pool().query(`SELECT spin_authorized FROM arena_devices WHERE id = $1`, [idB])).rows[0].spin_authorized).toBe(false);
  });

  // ---- spin enforcement -----------------------------------------------------------------------
  it("every spin mutation refuses unauthorized callers (direct API bypass attempts) and spends nothing", async () => {
    await addPrize();
    await allocateManualSpins(pool(), { userCode: "AL1", quantity: 2, reason: "setup", idempotencyKey: key("al"), adminId: admin.id });
    const viewer = await createScreen({ label: "Agent Browser" });
    const inProgress = await executeSpin(pool(), { userCode: "AL1", idempotencyKey: key("pre"), actor: "test", claimOnly: true }); // an in-progress spin to try to finish
    const callers: [string, string | undefined][] = [["anonymous", undefined], ["view-only", viewer.cookie], ["admin session only", sess.cookie], ["legacy paired display", (await createScreen({ label: "Legacy Paired TV", kind: "paired" })).cookie], ["forged token", `${deviceCookieName()}=${"Z".repeat(43)}`]];
    const bodies = { userCode: "AL1", idempotencyKey: key("b"), displayId: "x", claimOnly: false };
    for (const [name, cookie] of callers) {
      const statuses = [
        (await spinApi(req("/api/arena/spin", { method: "POST", body: bodies, cookie }))).status,
        (await spinApi(req("/api/arena/spin", { method: "POST", body: { ...bodies, claimOnly: true }, cookie }))).status,
        (await spinStartApi(req("/api/arena/spin/start", { method: "POST", body: { userCode: "AL1", displayId: "x" }, cookie }))).status,
        (await spinReleaseApi(req("/api/arena/spin/start", { method: "DELETE", body: { userCode: "AL1", displayId: "x" }, cookie }))).status,
        (await spinCompleteApi(req("/api/arena/spin/complete", { method: "POST", body: { spinId: inProgress.spinId, displayId: "x" }, cookie }))).status,
      ];
      expect(statuses.every((s) => s === 401 || s === 403), `${name}: ${statuses}`).toBe(true);
    }
    // Client-supplied "I am the controller" hints change nothing.
    const spoof = await spinApi(req("/api/arena/spin", { method: "POST", body: { ...bodies, deviceId: "x", controller: true }, headers: { "x-forwarded-for": "127.0.0.1", "x-device-id": "x" }, cookie: viewer.cookie }));
    expect(spoof.status).toBe(403);
    expect(await balance("AL1")).toBe(1); // only the one consumed by the setup spin
    expect((await pool().query(`SELECT status FROM spin_results`)).rows).toEqual([{ status: "in-progress" }]);
    // refused attempts are audited (throttled), with no secrets
    expect((await pool().query(`SELECT 1 FROM audit_logs WHERE action = 'spin_device.denied'`)).rowCount).toBeGreaterThan(0);
  });

  it("view-only screens receive no actionable pending spins (but still see in-progress status); the controller does", async () => {
    await addPrize();
    await allocateManualSpins(pool(), { userCode: "AL1", quantity: 1, reason: "setup", idempotencyKey: key("al"), adminId: admin.id });
    await allocateManualSpins(pool(), { userCode: "BO2", quantity: 1, reason: "setup", idempotencyKey: key("bo"), adminId: admin.id });
    await executeSpin(pool(), { userCode: "BO2", idempotencyKey: key("ip"), actor: "t", claimOnly: true });
    await allocateManualSpins(pool(), { userCode: "BO2", quantity: 1, reason: "setup2", idempotencyKey: key("bo2"), adminId: admin.id });
    const viewer = await createScreen();
    const ctl = await createScreen({ authorized: true });
    const v = await (await pendingApi(req("/api/arena/spin/pending", { cookie: viewer.cookie }))).json();
    expect(v).toMatchObject({ ok: true, authorized: false, pending: [] });
    expect(v.inProgress).toHaveLength(1);
    const anon = await (await pendingApi(req("/api/arena/spin/pending"))).json();
    expect(anon).toMatchObject({ authorized: false, pending: [] });
    const c = await (await pendingApi(req("/api/arena/spin/pending", { cookie: ctl.cookie }))).json();
    expect(c.authorized).toBe(true);
    expect(c.pending.map((p: { user_code: string }) => p.user_code).sort()).toEqual(["AL1", "BO2"]);
  });

  it("authorized controller can start, spin and complete; the prize is awarded exactly once even with retries, parallel requests and two tabs", async () => {
    await addPrize();
    await allocateManualSpins(pool(), { userCode: "AL1", quantity: 1, reason: "setup", idempotencyKey: key("al"), adminId: admin.id });
    const tv = await openStream();
    await makeController(tv);
    const c = tv.cookie;
    // Two tabs of the same device race to start the same spin: exactly one wins.
    const [s1, s2] = await Promise.all([
      spinStartApi(req("/api/arena/spin/start", { method: "POST", cookie: c, body: { userCode: "AL1", displayId: "tab-1" } })),
      spinStartApi(req("/api/arena/spin/start", { method: "POST", cookie: c, body: { userCode: "AL1", displayId: "tab-2" } })),
    ]);
    expect([s1.status, s2.status].sort()).toEqual([200, 409]);
    const winnerTab = s1.status === 200 ? "tab-1" : "tab-2";
    const loserTab = winnerTab === "tab-1" ? "tab-2" : "tab-1";
    // The losing tab can neither spin nor take over the claim; retries from the winner are replay-safe.
    expect((await spinApi(req("/api/arena/spin", { method: "POST", cookie: c, body: { userCode: "AL1", idempotencyKey: key("L"), claimOnly: true, displayId: loserTab } }))).status).toBe(409);
    const k = key("W");
    const spins = await Promise.all(Array.from({ length: 6 }, () => spinApi(req("/api/arena/spin", { method: "POST", cookie: c, body: { userCode: "AL1", idempotencyKey: k, claimOnly: true, displayId: winnerTab } }))));
    expect(spins.every((r) => r.status === 200)).toBe(true);
    const ids = new Set((await Promise.all(spins.map((r) => r.json()))).map((j) => j.spinId));
    expect(ids.size).toBe(1);
    const spinId = [...ids][0];
    const done = await Promise.all(Array.from({ length: 4 }, () => spinCompleteApi(req("/api/arena/spin/complete", { method: "POST", cookie: c, body: { spinId, displayId: winnerTab } }))));
    expect(done.every((r) => r.status === 200)).toBe(true);
    const js = await Promise.all(done.map((r) => r.json()));
    expect(js.filter((j) => j.replayed === false)).toHaveLength(1); // finalized once
    expect(await balance("AL1")).toBe(0);
    expect((await pool().query(`SELECT COUNT(*)::int n FROM spin_results`)).rows[0].n).toBe(1);
    expect((await pool().query(`SELECT COUNT(*)::int n FROM spin_credit_transactions WHERE kind = 'consume'`)).rows[0].n).toBe(1);
    const audit = (await pool().query(`SELECT action, actor FROM audit_logs WHERE action LIKE 'spins.%' ORDER BY id`)).rows;
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["spins.claim_start", "spins.claim", "spins.complete"]));
  });

  it("simultaneous spin requests never overspend: 2 credits, 12 parallel starts+spins => exactly 2 spins", async () => {
    await addPrize();
    await allocateManualSpins(pool(), { userCode: "AL1", quantity: 2, reason: "setup", idempotencyKey: key("al"), adminId: admin.id });
    const ctl = await createScreen({ authorized: true });
    const r = await Promise.all(Array.from({ length: 12 }, (_, i) => spinApi(req("/api/arena/spin", { method: "POST", cookie: ctl.cookie, body: { userCode: "AL1", idempotencyKey: key(`p${i}`), displayId: `t${i}` } }))));
    expect(r.filter((x) => x.status === 200)).toHaveLength(2);
    expect(await balance("AL1")).toBe(0);
    expect((await pool().query(`SELECT COUNT(*)::int n FROM spin_results`)).rows[0].n).toBe(2);
  });

  // ---- revocation & replacement ---------------------------------------------------------------
  it("revocation is immediate: the very next spin, start, release and complete are refused; the stream is cut; the browser re-registers view-only", async () => {
    await addPrize();
    await allocateManualSpins(pool(), { userCode: "AL1", quantity: 2, reason: "setup", idempotencyKey: key("al"), adminId: admin.id });
    const tv = await openStream();
    await makeController(tv);
    const id = (await deviceIdOf(tv))!;
    expect((await spinStartApi(req("/api/arena/spin/start", { method: "POST", cookie: tv.cookie, body: { userCode: "AL1", displayId: "t" } }))).status).toBe(200);
    const inProg = await (await spinApi(req("/api/arena/spin", { method: "POST", cookie: tv.cookie, body: { userCode: "AL1", idempotencyKey: key("a"), claimOnly: true, displayId: "t" } }))).json();
    expect(inProg.ok).toBe(true);

    const rev = await revokeApi(adminReq(`/api/admin/spin-devices/${id}`, "DELETE"), { params: Promise.resolve({ id }) });
    expect(rev.status).toBe(200);
    // Immediately, on the next request:
    for (const r of [
      await spinApi(req("/api/arena/spin", { method: "POST", cookie: tv.cookie, body: { userCode: "AL1", idempotencyKey: key("n"), displayId: "t" } })),
      await spinStartApi(req("/api/arena/spin/start", { method: "POST", cookie: tv.cookie, body: { userCode: "AL1", displayId: "t" } })),
      await spinReleaseApi(req("/api/arena/spin/start", { method: "DELETE", cookie: tv.cookie, body: { userCode: "AL1", displayId: "t" } })),
      await spinCompleteApi(req("/api/arena/spin/complete", { method: "POST", cookie: tv.cookie, body: { spinId: inProg.spinId } })),
    ]) expect(r.status).toBe(401);
    expect((await pool().query(`SELECT status FROM spin_results WHERE id = $1`, [inProg.spinId])).rows[0].status).toBe("in-progress"); // not completed by the revoked screen
    expect(await balance("AL1")).toBe(1); // nothing extra spent
    // credential is dead, row revoked, tokens wiped
    expect((await pool().query(`SELECT revoked_at IS NOT NULL AS r, token_hash, spin_authorized FROM arena_devices WHERE id = $1`, [id])).rows[0]).toEqual({ r: true, token_hash: null, spin_authorized: false });
    // the device received the news, and the browser coming back registers as a different, view-only screen
    await tv.waitFor(() => tv.events("arena.screen.authorization").some((e) => (e as { authorized: boolean }).authorized === false));
    const back = await openStream(tv.cookie);
    expect(back.setCookie).toMatch(new RegExp(`${deviceCookieName()}=`));
    expect(back.buf).toContain('"authorized":false');
    expect(await deviceIdOf(back)).not.toBe(id);
    // the in-flight spin is still recoverable server-side (prize already chosen, never lost or duplicated)
    expect((await pool().query(`SELECT COUNT(*)::int n FROM spin_results`)).rows[0].n).toBe(1);
    expect((await pool().query(`SELECT 1 FROM audit_logs WHERE action = 'spin_device.revoked'`)).rowCount).toBe(1);
    // revoking twice is a clean 404
    expect((await revokeApi(adminReq(`/api/admin/spin-devices/${id}`, "DELETE"), { params: Promise.resolve({ id }) })).status).toBe(404);
  });

  it("revocation racing in-flight spins: no spin succeeds after it, total never exceeds credits, no duplicates", async () => {
    await addPrize();
    await allocateManualSpins(pool(), { userCode: "AL1", quantity: 5, reason: "setup", idempotencyKey: key("al"), adminId: admin.id });
    const tv = await openStream();
    await makeController(tv);
    const id = (await deviceIdOf(tv))!;
    const spinsP = Array.from({ length: 10 }, (_, i) => spinApi(req("/api/arena/spin", { method: "POST", cookie: tv.cookie, body: { userCode: "AL1", idempotencyKey: key(`r${i}`), displayId: `t${i}` } })));
    const revP = revokeApi(adminReq(`/api/admin/spin-devices/${id}`, "DELETE"), { params: Promise.resolve({ id }) });
    const [res] = await Promise.all([Promise.all(spinsP), revP]);
    const ok = res.filter((r) => r.status === 200).length;
    expect(ok).toBeLessThanOrEqual(5);
    expect(res.every((r) => [200, 401, 403, 409].includes(r.status))).toBe(true);
    expect((await pool().query(`SELECT COUNT(*)::int n FROM spin_results`)).rows[0].n).toBe(ok);
    expect(await balance("AL1")).toBe(5 - ok);
    expect((await spinApi(req("/api/arena/spin", { method: "POST", cookie: tv.cookie, body: { userCode: "AL1", idempotencyKey: key("after"), displayId: "z" } }))).status).toBe(401);
  });

  it("controller replacement: the new screen becomes the only controller, the old one is view-only at once, the pending queue and unspun claims are preserved", async () => {
    await addPrize();
    await allocateManualSpins(pool(), { userCode: "AL1", quantity: 1, reason: "setup", idempotencyKey: key("al"), adminId: admin.id });
    await allocateManualSpins(pool(), { userCode: "BO2", quantity: 2, reason: "setup", idempotencyKey: key("bo"), adminId: admin.id });
    const oldTv = await openStream();
    const newTv = await openStream();
    await makeController(oldTv);
    // The old controller has an unspun claim when it is replaced.
    expect((await spinStartApi(req("/api/arena/spin/start", { method: "POST", cookie: oldTv.cookie, body: { userCode: "AL1", displayId: "t" } }))).status).toBe(200);

    const [code] = await codesFor([newTv]);
    const res = await authorize(code);
    expect(res.status).toBe(200);
    expect((await res.json()).replaced).toBeTruthy();
    expect((await pool().query(`SELECT COUNT(*)::int n FROM arena_devices WHERE spin_authorized AND revoked_at IS NULL`)).rows[0].n).toBe(1);

    // Old: refused. New: allowed, and can take the claim the old one abandoned (no 90s wait).
    expect((await spinApi(req("/api/arena/spin", { method: "POST", cookie: oldTv.cookie, body: { userCode: "BO2", idempotencyKey: key("o"), displayId: "t" } }))).status).toBe(403);
    expect((await spinStartApi(req("/api/arena/spin/start", { method: "POST", cookie: newTv.cookie, body: { userCode: "AL1", displayId: "t" } }))).status).toBe(200);
    // Queue intact (nothing consumed, nothing lost) and visible to the new controller only.
    expect(await balance("AL1")).toBe(1);
    expect(await balance("BO2")).toBe(2);
    const pendNew = await (await pendingApi(req("/api/arena/spin/pending", { cookie: newTv.cookie }))).json();
    expect(pendNew.pending.map((p: { user_code: string }) => p.user_code)).toEqual(expect.arrayContaining(["BO2"]));
    expect((await (await pendingApi(req("/api/arena/spin/pending", { cookie: oldTv.cookie }))).json()).pending).toEqual([]);
    // Old controller was told it is view-only.
    await oldTv.waitFor(() => oldTv.events("arena.screen.authorization").some((e) => (e as { authorized: boolean }).authorized === false));
    const audit = (await pool().query(`SELECT action FROM audit_logs ORDER BY id`)).rows.map((r) => r.action);
    expect(audit).toEqual(expect.arrayContaining(["spin_device.controller_replaced", "spin_device.authorized"]));
  });

  it("two admins authorizing two screens at the same instant still leave exactly ONE controller", async () => {
    const a = await openStream();
    const b = await openStream();
    const [ca, cb] = await codesFor([a, b]);
    const sess2 = sessionFrom(await login(req("/api/admin/auth/login", { method: "POST", body: { email: "owner@example.com", password: "Correct-Horse-Battery-9" } })));
    const [r1, r2] = await Promise.all([
      authorize(ca),
      authorizeApi(req("/api/admin/spin-devices/authorize", { method: "POST", body: { code: cb }, cookie: sess2.cookie, csrf: sess2.csrf })),
    ]);
    expect([200, 409].includes(r1.status) && [200, 409].includes(r2.status)).toBe(true);
    expect((await pool().query(`SELECT COUNT(*)::int n FROM arena_devices WHERE spin_authorized AND revoked_at IS NULL`)).rows[0].n).toBe(1);
  });

  it("a controller that disconnects does NOT hand the role to anyone else", async () => {
    const a = await openStream();
    const b = await openStream();
    await makeController(a);
    a.close();
    await new Promise((r) => setTimeout(r, 30));
    expect((await pool().query(`SELECT COUNT(*)::int n FROM arena_devices WHERE spin_authorized`)).rows[0].n).toBe(1);
    expect((await spinStartApi(req("/api/arena/spin/start", { method: "POST", cookie: b.cookie, body: { userCode: "AL1", displayId: "t" } }))).status).toBe(403);
    expect((await pool().query(`SELECT id FROM arena_devices WHERE spin_authorized`)).rows[0].id).toBe(await deviceIdOf(a));
  });

  // ---- persistence ----------------------------------------------------------------------------
  it("server restart preserves authorizations and revocations (state lives in PostgreSQL)", async () => {
    await addPrize();
    await allocateManualSpins(pool(), { userCode: "AL1", quantity: 3, reason: "setup", idempotencyKey: key("al"), adminId: admin.id });
    const good = await openStream();
    await makeController(good);
    const bad = await openStream();
    const [c] = await codesFor([bad]);
    expect((await authorize(c)).status).toBe(200); // bad replaces good...
    const goodId = (await deviceIdOf(good))!;
    const badId = (await deviceIdOf(bad))!;
    const rev = await revokeApi(adminReq(`/api/admin/spin-devices/${badId}`, "DELETE"), { params: Promise.resolve({ id: badId }) }); // ...then is revoked
    expect(rev.status).toBe(200);
    await restartPool();
    // simulate restart: in-memory registry state is empty, DB state remains.
    expect((await spinApi(req("/api/arena/spin", { method: "POST", cookie: good.cookie, body: { userCode: "AL1", idempotencyKey: key("g"), displayId: "t" } }))).status).toBe(403); // replaced earlier, still view-only
    expect((await spinApi(req("/api/arena/spin", { method: "POST", cookie: bad.cookie, body: { userCode: "AL1", idempotencyKey: key("b"), displayId: "t" } }))).status).toBe(401); // revoked stays revoked
    // Re-authorize the first device; it survives another restart.
    const g2 = await openStream(good.cookie);
    await makeController(g2);
    await restartPool();
    expect((await spinApi(req("/api/arena/spin", { method: "POST", cookie: good.cookie, body: { userCode: "AL1", idempotencyKey: key("g2"), displayId: "t" } }))).status).toBe(200);
    expect(goodId).toBeTruthy();
  });

  // ---- admin management -----------------------------------------------------------------------
  it("admin list shows Online/Offline, permission and last seen, never secrets; rename works; audit history is returned", async () => {
    const tv = await openStream();
    await makeController(tv);
    const off = await createScreen({ label: "Secondary TV" });
    await pool().query(`UPDATE arena_devices SET last_seen_at = NOW() - INTERVAL '10 minutes' WHERE token_hash = encode(sha256($1::bytea), 'hex')`, [off.token]);
    const id = (await deviceIdOf(tv))!;
    expect((await renameApi(adminReq(`/api/admin/spin-devices/${id}`, "PATCH", { label: "Office Main TV" }), { params: Promise.resolve({ id }) })).status).toBe(200);
    expect((await renameApi(adminReq(`/api/admin/spin-devices/${id}`, "PATCH", { label: "x" }), { params: Promise.resolve({ id }) })).status).toBe(400);

    const raw = await (await listApi(req("/api/admin/spin-devices", { cookie: sess.cookie }))).text();
    const j = JSON.parse(raw);
    const main = j.devices.find((d: { id: string }) => d.id === id);
    expect(main).toMatchObject({ label: "Office Main TV", spinAuthorized: true, online: true });
    expect(j.devices.find((d: { label: string }) => d.label === "Secondary TV")).toMatchObject({ spinAuthorized: false, online: false });
    expect(raw).not.toContain(tv.cookie.split("=")[1]); // no credential
    expect(raw).not.toMatch(/token|hash|secret/i);
    expect(j.audit.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(["spin_device.authorized", "spin_device.renamed", "spin_device.codes_generated"]));
    expect((await listApi(req("/api/admin/spin-devices"))).status).toBe(401);
  });

  // ---- missed-event recovery ----------------------------------------------------------------------
  const statusOf = async (cookie?: string) => (await (await screenStatusApi(req("/api/arena/screen/status", { cookie }))).json()) as { ok: boolean; authorized: boolean; label: string | null };

  it("status endpoint: anonymous/view-only = false, controller = true, revoked = false; reveals only the caller's own state; works with NO stream (a missed event changes nothing)", async () => {
    expect((await statusOf()).authorized).toBe(false);
    const tv = await openStream();
    const other = await openStream();
    expect((await statusOf(tv.cookie)).authorized).toBe(false);
    await makeController(tv);
    // A "missed" event: the tab simply never reads its stream again. The server still tells the truth.
    tv.close();
    const on = await statusOf(tv.cookie);
    expect(on.authorized).toBe(true);
    expect(Object.keys(on).sort()).toEqual(["authorized", "label", "ok"]);
    expect((await statusOf(other.cookie)).authorized).toBe(false); // another screen does not inherit it
    const id = (await deviceIdOf(tv))!;
    await revokeApi(adminReq(`/api/admin/spin-devices/${id}`, "DELETE"), { params: Promise.resolve({ id }) });
    expect((await statusOf(tv.cookie)).authorized).toBe(false); // a missed REVOCATION is equally visible
    // The recovery read never grants anything: a view-only screen is still refused by the spin API.
    const r = await spinApi(req("/api/arena/spin", { method: "POST", cookie: other.cookie, body: { userCode: "AL1", idempotencyKey: key("s") } }));
    expect(r.status).toBe(403);
  });

  it("self-healing stream: a lost authorization AND a lost revocation event are re-sent by the stream's own heartbeat (no browser poll needed)", async () => {
    const tv = await openStream();
    const id = (await deviceIdOf(tv))!;
    // Authorization changes behind the stream's back (as if the targeted event never arrived / came from another process).
    await pool().query(`UPDATE arena_devices SET spin_authorized = TRUE, spin_authorized_at = NOW() WHERE id = $1`, [id]);
    await tv.waitFor(() => tv.events("arena.screen.authorization").some((e) => (e as { authorized: boolean }).authorized === true), 20_000);
    await pool().query(`UPDATE arena_devices SET spin_authorized = FALSE WHERE id = $1`, [id]);
    await tv.waitFor(() => tv.events("arena.screen.authorization").some((e) => (e as { authorized: boolean }).authorized === false), 20_000);
  }, 60_000);

  it("SSE reconnect and browser refresh carry the truth in `ready`; a stale tab opened before authorization learns it on reconnect", async () => {
    const tv = await openStream();
    expect(tv.buf).toContain('"authorized":false');
    await makeController(tv);
    tv.close();
    const reconnected = await openStream(tv.cookie); // same credential, new stream
    expect(reconnected.buf).toContain('"authorized":true');
    const twoTabs = await openStream(tv.cookie);
    expect(twoTabs.buf).toContain('"authorized":true');
    expect(await deviceIdOf(twoTabs)).toBe(await deviceIdOf(reconnected));
  });

  it("direct (per-screen) relay for multiple processes: delivers only allow-listed messages to the matching device and never to the public broadcaster", async () => {
    process.env.SALES_ARENA_EVENT_BUS = "postgres";
    try {
      await startPgEventBus();
      const a = await openStream();
      const b = await openStream();
      const idA = (await deviceIdOf(a))!;
      const notify = (msg: object) => pool().query(`SELECT pg_notify('sales_arena_screen_direct', $1)`, [JSON.stringify({ o: "another-process", ...msg })]);
      await notify({ d: idA, e: "arena.spin.pairing_code", p: { code: "123-456", expiresAt: new Date().toISOString(), popupMs: 5000 } });
      await a.waitFor(() => a.events("arena.spin.pairing_code").length === 1);
      await b.drain(300);
      expect(b.events("arena.spin.pairing_code")).toHaveLength(0); // addressed to A only
      expect(b.buf).not.toContain("123-456");
      await notify({ d: idA, e: "spin.completed", p: { evil: true } }); // not allow-listed: ignored
      await notify({ d: idA, e: "arena.screen.authorization", p: { authorized: true, label: "x" } });
      await a.waitFor(() => a.events("arena.screen.authorization").some((e) => (e as { authorized: boolean }).authorized === true));
      expect(a.buf).not.toContain("evil");
      // Outgoing: Generate Codes / authorize on THIS process also notifies the other processes, on the private channel only.
      const c = await pool().connect();
      const seen: { direct: string[]; pub: string[] } = { direct: [], pub: [] };
      c.on("notification", (n) => (n.channel === "sales_arena_screen_direct" ? seen.direct : seen.pub).push(n.payload ?? ""));
      await c.query("LISTEN sales_arena_screen_direct");
      await c.query("LISTEN sales_arena_events");
      screenRegistry.sendToDeviceEverywhere(idA, "arena.spin.pairing_code", { code: "654-321" });
      await new Promise((r) => setTimeout(r, 400));
      c.release();
      expect(seen.direct.join("")).toContain("654-321");
      expect(seen.pub.join("")).not.toContain("654-321"); // never on the channel every browser stream is fed from
    } finally {
      delete process.env.SALES_ARENA_EVENT_BUS;
    }
  });

  it("the new screen registry is capped per IP so a flood of anonymous visitors cannot fill the database", async () => {
    let withoutCookie = 0;
    for (let i = 0; i < 60 && !withoutCookie; i++) {
      const t = await openStream();
      if (!t.setCookie) withoutCookie++;
      t.close();
    }
    expect(withoutCookie).toBe(1); // eventually served as a plain spectator with no new identity, stream still works
    expect((await pool().query(`SELECT COUNT(*)::int n FROM arena_devices`)).rows[0].n).toBeLessThanOrEqual(45);
  });
});
