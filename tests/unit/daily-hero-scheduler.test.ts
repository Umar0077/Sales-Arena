import { it, expect, vi, afterEach } from "vitest";
const mocks = vi.hoisted(() => ({ query: vi.fn().mockResolvedValue({ rows: [] }), run: vi.fn().mockResolvedValue("disabled-or-before-activation"), relay: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/database/client", () => ({ getDbPool: () => ({ query: mocks.query }) }));
vi.mock("@/backend/recognition/daily-hero", () => ({ runDailyHero: mocks.run }));
vi.mock("@/backend/events/pg-bus", () => ({ startPgEventBus: mocks.relay }));
import { startDailyHeroScheduler } from "@/backend/recognition/daily-hero-scheduler";
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); delete (globalThis as Record<symbol, unknown>)[Symbol.for("sales_arena.daily_hero_scheduler")]; vi.clearAllMocks(); });
it("boots independently of browsers, maintains heartbeat and wakes at the exact PKT deadline without overlapping timers", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-09T00:49:43.000Z"));
  startDailyHeroScheduler(); startDailyHeroScheduler();
  await vi.advanceTimersByTimeAsync(0);
  expect(mocks.run).toHaveBeenCalledTimes(1); expect(mocks.relay).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(16999); expect(mocks.run).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1); expect(mocks.run).toHaveBeenCalledTimes(2);
  expect(new Date().toISOString()).toBe("2026-12-09T00:50:00.000Z");
  await vi.advanceTimersByTimeAsync(30000); expect(mocks.run).toHaveBeenCalledTimes(3);
  expect(mocks.query).toHaveBeenCalledTimes(3);
});
