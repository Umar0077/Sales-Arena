import type { Pool, PoolClient } from "pg";
import { nightSession } from "@/shared/recognition/night-session";
import { localDateTime, type HeroConfig, type HeroCandidate } from "@/shared/recognition/daily-hero";
import { SAFEQUOTE_CAMPAIGN, matchesLeaderboardCampaign } from "@/shared/sales/campaign-eligibility";
import { getCompanySaleWeight, sqlCarrierWeight } from "@/shared/sales/weighting";
import { calendarFrom, readArenaConfig } from "../settings/arena-config";
import { getSafeQuoteClient } from "../safequote/client";
import { RECENT_SALES_LIMIT } from "../sales/sync";
import { artworkBounds, type HeroInspection } from "./hero-calculation";

export interface NightSourceData {
  summary: { range: { from?: string | null; to?: string | null }; validated: number };
  closers: Array<{ userCode: string; name: string; validated: number }>;
  sales: Array<{ caseId: string; closer: string | { userCode?: string; code?: string; name?: string }; validatedAt: string; carrier: string }>;
}
export type NightSource = (from: string, to: string) => Promise<NightSourceData>;
export const fetchNightSource: NightSource = async (from, to) => {
  const client = getSafeQuoteClient();
  const [summary, closers, sales] = await Promise.all([client.getSummary({from,to},true), client.getClosers({from,to},true), client.getRecentSales({from,to},true)]);
  return {summary,closers:closers.closers,sales:sales.sales};
};
function explicitCode(closer: NightSourceData["sales"][number]["closer"]): string {
  if (typeof closer !== "string") return (closer.userCode || closer.code || "").trim().toUpperCase();
  const named = closer.match(/\((CLS-[A-Za-z0-9_-]+)\)$/i);
  return (named?.[1] ?? (/^CLS-[A-Za-z0-9_-]+$/i.test(closer.trim()) ? closer : "")).trim().toUpperCase();
}

/** Read-only, exact UTC validation interval; calendar aggregates are used ONLY to verify listing coverage. */
export async function inspectNightSession(pool: Pool, date: string, config: HeroConfig, opts: { db?: Pool | PoolClient; source?: NightSource; now?: Date } = {}): Promise<HeroInspection> {
  const calculationStarted=performance.now();
  const db = opts.db ?? pool, now = opts.now ?? new Date();
  const session = nightSession(date, config.sessionStart ?? "18:00");
  if (!session) throw new Error("Sunday night has no scheduled session");
  const asOf = new Date(Math.min(now.getTime(),Date.parse(session.end)));
  const settings = (await readArenaConfig(pool)).values;
  const campaignId = typeof settings.leaderboardCampaignId === "string" && settings.leaderboardCampaignId ? settings.leaderboardCampaignId : null;
  const campaignName = campaignId ? (await db.query("SELECT name FROM campaigns WHERE id=$1",[campaignId])).rows[0]?.name : "All campaigns";
  const raw = (await db.query(`SELECT case_id,UPPER(TRIM(user_code)) AS code,validated_at,created_at,${sqlCarrierWeight("carrier")} AS credit FROM validated_sales WHERE status='validated' AND validated_at >= $1 AND validated_at < $2`,[session.start,asOf])).rows;
  const registrations = (await db.query("SELECT a.id,a.user_code,a.name,a.campaign_id,e.asset_id FROM agents a LEFT JOIN agent_emoji_assignments e ON e.agent_id=a.id")).rows;
  const registered = new Map<string, typeof registrations>();
  for(const a of registrations){const code=a.user_code.trim().toUpperCase();registered.set(code,[...registered.get(code)??[],a]);}
  const excluded: HeroInspection["excluded"] = [], errors:string[] = [];
  const identities = new Map<string,NightSourceData["closers"][number]>();
  const sourceCases = new Map<string,{code:string;time:number;credit:number}>();
  let fetchedAt:string|null=null, sourceError:string|null=null, sourceCount:number|null=null;
  const sourceTimezone=calendarFrom(settings).timezone;
  const from=localDateTime(new Date(session.start),sourceTimezone).date;
  const to=localDateTime(new Date(Date.parse(session.end)-1),sourceTimezone).date;
  const begun=performance.now();
  try {
    const source=await (opts.source??fetchNightSource)(from,to);
    if(performance.now()-begun>30_000)throw new Error("Source verification exceeded freshness budget");
    if(source.summary.range.from!==from || source.summary.range.to!==to)throw new Error("Source did not confirm requested calendar coverage");
    if(!Number.isSafeInteger(source.summary.validated)||source.summary.validated<0)throw new Error("Invalid source validated total");
    if(source.sales.length>=RECENT_SALES_LIMIT)throw new Error("Source listing reached its cap; exact session coverage is unverified");
    for(const c of source.closers){
      const code=c.userCode.trim().toUpperCase();
      if(!code||!Number.isSafeInteger(c.validated)||c.validated<0)throw new Error("Invalid source identity or validated total");
      if(identities.has(code)&&identities.get(code)!.validated!==c.validated)throw new Error("Conflicting source identity totals");
      identities.set(code,c);
    }
    const all=new Map<string,{code:string;time:number;credit:number}>();
    for(const sale of source.sales){
      const code=explicitCode(sale.closer), time=Date.parse(sale.validatedAt);
      if(!sale.caseId||!code||!Number.isFinite(time)||!/(Z|[+-]\d{2}:\d{2})$/i.test(sale.validatedAt))throw new Error("Source sale lacks verified identity or timezone-qualified validation timestamp");
      const day=localDateTime(new Date(time),sourceTimezone).date;
      if(day<from||day>to)throw new Error("Source listing contains records outside requested coverage");
      const entry={code,time,credit:getCompanySaleWeight(sale.carrier)};
      if(all.has(sale.caseId)&&JSON.stringify(all.get(sale.caseId))!==JSON.stringify(entry))throw new Error("Conflicting duplicate source case");
      all.set(sale.caseId,entry);
    }
    if(all.size!==source.summary.validated)throw new Error("Source listing is incomplete or inconsistent with validated summary");
    for(const [code,c] of identities)if([...all.values()].filter(s=>s.code===code).length!==c.validated)throw new Error("Source closer totals disagree with timestamped listing");
    for(const [id,s] of all){
      if(!identities.has(s.code))throw new Error("Source sale is missing a verified closer identity");
      if(s.time>=Date.parse(session.start)&&s.time<asOf.getTime())sourceCases.set(id,s);
    }
    sourceCount=sourceCases.size;
    if(raw.length!==sourceCases.size)errors.push("Session validations are not synchronized between PostgreSQL and the complete source listing");
    for(const row of raw){const source=sourceCases.get(row.case_id);if(!source||source.code!==row.code||source.time!==new Date(row.validated_at).getTime()||source.credit!==Number(row.credit))errors.push("Session case identity, validation timestamp or carrier credit differs from source");}
    fetchedAt=new Date().toISOString();
  } catch(e){sourceError=e instanceof Error && !opts.source && !/^(Source|Invalid|Conflicting)/.test(e.message) ? "SafeQuote verification unavailable; retry required" : e instanceof Error ? e.message : "Source unavailable";errors.push(sourceError);}
  const totals=new Map<string,{validated:number;credited:number}>();
  for(const row of raw){const t=totals.get(row.code)??{validated:0,credited:0};t.validated++;t.credited+=Number(row.credit);totals.set(row.code,t);}
  const candidates:HeroCandidate[]=[], missing:string[]=[], unmatched:string[]=[];
  for(const [code,t] of totals){
    const agents=registered.get(code)??[];
    let reason:string|null=null,blocking=true;
    if(agents.length!==1){reason="Missing or ambiguous registered user_code";missing.push(code);}
    else if(!matchesLeaderboardCampaign(campaignId,SAFEQUOTE_CAMPAIGN.id)){reason="Outside selected leaderboard campaign";blocking=false;}
    else if(!identities.has(code)){reason="Missing verified SafeQuote identity";unmatched.push(code);}
    if(reason){excluded.push({userCode:code,validated:t.validated,reason,blocking});if(blocking)errors.push(`${code}: ${reason}`);continue;}
    const a=agents[0];candidates.push({agentId:a.id,userCode:code,name:a.name,submitted:null,...t,emojiUrl:a.asset_id?`/api/arena/agent-emojis/${a.asset_id}`:null,bounds:null});
  }
  candidates.sort((a,b)=>b.credited-a.credited||(a.userCode<b.userCode?-1:a.userCode>b.userCode?1:0));
  const winner=errors.length?null:candidates[0]??null;
  if(winner?.emojiUrl){const asset=(await db.query("SELECT content FROM agent_emoji_assets WHERE id=$1",[winner.emojiUrl.split('/').pop()])).rows[0];if(asset)winner.bounds=await artworkBounds(asset.content).catch(()=>null);}
  return {
    campaign:{selectedId:campaignId,selectedName:campaignName??(campaignId===SAFEQUOTE_CAMPAIGN.id?SAFEQUOTE_CAMPAIGN.name:"Unknown campaign"),sourceId:SAFEQUOTE_CAMPAIGN.id,sourceName:SAFEQUOTE_CAMPAIGN.name,eligible:matchesLeaderboardCampaign(campaignId,SAFEQUOTE_CAMPAIGN.id),rule:"Verified FE source campaign; registration identity required."},
    agentMappings:[...totals.keys()].map(userCode=>({userCode,registeredCampaignId:registered.get(userCode)?.[0]?.campaign_id??null,sourceCampaignId:SAFEQUOTE_CAMPAIGN.id,sourceMatched:identities.has(userCode)})),
    snapshot:{periodKind:"night-session",date,timezone:session.timezone,start:session.start,end:session.end,calculatedAt:new Date(now.getTime()+performance.now()-calculationStarted).toISOString(),candidates,winner,tieBreak:"Approved fallback: exact weighted validated credits descending, normalized user_code ascending. Session submissions unavailable; calendar submissions are not used.",freshness:{upstreamFetchedAt:fetchedAt??"",lastStoredSale:raw.reduce((last:string|null,r)=>!last||new Date(r.created_at).toISOString()>last?new Date(r.created_at).toISOString():last,null)}},
    outcome:errors.length?"blocked":winner?"winner":raw.length?"excluded":"empty",error:errors.length?[...new Set(errors)].join("; "):null,
    localValidated:raw.length,upstreamSubmitted:null,upstreamValidated:sourceCount,sourceFetchedAt:fetchedAt,sourceError,unmatchedSafeQuoteCodes:unmatched,missingRegistrations:missing,excluded,
  };
}
