"use client";
import type { CSSProperties } from "react";
import { Crown } from "lucide-react";
import { AgentEmoji } from "./AgentEmoji";
import { CubCharacter } from "../cub/CubCharacter";
import { useArenaTheme } from "@/frontend/theme/arena-theme";
import { useReducedMotion } from "@/frontend/performance/reduced-motion";
import type { HeroCandidate, HeroEvent } from "@/shared/recognition/daily-hero";
import "../cub/arena-cub.css";
import "./daily-hero.css";

/** Coordinates in a square object-contain frame, including transparent source padding. */
export function heroCrownAnchor(bounds: HeroCandidate["bounds"]) {
  if (!bounds) return { x: 0.5, y: 0.14, width: 0.3 };
  const w = Math.min(1, bounds.aspect), h = Math.min(1, 1 / bounds.aspect);
  return { x: (1 - w) / 2 + (bounds.x + bounds.width / 2) * w,
    y: (1 - h) / 2 + (bounds.y + 0.045 * bounds.height) * h,
    width: Math.max(0.15, Math.min(0.4, bounds.width * w * 0.39)) };
}
export function DailyHeroCelebration({ hero, christmas, preview = false }: { hero: HeroEvent; christmas?: boolean; preview?: boolean }) {
  const { isChristmas } = useArenaTheme();
  const reduced = useReducedMotion();
  const winner = hero.snapshot.winner;
  if (!winner) return null;
  const anchor = heroCrownAnchor(winner.bounds);
  return <section className="daily-hero" data-testid="daily-hero-ceremony" data-christmas={christmas ?? isChristmas} data-reduced={reduced} data-crown={hero.config.crown} role="dialog" aria-modal="true" aria-label={`Hero of the Day: ${winner.name}`} style={{ "--hero-duration": `${hero.config.duration}s` } as CSSProperties}>
    <div className="hero-halo" aria-hidden />
    <div className="hero-content">
      <p className="hero-eyebrow">{preview ? "ADMIN PREVIEW / NO LIVE ANNOUNCEMENT" : "EXCELLENCE, RECOGNIZED"}</p>
      <h1>HERO OF THE DAY</h1>
      <p className="hero-subtitle">Daily Top Scorer</p>
      <div className="hero-stage">
        <div className="hero-presenter" aria-hidden><CubCharacter santa={christmas ?? isChristmas} /></div>
        <div className="hero-portrait" data-testid="hero-portrait">
          <AgentEmoji agentId={winner.agentId} name={winner.name} url={winner.emojiUrl} className="hero-emoji" fallback={<div className="hero-fallback" data-testid="hero-fallback"><Crown /><span>{winner.name.split(" ").map(n => n[0]).slice(0, 2).join("")}</span></div>} />
          {hero.config.crown && <div className="hero-crown" data-testid="hero-crown" style={{ left: `${anchor.x * 100}%`, top: `${anchor.y * 100}%`, width: `${anchor.width * 100}%` }}>
            <svg viewBox="0 0 160 110" aria-label="Golden crown" role="img"><defs><linearGradient id={`gold-${preview ? "preview" : "live"}`} x2="0.6" y2="1"><stop stopColor="#fff6bc"/><stop offset=".45" stopColor="#ffcf57"/><stop offset="1" stopColor="#aa6818"/></linearGradient></defs><path d="M20 81 10 25 48 48 80 8 112 48 150 25 140 81Z" fill={`url(#gold-${preview ? "preview" : "live"})`} stroke="#fff0a3" strokeWidth="3"/><rect x="20" y="82" width="120" height="19" rx="7" fill="#dfac39" stroke="#ffefac" strokeWidth="3"/><path d="m80 49 9 13-9 13-9-13Z" fill="#c43d48"/><circle cx="10" cy="24" r="6" fill="#fff0a3"/><circle cx="80" cy="8" r="6" fill="#fff0a3"/><circle cx="150" cy="24" r="6" fill="#fff0a3"/></svg>
          </div>}
          {hero.config.crown && <div className="hero-sparkles" aria-hidden>{Array.from({ length: 12 }, (_, i) => <i key={i} style={{ "--i": i } as CSSProperties}>✦</i>)}</div>}
        </div>
      </div>
      <h2>{winner.name}</h2>
      <div className="hero-stats"><div><span>Submitted Sales</span><strong data-testid="hero-submitted" style={winner.submitted === null ? {fontSize:"clamp(16px, 1.5vw, 40px)"} : undefined}>{winner.submitted ?? "Unavailable"}</strong></div><div><span>Validated Sales</span><strong data-testid="hero-validated">{winner.validated}</strong></div></div>
      <p className="hero-date">{hero.snapshot.date} <span>·</span> {hero.snapshot.timezone} <span>·</span> {hero.snapshot.periodKind === "night-session" ? "Night session · Credits then user_code" : "Completed reporting day"}</p>
    </div>
  </section>;
}
