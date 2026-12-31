import { beforeEach, afterAll, it, expect, vi } from "vitest";
import { pool, resetDatabase, createAgent, setSetting } from "./helpers";
import { closeDbPool } from "@/database/client";
import { inspectNightSession, type NightSourceData, type NightSource } from "@/backend/recognition/night-calculation";
import { heroDiagnostics, runDailyHero, saveHeroConfig, readHeroConfig, calculateHero, activeHero } from "@/backend/recognition/daily-hero";
import { DEFAULT_HERO, HERO_KEY } from "@/shared/recognition/daily-hero";
import { arenaBroadcaster } from "@/backend/events/broadcaster";
const now=new Date("2026-12-09T20:40:00+05:00");
let sales:NightSourceData["sales"]=[];
const source:NightSource=async(from,to)=>({summary:{range:{from,to},validated:sales.length},sales,closers:["FIX-A","FIX-B"].map(userCode=>({userCode,name:userCode,validated:sales.filter(s=>typeof s.closer!=="string"&&s.closer.userCode===userCode).length}))});
async function sale(id:string,code="FIX-A",carrier="Aetna",timestamp="2026-12-09T14:00:00Z",store=true){
  sales.push({caseId:id,closer:{userCode:code},carrier,validatedAt:timestamp});
  if(store)await pool().query("INSERT INTO validated_sales(id,case_id,user_code,carrier,validated_at,status) VALUES($1,$1,$2,$3,$4,'validated') ON CONFLICT(case_id) DO NOTHING",[id,code,carrier,timestamp]);
}
beforeEach(async()=>{await resetDatabase();sales=[];await createAgent("FIX-A");await createAgent("FIX-B");await setSetting("arena.config",{values:{leaderboardCampaignId:"cmp_fe"}});});
afterAll(closeDbPool);
it("verifies the Dec 31 session with 72.5 upstream credits, 78 raw validations and an absent lookback-only closer", async () => {
  await createAgent("FIX-C");
  const date = "2026-12-31";
  const live = new Date("2026-12-31T23:13:09+05:00");
  // 76 earlier validations including six for a closer absent from the current directory.
  for (let i = 0; i < 76; i++) {
    await sale("prior-" + i, i < 6 ? "OLD" : "FIX-A", i < 10 ? "Gerber Life" : "Aetna",
      i < 38 ? "2026-12-24T15:00:00Z" : "2026-12-30T15:00:00Z", false);
  }
  await sale("night-a", "FIX-A", "Corebridge Financial", "2026-12-31T13:00:00Z");
  await sale("night-b", "FIX-B", "Aetna", "2026-12-31T14:00:00Z");
  await sale("night-c", "FIX-C", "Aetna", "2026-12-31T15:00:00Z");
  const current: NightSource = async (from, to) => ({
    summary: { range: { from, to }, validated: 72.5, actualValidated: 78 },
    closers: [
      { userCode: "FIX-A", name: "A", validated: 68.5, actualValidated: 71 },
      { userCode: "FIX-B", name: "B", validated: 1, actualValidated: 1 },
      { userCode: "FIX-C", name: "C", validated: 1, actualValidated: 1 },
    ],
    sales,
  });
  const result = await inspectNightSession(pool(), date, DEFAULT_HERO, { source: current, now: live });
  expect(result).toMatchObject({ outcome: "winner", error: null, localValidated: 3, upstreamValidated: 3, unmatchedSafeQuoteCodes: [] });
  expect(result.snapshot.candidates.map(a => [a.userCode, a.credited])).toEqual([["FIX-B", 1], ["FIX-C", 1], ["FIX-A", 0.5]]);
  const cutoff = new Date("2027-01-01T00:50:00Z");
  expect((await calculateHero(pool(), cutoff, DEFAULT_HERO, { source: current })).winner?.userCode).toBe("FIX-B");
  // If the missing identity is inside this session, both preview and finalization must block.
  const missing: NightSource = async (from, to) => {
    const data = await current(from, to);
    return { ...data, closers: data.closers.filter(c => c.userCode !== "FIX-B") };
  };
  const blocked = await inspectNightSession(pool(), date, DEFAULT_HERO, { source: missing, now: live });
  expect(blocked).toMatchObject({ outcome: "blocked", unmatchedSafeQuoteCodes: ["FIX-B"], snapshot: { winner: null } });
  await expect(calculateHero(pool(), cutoff, DEFAULT_HERO, { source: missing })).rejects.toThrow("identity");
  expect((await pool().query("SELECT * FROM daily_hero_runs")).rowCount).toBe(0);
});

it("does not diagnose missing agents when the upstream summary itself failed verification", async () => {
  await sale("bad-summary");
  const bad: NightSource = async (from, to) => ({
    ...await source(from, to), summary: { range: { from, to }, validated: 1, actualValidated: null },
  });
  const r = await inspectNightSession(pool(), "2026-12-09", DEFAULT_HERO, { source: bad, now });
  expect(r).toMatchObject({ outcome: "blocked", error: "Invalid source validated total", unmatchedSafeQuoteCodes: [], excluded: [], snapshot: { winner: null } });
});

it("OFF permits read-only cutoff verification but prevents scheduled source calls, publication and history",async()=>{
  await setSetting(HERO_KEY,DEFAULT_HERO);
  await sale("off-preview");
  const deadline=new Date("2026-12-10T00:50:00Z");
  const snapshot=await calculateHero(pool(),deadline,DEFAULT_HERO,{source});
  expect(snapshot.end).toBe(deadline.toISOString());expect(snapshot.winner?.userCode).toBe("FIX-A");
  const fetch=vi.fn(source),publish=vi.spyOn(arenaBroadcaster,"deliverLocal");
  try{
    for(const offset of [-1,0,30_000,600_000])expect(await runDailyHero(pool(),new Date(+deadline+offset),{source:fetch})).toBe("disabled-or-before-activation");
    expect(fetch).not.toHaveBeenCalled();expect(publish).not.toHaveBeenCalled();
    expect(await activeHero(pool(),deadline)).toBeNull();
    expect((await pool().query("SELECT * FROM daily_hero_runs")).rowCount).toBe(0);
    expect((await readHeroConfig(pool())).enabled).toBe(false);
  }finally{publish.mockRestore();}
});
it("source verification exceeding the freshness budget blocks read-only finalization while OFF",async()=>{
  await sale("slow-source");let elapsed=0;
  const timer=vi.spyOn(performance,"now").mockImplementation(()=>elapsed);
  try{
    await expect(calculateHero(pool(),new Date("2026-12-10T00:50:00Z"),DEFAULT_HERO,{source:async(f,t)=>{const data=await source(f,t);elapsed=30_001;return data;}})).rejects.toThrow("freshness budget");
    expect((await pool().query("SELECT * FROM daily_hero_runs")).rowCount).toBe(0);
    expect((await readHeroConfig(pool())).enabled).toBe(false);
  }finally{timer.mockRestore();}
});
it("Wednesday 20:40 is current, empty then first sale then another agent overtakes with exact credits",async()=>{
  let s=await heroDiagnostics(pool(),now,{source});
  expect(s.currentSession?.startingDate).toBe("2026-12-09");expect(s.inspection?.outcome).toBe("empty");expect(s.calculation?.winner).toBeNull();
  await sale("a","FIX-A","Corebridge Financial");s=await heroDiagnostics(pool(),now,{source});
  expect(s.calculation?.winner).toMatchObject({userCode:"FIX-A",credited:.5,submitted:null});
  await sale("b","FIX-B");s=await heroDiagnostics(pool(),now,{source});expect(s.calculation?.winner?.userCode).toBe("FIX-B");
  expect(s.nextAutomatic.end).toBe("2026-12-10T00:50:00.000Z");expect(s.previousAutomatic.date).toBe("2026-12-08");
});
it("boundary excludes pre-start and exact cutoff, includes cross-midnight, ignores ingestion time for attribution",async()=>{
  await sale("before","FIX-A","Aetna","2026-12-09T12:59:59.999Z");
  await sale("start","FIX-A","Gerber","2026-12-09T13:00:00Z");
  await sale("midnight","FIX-A","Aetna","2026-12-09T20:00:00Z");
  await sale("cutoff","FIX-B","Aetna","2026-12-10T00:50:00Z");
  const r=await inspectNightSession(pool(),"2026-12-09",DEFAULT_HERO,{source,now:new Date("2026-12-10T01:00Z")});
  expect(r.localValidated).toBe(2);expect(r.snapshot.winner).toMatchObject({credited:1.5,validated:2});
});
it("historical preview and current gaps never reuse a previous winner or publish events",async()=>{
  await sale("a");const events:unknown[]=[];const off=arenaBroadcaster.subscribe(e=>events.push(e));
  try{
    const historical=await heroDiagnostics(pool(),new Date("2026-12-10T10:00Z"),{previewDate:"2026-12-09",source});expect(historical.calculation?.winner).toBeTruthy();
    const live=await heroDiagnostics(pool(),new Date("2026-12-10T10:00Z"),{source});expect(live.currentSession).toBeNull();expect(live.calculation).toBeNull();
    expect(events).toEqual([]);expect((await pool().query("SELECT * FROM daily_hero_runs")).rowCount).toBe(0);
    await expect(heroDiagnostics(pool(),now,{previewDate:"2026-12-13",source})).rejects.toThrow();
  }finally{off();}
});
it("approved tie policy uses code and never calendar submissions; registration metadata does not override FE source",async()=>{
  await sale("b","FIX-B");await sale("a","FIX-A");
  const r=await inspectNightSession(pool(),"2026-12-09",DEFAULT_HERO,{source,now});expect(r.snapshot.winner?.userCode).toBe("FIX-A");expect(r.upstreamSubmitted).toBeNull();
  await setSetting("arena.config",{values:{leaderboardCampaignId:"other"}});
  const excluded=await inspectNightSession(pool(),"2026-12-09",DEFAULT_HERO,{source,now});expect(excluded.outcome).toBe("excluded");expect(excluded.snapshot.winner).toBeNull();
});
it("blocks capped, inconsistent or unavailable source instead of inventing a winner",async()=>{
  await sale("a");
  for(const bad of [async()=>{throw new Error("source offline");},async(f:string,t:string)=>({...await source(f,t),summary:{range:{from:f,to:t},validated:9}}),async(f:string,t:string)=>({...await source(f,t),sales:Array(50).fill(sales[0])})]){
    const r=await inspectNightSession(pool(),"2026-12-09",DEFAULT_HERO,{source:bad,now});expect(r.outcome).toBe("blocked");expect(r.snapshot.winner).toBeNull();expect(r.localValidated).toBe(1);
  }
});
it("deduplicates source cases, blocks contradictory timestamps and missing identities",async()=>{
  await sale("a");sales.push(sales[0]);
  const duplicate=await inspectNightSession(pool(),"2026-12-09",DEFAULT_HERO,{source:async(f,t)=>({...await source(f,t),summary:{range:{from:f,to:t},validated:1},closers:[{userCode:"FIX-A",name:"A",validated:1}]}),now});expect(duplicate.localValidated).toBe(1);expect(duplicate.snapshot.winner?.validated).toBe(1);
  sales=[{...sales[0],validatedAt:"2026-12-09T14:01:00Z"}];const mismatch=await inspectNightSession(pool(),"2026-12-09",DEFAULT_HERO,{source,now});expect(mismatch.error).toContain("timestamp");
  sales=[{...sales[0],closer:"Name without verified code"}];expect((await inspectNightSession(pool(),"2026-12-09",DEFAULT_HERO,{source,now})).snapshot.winner).toBeNull();
});
it("unconfirmed custom schedule blocks activation; confirmed fixture can recover late delivery only inside existing window",async()=>{
  await expect(saveHeroConfig(pool(),{...DEFAULT_HERO,enabled:true,sessionStart:"19:00",scheduleConfirmed:false},"unused")).rejects.toThrow("Confirm");
  await sale("late","FIX-A","Aetna","2026-12-09T23:00:00Z",false);
  await setSetting(HERO_KEY,{...DEFAULT_HERO,enabled:true,scheduleConfirmed:true,enabledAt:"2026-12-09T00:00:00Z"});
  const deadline=new Date("2026-12-10T00:50Z");
  await expect(runDailyHero(pool(),deadline,{source})).rejects.toThrow("not synchronized");
  await pool().query("INSERT INTO validated_sales(id,case_id,user_code,carrier,validated_at,status) VALUES('late','late','FIX-A','Aetna','2026-12-09T23:00Z','validated')");
  expect(await runDailyHero(pool(),new Date("2026-12-10T00:51Z"),{source})).toBe("published");
  const original=(await pool().query("SELECT snapshot FROM daily_hero_runs")).rows[0].snapshot;
  await sale("later","FIX-B");expect(await runDailyHero(pool(),new Date("2026-12-10T00:52Z"),{source})).toBe("duplicate-suppressed");
  expect((await pool().query("SELECT snapshot FROM daily_hero_runs")).rows[0].snapshot).toEqual(original);
});

it("normalizes legacy proposed 18:00 without enabling Hero or rewriting stored settings",async()=>{
  const saved={...DEFAULT_HERO,enabled:false,scheduleConfirmed:false};
  await setSetting(HERO_KEY,saved);
  expect(await readHeroConfig(pool())).toMatchObject({sessionStart:"18:00",scheduleConfirmed:true,enabled:false});
  expect((await pool().query("SELECT value FROM admin_settings WHERE key=$1",[HERO_KEY])).rows[0].value).toEqual(saved);
});
it("resets the reporting window at the official 18:00 start and accepts the first new-session sale",async()=>{
  await sale("previous-session","FIX-A","Aetna","2026-12-08T14:00:00Z");
  // The source response covers December 9; retain yesterday only in local history.
  sales=[];
  const before=await heroDiagnostics(pool(),new Date("2026-12-09T17:59:59+05:00"),{source});
  expect(before.currentSession).toBeNull();
  const start=await heroDiagnostics(pool(),new Date("2026-12-09T18:00:00+05:00"),{source});
  expect(start.currentSession?.startingDate).toBe("2026-12-09");
  expect(start.calculation?.winner).toBeNull();
  expect(start.inspection?.localValidated).toBe(0);
  await sale("new-session","FIX-B","Gerber Life","2026-12-09T13:00:00Z");
  const live=await heroDiagnostics(pool(),new Date("2026-12-09T18:00:01+05:00"),{source});
  expect(live.calculation?.winner).toMatchObject({userCode:"FIX-B",validated:1,credited:0.5,submitted:null});
});
