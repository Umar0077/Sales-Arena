// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AudienceReview } from "@/frontend/components/admin/rewards/AudienceReview";
import { RecoveryPanel } from "@/frontend/components/admin/rewards/RecoveryPanel";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/frontend/components/admin/admin-api", () => ({ adminApi: api }));

it("shows every monthly tier, keeps Senior-only rows read-only and previews a 35-credit recovery", async () => {
  const amounts = [250, 300, 350, 400, 450, 500, 550, 625, 700, 775, 850, 925, 1000];
  const programs = amounts.map((value, i) => {
    const salesRequired = 20 + i * 5;
    return {
      id: String(i), name: `Tier ${salesRequired}`, kind: "monthly", enabled: true, salesRequired,
      audience: [35, 65].includes(salesRequired) ? "senior" : "all", currency: "PKR", amount: value * 1000,
      existingAwards: { awards: 0, effectiveAmount: 0 },
    };
  });
  const cases = Array.from({ length: 39 }, (_, i) => `fixture-${i}`);
  api.mockResolvedValueOnce({ ok: true, data: {
    programs, rules: [], impact: { seniors: [], juniorsWhoStopQualifying: [], undesignatedWhoStopQualifying: [] },
  } }).mockResolvedValueOnce({ ok: true, data: {
    range: { from: "2026-12-01", to: "2026-12-31", timezone: "America/New_York" }, sales: 39, agents: 1,
    items: [{
      agentName: "Test Senior", userCode: "TEST", kind: "monthly", rewardGroup: "default", periodKey: "M:2026-12",
      source: "recovery", approvalCaseIds: cases, excluded: [],
      existing: { ...programs[2], programName: programs[2].name },
      proposed: { ...programs[3], programName: programs[3].name, creditedSales: 35, countedCaseIds: cases, incrementAmount: 50000, payableAmount: 400000 },
    }],
  } });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const el = document.createElement("div");
  const root = createRoot(el);
  const get = (id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  try {
    await act(async () => root.render(<><AudienceReview /><RecoveryPanel onCreated={vi.fn()} /></>));
    await act(async () => { await vi.runOnlyPendingTimersAsync(); });
    const rows = get("audience-programs").querySelectorAll("tbody tr");
    expect(rows).toHaveLength(13);
    programs.forEach((p, i) => {
      expect(rows[i].textContent).toContain(`${p.salesRequired} sales · PKR ${p.amount.toLocaleString("en-US")}`);
      expect(!!rows[i].querySelector("input")).toBe(p.audience === "all");
    });
    await act(async () => get("open-recovery").click());
    await act(async () => get("scan-run").click());
    expect(get("scan-item").textContent).toContain("35 credits · 39 validated");
    expect(get("scan-item").textContent).toContain("PKR 400,000 total");
    expect(get("scan-item").textContent).toContain("+PKR 50,000");
    expect((get("pick-item") as HTMLInputElement).checked).toBe(false);
    expect(api.mock.calls.map(([path]) => path)).toEqual(["/api/admin/programs/audience", "/api/admin/awards/recovery/scan"]);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
