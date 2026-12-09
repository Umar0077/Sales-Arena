/** Official business schedule confirmed by the operator; confirmation does not enable ceremonies. */
export const OFFICIAL_NIGHT_SCHEDULE = {
  timezone: "Asia/Karachi",
  startTime: "18:00",
  confirmed: true,
  startWeekdays: [1, 2, 3, 4, 5, 6],
  cutoff: "05:50",
  shiftEnd: "06:00",
} as const;

export interface NightSession {
  startingDate: string;
  label: string;
  timezone: "Asia/Karachi";
  start: string;
  end: string;
}

function dateOnly(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date + "T12:00:00Z")) && new Date(date + "T12:00:00Z").toISOString().slice(0, 10) === date;
}
function offsetDate(date: string, days: number): string {
  return new Date(Date.parse(date + "T12:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
}
function pakistanDate(now: Date): string {
  if (!Number.isFinite(now.getTime())) throw new Error("Invalid session clock");
  // Asia/Karachi has no DST; UTC+05:00 is explicit, independent of the host timezone.
  return new Date(now.getTime() + 5 * 60 * 60_000).toISOString().slice(0, 10);
}

/** Starting-date selection, not the New York reporting date. Sunday has no session. */
export function nightSession(startingDate: string, startTime: string): NightSession | null {
  if (!dateOnly(startingDate)) throw new Error("Invalid session starting date");
  if (!/^(1[2-9]|2[0-3]):[0-5]\d$/.test(startTime)) throw new Error("Session start must be an explicit evening time, 12:00–23:59 PKT");
  const weekday = new Date(startingDate + "T12:00:00Z").getUTCDay();
  if (weekday === 0) return null;
  return {
    startingDate,
    label: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][weekday] + " Night Session",
    timezone: "Asia/Karachi",
    start: new Date(`${startingDate}T${startTime}:00+05:00`).toISOString(),
    end: new Date(`${offsetDate(startingDate, 1)}T05:50:00+05:00`).toISOString(),
  };
}

/** Half-open validation interval. Ingestion time must never replace validated_at. */
export function sessionContains(session: NightSession, validatedAt: Date): boolean {
  return validatedAt.getTime() >= Date.parse(session.start) && validatedAt.getTime() < Date.parse(session.end);
}

/** During the daytime gap there is no current session; the previous winner is history only. */
export function currentNightSession(now: Date, startTime: string): NightSession | null {
  const date = pakistanDate(now);
  for (const startingDate of [date, offsetDate(date, -1)]) {
    const session = nightSession(startingDate, startTime);
    if (session && sessionContains(session, now)) return session;
  }
  return null;
}

/** Due occurrence for recovery and next occurrence for scheduling; Monday 05:50 is absent. */
export function surroundingNightSessions(now: Date, startTime: string): { previous: NightSession; next: NightSession } {
  const date = pakistanDate(now);
  const sessions: NightSession[] = [];
  for (let days = -8; days <= 8; days++) {
    const session = nightSession(offsetDate(date, days), startTime);
    if (session) sessions.push(session);
  }
  return {
    previous: sessions.filter(s => Date.parse(s.end) <= now.getTime()).at(-1)!,
    next: sessions.find(s => Date.parse(s.end) > now.getTime())!,
  };
}
