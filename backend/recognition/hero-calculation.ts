import { SAFEQUOTE_CAMPAIGN, matchesLeaderboardCampaign } from "@/shared/sales/campaign-eligibility";
import type { Pool, PoolClient } from "pg";
import sharp from "sharp";
import { getSafeQuoteClient } from "../safequote/client";
import { calendarFrom, readArenaConfig } from "../settings/arena-config";
import { sqlCarrierWeight } from "@/shared/sales/weighting";
import { rankHeroes, validHeroDate, type HeroSnapshot, type HeroCandidate } from "@/shared/recognition/daily-hero";

export type HeroClosers = (date: string) => Promise<Array<{ userCode: string; name: string; submitted: number; validated?: number }>>;
type Db = Pool | PoolClient;
type Registration = { id: string; user_code: string; name: string; campaign_id: string | null; asset_id: string | null };
export interface HeroExclusion { userCode: string; validated: number; reason: string; blocking: boolean }
export interface HeroInspection {
  campaign: { selectedId: string | null; selectedName: string; sourceId: string; sourceName: string; eligible: boolean; rule: string };
  agentMappings: Array<{ userCode: string; registeredCampaignId: string | null; sourceCampaignId: string; sourceMatched: boolean }>;
  snapshot: HeroSnapshot;
  outcome: "winner" | "empty" | "excluded" | "blocked";
  error: string | null;
  localValidated: number;
  upstreamSubmitted: number | null;
  upstreamValidated: number | null;
  sourceFetchedAt: string | null;
  sourceError: string | null;
  unmatchedSafeQuoteCodes: string[];
  missingRegistrations: string[];
  excluded: HeroExclusion[];
}
export async function artworkBounds(content: Buffer): Promise<HeroCandidate["bounds"]> {
  const { data, info } = await sharp(content).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let left = info.width, top = info.height, right = -1, bottom = -1;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    if (data[(y * info.width + x) * 4 + 3] > 32) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y); }
  }
  return right < 0 ? null : { x: left / info.width, y: top / info.height, width: (right - left + 1) / info.width, height: (bottom - top + 1) / info.height, aspect: info.width / info.height };
}
export async function heroInterval(db: Db, date: string, timezone: string) {
  if (!validHeroDate(date)) throw new Error("Invalid reporting date; use YYYY-MM-DD");
  const row = (await db.query("SELECT $1::date::timestamp AT TIME ZONE $2 AS start, ($1::date+1)::timestamp AT TIME ZONE $2 AS end", [date, timezone])).rows[0];
  return { date, timezone, start: row.start.toISOString() as string, end: row.end.toISOString() as string };
}

/** Read-only inspection keeps evidence visible even when source matching prevents a safe winner. */
export async function inspectHeroDate(pool: Pool, date: string, opts: { db?: Db; closers?: HeroClosers; now?: Date } = {}): Promise<HeroInspection> {
  const db = opts.db ?? pool;
  const settings = (await readArenaConfig(pool)).values;
  const campaignId = typeof settings.leaderboardCampaignId === "string" && settings.leaderboardCampaignId ? settings.leaderboardCampaignId : null;
  const { timezone } = calendarFrom(settings);
  const selectedCampaignName = campaignId ? (await db.query("SELECT name FROM campaigns WHERE id=$1", [campaignId])).rows[0]?.name as string | undefined : undefined;
  const interval = await heroInterval(db, date, timezone);
  // The scheduler supplies one transaction client; never overlap queries on that connection.
  const sales = await db.query(`SELECT UPPER(TRIM(user_code)) AS code, COUNT(DISTINCT case_id)::int AS validated,
      SUM(${sqlCarrierWeight("carrier")}) AS credited, MAX(created_at) AS latest
      FROM validated_sales WHERE status='validated' AND validated_at >= $1 AND validated_at < $2 GROUP BY 1`, [interval.start, interval.end]);
  const registered = await db.query<Registration>(`SELECT a.id,a.user_code,a.name,a.campaign_id,e.asset_id FROM agents a LEFT JOIN agent_emoji_assignments e ON e.agent_id=a.id`);
  const invalid = await db.query("SELECT status,COUNT(DISTINCT case_id)::int AS count FROM validated_sales WHERE status IS DISTINCT FROM 'validated' AND validated_at >= $1 AND validated_at < $2 GROUP BY status", [interval.start, interval.end]);
  const local = new Map<string, { validated: number; credited: number; latest: Date }>(sales.rows.map(r => [r.code, { validated: r.validated, credited: Number(r.credited), latest: r.latest }]));
  const registrations = new Map<string, Registration[]>();
  for (const row of registered.rows) { const code = row.user_code.trim().toUpperCase(); registrations.set(code, [...registrations.get(code) ?? [], row]); }
  const excluded: HeroExclusion[] = invalid.rows.map(r => ({ userCode: "(status filter)", validated: r.count, reason: `Excluded status: ${r.status ?? "NULL"}`, blocking: false }));
  const identities = new Map<string, { submitted: number; validated?: number }>();
  const conflicted = new Set<string>();
  const missing = new Set<string>();
  const unmatched = new Set<string>();
  let sourceError: string | null = null, sourceFetchedAt: string | null = null;
  const exclude = (code: string, reason: string, blocking: boolean) => excluded.push({ userCode: code, validated: local.get(code)?.validated ?? 0, reason, blocking });
  try {
    const upstream = await (opts.closers ?? (async d => (await getSafeQuoteClient().getClosers({ from: d, to: d }, true)).closers))(date);
    sourceFetchedAt = (opts.now ?? new Date()).toISOString();
    for (const row of upstream) {
      const code = row.userCode.trim().toUpperCase();
      if (!code || !Number.isSafeInteger(row.submitted) || row.submitted < 0 || (row.validated !== undefined && (!Number.isSafeInteger(row.validated) || row.validated < 0))) {
        exclude(code || "(missing user_code)", "Invalid SafeQuote identity or totals", true); conflicted.add(code); continue;
      }
      const previous = identities.get(code);
      if (previous && (previous.submitted !== row.submitted || previous.validated !== row.validated)) { exclude(code, "Conflicting duplicate SafeQuote identity", true); conflicted.add(code); }
      identities.set(code, row); // Aggregate duplicates are never summed.
    }
  } catch (e) { sourceError = e instanceof Error ? e.message : "Authenticated SafeQuote source unavailable"; }

  const candidates: HeroCandidate[] = [];
  for (const [code, total] of local) {
    const matches = registrations.get(code) ?? [];
    if (matches.length === 0) { missing.add(code); exclude(code, "Missing agent registration for local validated cases", true); continue; }
    if (matches.length > 1) { exclude(code, "Ambiguous registered user_code; no winner finalized", true); continue; }
    const agent = matches[0];
    if (!matchesLeaderboardCampaign(campaignId, SAFEQUOTE_CAMPAIGN.id)) { exclude(code, "Outside selected leaderboard campaign", false); continue; }
    if (sourceError) { exclude(code, "SafeQuote unavailable; submissions and identity match not verified", true); continue; }
    if (conflicted.has(code)) continue;
    const source = identities.get(code);
    if (!source) { exclude(code, "Validated agent missing from verified SafeQuote period response; retry required", true); continue; }
    if (source.validated !== undefined && source.validated !== total.validated) { exclude(code, `Validated totals are not synchronized with SafeQuote (local ${total.validated}, upstream ${source.validated}); winner not finalized`, true); continue; }
    candidates.push({ agentId: agent.id, userCode: code, name: agent.name, submitted: source.submitted, validated: total.validated, credited: total.credited, emojiUrl: agent.asset_id ? `/api/arena/agent-emojis/${agent.asset_id}` : null, bounds: null });
  }
  for (const [code, source] of identities) {
    const matches = registrations.get(code) ?? [];
    if (!local.has(code) || matches.length !== 1) unmatched.add(code);
    if (!matches.length) missing.add(code);
    if (local.has(code)) continue;
    if (!matchesLeaderboardCampaign(campaignId, SAFEQUOTE_CAMPAIGN.id)) { exclude(code, "Upstream agent outside selected leaderboard campaign", false); continue; }
    exclude(code, source.validated ? "SafeQuote has validated sales missing from the registered local reporting totals; retry required" : "No local validated cases for this upstream identity", Boolean(source.validated));
  }
  const errors = [...new Set([...(sourceError ? [`SafeQuote unavailable: ${sourceError}`] : []), ...excluded.filter(e => e.blocking).map(e => `${e.userCode}: ${e.reason}`)])];
  const ranked = rankHeroes(candidates);
  const winner = errors.length ? null : ranked[0] ?? null;
  if (winner?.emojiUrl) {
    const asset = (await db.query("SELECT content FROM agent_emoji_assets WHERE id=$1", [winner.emojiUrl.split("/").pop()])).rows[0];
    if (asset) winner.bounds = await artworkBounds(asset.content).catch(() => null);
  }
  const localValidated = [...local.values()].reduce((n, r) => n + r.validated, 0);
  return {
    campaign: { selectedId: campaignId, selectedName: !campaignId ? "All campaigns" : selectedCampaignName ?? (campaignId === SAFEQUOTE_CAMPAIGN.id ? SAFEQUOTE_CAMPAIGN.name : "Unknown campaign"), sourceId: SAFEQUOTE_CAMPAIGN.id, sourceName: SAFEQUOTE_CAMPAIGN.name, eligible: matchesLeaderboardCampaign(campaignId, SAFEQUOTE_CAMPAIGN.id), rule: "Daily Arena uses the verified SafeQuote feed campaign, not agents.campaign_id. Registration and source matching remain required." },
    agentMappings: [...local.keys()].map(userCode => ({ userCode, registeredCampaignId: registrations.get(userCode)?.[0]?.campaign_id ?? null, sourceCampaignId: SAFEQUOTE_CAMPAIGN.id, sourceMatched: identities.has(userCode) && !conflicted.has(userCode) })),
    snapshot: { ...interval, calculatedAt: (opts.now ?? new Date()).toISOString(), candidates: ranked, winner,
      tieBreak: "Exact carrier-weighted credits descending (Daily Arena priority), submitted descending, normalized user_code ascending for deterministic ties. Validated display is unique raw transactions.",
      freshness: { upstreamFetchedAt: sourceFetchedAt ?? "", lastStoredSale: sales.rows.reduce((last: string | null, r) => r.latest && (!last || r.latest.toISOString() > last) ? r.latest.toISOString() : last, null) } },
    outcome: errors.length ? "blocked" : winner ? "winner" : localValidated ? "excluded" : "empty",
    error: errors.length ? errors.join("; ") : null, localValidated,
    upstreamSubmitted: sourceError || conflicted.size ? null : [...identities.values()].reduce((n, s) => n + s.submitted, 0),
    upstreamValidated: sourceError || conflicted.size || [...identities.values()].some(s => s.validated === undefined) ? null : [...identities.values()].reduce((n, s) => n + s.validated!, 0),
    sourceFetchedAt, sourceError, unmatchedSafeQuoteCodes: [...unmatched].sort(), missingRegistrations: [...missing].sort(), excluded,
  };
}
