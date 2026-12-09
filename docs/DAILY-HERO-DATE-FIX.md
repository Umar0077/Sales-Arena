# Daily Hero reporting-date and preview correction

Baseline: `b4afffd`. Local implementation only. No commit, push, deployment, production SQL mutation, migration or configuration change was performed. The operator is responsible for keeping Automatic Daily Celebration OFF in production. **Live winner verification remains pending.**

## Confirmed root cause

Admin diagnostics previously called `calculateHero(pool, heroOccurrence(now), config)`. `heroOccurrence` intentionally returns the most recent due occurrence, which is correct for scheduler recovery but wrong as an unlabeled default for an Admin preview of the upcoming ceremony.

At **2026-12-09 04:34 PKT**:

| Concept | Scheduled time in PKT | Reporting date, default New York cutoff |
|---|---|---|
| Previous scheduled occurrence | December 8, 05:50 | December 6 |
| Next scheduled occurrence | December 9, 05:50 | December 7 |
| Latest currently finalized preview date | Independent of a ceremony | December 7 |

The screenshot's December 6 is fully explained by using the previous scheduled occurrence. It does not indicate an empty production database or a broken timezone conversion. **`heroOccurrence`, `nextHeroOccurrence`, `heroReportingDate`, the scheduler and its 05:50 Asia/Karachi schedule are unchanged.**

At the December 9 05:50 occurrence, New York is December 8 at 19:50. The completed reporting day remains December 7: `[2026-12-07T05:00:00Z, 2026-12-08T05:00:00Z)`. PostgreSQL still calculates both timezone boundaries independently, including DST. The configurable cutoff remains a local finalization delay, not a new shift boundary.

## Implementation

Admin now separates **previous scheduled ceremony**, **next automatic ceremony**, and **selected preview reporting date**. Previous/next labels describe occurrences, not proof that a ceremony executed. Their dates are derived from saved configuration; the preview selection never changes them.

The default preview uses the most recently finalized day at the current time. A dedicated date input and **Load Preview Date** action call the authenticated read-only GET endpoint with `?previewDate=YYYY-MM-DD`. Invalid dates, future dates and periods not yet finalized under the configured cutoff return 400. Changing the input disables playback until that date has loaded; request sequence protection prevents an older response replacing newer selections.

Normal/Christmas preview uses the selected date's actual calculation and assigned immutable emoji asset. The existing animation/audio components are unchanged. No preview write endpoint, scheduled run, history write, recognition broadcast or new source sales are created.

`inspectHeroDate` performs the shared read-only calculation for both preview and scheduler. It first aggregates PostgreSQL validations independently of the agent join, so failed identity matching cannot hide existing local cases. It then reads registered agents, retrieves fresh authenticated SafeQuote submissions for the exact date and reports matching outcomes. The scheduler wrapper still throws on unsafe matching; a preview exposes the evidence and blocks playback instead of disguising the condition as zero sales.

Diagnostics include:

- Local unique validated cases before agent/campaign exclusions.
- Total upstream submitted and validated counts, or **Unavailable**, never substituted zero on source failure.
- Eligible matched agents with exact ranking credits, submitted and raw validated figures.
- Unmatched upstream codes, missing registrations, campaign exclusions, invalid/non-validated statuses, source count disagreements and blocking reasons.
- Explicit **empty**, **excluded**, **blocked**, or **winner** outcome.
- Actual business interval, exclusive-end UTC interval, source fetch time and latest stored local sale.
- Existing scheduler health/history and playback diagnostics.

Ranking remains exact carrier-weighted credits descending, submitted descending and the existing deterministic normalized-code tie-break. `sqlCarrierWeight` is reused, including its existing SWIL exception. No Daily/Weekly/Monthly leaderboard, financial, spin, team-target, membership, mascot or other celebration logic was changed.

## Production evidence and remaining verification

An authorized **read-only authenticated SafeQuote API read** during this investigation returned:

| Date | Upstream submitted | Upstream validated |
|---|---:|---:|
| December 6, 2026 | 0 | 0 |
| December 7, 2026 | 28 | 19 |
| December 8, 2026 | 25 | 14 |

The API summary echoed the requested date range. This differs from the supplied PostgreSQL evidence of **20** December 7 validations. The difference may reflect source changes, eligibility or synchronization, but its cause is not established. The existing conservative mismatch rule remains in place: **do not finalize a winner until the per-agent comparison resolves the disagreement**. A period total alone cannot identify a winner.

The read captured only date-level/per-agent aggregate fields, not credentials or case payloads, in the ignored local artifact `playwright-report/hero-date-fix-safequote.json`. Production PostgreSQL was not accessed. No actual production winner is claimed.

## Safe production verification script

New script: `scripts/verify-daily-hero.mjs`.

Run it manually from the reviewed release/repository root after switching Automatic Daily Celebration OFF and saving. Use the existing protected environment-loading mechanism, ideally with a database role that has SELECT-only privileges. The script requires the installed project `pg` and `typescript` packages; it does not install dependencies or load credentials from source files automatically.

Example, with a protected environment file and a private output location chosen by the operator:

```sh
node --env-file=/etc/sales-arena/sales-arena-readonly.env scripts/verify-daily-hero.mjs 2026-12-07 > /secure/operator-chosen-path/daily-hero-dec7.json
```

The file must supply `DATABASE_URL`, `SALES_ARENA_API_TOKEN` and the existing `SALES_ARENA_API_URL`/timezone as applicable. Never put secret values directly in command arguments, logs, screenshots or chat. The output contains agent performance information and should remain Admin-only.

Safeguards:

- Connection defaults to read-only; begins `REPEATABLE READ READ ONLY`, verifies the setting, and always rolls back.
- Only SELECT/SHOW queries and an authenticated upstream GET; no migration, INSERT, UPDATE, DELETE, publication, activation or replay.
- Refuses to proceed if automatic recognition is enabled; it never disables it itself.
- Reuses the repository's actual shared carrier SQL and ranking functions through the installed TypeScript compiler, rather than maintaining separate weight rules.
- Reports each code's registration, campaign eligibility, assigned-emoji presence, local raw/weighted figures, upstream submissions/validations and disagreement reason.
- A mismatch produces `winner: null` and exit code 2. Source/connectivity/activation errors exit 1 without echoing credentials or raw driver/upstream response bodies. A successful calculation exits 0; this still does not prove Admin playback.

After reviewing and resolving any discrepancies, load December 7 in the reviewed Admin build, inspect the exact per-agent evidence, and run Normal and Christmas previews. Confirm no live TV receives a preview and no recognition history is created. That final live acceptance step is **pending**, not replaced by fixtures.

## Tests

- TypeScript: passed.
- Full unit suite: **391 passed**, including the 04:34 PKT regression, fixed 05:50 schedule, cutoff transitions, date validation, DST, original audio, existing weekly/team recognition and spin behavior.
- Focused isolated PostgreSQL suites: **16 passed** (10 existing Hero tests plus 6 date/diagnostic/script tests).
- Full isolated PostgreSQL suite: **225 passed, 9 failed**. The same nine failures are recorded in the existing baseline evidence: background-sync (1), team-targets (1), teams (5), weekly-top (2). They concern existing team payload/session expectations and week-to-date boundaries; no unrelated fixes were made.
- Browser production-build suite: **not verified**. Launch approval review timed out twice. A normal-sandbox launch reached Playwright, but setup failed with ECONNREFUSED at the isolated PostgreSQL endpoint 127.0.0.1:54339; Docker Desktop Linux engine was unavailable. No UI assertions ran (one setup failure, two skipped tests). Rerun the three-test suite with the isolated database available before release.
- Production build: passed.

Date fixtures deliberately reproduce **0 / 20 / 14** validated transactions on December 6/7/8. Their per-agent allocations are synthetic and confined to `127.0.0.1:54339/team_targets_test`. They prove calculation and preview behavior, **not the production winner**. A first fixture attempted an orphan validation and was correctly rejected by the existing foreign key; it was corrected to model an unmatched upstream identity without changing schema constraints.

## Deployment and rollback

No migration is required; migration history 001–015 remains unchanged. Keep automatic recognition OFF. Review and build a separate candidate release, perform the read-only per-agent verification above, and manually deploy/restart only through the existing runbook after approval. Verify the three independently labeled dates, load December 7, review actual matching diagnostics and both local previews before considering reactivation. The automatic due time remains 05:50 PKT.

Rollback is restoring `b4afffd` through the normal manual release process while leaving recognition OFF. No database rollback, data cleanup, settings overwrite or migration removal is needed. Existing histories and financial data remain untouched.

## Exact changed files

1. `shared/recognition/daily-hero.ts` — calendar-date validation only; scheduling helpers unchanged.
2. `backend/recognition/daily-hero.ts` — shared calculation wrapper and separate previous/next/preview diagnostics.
3. `backend/recognition/hero-calculation.ts` — extracted alpha-bound helper and read-only calculation with matching diagnostics.
4. `app/api/admin/celebrations/daily-hero/route.ts` — authenticated, validated date-query parameter and explicit date errors.
5. `frontend/components/admin/celebrations/DailyHeroSettings.tsx` — date selector, stale-response protection, separate dates, outcomes and evidence tables.
6. `scripts/verify-daily-hero.mjs` — manual read-only production comparison.
7. `scripts/verify-daily-hero.d.mts` — verification-script types.
8. `tests/unit/daily-hero.test.ts` — exact pre-ceremony/date/cutoff regressions.
9. `tests/integration/hero-preview-dates.test.ts` — date totals, isolation, identity/source failure and verification-script coverage.
10. `tests/e2e/hero-upstream.mjs` — isolated date-filtered upstream fixtures.
11. `tests/e2e/daily-hero.ui.spec.ts` — date-based fixtures and Admin selection/preview isolation checks.
12. `docs/DAILY-HERO-DATE-FIX.md` — this report and operational instructions.

The pre-existing untracked `AGENTS.md` remains unchanged. Generated logs/evidence are ignored local artifacts.
