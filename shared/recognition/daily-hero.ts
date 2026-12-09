import { OFFICIAL_NIGHT_SCHEDULE } from "./night-session";
export const HERO_EVENT = "arena.recognition.daily_hero";
export const HERO_KEY = "recognition.daily_hero";
export const HERO_WINDOW_MS = 10 * 60_000;
export interface HeroConfig {
  enabled: boolean;
  enabledAt: string | null;
  duration: number;
  trumpet: boolean;
  crown: boolean;
  /** Earliest local time at which yesterday's calendar day is considered finalized. */
  cutoff: string; // retained for legacy snapshot compatibility
  sessionStart?: string;
  scheduleConfirmed?: boolean;
}
export const DEFAULT_HERO: HeroConfig = { enabled: false, enabledAt: null, duration: 16, trumpet: true, crown: true, cutoff: "00:00", sessionStart: OFFICIAL_NIGHT_SCHEDULE.startTime, scheduleConfirmed: OFFICIAL_NIGHT_SCHEDULE.confirmed };
export interface HeroCandidate {
  agentId: string; userCode: string; name: string; submitted: number | null; validated: number; credited: number;
  emojiUrl: string | null;
  /** Normalized opaque artwork bounds; immutable asset bytes are never modified. */
  bounds: { x: number; y: number; width: number; height: number; aspect: number } | null;
}
export interface HeroSnapshot {
  periodKind?: "night-session";
  date: string; timezone: string; start: string; end: string; calculatedAt: string;
  candidates: HeroCandidate[]; winner: HeroCandidate | null;
  tieBreak: string; freshness: { upstreamFetchedAt: string; lastStoredSale: string | null };
}
export interface HeroEvent {
  id: string; scheduledAt: string; expiresAt: string; snapshot: HeroSnapshot; config: HeroConfig;
}
export function shiftDate(date: string, days: number) {
  return new Date(Date.parse(date + "T12:00:00Z") + days * 86400000).toISOString().slice(0, 10);
}
export function localDateTime(now: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const p = (type: string) => parts.find(v => v.type === type)!.value;
  return { date: `${p("year")}-${p("month")}-${p("day")}`, time: `${p("hour")}:${p("minute")}` };
}
/** Karachi has no DST. Use its explicit offset after deriving its IANA calendar date. */
export function heroOccurrence(now: Date): Date {
  const date = localDateTime(now, "Asia/Karachi").date;
  const today = new Date(date + "T05:50:00+05:00");
  const due = today > now ? new Date(shiftDate(date, -1) + "T05:50:00+05:00") : today;
  return due.getUTCDay() === 1 ? new Date(due.getTime() - 86400000) : due;
}
export function nextHeroOccurrence(now: Date): Date {
  let next = new Date(heroOccurrence(now).getTime() + 86400000);
  if (next.getUTCDay() === 1) next = new Date(next.getTime() + 86400000);
  return next;
}
export function heroReportingDate(scheduled: Date, timezone: string, cutoff: string): string {
  const local = localDateTime(scheduled, timezone);
  return shiftDate(local.date, local.time >= cutoff ? -1 : -2);
}
/** Calendar-only Admin selection; never coerce invalid dates such as February 30. */
export function validHeroDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date + "T12:00:00Z")) && new Date(date + "T12:00:00Z").toISOString().slice(0, 10) === date;
}
export function rankHeroes(candidates: HeroCandidate[]) {
  // Existing Daily Arena priority: exact credits, submitted. Stable code resolves remaining ties.
  return [...candidates].filter(c => c.validated > 0).sort((a, b) => b.credited - a.credited || (b.submitted ?? 0) - (a.submitted ?? 0) || (a.userCode < b.userCode ? -1 : a.userCode > b.userCode ? 1 : 0));
}
export function validHeroEvent(event: HeroEvent, now = Date.now()) {
  return Boolean(event?.id?.startsWith("daily-hero:") && event.snapshot?.winner && event.config?.enabled && Date.parse(event.scheduledAt) <= now && Date.parse(event.expiresAt) > now);
}
