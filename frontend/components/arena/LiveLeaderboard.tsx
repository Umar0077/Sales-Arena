"use client";

import { useEffect, useMemo, useRef, useState, memo } from "react";
import { motion, LayoutGroup } from "motion/react";
import { Trophy, Crown } from "lucide-react";
import { AgentEmoji } from "@/frontend/components/celebrations/AgentEmoji";
import { useArenaStore } from "@/frontend/stores/arena-store";
import { useSettingsStore } from "@/frontend/stores/settings-store";
import { rankClosers, type CloserRow } from "@/shared/sales/leads";
import { matchesLeaderboardCampaign } from "@/shared/sales/campaign-eligibility";
import { formatSalesCount } from "@/shared/sales/weighting";
import { cn } from "@/shared/utils";
import { periodInfo, type RewardPeriod } from "@/shared/time/business";
import { businessClock } from "@/frontend/rewards/runner";
import { EarnedBonus } from "@/frontend/components/arena/EarnedBonus";

const MEDALS = [
  { bg: "linear-gradient(135deg, #FFE08A, #E8A317)", ring: "rgba(255,200,87,0.55)", glow: "rgba(255,200,87,0.35)", text: "#2A1C00", tint: "rgba(255,200,87,0.12)", bar: "#FFC857" },
  { bg: "linear-gradient(135deg, #F1F4FA, #9AA4B6)", ring: "rgba(215,222,234,0.45)", glow: "rgba(215,222,234,0.22)", text: "#1B2130", tint: "rgba(215,222,234,0.08)", bar: "#D7DEEA" },
  { bg: "linear-gradient(135deg, #F2B27D, #B4652E)", ring: "rgba(224,145,90,0.5)", glow: "rgba(224,145,90,0.25)", text: "#2B1406", tint: "rgba(224,145,90,0.1)", bar: "#E0915A" },
];

/**
 * Keeps leaderboard rows clear of the Arena Cub: measures where the cub stands (when it is at rest) and, if it
 * overlaps the bottom of the list, ends the list's visible area just above it. The list still scrolls as before.
 */
function useCubClearance(list: React.RefObject<HTMLOListElement | null>): number {
  const [gap, setGap] = useState(0);
  useEffect(() => {
    const measure = () => {
      const el = list.current;
      const cub = document.querySelector<HTMLElement>("[data-testid='arena-cub']");
      if (!el) return;
      if (cub?.dataset.move) return; // moving: wait until it is back at rest
      let next = 0;
      if (cub) {
        const c = cub.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const bottom = box.bottom + gap; // the list's full height without our own clearance
        const overlapsX = c.right > box.left + 8 && c.left < box.right - 8;
        if (overlapsX && c.top < bottom && c.bottom > box.top && c.width > 0) next = Math.min(Math.round(bottom - c.top + 8), Math.round((bottom - box.top) * 0.55));
      }
      next = Math.max(0, next);
      if (Math.abs(next - gap) > 12) setGap(next);
    };
    const t = setTimeout(measure, 600);
    const id = setInterval(measure, 2000);
    window.addEventListener("resize", measure);
    return () => {
      clearTimeout(t);
      clearInterval(id);
      window.removeEventListener("resize", measure);
    };
  }, [list, gap]);
  return gap;
}

/** Bar colour by closed rate: green when strong, amber in the middle, rose when low. */
function rateColor(rate: number): string {
  if (rate >= 60) return "linear-gradient(90deg, #36E0B5, #7BE38A)";
  if (rate >= 35) return "linear-gradient(90deg, #FFC857, #FFB347)";
  return "linear-gradient(90deg, #FF647C, #FF8FA3)";
}

/** Business-time period info (today / this week / this month) from settings. */
export function usePeriodInfo(period: RewardPeriod) {
  const timezone = useSettingsStore((s) => s.businessTimezone);
  const weekStartDay = useSettingsStore((s) => s.weekStartDay);
  const day = useArenaStore((s) => s.dayKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => periodInfo(period, businessClock({ businessTimezone: timezone, weekStartDay })), [period, timezone, weekStartDay, day]);
}

/** Top closers for a period, using the admin's leaderboard filters. Same data as everything else. */
export function useCloserRows(period: RewardPeriod = "day", countOverride?: number): CloserRow[] {
  const dataSourceMode = useArenaStore((s) => s.dataSourceMode);
  const periodMetrics = useArenaStore((s) => s.periodMetrics);
  const sales = useArenaStore((s) => s.sales);
  const agents = useArenaStore((s) => s.agents);
  const history = useArenaStore((s) => s.history);
  const historySubmitted = useArenaStore((s) => s.historySubmitted);
  const settingsCount = useSettingsStore((s) => s.leaderboardCount);
  const teamId = useSettingsStore((s) => s.leaderboardTeamId);
  const campaignId = useSettingsStore((s) => s.leaderboardCampaignId);
  const { daysBack } = usePeriodInfo(period);
  const count = countOverride ?? settingsCount;

  return useMemo(() => {
    // In production mode with live Safe Quote data, use verified period closers
    if (dataSourceMode === "production" && periodMetrics?.[period]?.closers) {
      let rows = periodMetrics[period].closers;
      // FE campaign: no team structure, so no team filter.
      if (campaignId) rows = rows.filter((r) => matchesLeaderboardCampaign(campaignId, r.agent.campaignId));
      return rows.slice(0, Math.max(3, Math.min(15, count)));
    }

    // In demo mode or fallback, compute from store sales and history
    return rankClosers({ agents, sales, history, historySubmitted }, { teamId, campaignId, daysBack, limit: Math.max(3, Math.min(15, count)) });
  }, [dataSourceMode, periodMetrics, period, agents, sales, history, historySubmitted, count, teamId, campaignId, daysBack]);
}

export const LiveLeaderboard = memo(function LiveLeaderboard({ period = "day", count: countOverride }: { period?: RewardPeriod; count?: number } = {}) {
  const rows = useCloserRows(period, countOverride);
  const info = usePeriodInfo(period);
  const animate = useSettingsStore((s) => s.leaderboardAnimations);
  const size = useSettingsStore((s) => s.leaderboardSize);
  const style = useSettingsStore((s) => s.topPerformerStyle);
  const settingsCount = useSettingsStore((s) => s.leaderboardCount);
  const count = countOverride ?? settingsCount;
  const medals = style !== "minimal";
  const compact = size === "compact";
  const listRef = useRef<HTMLOListElement | null>(null);
  const cubGap = useCubClearance(listRef);

  // Remember previous ranks to flash closers who just moved up.
  const prevRanks = useRef(new Map<string, number>());
  const climbed = new Set<string>();
  for (const r of rows) {
    const before = prevRanks.current.get(r.agent.id);
    if (before !== undefined && r.rank < before) climbed.add(r.agent.id);
  }
  useEffect(() => {
    prevRanks.current = new Map(rows.map((r) => [r.agent.id, r.rank]));
  }, [rows]);

  // Narrow panel: rank · name (counts underneath) · rate. Wide panel (≥32rem): all five columns.
  const cols =
    "grid-cols-[2rem_minmax(0,1fr)_5rem] gap-x-2.5 @[32rem]:grid-cols-[2.25rem_minmax(0,1fr)_3.75rem_4.5rem_6rem] @[32rem]:gap-x-3";

  return (
    <section
      aria-label="Leaderboard"
      className="@container flex h-full flex-col overflow-hidden rounded-3xl border border-white/[0.08] bg-[var(--arena-panel-bg)] shadow-[0_30px_80px_-30px_rgb(var(--arena-accent-rgb)/0.45)] backdrop-blur-xl"
    >
      {/* Header */}
      <header className="relative flex items-center justify-between gap-3 overflow-hidden bg-gradient-to-r from-[#14263C] via-[#213852] to-[#14263C] border-b border-primary/30 px-5 py-4">
        <div className="pointer-events-none absolute -right-10 -top-16 h-40 w-40 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex min-w-0 items-center gap-3">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/20 bg-white/10">
            <Trophy className="h-5 w-5 text-gold drop-shadow-[0_0_8px_rgba(255,200,87,0.6)]" />
          </div>
          <div className="min-w-0">
            <h2 className="font-heading text-base font-extrabold leading-tight text-white @[32rem]:truncate @[32rem]:text-lg">Top Performer Leaderboard</h2>
            <p className="truncate text-xs text-white/75">Top {count} closers by validated leads, then submissions</p>
          </div>
        </div>
        <span
          role="status"
          aria-label={`Showing ${info.label.toLowerCase()}'s performance`}
          data-testid="board-period"
          className="relative shrink-0 rounded-full border border-white/25 bg-white/10 px-3.5 py-1.5 text-xs font-bold text-white"
        >
          {info.label}
        </span>
      </header>

      {/* Column headings */}
      <div className={cn("mx-3 mt-3 grid items-end rounded-xl border border-white/[0.06] bg-white/[0.04] px-3 py-2.5 text-[10px] font-bold uppercase leading-tight tracking-[0.08em] text-text-secondary", cols)}>
        <span>Rank</span>
        <span>Closer Name</span>
        <span className="hidden text-center @[32rem]:block">Submitted Leads</span>
        <span className="hidden text-center @[32rem]:block">Validated</span>
        <span>Policy Closed Rate</span>
      </div>

      <LayoutGroup>
        <ol
          ref={listRef}
          className={cn("min-h-0 flex-1 overflow-y-auto px-3 py-2.5 transition-[margin] duration-500", compact ? "space-y-1.5" : "space-y-2")}
          style={cubGap ? { marginBottom: cubGap } : undefined}
          data-testid="closer-rows"
          data-cub-clearance={cubGap || undefined}
        >
          {rows.map((r) => {
            const medal = medals && r.rank <= 3 ? MEDALS[r.rank - 1] : null;
            const rate = Math.round(r.rate);
            return (
              <motion.li
                key={r.agent.id}
                data-code={r.code}
                layout={animate ? "position" : false}
                transition={{ type: "spring", stiffness: 380, damping: 34 }}
                data-agent={r.agent.id}
                className={cn(
                  "relative grid items-center overflow-hidden rounded-xl border px-3",
                  cols,
                  compact ? "py-2" : "py-2.5",
                  !medal && "border-white/[0.06] bg-white/[0.025]",
                  climbed.has(r.agent.id) && "lb-climb",
                )}
                style={
                  medal
                    ? {
                        borderColor: medal.ring,
                        background: `linear-gradient(90deg, ${medal.tint}, rgba(255,255,255,0.02) 55%)`,
                        boxShadow: r.rank === 1 ? `0 0 28px -12px ${medal.glow}, inset 0 1px 0 rgba(255,255,255,0.05)` : "inset 0 1px 0 rgba(255,255,255,0.04)",
                      }
                    : undefined
                }
              >
                {medal && <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full" style={{ background: medal.bar, boxShadow: `0 0 10px ${medal.glow}` }} aria-hidden />}
                <span className="relative h-9 w-9">
                  <AgentEmoji agentId={r.agent.userCode || r.code || r.agent.id} name={r.agent.name} className="peer absolute inset-0 h-full w-full object-contain" />
                  <span
                    className={cn(
                      "absolute grid h-8 w-8 place-items-center rounded-full font-heading text-sm font-extrabold tabular peer-first:-bottom-1 peer-first:-right-1 peer-first:h-[18px] peer-first:w-[18px] peer-first:text-[10px]",
                      !medal && "bg-white/[0.06] text-text-secondary peer-first:bg-[#233650]",
                    )}
                    style={medal ? { background: medal.bg, color: medal.text, boxShadow: `0 0 14px ${medal.glow}` } : undefined}
                  >
                    {r.rank}
                  </span>
                </span>

                {/* Closer */}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className={cn("truncate font-bold text-white", r.rank <= 3 ? "text-[15px]" : "text-sm")} title={r.agent.name}>{r.agent.name}</span>
                    {r.rank === 1 && medals && <Crown className="h-4 w-4 shrink-0 fill-gold/30 text-gold" aria-label="Top closer" />}
                  </div>
                  <div className="truncate text-[11px] font-medium text-text-muted tabular">{r.code}</div>
                  <div className="mt-0.5 text-[11px] text-text-secondary tabular @[32rem]:hidden">
                    {r.counts.submitted} submitted · <span className="text-emerald-300">{formatSalesCount(r.counts.validated)} validated</span>
                  </div>
                  {/* Real earned cash for this period (PostgreSQL bonus_awards); hidden when none. */}
                  <EarnedBonus code={r.code} period={period} variant="row" />
                </div>

                {/* Submitted / Validated */}
                <span className="hidden text-center font-heading text-base font-bold text-white/90 tabular @[32rem]:block" data-col="submitted">{r.counts.submitted}</span>
                <span className="hidden justify-self-center rounded-lg bg-emerald-400/10 px-2.5 py-0.5 text-center font-heading text-lg font-extrabold text-emerald-300 tabular @[32rem]:block" data-col="validated">{formatSalesCount(r.counts.validated)}</span>

                {/* Closed rate */}
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white tabular" data-col="rate">{rate}%</div>
                  <div
                    className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10"
                    role="progressbar"
                    aria-valuenow={rate}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${r.agent.name} closed rate`}
                  >
                    <div
                      className="h-full rounded-full transition-[width] duration-700 ease-out"
                      style={{ width: `${Math.min(100, rate)}%`, background: rateColor(rate) }}
                    />
                  </div>
                </div>
              </motion.li>
            );
          })}
          {rows.length === 0 && (
            <li className="py-12 px-4 text-center">
              <p className="text-sm font-medium text-text-muted">
                No validated sales or submitted leads recorded for {info.label.toLowerCase()} yet.
              </p>
              <p className="mt-1 text-xs text-text-muted/60">
                Performance updates automatically as closers submit calls.
              </p>
            </li>
          )}
        </ol>
      </LayoutGroup>
    </section>
  );
});
