"use client";

import { memo } from "react";
import { AgentEmoji } from "@/frontend/components/celebrations/AgentEmoji";
import { motion, LayoutGroup } from "motion/react";
import { Crown, Trophy, Medal, Users } from "lucide-react";
import type { CloserRow } from "@/shared/sales/leads";
import { formatSalesCount } from "@/shared/sales/weighting";
import { useReducedMotion } from "@/frontend/performance/reduced-motion";
import { useSettingsStore } from "@/frontend/stores/settings-store";
import { cn } from "@/shared/utils";
import { useArenaTheme } from "@/frontend/theme/arena-theme";
import { EarnedBonus } from "@/frontend/components/arena/EarnedBonus";

const LEGACY_PLACES = [
  { label: "1ST", name: "Gold", icon: Crown, color: "#FFC857", ring: "rgba(255,200,87,0.6)", glow: "rgba(255,200,87,0.35)", grad: "linear-gradient(135deg, #FFE08A, #E8A317)", tint: "rgba(255,200,87,0.13)" },
  { label: "2ND", name: "Silver", icon: Trophy, color: "#D7DEEA", ring: "rgba(215,222,234,0.45)", glow: "rgba(215,222,234,0.2)", grad: "linear-gradient(135deg, #F1F4FA, #9AA4B6)", tint: "rgba(215,222,234,0.08)" },
  { label: "3RD", name: "Bronze", icon: Medal, color: "#E0915A", ring: "rgba(224,145,90,0.5)", glow: "rgba(224,145,90,0.25)", grad: "linear-gradient(135deg, #F2B27D, #B4652E)", tint: "rgba(224,145,90,0.1)" },
];
/** Midnight Royal finishes: polished gold, brushed silver, burnished bronze. */
const ROYAL_PLACES = [
  { label: "1ST", name: "Gold", icon: Crown, color: "#F6D98B", ring: "rgba(246,217,139,0.65)", glow: "rgba(212,175,55,0.38)", grad: "linear-gradient(145deg, #FFF0C7 0%, #F6D98B 28%, #D4AF37 62%, #9A7420 100%)", tint: "rgba(212,175,55,0.15)" },
  { label: "2ND", name: "Silver", icon: Trophy, color: "#DCE6F2", ring: "rgba(220,230,242,0.5)", glow: "rgba(168,192,216,0.26)", grad: "linear-gradient(145deg, #FFFFFF 0%, #DCE6F2 30%, #A8C0D8 65%, #6F86A0 100%)", tint: "rgba(168,192,216,0.10)" },
  { label: "3RD", name: "Bronze", icon: Medal, color: "#E3A56B", ring: "rgba(227,165,107,0.55)", glow: "rgba(184,115,51,0.30)", grad: "linear-gradient(145deg, #F6C593 0%, #E3A56B 30%, #B87333 65%, #7A4A1F 100%)", tint: "rgba(184,115,51,0.11)" },
];


type Tier = "daily" | "weekly" | "monthly";
const LEADER_WORD: Record<Tier, string> = { daily: "WEEK LEADER", weekly: "WEEKLY CHAMPION", monthly: "MONTHLY CHAMPION" };

/**
 * Gold / silver / bronze podium for the top closers of a period (ranking unchanged: validated sales, then submitted
 * leads). Adapts to how many closers there are: one → a centred champion card, two → a balanced pair, three → the
 * full podium. Never shows placeholders. Someone with no validated sale is never called a validated-sales champion,
 * and a tie on validated sales decided by submitted leads says so.
 */
export const TopPerformersPodium = memo(function TopPerformersPodium({
  rows,
  title,
  subtitle,
  testId,
  bonusPeriod,
  tier = "weekly",
}: {
  rows: CloserRow[];
  title: string;
  subtitle: string;
  testId?: string;
  bonusPeriod?: "day" | "week" | "month";
  tier?: Tier;
}) {
  const reduced = useReducedMotion();
  const animate = useSettingsStore((s) => s.leaderboardAnimations) && !reduced;
  const { isChristmas } = useArenaTheme();
  const PLACES = isChristmas ? LEGACY_PLACES : ROYAL_PLACES;
  const top = rows.slice(0, 3);
  const n = top.length;
  const monthly = tier === "monthly";
  // Display order: 3 → 2nd, 1st, 3rd (champion in the centre); 2 → 1st, 2nd; 1 → the champion alone.
  const order = n === 3 ? [1, 0, 2] : n === 2 ? [0, 1] : [0];

  const tagFor = (r: CloserRow, idx: number): string => {
    if (r.counts.validated === 0) return "LEADING ON SUBMITTED LEADS";
    const next = top[idx + 1];
    const prev = top[idx - 1];
    if ((next && next.counts.validated === r.counts.validated) || (prev && prev.counts.validated === r.counts.validated)) {
      return idx === 0 ? "AHEAD ON SUBMITTED LEADS" : `${PLACES[idx].name.toUpperCase()} · TIE ON VALIDATED`;
    }
    return idx === 0 ? LEADER_WORD[tier] : `${PLACES[idx].name.toUpperCase()} FINALIST`;
  };

  return (
    <section
      aria-label={title}
      data-testid={testId}
      data-count={n}
      data-royal={isChristmas ? undefined : "true"}
      data-tier={tier}
      data-motion={animate ? "on" : "off"}
      className="period-podium"
    >
      <div className={cn("ac-podium-spot", monthly && "ac-podium-spot--monthly")} aria-hidden />
      <div className="podium-header">
        <Trophy aria-hidden />
        <div className="min-w-0">
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
        {n > 0 && n < 3 && <span><Users size={15} /> {n} ranked closer{n === 1 ? "" : "s"} so far</span>}
      </div>

      {n === 0 ? (
        <div className="ac-empty relative">
          <span className="ac-empty__icon"><Trophy className="h-5 w-5 text-gold" /></span>
          <p className="text-sm font-semibold text-text-secondary">No validated sales yet.</p>
          <p className="text-xs text-text-muted">The podium fills as soon as the first sale is validated.</p>
        </div>
      ) : (
        <LayoutGroup>
          <ol className="podium-places">
            {order.map((idx) => {
              const r = top[idx];
              const p = PLACES[idx];
              const champ = idx === 0;
              const rate = Math.round(r.rate);
              const Icon = r.counts.validated === 0 && champ ? Users : p.icon;
              return (
                <motion.li
                  key={r.agent.id}
                  layout={animate ? "position" : false}
                  transition={{ type: "spring", stiffness: 320, damping: 30 }}
                  data-rank={idx + 1}
                  data-code={r.code}
                  className="podium-place"
                  style={{
                    "--medal": p.color, "--finish": p.grad, "--ring": p.ring, "--halo": p.glow, "--tint": p.tint,
                  } as React.CSSProperties}
                >
                  {champ && <span className="ac-champ-ring" aria-hidden />}
                  {champ && r.counts.validated > 0 && <span className="ac-champ-sheen" aria-hidden />}
                  <div className="podium-crest">
                    <Laurels />
                    <Icon className="podium-insignia" aria-hidden />
                    <div className="podium-portrait">
                      <AgentEmoji
                        agentId={r.agent.userCode || r.code || r.agent.id}
                        name={r.agent.name}
                        className="size-full object-contain"
                        fallback={r.agent.initials}
                      />
                    </div>
                    <span className="podium-place-number" aria-label={p.label}>{idx + 1}</span>
                  </div>
                  <div className="podium-identity">
                    <h3 title={r.agent.name}>{r.agent.name}</h3>
                    <p><span>{r.code}</span> <span data-testid="podium-standing">{tagFor(r, idx)}</span></p>
                  </div>
                  <div className="podium-results">
                    <div className="podium-scores">
                      <div><strong data-col="submitted">{r.counts.submitted}</strong>Submitted</div>
                      <div><strong data-col="validated">{formatSalesCount(r.counts.validated)}</strong>Validated</div>
                      <div><strong data-col="rate">{rate}%</strong>Closed rate</div>
                    </div>
                    <div className="podium-rate"><span style={{ width: `${Math.min(100, rate)}%` }} /></div>
                    {bonusPeriod && <EarnedBonus code={r.code} period={bonusPeriod} variant="podium" />}
                  </div>
                </motion.li>
              );
            })}
          </ol>
        </LayoutGroup>
      )}
    </section>
  );
});

/** Mirror a single branch around the portrait so both sides share the medal finish. */
function Laurels() {
  return (
    <svg className="podium-laurels" viewBox="0 0 180 106" fill="currentColor" aria-hidden>
      {[1, -1].map((direction) => (
        <g key={direction} transform={direction === 1 ? undefined : "translate(180) scale(-1 1)"}>
          <path d="M61 102Q6 81 24 26" stroke="currentColor" strokeWidth="1.5" fill="none" />
          <path d="M22 37Q19 20 37 10Q35 24 22 37M19 52Q7 43 11 24Q22 34 19 52M20 52Q22 37 35 31Q33 44 20 52M22 68Q8 63 4 45Q19 52 22 68M23 67Q19 53 32 43Q33 57 23 67M30 82Q12 80 6 64Q22 67 30 82M31 80Q23 67 34 55Q38 69 31 80M44 94Q26 96 17 84Q32 80 44 94M43 92Q32 83 39 69Q47 82 43 92M62 101Q46 110 34 99Q48 95 62 101M59 100Q47 95 48 82Q58 88 59 100" />
        </g>
      ))}
    </svg>
  );
}
