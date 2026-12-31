import { describe, expect, it, vi, afterEach } from "vitest";
import { reconcileNightSource, fetchNightSource, shiftDate, dateRange, SOURCE_COHORT_LOOKBACK_DAYS, type NightSourceData } from "@/backend/recognition/night-calculation";
import { SafeQuoteClient } from "@/backend/safequote/client";
import * as clientModule from "@/backend/safequote/client";
import { SafeQuoteCloserItemSchema, SafeQuoteSummarySchema } from "@/backend/safequote/schemas";

const TZ = "America/New_York";
const FROM = "2026-12-02", TO = "2026-12-10";
type Sale = NightSourceData["sales"][number];
const sale = (caseId: string, code: string, validatedAt: string, carrier = "Standard"): Sale => ({ caseId, closer: { code, name: code } as Sale["closer"], validatedAt, carrier });
const closer = (userCode: string, validated: number) => ({ userCode, name: userCode, validated });
const src = (sales: Sale[], closers: NightSourceData["closers"], validated: number): NightSourceData => ({ summary: { range: { from: FROM, to: TO }, validated }, closers, sales });

describe("night source reconciliation", () => {
  it("uses actualValidated for both summary and closer coverage even when validated is a whole number of credits", () => {
    const sales = Array.from({ length: 12 }, (_, i) => sale("half-" + i, "CLS-1", "2026-12-09T14:00:00Z", "Gerber Life"));
    const data = {
      summary: SafeQuoteSummarySchema.parse({ range: { from: FROM, to: TO }, validated: 6, actualValidated: "12" }),
      closers: [SafeQuoteCloserItemSchema.parse({ ...closer("CLS-1", 6), actualValidated: 12 })],
      sales,
    };
    expect(reconcileNightSource(data, FROM, TO, TZ).all.size).toBe(12);
    expect(() => reconcileNightSource({ ...data, sales: sales.slice(1) }, FROM, TO, TZ)).toThrow("incomplete");
    expect(() => reconcileNightSource({ ...data, closers: [{ ...data.closers[0], actualValidated: 13 }] }, FROM, TO, TZ)).toThrow("closer totals disagree");
  });

  it("blocks malformed, conflicting or partial transaction counts instead of substituting credits", () => {
    const data = src([sale("a", "CLS-1", "2026-12-10T01:00:00Z")], [{ ...closer("CLS-1", 1), actualValidated: 1 }], 1);
    for (const actualValidated of [undefined, null, false, "", -1, 0.5, "1.5", "bad"]) {
      const summary = SafeQuoteSummarySchema.parse({ ...data.summary, actualValidated });
      expect(() => reconcileNightSource({ ...data, summary }, FROM, TO, TZ)).toThrow("Invalid source validated total");
    }
    data.summary.actualValidated = 1;
    expect(() => reconcileNightSource({ ...data, closers: [closer("CLS-1", 1)] }, FROM, TO, TZ)).toThrow("Invalid source identity");
    data.closers.push({ ...closer("CLS-1", 1), actualValidated: 2 });
    expect(() => reconcileNightSource(data, FROM, TO, TZ)).toThrow("Conflicting source identity");
  });

  it("1. accepts matching summary, closers and listing", () => {
    const r = reconcileNightSource(src([sale("a", "CLS-1", "2026-12-10T01:00:00Z"), sale("b", "CLS-2", "2026-12-10T02:00:00Z")], [closer("CLS-1", 1), closer("CLS-2", 1)], 2), FROM, TO, TZ);
    expect(r.all.size).toBe(2);
  });

  it("2. real incident: submission-cohort aggregates undercount a narrow window; the widened window reconciles", () => {
    // Dec 9-10 narrow window: aggregate 15 vs listing 17 (2 of CLS-3A2FDE6B submitted Dec 8, validated Dec 9). Widened window includes them.
    const sales = [
      sale("SQ-1", "CLS-3A2FDE6B", "2026-12-09T16:08:49.935Z"),
      sale("SQ-2", "CLS-3A2FDE6B", "2026-12-09T22:14:51.421Z"),
      sale("SQ-3", "CLS-3A2FDE6B", "2026-12-09T22:16:02.181Z"),
    ];
    // Widened aggregate window counted all three (submitted within the lookback).
    expect(() => reconcileNightSource(src(sales, [closer("CLS-3A2FDE6B", 3)], 3), FROM, TO, TZ)).not.toThrow();
    // Listing may exceed aggregates (sales submitted before the widened window): allowed, fail-safe via local DB cross-check.
    expect(reconcileNightSource(src(sales, [closer("CLS-3A2FDE6B", 1)], 1), FROM, TO, TZ).all.size).toBe(3);
  });

  it("3. blocks when the listing has FEWER records than the summary", () => {
    expect(() => reconcileNightSource(src([sale("a", "CLS-1", "2026-12-10T01:00:00Z")], [closer("CLS-1", 1)], 2), FROM, TO, TZ)).toThrow("incomplete or inconsistent");
  });

  it("3b. blocks when a closer's listing count is below the closer aggregate", () => {
    expect(() => reconcileNightSource(src([sale("a", "CLS-1", "2026-12-10T01:00:00Z"), sale("b", "CLS-2", "2026-12-10T02:00:00Z")], [closer("CLS-1", 2), closer("CLS-2", 0)], 2), FROM, TO, TZ)).toThrow("closer totals disagree");
  });

  it("4. status changes (returned/rejected) only reduce aggregates, never inflate: a sale still listed but not validated upstream is not silently accepted as a shortage", () => {
    // Aggregate lower than listing => treated as cohort lag, still verified identity-by-identity against local rows downstream.
    expect(reconcileNightSource(src([sale("a", "CLS-1", "2026-12-10T01:00:00Z"), sale("b", "CLS-1", "2026-12-10T02:00:00Z")], [closer("CLS-1", 1)], 1), FROM, TO, TZ).all.size).toBe(2);
  });

  it("5. identical duplicate case IDs collapse; contradictory duplicates block", () => {
    const a = sale("dup", "CLS-1", "2026-12-10T01:00:00Z");
    expect(reconcileNightSource(src([a, { ...a }], [closer("CLS-1", 1)], 1), FROM, TO, TZ).all.size).toBe(1);
    expect(() => reconcileNightSource(src([a, { ...a, validatedAt: "2026-12-10T01:00:01Z" }], [closer("CLS-1", 1)], 1), FROM, TO, TZ)).toThrow("Conflicting duplicate");
  });

  it("6. timestamps must be timezone-qualified and inside the requested business-day coverage", () => {
    expect(() => reconcileNightSource(src([sale("a", "CLS-1", "2026-12-10T01:00:00")], [closer("CLS-1", 1)], 1), FROM, TO, TZ)).toThrow("timezone-qualified");
    // 2026-12-11T04:59Z is Dec 10 23:59 New York (inside); 05:00Z is Dec 11 00:00 (outside).
    expect(() => reconcileNightSource(src([sale("a", "CLS-1", "2026-12-11T04:59:59Z")], [closer("CLS-1", 1)], 1), FROM, TO, TZ)).not.toThrow();
    expect(() => reconcileNightSource(src([sale("a", "CLS-1", "2026-12-11T05:00:00Z")], [closer("CLS-1", 1)], 1), FROM, TO, TZ)).toThrow("outside requested coverage");
  });

  it("7. missing closer identity blocks", () => {
    expect(() => reconcileNightSource(src([{ ...sale("a", "", "2026-12-10T01:00:00Z"), closer: "No code" }], [closer("CLS-1", 0)], 1), FROM, TO, TZ)).toThrow("lacks verified identity");
  });

  it("8. a full day listing (cap reached) is treated as incomplete, even when the window total exceeds the cap", () => {
    const day = (d: string, n: number) => Array.from({ length: n }, (_, i) => sale(`${d}-${i}`, "CLS-1", `${d}T15:${String(i % 60).padStart(2, "0")}:00Z`));
    expect(() => reconcileNightSource(src(day("2026-12-09", 50), [closer("CLS-1", 50)], 50), FROM, TO, TZ)).toThrow("reached its cap");
  });

  it("9. 50+ validated sales across several days reconcile when each day is below the cap", () => {
    const all = [...Array.from({ length: 30 }, (_, i) => sale(`a${i}`, "CLS-1", `2026-12-08T15:${String(i).padStart(2, "0")}:00Z`)), ...Array.from({ length: 30 }, (_, i) => sale(`b${i}`, "CLS-1", `2026-12-09T15:${String(i).padStart(2, "0")}:00Z`))];
    const r = reconcileNightSource(src(all, [closer("CLS-1", 60)], 60), FROM, TO, TZ);
    expect(r.all.size).toBe(60);
  });

  it("blocks an unexplained listing surplus beyond the cohort-lag tolerance", () => {
    const sales = Array.from({ length: 8 }, (_, i) => sale(`s${i}`, "CLS-1", `2026-12-09T15:0${i}:00Z`));
    expect(() => reconcileNightSource(src(sales, [closer("CLS-1", 1)], 1), FROM, TO, TZ)).toThrow();
    expect(() => reconcileNightSource(src(sales.slice(0, 3), [closer("CLS-1", 1)], 1), FROM, TO, TZ)).not.toThrow();
  });

  it("rejects wrong coverage echo and invalid totals", () => {
    expect(() => reconcileNightSource({ ...src([], [], 0), summary: { range: { from: "2026-12-09", to: TO }, validated: 0 } }, FROM, TO, TZ)).toThrow("requested calendar coverage");
    expect(() => reconcileNightSource(src([], [], -1), FROM, TO, TZ)).toThrow("Invalid source validated total");
  });

  it("window helpers", () => {
    expect(shiftDate("2026-12-09", -SOURCE_COHORT_LOOKBACK_DAYS)).toBe("2026-12-02");
    expect(dateRange("2026-12-09", "2026-12-11")).toEqual(["2026-12-09", "2026-12-10", "2026-12-11"]);
  });
});

describe("fetchNightSource", () => {
  afterEach(() => vi.restoreAllMocks());
  const mockClient = (overrides: Partial<SafeQuoteClient>) => vi.spyOn(clientModule, "getSafeQuoteClient").mockReturnValue({
    getSummary: async () => ({ range: { from: FROM, to: TO }, validated: 0 }),
    getClosers: async () => ({ closers: [] }),
    getRecentSales: async () => ({ sales: [] }),
    ...overrides,
  } as unknown as SafeQuoteClient);

  it("fetches the listing one calendar day at a time", async () => {
    const days: string[] = [];
    mockClient({ getRecentSales: async (f) => { days.push(`${f?.from}|${f?.to}`); return { sales: [] }; } });
    await fetchNightSource(FROM, TO);
    expect(days.sort()).toEqual(dateRange(FROM, TO).map(d => `${d}|${d}`));
  });

  it("8b. blocks when any single day returns a full (capped) page", async () => {
    mockClient({ getRecentSales: async (f) => ({ sales: f?.from === "2026-12-09" ? Array.from({ length: 50 }, (_, i) => ({ caseId: `c${i}`, closer: "x", state: "", carrier: "", coverage: "", premium: 0, validatedAt: "2026-12-09T15:00:00Z" })) : [] }) });
    await expect(fetchNightSource(FROM, TO)).rejects.toThrow("reached its cap");
  });

  it("10. source API timeout / unavailable propagates as an error (fail closed)", async () => {
    mockClient({ getSummary: async () => { throw new Error("timed out"); } });
    await expect(fetchNightSource(FROM, TO)).rejects.toThrow("timed out");
  });
});
