// READ ONLY. Run manually with protected environment variables; never pass credentials as CLI arguments.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import ts from 'typescript';

// Reuse the repository's exact weighting/ranking functions without a second rules implementation.
async function sharedModule(relative) {
  const source = readFileSync(new URL(relative, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  return import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
}
const { SAFEQUOTE_CAMPAIGN, matchesLeaderboardCampaign } = await sharedModule('../shared/sales/campaign-eligibility.ts');
const { sqlCarrierWeight } = await sharedModule('../shared/sales/weighting.ts');
const { rankHeroes, validHeroDate } = await sharedModule('../shared/recognition/daily-hero.ts');

export async function verifyDailyHero(pool, date, fetchClosers) {
  if (!validHeroDate(date)) throw new Error('Invalid date; expected YYYY-MM-DD');
  const db = await pool.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    if ((await db.query('SHOW transaction_read_only')).rows[0].transaction_read_only !== 'on') throw new Error('Read-only transaction not enforced');
    const config = (await db.query("SELECT key,value FROM admin_settings WHERE key IN ('arena.config','recognition.daily_hero')")).rows;
    const hero = config.find(r => r.key === 'recognition.daily_hero')?.value;
    if (hero?.enabled === true) throw new Error('Automatic Daily Celebration is enabled. Disable it in Admin and save before verification. This script will not change it.');
    const arena = config.find(r => r.key === 'arena.config')?.value?.values ?? {};
    const timezone = arena.businessTimezone || process.env.SALES_ARENA_TIMEZONE || 'America/New_York';
    const campaign = arena.leaderboardCampaignId || null;
    const campaignName = campaign ? (await db.query("SELECT name FROM campaigns WHERE id=$1",[campaign])).rows[0]?.name ?? (campaign === SAFEQUOTE_CAMPAIGN.id ? SAFEQUOTE_CAMPAIGN.name : "Unknown campaign") : "All campaigns";
    const interval = (await db.query('SELECT $1::date::timestamp AT TIME ZONE $2 AS start, ($1::date+1)::timestamp AT TIME ZONE $2 AS end', [date,timezone])).rows[0];
    const local = (await db.query(`SELECT UPPER(TRIM(user_code)) AS code,COUNT(DISTINCT case_id)::int AS validated,SUM(${sqlCarrierWeight('carrier')}) AS credited,COUNT(*)::int-COUNT(DISTINCT case_id)::int AS duplicates,MAX(created_at) AS latest_stored FROM validated_sales WHERE status='validated' AND validated_at >= $1 AND validated_at < $2 GROUP BY 1`,[interval.start,interval.end])).rows;
    const agents = (await db.query('SELECT a.id,a.user_code,a.name,a.campaign_id,e.asset_id FROM agents a LEFT JOIN agent_emoji_assignments e ON e.agent_id=a.id')).rows;
    const source = await fetchClosers(date);
    const upstream = new Map(), problems = [];
    for (const s of source) {
      const code = String(s.userCode ?? '').trim().toUpperCase();
      if (!code || !Number.isSafeInteger(s.submitted) || s.submitted < 0 || !Number.isSafeInteger(s.validated) || s.validated < 0) { problems.push('Invalid SafeQuote identity or totals'); continue; }
      const prior = upstream.get(code);
      if (prior && (prior.submitted !== s.submitted || prior.validated !== s.validated)) problems.push(`Conflicting duplicate upstream code ${code}`);
      upstream.set(code,s);
    }
    const candidates = [], comparisons = [];
    for (const code of [...new Set([...local.map(r=>r.code),...upstream.keys()])].sort()) {
      const sale = local.find(r=>r.code===code), source = upstream.get(code), matched = agents.filter(a=>a.user_code.trim().toUpperCase()===code);
      const agent = matched.length===1 ? matched[0] : null;
      const excluded = !matchesLeaderboardCampaign(campaign, SAFEQUOTE_CAMPAIGN.id);
      const reason = excluded ? 'Outside leaderboard campaign' : matched.length!==1 ? 'Missing or ambiguous registered agent' : !source ? 'Missing SafeQuote identity' : (sale?.validated??0)!==source.validated ? 'Raw validated totals differ' : 'Matched';
      if (!excluded && ((sale?.validated??0)>0 || (source?.validated??0)>0) && reason!=='Matched') problems.push(`${code}: ${reason}`);
      comparisons.push({duplicateRows:sale?.duplicates??0,lastStoredAt:sale?.latest_stored??null,validatedDelta:(sale?.validated??0)-(source?.validated??0),registeredCampaignId:agent?.campaign_id??null,sourceCampaignId:SAFEQUOTE_CAMPAIGN.id,userCode:code,name:agent?.name??source?.name??null,agentId:agent?.id??null,localValidated:sale?.validated??0,credited:Number(sale?.credited??0),upstreamSubmitted:source?.submitted??null,upstreamValidated:source?.validated??null,emojiAssigned:Boolean(agent?.asset_id),reason});
      if (reason==='Matched' && sale?.validated>0) candidates.push({agentId:agent.id,userCode:code,name:agent.name,submitted:source.submitted,validated:sale.validated,credited:Number(sale.credited)});
    }
    const ranked = rankHeroes(candidates);
    return { campaign:{selectedId:campaign,selectedName:campaignName,source:SAFEQUOTE_CAMPAIGN,eligible:matchesLeaderboardCampaign(campaign,SAFEQUOTE_CAMPAIGN.id)}, readOnly:true, automaticEnabled:false, date, timezone, start:interval.start.toISOString(),end:interval.end.toISOString(),sourceFetchedAt:new Date().toISOString(),localValidated:local.reduce((n,r)=>n+r.validated,0),upstreamValidated:[...upstream.values()].reduce((n,r)=>n+r.validated,0),upstreamSubmitted:[...upstream.values()].reduce((n,r)=>n+r.submitted,0),comparisons,ranking:ranked,problems,winner:problems.length?null:ranked[0]??null,note:'Read-only calculation evidence, not a ceremony or successful Admin preview. No source credentials, case payloads, sales writes or event publication.' };
  } finally { await db.query('ROLLBACK').catch(()=>{}); db.release(); }
}

async function main() {
  const dates=process.argv.slice(2).length ? process.argv.slice(2) : ['2026-12-07','2026-12-08'];
  if (dates.some(date=>!validHeroDate(date))) throw new Error('Invalid date; expected YYYY-MM-DD');
  if (!process.env.DATABASE_URL || !process.env.SALES_ARENA_API_TOKEN) throw new Error('DATABASE_URL and SALES_ARENA_API_TOKEN must be supplied in a protected environment file');
  const base=(process.env.SALES_ARENA_API_URL||'https://portal.thesafequote.com/api/sales-arena').replace(/\/+$/,'');
  const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:10000,options:'-c default_transaction_read_only=on -c statement_timeout=15000'});
  try {
    const reports=[];
    for (const date of dates) {
    const report=await verifyDailyHero(pool,date,async d=>{
      const response=await fetch(`${base}/closers?from=${d}&to=${d}`,{method:'GET',headers:{Authorization:`Bearer ${process.env.SALES_ARENA_API_TOKEN}`,Accept:'application/json'},signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw new Error(`SafeQuote returned HTTP ${response.status}`);
      const json=await response.json();
      if(!Array.isArray(json.closers))throw new Error('SafeQuote closer response is invalid');
      return json.closers.map(c=>({...c,submitted:Number(c.submitted),validated:Number(c.validated)}));
    });
    reports.push(report);
    if(report.problems.length)process.exitCode=2;
    }
    console.log(JSON.stringify(reports,null,2));
  } finally { await pool.end(); }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{
  // Never echo driver/upstream bodies that might contain credentials or connection details.
  const message=error instanceof Error?error.message:'';
  console.error(/^(Automatic Daily|Invalid date|DATABASE_URL|Read-only|SafeQuote)/.test(message)?message:'Read-only verification failed; check connectivity and source availability. Credentials were not logged.');process.exitCode=1;
});
