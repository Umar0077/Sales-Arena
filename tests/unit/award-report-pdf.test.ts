import PDFDocument from "pdfkit";
import { afterEach, expect, it, vi } from "vitest";
import { renderAwardReport } from "@/backend/rewards/award-report-pdf";
import type { AwardReport, ReportAward } from "@/shared/rewards/award-report";

const award: ReportAward = {
  id: "tier:TEST-1:M:2026-11:1", n: 1, agentId: "1", userCode: "TEST-1", agentName: "Test Senior",
  kind: "monthly", periodKey: "M:2026-11", periodLabel: "Nov 2026", programId: "tier", programName: "November tier",
  rewardType: "cash", prizeLabel: "", validatedAtAward: 35, salesRequired: 35, currency: "PKR",
  amount: "400000.35", previousAmount: "350000.00", incrementAmount: "50000.35", payableAmount: "50000.35",
  status: "paid", displayStatus: "paid", statusNote: null, statusChangedBy: null, triggerCaseId: null,
  source: "recovery", recoveryReason: null, recoveredBy: null, recoveredAt: null, programRevision: 1, announce: false,
  createdAt: "2026-12-02T08:00:00Z", paidAt: "2026-12-11T01:00:00Z", statusChangedAt: "2026-12-11T01:00:00Z",
  tierPolicy: "highest_tier", rewardGroup: "default", effective: true,
  supersededBy: null, supersededAt: null, supersededByName: null, supersedesId: "lower-tier",
};

const report: AwardReport = {
  filters: { month: "2026-11", months: 1, kind: "monthly", status: "paid", search: "", userCode: "TEST-1",
    audience: "senior", sort: "period", direction: "asc", page: 1, pageSize: 25 },
  years: [2026], currentMonth: "2026-12", periodLabel: "November 2026", timezone: "America/New_York",
  generatedAt: "2026-12-21T12:30:00Z", agents: [{ agentName: award.agentName, userCode: award.userCode }],
  awards: [award],
  totals: { count: 1, uniqueAgents: 1, paidCount: 1, supersededCount: 0, cancelledCount: 0, reversedCount: 0,
    paid: "400000.35", paidPayable: "50000.35", outstanding: "0.00", superseded: "0.00", cancelled: "0.00",
    reversed: "0.00", cash: "400000.35" },
};

afterEach(() => { vi.restoreAllMocks(); });

it("prints the filtered report, exact entitlement, payable portion and recorded dates in business time", async () => {
  const text = vi.spyOn(PDFDocument.prototype, "text");
  const pdf = await renderAwardReport(report);
  const printed = text.mock.calls.map(([value]) => value).join("\n");
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  expect(printed).toContain("November 2026");
  expect(printed).toContain("Fulfilled / paid / Senior / Test Senior (TEST-1)");
  expect(printed).toContain("PKR 400,000.35");
  expect(printed).toContain("Payable portion of paid awards PKR 50,000.35");
  expect(printed).toContain("Monthly / Owner recovery");
  expect(printed).toContain("Upgrade +50,000.35");
  expect(printed).toContain("02 Dec 2026");
  expect(printed).toContain("10 Dec 2026");
});

it("paginates 1,001 rows beyond the UI page size with one table header and footer per page", async () => {
  const text = vi.spyOn(PDFDocument.prototype, "text");
  const awards = Array.from({ length: 1001 }, (_, i) => ({
    ...award, id: "test-" + i, agentName: "Record " + i, paidAt: null,
    programName: i % 15 === 0 ? "W".repeat(128) : award.programName,
  }));
  const pdf = await renderAwardReport({
    ...report, awards,
    totals: { ...report.totals, count: awards.length, paidCount: awards.length, paid: "400400350.35", paidPayable: "50050350.35", cash: "400400350.35" },
  });
  const pages = pdf.toString("latin1").match(/\/Type \/Page\b/g)?.length ?? 0;
  const printed = text.mock.calls.map(([value]) => String(value));
  expect(pages).toBeGreaterThan(1);
  expect(printed.filter((s) => s === "AGENT / CODE")).toHaveLength(pages);
  expect(printed.filter((s) => s === "Generated from FE Sales Arena Admin Control Center.")).toHaveLength(pages);
  expect(printed.filter((s) => /^Record \d+$/.test(s))).toEqual(awards.map((a) => a.agentName));
  expect(printed.filter((s) => s === "—")).toHaveLength(awards.length);
}, 30_000);
