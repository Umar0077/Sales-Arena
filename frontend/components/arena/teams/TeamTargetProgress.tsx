"use client";
import { useArenaTheme } from "@/frontend/theme/arena-theme";
import { useSettingsStore } from "@/frontend/stores/settings-store";
import { teamTargetProgress, type TeamTarget } from "@/shared/teams/targets";
import { formatPercent } from "@/shared/live/targets";

export function TeamTargetProgress({ rawValidated, target, color, animate = true }: {
  rawValidated?: number; target?: Pick<TeamTarget, "target" | "enabled"> | null; color: string; animate?: boolean;
}) {
  const { isChristmas } = useArenaTheme();
  const reduced = useSettingsStore(s => s.motion === "reduced");
  const p = teamTargetProgress(rawValidated, target);
  const accent = isChristmas ? "#E6BD65" : color;
  return <div className="relative mt-4 rounded-xl border border-white/10 bg-black/20 p-3 min-[1800px]:p-4" data-testid="team-target-progress">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <p className="text-xs font-bold uppercase tracking-wider text-text-secondary">Team target</p>
      {!target?.enabled ? <p className="text-sm text-text-secondary">Target Not Set</p> : !p ? <p className="text-sm text-text-secondary">Progress unavailable</p> : <>
        <p className="font-heading text-xl font-extrabold text-white tabular-nums min-[1800px]:text-2xl" data-testid="team-target-sales">{p.completed} / {p.target} <span className="text-sm">Sales</span></p>
        <p className="text-sm font-semibold text-text-secondary">{formatPercent(p.percent)} · Remaining: {p.remaining} Sales</p>
      </>}
    </div>
    {p?.target !== null && p?.target !== undefined && <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Team target progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100,p.percent ?? 0)} aria-valuetext={`${p.completed} of ${p.target} sales, ${formatPercent(p.percent)}`}>
      <div className={animate && !reduced ? "h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none" : "h-full rounded-full"} style={{ width:`${Math.min(100,p.percent ?? 0)}%`, background:accent }}/>
    </div>}
  </div>;
}
