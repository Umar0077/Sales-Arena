import { describe, expect, it } from "vitest";
import { targetStatusDisplay } from "@/frontend/features/targets/progress-display";

describe("Admin target status display (never NaN% / Infinity%)", () => {
  it("no target configured: neutral 'Not set', 0 bar", () => {
    for (const goal of [undefined, null, NaN, "8", Infinity, -3]) {
      const r = targetStatusDisplay(5, goal);
      expect(r).toMatchObject({ isSet: false, percent: 0, label: "Not set" });
    }
  });
  it("zero target is 'not set', not a division by zero", () => {
    expect(targetStatusDisplay(4, 0)).toMatchObject({ isSet: false, label: "Not set", percent: 0 });
  });
  it("valid positive target keeps the existing rounded percentage", () => {
    expect(targetStatusDisplay(3, 8)).toMatchObject({ isSet: true, percent: 38, label: "38%", targetText: "Target: 8 sales" });
  });
  it("zero sales with a valid target is a real 0%", () => {
    expect(targetStatusDisplay(0, 8)).toMatchObject({ isSet: true, percent: 0, label: "0%" });
  });
  it("sales above target cap the bar at 100%", () => {
    expect(targetStatusDisplay(20, 8)).toMatchObject({ percent: 100, label: "100%" });
  });
  it("missing or invalid sales values count as zero", () => {
    for (const sold of [undefined, null, NaN, "x", -2, Infinity]) {
      const r = targetStatusDisplay(sold, 8);
      expect(r.label).not.toMatch(/NaN|Infinity/);
      expect(r.percent).toBeGreaterThanOrEqual(0);
      expect(r.percent).toBeLessThanOrEqual(100);
    }
  });
});
