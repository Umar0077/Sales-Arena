import { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { creditedMetrics } from "@/backend/sales/credited-metrics";
import { getPeriodDateRange } from "@/shared/time/business";

vi.mock("@/backend/settings/arena-config", () => ({
  readArenaConfig: async () => ({ values: {} }),
  calendarFrom: () => ({ timezone: "Asia/Karachi" }),
}));

it("matches public totals across PKT boundaries and includes hours beyond the recent feed cap", async () => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL, options: "-c default_transaction_read_only=on" });
  // Simulate the unique case_id constraint and replay without touching any table.
  const db = { query: (sql: string, args: unknown[]) => pool.query(`
    WITH inputs AS (
      SELECT n::text AS id, 'Gerber' AS carrier, 'validated' AS status, '2026-12-18 18:00+05'::timestamptz AS validated_at FROM generate_series(1,51) n
      UNION ALL VALUES
        ('1','Gerber','validated','2026-12-18 18:00+05'::timestamptz),
        ('2a','Aetna','validated','2026-12-18 00:00+05'),
        ('3a','Aetna','returned','2026-12-18 01:00+05'),
        ('4a','Aetna','validated','2026-12-19 00:00+05'),
        ('5a','Aetna','validated','2026-12-14 00:00+05'),
        ('6a','Aetna','validated','2026-12-13 23:59:59+05'),
        ('7a','Aetna','validated','2026-12-01 00:00+05'),
        ('8a','Aetna','validated','2026-11-30 23:59:59+05')
    ), validated_sales AS (SELECT DISTINCT ON (id) * FROM inputs)
    ${sql}`, args) } as unknown as Pool;
  try {
    for (const [period, count] of [["day",52],["week",53],["month",55]] as const) {
      const range = getPeriodDateRange(period,{timezone:"Asia/Karachi",weekStartDay:1},new Date("2026-12-18T20:00+05:00"));
      const total = (await creditedMetrics(range,"all",db)).get("all");
      expect(total).toEqual({rawValidated:count, validated:count-25.5});
      if (period === "day") {
        const hours = await creditedMetrics(range,"hour",db);
        expect(hours.get("all")).toEqual(total);
        expect(hours.get("18")?.rawValidated).toBe(51);
        expect(hours.get("0")?.rawValidated).toBe(1);
      }
    }
  } finally { await pool.end(); }
});
