import { beforeEach, afterAll, it, expect } from "vitest";
import { pool, resetDatabase, createAgent, setSetting } from "./helpers";
import { closeDbPool } from "@/database/client";
import { inspectHeroDate, type HeroClosers } from "@/backend/recognition/hero-calculation";
import { heroDiagnostics, calculateHero } from "@/backend/recognition/daily-hero";
import { DEFAULT_HERO, HERO_KEY } from "@/shared/recognition/daily-hero";
import { arenaBroadcaster } from "@/backend/events/broadcaster";
import { verifyDailyHero } from "@/scripts/verify-daily-hero.mjs";
// Synthetic isolated fixtures reproduce date totals, not the actual production winner.
const closers: HeroClosers = async date => date === "2026-12-06" ? [] : [
  { userCode: "FIX-A", name: "Fixture A", submitted: date === "2026-12-07" ? 15 : 6, validated: date === "2026-12-07" ? 12 : 4 },
  { userCode: "FIX-B", name: "Fixture B", submitted: date === "2026-12-07" ? 10 : 12, validated: date === "2026-12-07" ? 8 : 10 },
];
beforeEach(async () => {
  await resetDatabase(); await createAgent("FIX-A", "Fixture A"); await createAgent("FIX-B", "Fixture B");
  for (const date of ["2026-12-07", "2026-12-08"]) for (const c of await closers(date)) for (let i=0;i<c.validated!;i++) {
    await pool().query("INSERT INTO validated_sales(id,case_id,user_code,carrier,validated_at,status) VALUES($1,$1,$2,$3,$4,'validated') ON CONFLICT(case_id) DO NOTHING", [`fixture-${date}-${c.userCode}-${i}`, c.userCode, c.userCode === "FIX-A" && i < 4 ? "Corebridge Financial" : "Aetna", date+"T16:00:00Z"]);
  }
});
afterAll(closeDbPool);
it("separates previous, next and selected dates at the confirmed pre-ceremony time", async () => {
  const now=new Date("2026-12-09T04:34:00+05:00");
  const state=await heroDiagnostics(pool(),now,{closers});
  expect(state.previousAutomatic.date).toBe("2026-12-06"); expect(state.nextAutomatic.date).toBe("2026-12-07"); expect(state.previewDate).toBe("2026-12-07");
  expect(state.nextRun).toBe("2026-12-09T00:50:00.000Z"); expect(state.inspection.localValidated).toBe(20);
  expect(state.calculation.winner).toMatchObject({userCode:"FIX-A",validated:12,credited:10,submitted:15});
  const scheduled=await calculateHero(pool(),new Date(state.nextRun),DEFAULT_HERO,{closers});
  expect(scheduled.date).toBe("2026-12-07"); expect(scheduled.winner).toEqual(state.calculation.winner);
});
it("Dec 6 is empty, Dec 7 has 20 unique validations, Dec 8 has 14; manual preview changes nothing", async () => {
  const emitted: unknown[]=[]; const off=arenaBroadcaster.subscribe(e=>emitted.push(e));
  try {
    for(const [date,total,winner] of [["2026-12-06",0,null],["2026-12-07",20,"FIX-A"],["2026-12-08",14,"FIX-B"]] as const){
      const s=await heroDiagnostics(pool(),new Date("2026-12-10T12:00Z"),{previewDate:date,closers});
      expect(s.inspection.localValidated).toBe(total);expect(s.calculation.winner?.userCode??null).toBe(winner);
      expect(s.inspection.outcome).toBe(total?"winner":"empty");
    }
    expect(emitted).toEqual([]); expect((await pool().query("SELECT * FROM daily_hero_runs")).rowCount).toBe(0);
    expect((await pool().query("SELECT * FROM admin_settings WHERE key=$1",[HERO_KEY])).rowCount).toBe(0);
  } finally { off(); }
});
it("exposes 20 local cases when SafeQuote is unavailable, rather than claiming an empty day", async () => {
  const r=await inspectHeroDate(pool(),"2026-12-07",{closers:async()=>{throw new Error("SafeQuote HTTP 503");}});
  expect(r.localValidated).toBe(20);expect(r.upstreamSubmitted).toBeNull();expect(r.sourceFetchedAt).toBeNull();
  expect(r.outcome).toBe("blocked");expect(r.error).toContain("503");expect(r.snapshot.winner).toBeNull();
  expect(r.excluded.map(e=>e.userCode)).toContain("FIX-A");
});
it("reports missing registrations, unmatched upstream codes, campaign exclusions and mismatches separately", async () => {
  const r=await inspectHeroDate(pool(),"2026-12-07",{closers:async()=>[...await closers("2026-12-07"),{userCode:"UNKNOWN",name:"Unknown fixture",submitted:1,validated:1}]});
  expect(r.localValidated).toBe(20);expect(r.missingRegistrations).toEqual(["UNKNOWN"]);expect(r.unmatchedSafeQuoteCodes).toContain("UNKNOWN");expect(r.outcome).toBe("blocked");
  const mismatch=await inspectHeroDate(pool(),"2026-12-07",{closers:async()=>[{userCode:"FIX-A",name:"Fixture A",submitted:15,validated:11},...(await closers("2026-12-07")).slice(1)]});
  expect(mismatch.excluded.some(e=>e.reason.includes("local 12, upstream 11"))).toBe(true);
  await setSetting("arena.config",{values:{leaderboardCampaignId:"other"}});
  const filtered=await inspectHeroDate(pool(),"2026-12-07",{closers});
  expect(filtered.excluded.some(e=>e.reason==="Outside selected leaderboard campaign" && !e.blocking)).toBe(true);
});
it("identical upstream aggregates are deduplicated and open/future preview periods are rejected", async () => {
  const r=await inspectHeroDate(pool(),"2026-12-07",{closers:async()=>[...await closers("2026-12-07"),...await closers("2026-12-07")]});
  expect(r.upstreamSubmitted).toBe(25);expect(r.localValidated).toBe(20);
  await expect(heroDiagnostics(pool(),new Date("2026-12-09T04:34:00+05:00"),{previewDate:"2026-12-08",closers})).rejects.toThrow("completed reporting date");
});
it("verification script enforces read-only SQL, reuses weighted ranking, and refuses enabled production configuration", async () => {
  const before=(await pool().query("SELECT COUNT(*)::int AS count FROM validated_sales")).rows[0].count;
  const r=await verifyDailyHero(pool(),"2026-12-07",async date=>(await closers(date)).map(c=>({...c,validated:c.validated!})));
  expect(r.readOnly).toBe(true);expect(r.winner).toMatchObject({userCode:"FIX-A",validated:12,credited:10});expect(r.localValidated).toBe(20);
  expect((await pool().query("SELECT COUNT(*)::int AS count FROM validated_sales")).rows[0].count).toBe(before);
  expect((await pool().query("SELECT * FROM daily_hero_runs")).rowCount).toBe(0);
  await setSetting(HERO_KEY,{...DEFAULT_HERO,enabled:true});
  await expect(verifyDailyHero(pool(),"2026-12-07",async()=>[])).rejects.toThrow("Disable it in Admin");
});

it("uses the Daily Arena feed campaign even when registered campaign metadata is null or different", async () => {
  await setSetting("arena.config",{values:{leaderboardCampaignId:"cmp_fe"}});
  await pool().query("INSERT INTO campaigns(id,name,product) VALUES('legacy','Legacy fixture','Fixture')");
  await pool().query("UPDATE agents SET campaign_id='legacy' WHERE user_code='FIX-B'");
  for (const date of ["2026-12-07","2026-12-08"]) {
    const r=await inspectHeroDate(pool(),date,{closers});
    expect(r.outcome).toBe("winner");expect(r.snapshot.candidates).toHaveLength(2);
    expect(r.campaign).toMatchObject({selectedId:"cmp_fe",sourceId:"cmp_fe",eligible:true});
    expect(r.agentMappings).toContainEqual({userCode:"FIX-A",registeredCampaignId:null,sourceCampaignId:"cmp_fe",sourceMatched:true});
    const verified=await verifyDailyHero(pool(),date,async d=>(await closers(d)).map(c=>({...c,validated:c.validated!})));
    expect(verified.winner?.userCode).toBe(r.snapshot.winner?.userCode);
  }
  await setSetting("arena.config",{values:{leaderboardCampaignId:"other"}});
  const excluded=await inspectHeroDate(pool(),"2026-12-08",{closers});
  expect(excluded.outcome).toBe("excluded");expect(excluded.snapshot.winner).toBeNull();
  expect(excluded.campaign.eligible).toBe(false);
  expect((await pool().query("SELECT campaign_id FROM agents WHERE user_code='FIX-B'")).rows[0].campaign_id).toBe("legacy");
});
