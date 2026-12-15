# Known pre-existing integration failures (12)

Measured on the clean `0b95d7f` baseline and again after the Midnight Royal work: the same 12, none added, none hidden.
`npx vitest run --config vitest.integration.config.ts` → 12 failed / 256 passed.

| File | Failing tests |
|---|---|
| `daily-hero.test.ts` | 3 (retry after restart, two workers finalize one snapshot, unique actual counts) |
| `teams.test.ts` | 5 (Team Management API, genuine-sale pipeline, archive Team Alpha, celebration attribution, standings) |
| `weekly-top.test.ts` | 2 (once per week, #1 equals the Weekly leaderboard first row) |
| `background-sync.test.ts` | 1 (fingerprints change only for real changes) |
| `team-targets.test.ts` | 1 (API auth/CSRF + raw progress + SSE/sync fingerprints) |

Cause seen so far: these suites depend on fixed calendar dates / business-day windows and run against the real
clock (today is 2026-12-15). They are unrelated to UI code. They are not skipped or relaxed; they need a clock-pinned
fixture fix in a separate change.
