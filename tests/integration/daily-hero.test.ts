import { beforeEach, afterAll, describe, it, expect } from "vitest";
import { pool, resetDatabase, createAgent, setSetting, restartPool, createAdmin, req, sessionFrom } from "./helpers";
import { GET, PUT } from "@/app/api/admin/celebrations/daily-hero/route";
import { POST as login } from "@/app/api/admin/auth/login/route";
import { POST as ack } from "@/app/api/arena/daily-hero/ack/route";
import { sha256 } from "@/backend/auth/session";
import { deviceCookieName } from "@/backend/auth/arena-device";
import { closeDbPool } from "@/database/client";
import { activeHero, calculateHero, runDailyHero, readHeroConfig, artworkBounds } from "@/backend/recognition/daily-hero";
import { DEFAULT_HERO, HERO_KEY } from "@/shared/recognition/daily-hero";
import sharp from "sharp";
const now = new Date("2026-12-09T00:50:00Z");
const config = { ...DEFAULT_HERO, enabled: true, scheduleConfirmed: true, enabledAt: "2026-12-08T00:00:00Z" };
const closers = async () => [{ userCode: "MAN", name: "Mansoor Arshad", submitted: 3 }, { userCode: "ADE", name: "Adeel Afzal", submitted: 1 }, { userCode: "ROG", name: "Roger Robinson", submitted: 1 }];
const source = async (from:string,to:string) => {
  // The source request includes earlier submission cohorts as well as the validation day.
  const sales = from <= "2026-12-08" && to >= "2026-12-08" ? [["1","MAN","Corebridge Financial"],["2","MAN","Corebridge Financial"],["3","MAN","Aetna"],["4","ADE","Aetna"],["5","ROG","Aetna"]].map(([caseId,userCode,carrier])=>({caseId,closer:{userCode},carrier,validatedAt:"2026-12-08T16:00:00Z"})) : [];
  return {summary:{range:{from,to},validated:sales.length},sales,closers:(await closers()).map(c=>({...c,validated:sales.filter(s=>s.closer.userCode===c.userCode).length}))};
};
const emptySource=async(from:string,to:string)=>({summary:{range:{from,to},validated:0},sales:[],closers:[]});
async function fixture() {
  for (const c of await closers()) await createAgent(c.userCode, c.name);
  for (const [id, code, carrier] of [["1", "MAN", "Corebridge Financial"], ["2", "MAN", "Corebridge Financial"], ["3", "MAN", "Aetna"], ["4", "ADE", "Aetna"], ["5", "ROG", "Aetna"]]) {
    await pool().query("INSERT INTO validated_sales(id,case_id,user_code,carrier,validated_at,status) VALUES($1,$1,$2,$3,'2026-12-08T16:00:00Z','validated') ON CONFLICT(case_id) DO NOTHING", [id, code, carrier]);
  }
  await setSetting(HERO_KEY, config);
}
beforeEach(async () => { await resetDatabase(); });
afterAll(closeDbPool);
describe("Daily Hero isolated persistence", () => {
  it("defaults off without a run or award", async () => {
    expect((await readHeroConfig(pool())).enabled).toBe(false);
    expect(await runDailyHero(pool(), now, { source })).toBe("disabled-or-before-activation");
    expect((await pool().query("SELECT * FROM daily_hero_runs")).rowCount).toBe(0);
  });
  it("unique actual counts, exact credits, stable identities, completed interval; duplicate imports cannot inflate", async () => {
    await fixture(); await fixture();
    const s = await calculateHero(pool(), now, config, { source });
    expect(s.date).toBe("2026-12-08"); expect(s.start).toBe("2026-12-08T13:00:00.000Z"); expect(s.end).toBe("2026-12-09T00:50:00.000Z");
    expect(s.winner).toMatchObject({ userCode: "MAN", validated: 3, credited: 2, submitted: null, emojiUrl: null });
    expect(s.candidates.reduce((n, c) => n + c.validated, 0)).toBe(5);
    expect(s.candidates.reduce((n, c) => n + c.credited, 0)).toBe(4);
    expect((await pool().query("SELECT * FROM bonus_awards")).rowCount).toBe(0);
  });
  it("two scheduler workers finalize one immutable snapshot; restart/retry is suppressed", async () => {
    await fixture();
    const results = await Promise.all([runDailyHero(pool(), now, { source }), runDailyHero(pool(), now, { source })]);
    expect(results.filter(r => r === "published")).toHaveLength(1);
    await restartPool();
    expect(await runDailyHero(pool(), new Date(now.getTime() + 60000), { source })).toBe("duplicate-suppressed");
    const rows = (await pool().query("SELECT * FROM daily_hero_runs")).rows;
    expect(rows).toHaveLength(1); expect(rows[0].snapshot.winner.name).toBe("Mansoor Arshad"); expect(rows[0].attempts).toBe(1);
    expect((await activeHero(pool(), now))?.id).toBe(rows[0].id);
    expect(await activeHero(pool(), new Date(now.getTime() + 600000))).toBeNull();
  });
  it("failed calculation retries after restart; no partial winner; bounded stale recovery", async () => {
    await fixture();
    await expect(runDailyHero(pool(), now, { source: async () => { throw new Error("upstream offline"); } })).rejects.toThrow();
    expect((await pool().query("SELECT status,snapshot FROM daily_hero_runs")).rows[0]).toEqual({ status: "failed", snapshot: null });
    await restartPool();
    expect(await runDailyHero(pool(), new Date(now.getTime() + 120000), { source })).toBe("published");
    const tomorrow = new Date("2026-12-10T04:00:00Z");
    expect(await runDailyHero(pool(), tomorrow, { source: async () => { throw new Error("must not fetch stale"); } })).toBe("skipped");
    expect(await activeHero(pool(), tomorrow)).toBeNull();
  });
  it("no winner is recorded as skipped; activation cannot retroactively announce", async () => {
    await setSetting(HERO_KEY, { ...config, enabledAt: "2026-12-09T00:51Z" });
    expect(await runDailyHero(pool(), new Date("2026-12-09T00:52Z"), { source })).toBe("disabled-or-before-activation");
    await setSetting(HERO_KEY, config);
    expect(await runDailyHero(pool(), now, { source: emptySource })).toBe("skipped");
    expect((await pool().query("SELECT reason FROM daily_hero_runs")).rows[0].reason).toBe("No Eligible Winner");
  });
  it("ambiguous upstream totals fail instead of summing duplicate aggregates", async () => {
    await fixture();
    await expect(calculateHero(pool(), now, config, { source: async (from,to) => {const s=await source(from,to);return {...s,closers:[...s.closers,{userCode:"MAN",name:"Alias",validated:20}]};} })).rejects.toThrow("Conflicting source identity");
  });
  it("withholds winner when discovery is behind SafeQuote instead of celebrating incomplete data", async () => {
    await fixture();
    await expect(calculateHero(pool(), now, config, { source: async(from,to)=>{const s=await source(from,to);return {...s,summary:{...s.summary,validated:9}};} })).rejects.toThrow("incomplete or inconsistent");
    await expect(calculateHero(pool(), now, config, { source: async(from,to)=>{const s=await source(from,to);return {...s,closers:[...s.closers,{userCode:"MISSING",name:"Missing",validated:1}]};} })).rejects.toThrow("disagree");
  });
  it("Admin diagnostics and settings require session/CSRF; read-only calculation never finalizes or broadcasts", async () => {
    expect((await GET(req("/api/admin/celebrations/daily-hero"))).status).toBe(401);
    const admin = await createAdmin();
    const session = sessionFrom(await login(req("/api/admin/auth/login", { method: "POST", body: { email: admin.email, password: admin.password } })));
    const path = "/api/admin/celebrations/daily-hero";
    expect((await PUT(req(path, { method: "PUT", cookie: session.cookie, body: config }))).status).toBe(403);
    expect((await PUT(req(path, { method: "PUT", cookie: session.cookie, csrf: session.csrf, body: { ...config, duration: 99 } }))).status).toBe(400);
    const saved = await PUT(req(path, { method: "PUT", cookie: session.cookie, csrf: session.csrf, body: config }));
    expect(saved.status).toBe(200);
    expect((await readHeroConfig(pool())).enabledAt).not.toBe(config.enabledAt); // Server owns activation timestamp.
    const diagnostic = await GET(req(path, { cookie: session.cookie }));
    expect(diagnostic.status).toBe(200); expect(diagnostic.headers.get("cache-control")).toBe("no-store");
    const body = await diagnostic.json(); expect(body.status).toBe("Warning"); expect(body.currentSession ? body.calculationError : body.calculation === null).toBeTruthy();
    expect((await pool().query("SELECT * FROM daily_hero_runs")).rowCount).toBe(0);
  });
  it("acknowledgments require same-origin paired devices, are idempotent and cannot claim old/unknown events", async () => {
    const token = "isolated-hero-device-token-0123456789";
    await pool().query("INSERT INTO arena_devices(label,token_hash,paired_at) VALUES('Hero TV',$1,NOW())", [sha256(token)]);
    const path = "/api/arena/daily-hero/ack", cookie = `${deviceCookieName()}=${token}`;
    const body = { id: "daily-hero:ack-fixture", phase: "started" };
    await pool().query("INSERT INTO daily_hero_runs(id,scheduled_at,status,config,attempted_at,expires_at) VALUES($1,NOW(),'published',$2,NOW(),NOW()+INTERVAL '10 minutes')", [body.id, JSON.stringify(config)]);
    expect((await ack(req(path, { method: "POST", cookie, body, origin: "http://foreign.test" }))).status).toBe(403);
    expect((await ack(req(path, { method: "POST", body }))).status).toBe(202);
    for (let i = 0; i < 2; i++) expect((await ack(req(path, { method: "POST", cookie, body }))).status).toBe(200);
    expect((await pool().query("SELECT * FROM daily_hero_acks")).rowCount).toBe(1);
    await pool().query("UPDATE daily_hero_runs SET expires_at=NOW()-INTERVAL '2 minutes'");
    await ack(req(path, { method: "POST", cookie, body: { ...body, phase: "completed" } }));
    await ack(req(path, { method: "POST", cookie, body: { id: "unknown", phase: "completed" } }));
    expect((await pool().query("SELECT * FROM daily_hero_acks")).rowCount).toBe(1);
  });
  it("uses PKT boundaries independent of DST and original image alpha", async () => {
    const spring = await calculateHero(pool(), new Date("2026-03-10T00:50Z"), config, { source });
    expect(Date.parse(spring.end) - Date.parse(spring.start)).toBe((11*60+50)*60000);
    const fall = await calculateHero(pool(), new Date("2026-11-03T00:50Z"), config, { source });
    expect(Date.parse(fall.end) - Date.parse(fall.start)).toBe((11*60+50)*60000);
    const image = await sharp({ create: { width: 40, height: 40, channels: 4, background: "#ff0000" } }).extend({ top: 20, bottom: 40, left: 30, right: 30, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    expect(await artworkBounds(image)).toEqual({ x: .3, y: .2, width: .4, height: .4, aspect: 1 });
  });
});
