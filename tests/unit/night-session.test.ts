import { describe, expect, it } from "vitest";
import { OFFICIAL_NIGHT_SCHEDULE, currentNightSession, nightSession, sessionContains, surroundingNightSessions } from "@/shared/recognition/night-session";

describe("official Karachi night-session boundaries (not production activation)", () => {
  it.each([7, 8, 9, 10, 11, 12])("December %i session closes next morning at exactly 05:50 PKT", day => {
    const date = `2026-12-${String(day).padStart(2,"0")}`;
    const session = nightSession(date,"18:00")!;
    expect(session.start).toBe(`${date}T13:00:00.000Z`);
    expect(session.end).toBe(`2026-12-${String(day+1).padStart(2,"0")}T00:50:00.000Z`);
    expect(sessionContains(session,new Date(session.start))).toBe(true);
    expect(sessionContains(session,new Date(Date.parse(session.start)-1))).toBe(false);
    expect(sessionContains(session,new Date(Date.parse(session.end)-1))).toBe(true);
    expect(sessionContains(session,new Date(session.end))).toBe(false);
    expect(currentNightSession(new Date(date+"T20:40:00+05:00"),"18:00")).toEqual(session);
  });
  it("has no Sunday-night session or Monday 05:50 ceremony", () => {
    expect(nightSession("2026-12-13","18:00")).toBeNull();
    expect(currentNightSession(new Date("2026-12-13T20:40:00+05:00"),"18:00")).toBeNull();
    expect(currentNightSession(new Date("2026-12-14T05:49:59+05:00"),"18:00")).toBeNull();
    const schedule = surroundingNightSessions(new Date("2026-12-14T05:50:00+05:00"),"18:00");
    expect(schedule.previous.startingDate).toBe("2026-12-12");
    expect(schedule.next.startingDate).toBe("2026-12-14");
  });
  it("keeps Wednesday night active across midnight; cutoff goes to history, never a daytime current winner", () => {
    const session = nightSession("2026-12-09","18:00");
    expect(currentNightSession(new Date("2026-12-10T01:00:00+05:00"),"18:00")).toEqual(session);
    const cutoff = new Date("2026-12-10T05:50:00+05:00");
    expect(currentNightSession(cutoff,"18:00")).toBeNull();
    expect(surroundingNightSessions(cutoff,"18:00").previous).toEqual(session);
    expect(currentNightSession(new Date("2026-12-10T17:59:59+05:00"),"18:00")).toBeNull();
    expect(currentNightSession(new Date("2026-12-10T18:00:00+05:00"),"18:00")?.startingDate).toBe("2026-12-10");
    expect(currentNightSession(new Date("2026-12-10T05:59:59+05:00"),"18:00")).toBeNull();
  });
  it("uses the confirmed official start with a distinct shift end", () => {
    expect(OFFICIAL_NIGHT_SCHEDULE).toMatchObject({confirmed:true,startTime:"18:00",cutoff:"05:50",shiftEnd:"06:00"});
    expect(nightSession("2026-12-09","19:30")?.start).toBe("2026-12-09T14:30:00.000Z");
    expect(()=>nightSession("2026-02-30","18:00")).toThrow();
    expect(()=>nightSession("2026-12-09","05:50")).toThrow();
    expect(()=>nightSession("2026-12-09","24:00")).toThrow();
  });
  it("uses Pakistan time independently of New York DST and calendar-year boundaries", () => {
    expect(nightSession("2026-03-09","18:00")?.start).toBe("2026-03-09T13:00:00.000Z");
    expect(nightSession("2026-11-02","18:00")?.start).toBe("2026-11-02T13:00:00.000Z");
    expect(nightSession("2026-12-31","18:00")?.end).toBe("2027-01-01T00:50:00.000Z");
  });
});
