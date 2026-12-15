"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useArenaStore } from "@/frontend/stores/arena-store";
import { useLiveStore } from "@/frontend/stores/live-store";
import { useSettingsStore } from "@/frontend/stores/settings-store";
import { useArenaMode } from "@/frontend/stores/arena-mode-store";
import { useTeamStandings } from "@/frontend/hooks/use-team-standings";
import { arenaBus } from "@/frontend/events/bus";
import { AgentEmoji } from "@/frontend/components/celebrations/AgentEmoji";
import { useSpinBoardStore } from "@/frontend/stores/spin-board-store";
import { useRewardsStore } from "@/frontend/stores/rewards-store";
import { useArenaTheme } from "@/frontend/theme/arena-theme";
import type { PeriodMetrics } from "@/shared/mock-api/schema";
export interface NewsItem {
    id: string;
    text: string;
    agentId?: string;
    name?: string;
}
export function periodNews(periods: Partial<Record<"day" | "week" | "month", PeriodMetrics>> | undefined, target: number | null): NewsItem[] {
    const items: NewsItem[] = [];
    const day = periods?.day?.summary;
    if (day) {
        if (day.rawValidated !== undefined)
            items.push({ id: "actual", text: `TODAY • ${day.rawValidated} validated transactions` });
        items.push({ id: "credits", text: `PERFORMANCE • ${day.validated} credited sales` });
        if (target !== null)
            items.push({ id: "target", text: `DAILY TARGET • ${target} credits • ${Math.max(0, target - day.validated)} remaining` });
    }
    for (const [period, label] of [["day", "DAILY"], ["week", "WEEKLY"], ["month", "MONTHLY"]] as const) {
        const rows = periods?.[period]?.closers ?? [];
        const max = Math.max(0, ...rows.map(r => r.counts.validated));
        const leaders = rows.filter(r => max > 0 && r.counts.validated === max);
        if (leaders.length)
            items.push({ id: period, text: `${label} LEADER${leaders.length > 1 ? "S (TIED)" : ""} • ${leaders.map(r => r.agent.name).join(" / ")} • ${max} credits` });
    }
    return items;
}
export function TickerStrip({ items, speed = 45, preview = false }: {
    items: NewsItem[];
    speed?: number;
    preview?: boolean;
}) {
    const reduced = useSettingsStore(s => s.motion === "reduced");
    const { isChristmas } = useArenaTheme();
    const stripRef = useRef<HTMLElement>(null);
    const copyRef = useRef<HTMLDivElement>(null);
    const [measuredWidth, setMeasuredWidth] = useState(0);
    useEffect(() => {
        const strip = stripRef.current;
        const copy = copyRef.current;
        if (!strip || !copy) return;
        const root = document.documentElement;
        const previous = root.style.getPropertyValue("--arena-ticker-height");
        const measure = () => {
            setMeasuredWidth(copy.getBoundingClientRect().width);
            if (!preview) root.style.setProperty("--arena-ticker-height", `${strip.getBoundingClientRect().height}px`);
        };
        measure();
        // CSS size, fonts and viewport changes must also move the mascot/safe area.
        const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
        observer?.observe(strip); observer?.observe(copy);
        window.addEventListener("resize", measure);
        return () => {
            observer?.disconnect();
            window.removeEventListener("resize", measure);
            if (!preview) {
                if (previous) root.style.setProperty("--arena-ticker-height", previous);
                else root.style.removeProperty("--arena-ticker-height");
            }
        };
    }, [preview]);
    const width = items.reduce((n, i) => n + i.text.length * 11 + 70, 0);
    return <aside ref={stripRef} data-reduced-motion={reduced || undefined} className={preview ? "arena-ticker arena-ticker-preview" : "arena-ticker"} data-testid="live-ticker" aria-label={preview ? "Sample ticker preview" : "Live Arena news"}>
    <b>{preview ? "SAMPLE PREVIEW" : "LIVE ARENA"}</b><div className="arena-ticker-window" tabIndex={0} role="region" aria-label="Live arena ticker"><div className="arena-ticker-track" style={{ animationName: reduced ? "none" : undefined, animationDuration: `${Math.max(20, (isChristmas && measuredWidth > 0 ? measuredWidth : width) / speed)}s` }}>
    {[0, 1].map(copy => <div ref={copy === 0 ? copyRef : undefined} className="arena-ticker-copy" key={copy} aria-hidden={copy === 1}>{items.map(item => <span key={item.id}>{item.agentId && <AgentEmoji agentId={item.agentId} name={item.name || "Agent"} className="ticker-emoji"/>}{item.text}</span>)}</div>)}
    </div></div></aside>;
}
export function LiveTicker() {
    const enabled = useSettingsStore(s => s.tickerEnabled);
    const modes = useSettingsStore(s => s.tickerModes);
    const mode = useArenaMode();
    return enabled && modes?.[mode] ? <LiveTickerData /> : null;
}
function LiveTickerData() {
    const speed = useSettingsStore(s => s.tickerSpeed);
    const periods = useArenaStore(s => s.periodMetrics);
    const agents = useArenaStore(s => s.agents);
    const sales = useArenaStore(s => s.sales);
    const winners = useSpinBoardStore(s => s.winners);
    const awards = useRewardsStore(s => s.awards);
    const live = useLiveStore(s => s.live);
    const target = useLiveStore(s => s.targets.day);
    const { data: teams } = useTeamStandings("day");
    const [updates, setUpdates] = useState<NewsItem[]>([]);
    useEffect(() => {
        const put = (item: NewsItem) => setUpdates(old => [item, ...old.filter(i => i.id !== item.id)].slice(0, 8));
        const off = arenaBus.on("celebration:enqueue", ({ event: e }) => { if (!e.preview)
            put({ id: e.id, text: `${e.headline} • ${e.agentName || e.subline}`, agentId: e.agentId || undefined, name: e.agentName || undefined }); });
        const offSpin = arenaBus.on("spin:completed", ({ spin }) => put({ id: spin.id, text: `SPIN WINNER • ${useArenaStore.getState().agents.find(a => a.id === spin.agentId)?.name || "Agent"} • ${spin.rewardTitle}` }));
        return () => { off(); offSpin(); };
    }, []);
    const items = useMemo(() => {
        if (live !== true)
            return [];
        const out = periodNews(periods, target);
        const latest = [...sales].filter(s => s.status === "approved").sort((a, b) => (b.approvedAt || b.createdAt).localeCompare(a.approvedAt || a.createdAt))[0];
        if (latest) {
            const agent = agents.find(a => a.id === latest.agentId);
            out.unshift({ id: "latest", text: `LATEST SALE • ${latest.closerName || agent?.name || "Validated sale"}`, agentId: agent?.userCode || latest.closerCode || latest.agentId, name: latest.closerName || agent?.name });
        }
        if (teams?.teams.some(t => t.rawValidated !== undefined))
            out.push({ id: "teams", text: `TEAMS TODAY • ${teams.teams.filter(t => t.rawValidated !== undefined).map(t => `${t.name}: ${t.rawValidated} transactions`).join(" • ")}` });
        const spin = winners[0];
        if (spin) out.push({id:spin.id,text:`SPIN WINNER • ${spin.name} • ${spin.reward_title}`});
        for (const a of [...awards].filter(a => a.announce === true).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 2))
            out.push({ id: a.id, text: `BONUS AWARDED • ${a.agentName} • ${a.prizeLabel || `${a.currency || ""} ${a.amount}`}` });
        return [...new Map([...updates, ...out].map(i => [i.id, i])).values()];
    }, [periods, target, sales, agents, teams, winners, awards, updates, live]);
    return <TickerStrip items={items.length ? items : [{ id: "waiting", text: "Awaiting verified live updates" }]} speed={speed}/>;
}
