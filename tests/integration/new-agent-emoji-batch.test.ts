import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { assignEmojiBatch, inspectEmojiBatch, batchDir } from "@/scripts/assign-agent-emoji-batch.mjs";
import { pool, resetDatabase, createAgent, req } from "./helpers";
import { GET as resolve } from "@/app/api/arena/agent-emojis/route";
import { GET as image } from "@/app/api/arena/agent-emojis/[id]/route";

describe("four verified emoji identities",()=>{
  beforeAll(async()=>{await resetDatabase();});
  it("validates transparent original bytes and refuses to create missing agents or assign by name",async()=>{
    const assets=await inspectEmojiBatch();
    expect(assets.map(a=>a.userCode)).toEqual(["CLS-3A2FDE6B","CLS-A4B0606A","CLS-021EDED4","CLS-7F8BE119"]);
    await createAgent("WRONG-CODE","Mahnoor Ali");
    const r=await assignEmojiBatch(pool(),{apply:true});
    expect(r.blocked).toBe(true);expect(r.report.every(x=>x.status==="missing agent")).toBe(true);
    expect((await pool().query(`SELECT COUNT(*)::int n FROM agents`)).rows[0].n).toBe(1);
    expect((await pool().query(`SELECT COUNT(*)::int n FROM agent_emoji_assets`)).rows[0].n).toBe(0);
  });
  it("assigns only verified codes idempotently; public retrieval by code and original id survives fresh requests",async()=>{
    const assets=await inspectEmojiBatch();for(const a of assets)await createAgent(a.userCode,a.name);
    const agentsBefore=(await pool().query(`SELECT * FROM agents ORDER BY id`)).rows;
    const dry=await assignEmojiBatch(pool());expect(dry.applied).toBe(false);
    expect((await pool().query(`SELECT COUNT(*)::int n FROM agent_emoji_assignments`)).rows[0].n).toBe(0);
    const applied=await assignEmojiBatch(pool(),{apply:true});expect(applied.applied).toBe(true);
    const again=await assignEmojiBatch(pool(),{apply:true});expect(again.report.every(x=>x.status==="unchanged")).toBe(true);
    for(const row of applied.report){
      const byCode=await (await resolve(req('/api/arena/agent-emojis?agent='+row.userCode))).json();
      const byId=await (await resolve(req('/api/arena/agent-emojis?agent='+row.agentId))).json();
      expect(byCode.url).toBe('/api/arena/agent-emojis/'+row.assetId);expect(byId).toEqual(byCode);
      const res=await image(req(byCode.url),{params:Promise.resolve({id:row.assetId})});
      expect(Buffer.from(await res.arrayBuffer())).toEqual(readFileSync(path.join(batchDir,row.file)));
    }
    expect((await pool().query(`SELECT * FROM agents ORDER BY id`)).rows).toEqual(agentsBefore);
    expect((await pool().query(`SELECT COUNT(*)::int n FROM audit_logs WHERE action='agent_emoji.batch_assigned'`)).rows[0].n).toBe(4);
  });
  it("preserves different existing assignments unless explicitly scoped replacement is requested",async()=>{
    const assets=await inspectEmojiBatch();
    await pool().query(`UPDATE agent_emoji_assignments SET asset_id=$1 WHERE agent_id=$2`,[assets[1].sha256,'agt_'+assets[0].userCode]);
    const r=await assignEmojiBatch(pool(),{apply:true});expect(r.blocked).toBe(true);
    expect(r.report[0].status).toBe("existing assignment preserved");
    const fixed=await assignEmojiBatch(pool(),{apply:true,replaceExisting:true});expect(fixed.report[0].status).toBe("replaced");
    expect((await pool().query(`SELECT COUNT(*)::int n FROM agents`)).rows[0].n).toBe(5);
  });
});
