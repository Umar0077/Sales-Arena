import { describe, it, expect } from "vitest";
import { DEFAULT_HERO, heroOccurrence, nextHeroOccurrence, heroReportingDate, rankHeroes, validHeroEvent, validHeroDate, type HeroCandidate } from "@/shared/recognition/daily-hero";
import { heroCrownAnchor } from "@/frontend/components/celebrations/DailyHeroCelebration";
const candidate = (userCode: string, credited: number, submitted = 5): HeroCandidate => ({ userCode, agentId: userCode, name: userCode, credited, submitted, validated: 3, emojiUrl: null, bounds: null });
describe("Daily Hero calendar and ranking", () => {
  it("explains Dec 9 04:34 PKT: previous occurrence reports Dec 6, next reports Dec 7, latest completed preview is Dec 7", () => {
    const now = new Date("2026-12-09T04:34:00+05:00");
    expect(heroReportingDate(heroOccurrence(now), "America/New_York", "00:00")).toBe("2026-12-06");
    expect(heroReportingDate(nextHeroOccurrence(now), "America/New_York", "00:00")).toBe("2026-12-07");
    expect(heroReportingDate(now, "America/New_York", "00:00")).toBe("2026-12-07");
  });
  it("validates actual calendar dates and honors before/at the configured cutoff", () => {
    for (const date of ["2026-02-30", "2026-13-01", "invalid", "2026-12-07T00:00Z"]) expect(validHeroDate(date)).toBe(false);
    expect(validHeroDate("2026-12-07")).toBe(true);
    expect(heroReportingDate(new Date("2026-12-09T00:59Z"), "America/New_York", "20:00")).toBe("2026-12-06");
    expect(heroReportingDate(new Date("2026-12-09T01:00Z"), "America/New_York", "20:00")).toBe("2026-12-07");
  });
  it("defaults disabled and schedules precisely 05:50 PKT, Tuesday through Sunday", () => {
    expect(DEFAULT_HERO.enabled).toBe(false);
    const before = new Date("2026-12-09T00:49:59.999Z");
    expect(nextHeroOccurrence(before).toISOString()).toBe("2026-12-09T00:50:00.000Z");
    expect(heroOccurrence(new Date("2026-12-09T05:50:00+05:00")).toISOString()).toBe("2026-12-09T00:50:00.000Z");
    expect(nextHeroOccurrence(new Date("2026-12-09T00:50Z")).toISOString()).toBe("2026-12-10T00:50:00.000Z");
  });
  it.each(["2026-03-08", "2026-03-09", "2026-11-01", "2026-11-02"])("keeps schedule fixed across NY DST: %s", date => {
    const scheduled = new Date(date + "T00:50Z");
    expect(heroOccurrence(scheduled)).toEqual(scheduled.getUTCDay()===1 ? new Date(scheduled.getTime()-86400000) : scheduled);
    const expected = new Date(scheduled.getTime() - 2 * 86400000).toISOString().slice(0, 10);
    expect(heroReportingDate(scheduled, "America/New_York", "00:00")).toBe(expected);
  });
  it("never finalizes the open NY day; supports a local finalization delay", () => {
    const now = new Date("2026-12-09T00:50Z");
    expect(heroReportingDate(now, "America/New_York", "00:00")).toBe("2026-12-07");
    expect(heroReportingDate(now, "America/New_York", "20:00")).toBe("2026-12-06");
    expect(heroReportingDate(now, "Asia/Karachi", "05:00")).toBe("2026-12-08");
  });
  it("retains exact Daily credited ranking, then submitted, then stable identity", () => {
    const rows = [candidate("Z", 2, 8), candidate("B", 2.5, 4), candidate("A", 2.5, 4), candidate("C", 2.5, 7)];
    expect(rankHeroes(rows).map(c => c.userCode)).toEqual(["C", "A", "B", "Z"]);
    expect(rankHeroes([{ ...rows[0], validated: 0 }])).toEqual([]);
    expect(rows[0].credited).toBe(2);
  });
  it("rejects malformed/disabled/expired events", () => {
    expect(validHeroEvent(null as never)).toBe(false);
    expect(validHeroEvent({ id: "weekly-top:1" } as never)).toBe(false);
  });
  it("places crowns using source alpha bounds and object-contain letterboxing", () => {
    expect(heroCrownAnchor(null)).toEqual({ x: .5, y: .14, width: .3 });
    const wide = heroCrownAnchor({ x: .2, y: .1, width: .6, height: .8, aspect: 2 });
    expect(wide.x).toBeCloseTo(.5); expect(wide.y).toBeCloseTo(.318);
    const tall = heroCrownAnchor({ x: .1, y: .2, width: .8, height: .7, aspect: .5 });
    expect(tall.x).toBeCloseTo(.5); expect(tall.y).toBeCloseTo(.2315);
  });
});
