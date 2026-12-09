# Daily Hero — live night-session top scorer

Baseline `0df361d`. Local implementation; no commit, push, deployment, production restart, production settings/data write, migration or replay. **18:00 PKT is the confirmed official Monday–Saturday start. The shift ends at 06:00 the next morning; Hero ranking and ceremony remain at 05:50. Automatic Hero remains OFF by default; production activation and winner verification remain pending.**

## Root cause and approved decisions

The previous Hero calculated a completed New York calendar day. Its date-only closer totals could not represent the requested Pakistan night interval. PostgreSQL has unique timestamped validated cases, but no complete timestamped submission ledger. Recognizing submitted SSE events does not prove historical or outage coverage.

The user explicitly approved this fallback on December 9: **exact carrier-weighted validated credits descending, then normalized stable user_code ascending; submissions shown unavailable**. No calendar-day submitted totals are used. The Daily/Weekly/Monthly Arena ranking rules are unchanged. The user subsequently confirmed the official 18:00–06:00 PKT schedule, with the Hero cutoff ten minutes before shift end. Schedule confirmation is separate from activation.

## Session boundaries and authoritative timestamps

Saved `sessionStart` is an explicit evening time in Asia/Karachi. Defaults are confirmed 18:00 and automatic OFF. Official shift end is 06:00; it does not extend the Hero ranking interval. Starts are Monday through Saturday; Sunday night and Monday 05:50 ceremony are absent. The cutoff is fixed at next-morning 05:50.

Wednesday December 9, with confirmed 18:00 start:

`[2026-12-09T13:00:00.000Z, 2026-12-10T00:50:00.000Z)`

Validation attribution uses `validated_sales.validated_at`, never ingestion `created_at` or an inferred submission timestamp. Source `validatedAt` must be timezone-qualified and must match the stored timestamp exactly. The existing ingestion normalizer can fall back to reception time when upstream timestamps are missing; the new verifier does **not** accept that fallback as authoritative unless the complete source listing independently supplies the matching validation timestamp. No ingestion code is changed.

Both start inclusion and cutoff exclusion are exact. Live snapshots stop at server `now`; finalized/historical snapshots stop at session cutoff. The daytime gap has no current session and never inherits yesterday's winner.

## Read-only validation and source limitations

Fresh authenticated `/summary`, `/closers` and `/recent-sales` reads cover the source calendar date(s) containing the session. These calendar requests are used to establish a complete timestamped listing, **not** as session ranking totals.

Checks before a winner is accepted:

1. Summary echoes the requested dates and supplies a valid raw validation count.
2. Recent listing is below the existing cap (default 50). A full/capped response is conservatively blocked even if totals happen to match.
3. Unique source records equal summary validations; each normalized closer's validation count matches the listing.
4. Source records have explicit stable codes and timezone-qualified validation timestamps. Conflicting duplicates block; identical duplicates do not inflate totals.
5. Filter the verified listing to the exact session UTC interval.
6. PostgreSQL session cases match source cases by private case ID, code, validation timestamp and centralized carrier credit. Case identifiers and customer details are not exposed in diagnostics.
7. A unique registered user_code and existing FE source campaign `cmp_fe` eligibility are required. Registration campaign metadata never substitutes for the established FE feed mapping.
8. Source verification taking over 30 seconds is blocked; upstream calls retain their existing timeout and bypass cache.

If listing coverage, identity, timestamp, credit or count consistency fails, the result explicitly blocks the winner. Observed local credits remain diagnostic evidence, not an announced winner. Submitted is always null/unavailable under the approved policy. Missing source data is never replaced with a fake zero.

**Remaining source limitation:** the API has no transactional cross-endpoint snapshot or immutable coverage watermark. The result records coherent fresh observations at calculation time, not a guarantee about future upstream corrections or validations delivered after publication. A busy source day reaching the listing cap cannot finalize with this adapter; it needs a separately verified complete/paginated source contract. This is visible blocking behavior, not silent truncation. Production verification must confirm date filtering, timestamps and coverage on real data before activation.

## Live Admin architecture

Admin shows current Pakistan time, active session/start/cutoff/countdown, current verified leader and assigned emoji, raw validations, exact credits, unavailable submissions, eligible rows, source freshness, failures, upcoming/previous scheduled sessions and immutable history.

Refresh reuses `useAdminSync.salesRev`, driven by the existing shared SSE connection and dataset fingerprint recovery. A 15-second read-only fallback updates time-dependent state and catches missed changes. A single-flight/coalescing guard prevents simultaneous requests; generation checks discard stale selections and unmounted responses. Manual Refresh Live Ranking always requests fresh server data. Background refresh does not overwrite unsaved configuration. Historical selection uses the session's starting date and does not alter the automatic schedule.

No new service, event stream or production database schema was added. The existing calendar verification script remains a legacy calendar-day tool; it must not be used as proof of a night-session winner.

## Finalization and recovery

The existing service scheduler still wakes at exactly 05:50 PKT, now Tuesday through Sunday. It acquires the existing PostgreSQL coordination lock, calculates the just-closed session and persists its immutable JSON snapshot with `periodKind: night-session`, unavailable submissions and the explicit fallback policy.

First attempt is at cutoff, not deliberately delayed until 06:00. Failed verification retries within the existing 10-minute delivery/recovery window. Every attempt keeps the same `[start, cutoff)` interval; records validated at/after cutoff are excluded even if already ingested. Late-delivered pre-cutoff records can participate only before successful publication and before expiry. The actual calculation/source-fetch times remain visible. Published/skipped outcomes are never rewritten; failed attempts may retry. After expiry the scheduler records a missed delivery rather than replaying an old ceremony.

Transactional outbox/NOTIFY, occurrence IDs, paired-TV acknowledgments and duplicate suppression remain in use. Existing historical snapshots remain readable, with legacy calendar labels; no historical record or payout is rewritten. Confirming a schedule is not implicit activation: automatic recognition must separately be enabled and saved for future occurrences only.

Legacy settings at 18:00 (including a stored false confirmation flag) are normalized as confirmed on read, without rewriting records or changing the saved enabled flag. Custom start times still require explicit confirmation. Keep the operator's production OFF setting saved throughout review; official schedule confirmation does not authorize activation.

## Preview, audio and preservation

Normal/Christmas preview uses the selected verified session snapshot and assigned immutable emoji. It creates no ceremony/history entry, event publication, reward, spin or sale. Existing crown and trumpet implementation is retained; only the submitted-value display handles `Unavailable` with a smaller font to avoid clipping. Legacy numeric snapshots still render their original values and labels.

No sales ingestion, reward/SPIF/bonus calculation, spin balance, team membership/target, weekly recognition, security or other Arena leaderboard calculation was modified. Test-only clock/source controls are confined to local Playwright files and an exact guarded test database; they are not imported by application runtime.

## Migration requirements

None. New schedule fields and snapshot period-kind metadata use existing JSON settings/history storage. No table creation, backfill or source-data write is required.

## Exact files changed

- `shared/recognition/night-session.ts`: explicit session dates, boundaries and operational week.
- `shared/recognition/daily-hero.ts`: optional schedule settings, nullable submissions, snapshot kind and Monday exclusion.
- `backend/recognition/night-calculation.ts`: exact interval verification, complete-list checks and approved ranking.
- `backend/recognition/daily-hero.ts`: activation guard, session calculation, diagnostics and existing persistence integration.
- `app/api/admin/celebrations/daily-hero/route.ts`: session-date validation wording; auth/read-only GET retained.
- `frontend/components/admin/celebrations/DailyHeroSettings.tsx`: live view, refresh, session configuration/selection and diagnostics.
- `frontend/components/celebrations/DailyHeroCelebration.tsx`: unavailable submissions and accurate session label; no animation/audio change.
- `tests/unit/night-session.test.ts`: operational week and boundary cases.
- `tests/unit/daily-hero.test.ts`: new ceremony weekdays; legacy date/ranking compatibility retained.
- `tests/integration/daily-hero.test.ts`: session persistence/concurrency/recovery/auth/acks/DST coverage.
- `tests/integration/hero-preview-dates.test.ts`: live progression, source failures, duplicates, eligibility and late arrivals.
- `tests/e2e/daily-hero.ui.spec.ts`: real application session workflow and paired TVs.
- `tests/e2e/hero-upstream.mjs`: independent controlled timestamped SafeQuote fixture.
- `tests/e2e/night-clock.cjs`: guarded isolated Next test clock, Wednesday 20:40 PKT.
- `daily-hero.playwright.config.ts`: isolated server clock preload and existing PostgreSQL event relay enabled for real SSE verification.
- `docs/DAILY-HERO-LIVE-NIGHT-SESSION.md`: this report.

Pre-existing untracked `AGENTS.md` is unchanged.

## Tests and evidence

- Typecheck: passed.
- Unit suite after official schedule confirmation: 402 passed, 50 files.
- Focused PostgreSQL after official schedule confirmation: 19 passed; automatic scheduling service is OFF, with explicit isolated test fixtures exercising activation and finalization under synthetic times.
- Production build after official schedule confirmation: passed.
- Previous full PostgreSQL regression (before schedule confirmation): 226 passed, 9 failed (235 tests, 29 files). All nine failing names also occur in the unchanged-baseline log: background-sync (1), team-targets (1), teams (5), weekly-top (2). This is not a fully green regression suite; no new failing names were introduced.
- Chromium/Playwright after official schedule confirmation: 3 passed against the running production build and isolated PostgreSQL. Verified an actual shared SSE sale event, live leader changes, read-only historical/Normal/Christmas previews, crown animation, audio playback trigger, source/campaign/activation guards, two paired TVs, persisted acknowledgments and no replay after reload. Fixtures are synthetic and do not prove a production winner.

Logs are retained in `playwright-report/night-session-{typecheck,unit,integration-focused,integration-full,build,browser}.log`. Baseline failures were compared with `playwright-report/daily-hero-baseline-results.log`. Reviewed 1080p/4K preview captures and paired-TV capture are retained under `playwright-report/night-session-review/`; Playwright videos are under `test-results/`. These artifacts are local and ignored by Git.

The confirmation follow-up changed `shared/recognition/night-session.ts`, `shared/recognition/daily-hero.ts`, `backend/recognition/daily-hero.ts`, `frontend/components/admin/celebrations/DailyHeroSettings.tsx`, `tests/unit/night-session.test.ts`, `tests/integration/hero-preview-dates.test.ts`, `tests/e2e/daily-hero.ui.spec.ts` and this report. New regressions prove legacy confirmation normalization leaves saved settings/OFF unchanged and the reporting window resets at exactly 18:00, excluding the prior session.

Unit/integration coverage includes all six nights; Sunday/Monday exclusion; cross-midnight and exact cutoff; empty, first sale and overtaking; explicit null submissions; carrier credits and deterministic code tie-break; campaign restrictions; source failure/cap/mismatch; historical preview isolation; late arrival/restart; concurrent workers; immutable publication; acknowledgments and activation guard.

## Production verification and manual deployment

Keep Automatic Hero saved OFF. The official business start is confirmed; activation still requires separate approval. Review the approved fallback with operators. In a reviewed release, use authenticated read-only diagnostics for known starting-date sessions, compare exact timestamped upstream records with PostgreSQL and inspect cap/completeness warnings. Confirm calendar endpoint date filters and timestamp semantics with the actual upstream contract. Inspect current and historical previews without publishing. No synthetic local fixture establishes the actual winner.

Only after separately approved deployment/restart through the normal runbook should an operator consider saving the confirmed schedule and enabling future ceremonies. Do not replay December 9 or rewrite historical results. There is no migration command. Rollback is the normal manual release rollback to `0df361d`, with recognition kept OFF; no database cleanup, JSON-history rewrite or financial reversal is needed. Legacy snapshots remain compatible with the new reader.
