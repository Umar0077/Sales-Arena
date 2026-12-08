import type { Pool } from "pg";

/** Authoritative Teams Arena transaction totals, shared with Admin target progress. */
export async function teamValidatedCounts(pool: Pool, from: string, to: string, timezone: string): Promise<Map<string, number>> {
  const { rows } = await pool.query(
    `SELECT t.id, COUNT(DISTINCT s.case_id)::int AS raw
       FROM teams t JOIN validated_sales s ON s.status = 'validated'
        AND s.validated_at >= ($1::date::timestamp AT TIME ZONE $3)
        AND s.validated_at < (($2::date + 1)::timestamp AT TIME ZONE $3)
        AND EXISTS (
          SELECT 1 FROM team_memberships m WHERE m.team_id = t.id AND m.user_code = s.user_code
           AND m.effective_from <= (s.validated_at AT TIME ZONE $3)::date
           AND (m.effective_to IS NULL OR m.effective_to > (s.validated_at AT TIME ZONE $3)::date)
        )
      WHERE t.slug IS NOT NULL AND t.active GROUP BY t.id`,
    [from, to, timezone],
  );
  return new Map(rows.map(r => [r.id, Number(r.raw)]));
}
