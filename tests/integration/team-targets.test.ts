import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAdmin, createAgent, pool, req, resetDatabase, sessionFrom, setSetting } from "./helpers";
import { POST as login } from "@/app/api/admin/auth/login/route";
import { GET, PUT } from "@/app/api/admin/team-targets/route";
import { readTeamTargets, saveTeamTarget, teamTargetHistory } from "@/backend/targets/team-store";
import { teamValidatedCounts } from "@/backend/teams/validated-counts";
import { computeStandings } from "@/backend/teams/standings";
import { arenaBroadcaster } from "@/backend/events/broadcaster";
import { readSyncState, __resetSyncState } from "@/backend/live/sync-state";
import { creditedMetrics } from "@/backend/sales/credited-metrics";

describe("team targets: isolated PostgreSQL",()=>{
  let actor:{adminId:string;ip:null;userAgent:null};let session:{cookie:string;csrf:string};
  beforeAll(async()=>{
    vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date("2026-12-08T18:00:00Z"));
    await resetDatabase();const admin=await createAdmin();actor={adminId:admin.id,ip:null,userAgent:null};
    session=sessionFrom(await login(req("/api/admin/auth/login",{method:"POST",body:{email:admin.email,password:admin.password}})));
    await pool().query(`INSERT INTO teams(id,name,slug,color) VALUES('panthers','Team Panthers','panthers','#A61F32'),('sigma','Team Sigma','sigma','#126B46')`);
    await createAgent("TEST-TRANSFER");
    await pool().query(`INSERT INTO team_memberships(team_id,user_code,effective_from,effective_to) VALUES('panthers','TEST-TRANSFER','2026-12-01','2026-12-08'),('sigma','TEST-TRANSFER','2026-12-08',NULL)`);
  });
  afterAll(()=>vi.useRealTimers());
  it("stores independent period targets, preserves all versions, schedules changes and rejects stale edits",async()=>{
    const input={teamId:"panthers",periodType:"day",target:15,effectiveFrom:"2026-12-01",enabled:true,expectedVersion:null};
    const first=await saveTeamTarget(pool(),input,actor);
    for(const periodType of ["week","month"])await saveTeamTarget(pool(),{...input,periodType,target:30},actor);
    await saveTeamTarget(pool(),{...input,teamId:"sigma",target:20},actor);
    await saveTeamTarget(pool(),{...input,teamId:"sigma",periodType:"week",target:30},actor);
    const next=await saveTeamTarget(pool(),{...input,target:18,effectiveFrom:"2026-12-08",expectedVersion:first.id},actor);
    expect((await readTeamTargets(pool(),"day","2026-12-07")).get("panthers")?.target).toBe(15);
    expect((await readTeamTargets(pool(),"day","2026-12-08")).get("panthers")?.target).toBe(18);
    expect((await readTeamTargets(pool(),"day","2026-12-08")).get("sigma")?.target).toBe(20);
    await expect(saveTeamTarget(pool(),{...input,expectedVersion:first.id},actor)).rejects.toMatchObject({status:409});
    await saveTeamTarget(pool(),{...input,enabled:false,effectiveFrom:"2026-12-09",expectedVersion:next.id},actor);
    expect((await readTeamTargets(pool(),"day","2026-12-09")).get("panthers")?.enabled).toBe(false);
    expect((await teamTargetHistory(pool(),"day")).filter(t=>t.teamId==="panthers")).toHaveLength(3);
    expect(Number((await pool().query(`SELECT COUNT(*) AS n FROM audit_logs WHERE action='team_target.updated'`)).rows[0].n)).toBe(7);
  });
  it("deduplicates cases, ignores rejected rows and counts half-credit carriers as whole transactions across a transfer and NY midnight",async()=>{
    const sales=[['a','Corebridge Financial','2026-12-08T04:59:00Z','validated'],['b','Gerber Life','2026-12-08T05:00:00Z','validated'],['c','Aetna','2026-12-08T16:00:00Z','validated'],['d','Aetna','2026-12-08T16:00:00Z','rejected']];
    for(const [id,carrier,at,status] of [...sales,sales[0]])await pool().query(`INSERT INTO validated_sales(id,case_id,user_code,carrier,validated_at,status) VALUES($1,$1,'TEST-TRANSFER',$2,$3,$4) ON CONFLICT(case_id) DO NOTHING`,[id,carrier,at,status]);
    const counts=await teamValidatedCounts(pool(),"2026-12-01","2026-12-08","America/New_York");
    expect(Object.fromEntries(counts)).toEqual({panthers:1,sigma:2});
    const credits=await creditedMetrics({from:"2026-12-01",to:"2026-12-08"},"user",pool());
    expect(credits.get("TEST-TRANSFER")?.validated).toBe(2); // three transactions, two exact credits
    const today=await teamValidatedCounts(pool(),"2026-12-08","2026-12-08","America/New_York");expect(today.get("panthers")??0).toBe(0);expect(today.get("sigma")).toBe(2);
    const standings=await computeStandings(pool(),"week",{now:new Date("2026-12-08T18:00:00Z"),closers:async()=>new Map()});
    expect(standings.teams.find(t=>t.id==="sigma")).toMatchObject({rawValidated:2,target:{target:30,enabled:true}});
    expect((await pool().query(`SELECT COUNT(*)::int n FROM team_memberships`)).rows[0].n).toBe(2);
  });
  it("keeps API auth/CSRF, reports raw progress, and notifies existing team SSE + sync fingerprints",async()=>{
    expect((await PUT(req("/api/admin/team-targets",{method:"PUT",body:{}}))).status).toBe(401);
    expect((await PUT(req("/api/admin/team-targets",{method:"PUT",cookie:session.cookie,body:{}}))).status).toBe(403);
    const result=await GET(req("/api/admin/team-targets?period=day&date=2026-12-08",session));const j=await result.json();
    expect(result.status).toBe(200);expect(j.teams.find((t:any)=>t.id==="sigma")).toMatchObject({rawValidated:2,target:{target:20}});
    const old=(await readSyncState(pool())).fp.teams;
    const events:string[]=[];const off=arenaBroadcaster.subscribe(e=>events.push(e.type));
    try{
      const current=j.teams.find((t:any)=>t.id==="sigma");
      const r=await PUT(req("/api/admin/team-targets",{...session,method:"PUT",body:{teamId:"sigma",periodType:"day",target:15,effectiveFrom:"2026-12-08",enabled:true,expectedVersion:current.version}}));
      expect(r.status).toBe(200);expect(events).toEqual(["teams.updated"]);
      __resetSyncState();expect((await readSyncState(pool())).fp.teams).not.toBe(old);
    }finally{off();}
    expect((await pool().query(`SELECT COUNT(*)::int n FROM bonus_awards`)).rows[0].n).toBe(0);
  });
});
