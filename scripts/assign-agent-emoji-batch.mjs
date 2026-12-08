/** Controlled assignment through the existing PostgreSQL emoji tables. Never creates agents.
 * Inspect assets: node scripts/assign-agent-emoji-batch.mjs
 * Read-only DB report: EMOJI_DATABASE_URL=... node scripts/assign-agent-emoji-batch.mjs
 * Apply only after reviewing report: add --apply --confirm-database=<database name>
 * Existing different assignments require the separate --replace-existing flag.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import pg from "pg";

// Run from the release/repository root, like the existing migration/import CLIs.
export const batchDir = path.resolve("assets/agent-emoji-batch-2026-12");

export async function inspectEmojiBatch(dir = batchDir) {
  const manifest = JSON.parse(readFileSync(path.join(dir,"manifest.json"),"utf8"));
  const codes = new Set();
  const assets=[];
  for(const e of manifest.entries) {
    if(!/^CLS-[A-Z0-9]+$/.test(e.userCode) || codes.has(e.userCode) || path.basename(e.file)!==e.file) throw new Error("Invalid or duplicate batch identity.");
    codes.add(e.userCode);
    const bytes=readFileSync(path.join(dir,e.file));
    const hash=createHash("sha256").update(bytes).digest("hex");
    if(hash!==e.sha256)throw new Error(`Asset integrity mismatch: ${e.file}`);
    const img=sharp(bytes,{limitInputPixels:16000000,failOn:"warning"});
    const meta=await img.metadata();
    if(meta.format!=="png" || !meta.hasAlpha || !meta.width || !meta.height || meta.width>4096 || meta.height>4096 || bytes.length>4000000)throw new Error(`Invalid transparent PNG: ${e.file}`);
    const {data,info}=await img.ensureAlpha().raw().toBuffer({resolveWithObject:true});
    const corners=[0,(info.width-1)*4,(info.height-1)*info.width*4,(info.width*info.height-1)*4];
    if(corners.some(i=>data[i+3]!==0))throw new Error(`Non-transparent corner: ${e.file}; review asset before assignment.`);
    assets.push({...e,bytes,width:meta.width,height:meta.height});
  }
  return assets;
}

export async function assignEmojiBatch(pool, {apply=false,replaceExisting=false,dir=batchDir}={}) {
  const assets=await inspectEmojiBatch(dir);
  const c=await pool.connect();
  try {
    await c.query(apply?"BEGIN":"BEGIN READ ONLY");
    // Serialize with concurrent emoji edits through row locks on the existing agent identities.
    const {rows}=await c.query(`SELECT id,name,user_code FROM agents WHERE user_code=ANY($1) ORDER BY user_code${apply?" FOR UPDATE":""}`, [assets.map(a=>a.userCode)]);
    const existing=(await c.query(`SELECT agent_id,asset_id FROM agent_emoji_assignments WHERE agent_id=ANY($1)${apply?" FOR UPDATE":""}`,[rows.map(r=>r.id)])).rows;
    const report=assets.map(a=>{
      const agent=rows.find(r=>r.user_code===a.userCode);
      const old=existing.find(r=>r.agent_id===agent?.id)?.asset_id ?? null;
      const status=!agent?"missing agent":agent.name.trim().toLowerCase()!==a.name.toLowerCase()?"identity review required":old===a.sha256?"unchanged":old&&!replaceExisting?"existing assignment preserved":old?"replace planned":"new assignment planned";
      return {name:a.name,userCode:a.userCode,file:a.file,agentId:agent?.id ?? null,previousAssetId:old,assetId:a.sha256,status};
    });
    const blocked=report.some(r=>["missing agent","identity review required","existing assignment preserved"].includes(r.status));
    if(apply && !blocked)for(const r of report) {
      if(r.status==="unchanged")continue;
      const a=assets.find(a=>a.userCode===r.userCode);
      await c.query(`INSERT INTO agent_emoji_assets(id,filename,mime,width,height,content) VALUES($1,$2,'image/png',$3,$4,$5) ON CONFLICT(id) DO NOTHING`,[a.sha256,a.file,a.width,a.height,a.bytes]);
      // Compare-and-swap protects an assignment changed after the preflight read.
      const saved=r.previousAssetId===null
        ? await c.query(`INSERT INTO agent_emoji_assignments(agent_id,asset_id) VALUES($1,$2) ON CONFLICT(agent_id) DO NOTHING RETURNING agent_id`,[r.agentId,r.assetId])
        : await c.query(`UPDATE agent_emoji_assignments SET asset_id=$2,updated_at=NOW() WHERE agent_id=$1 AND asset_id=$3 RETURNING agent_id`,[r.agentId,r.assetId,r.previousAssetId]);
      if(saved.rowCount!==1)throw new Error("Assignment changed concurrently; no batch changes committed.");
      await c.query(`INSERT INTO audit_logs(actor,action,target_type,target_id,details) VALUES('system','agent_emoji.batch_assigned','agent',$1,$2::jsonb)`,[r.agentId,JSON.stringify({...r,source:"verified-safequote-batch"})]);
      r.status=r.previousAssetId?"replaced":"assigned";
    }
    await c.query(apply&&!blocked?"COMMIT":"ROLLBACK");
    return {applied:apply&&!blocked,blocked,report};
  }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
}

async function main() {
  const assets=await inspectEmojiBatch();
  if(!process.env.EMOJI_DATABASE_URL) {
    console.table(assets.map(({name,userCode,file,width,height})=>({name,userCode,file,width,height,status:"asset verified; database assignment not inspected"})));
    if(process.argv.includes("--apply"))throw new Error("EMOJI_DATABASE_URL is required; no changes made.");
    return;
  }
  const apply=process.argv.includes("--apply");
  const database=decodeURIComponent(new URL(process.env.EMOJI_DATABASE_URL).pathname.slice(1));
  if(apply&&!process.argv.includes(`--confirm-database=${database}`))throw new Error("Explicit --confirm-database=<database name> required for apply.");
  const pool=new pg.Pool({connectionString:process.env.EMOJI_DATABASE_URL,connectionTimeoutMillis:5000});
  try {const result=await assignEmojiBatch(pool,{apply,replaceExisting:process.argv.includes("--replace-existing")});console.log(JSON.stringify(result,null,2));if(result.blocked)process.exitCode=2;}finally{await pool.end();}
}
if(process.argv[1] && path.resolve(process.argv[1])===path.resolve("scripts/assign-agent-emoji-batch.mjs"))main().catch(e=>{console.error(e.message);process.exitCode=1;});
