# Daily Hero campaign eligibility correction

Baseline: `ae79d01`. Local implementation only. Production winner verification remains pending.

## Proven code root cause and smallest correction

The production Daily Arena path maps verified SafeQuote closer rows through `mapCloserToAgent`, assigning the feed campaign `cmp_fe` (Final Expense), then `useCloserRows` applies the selected campaign against that mapped value. Hero instead compared the same selection against `agents.campaign_id`. Those are different sources of campaign identity. Null or legacy registration campaign metadata therefore excluded FE agents whom Daily Arena includes.

The correction shares the existing feed campaign constant and exact campaign-match predicate with the mapper, Daily Arena and Hero. It does not make null registration metadata an all-campaign wildcard: an unrelated selected campaign still excludes the FE feed. Verified upstream identity, a unique registered user_code, validated status, source-count consistency and exact weighted ranking remain required. No agent/campaign records or settings need rewriting for a valid `cmp_fe` selection.

If the saved production selection is another ID, this code intentionally still excludes FE closers. An administrator must separately review whether Final Expense (`cmp_fe`) or All campaigns is intended; no configuration change is performed automatically. Diagnostics display the stored ID/name, authoritative source campaign, registration metadata and source matching. Unknown campaign IDs are explicitly labeled unknown.

## Preserved behavior

The 05:50 Asia/Karachi schedule, date finalization, deterministic credit/submission/code tie-break, carrier weights, sound/animation implementation, preview event isolation, financial records, sales ingestion, team membership and targets remain unchanged. Daily Arena's campaign filter is behaviorally identical. Preview stays a read-only Admin calculation and never publishes a ceremony. No migration is required.

## Production reconciliation status

December 8: user supplied 16 local validations, 31 SafeQuote submissions and 16 SafeQuote validations, with all agents excluded. These are supplied production observations, not a local database query. December 7: previously supplied 20 local versus 19 upstream validations remains unresolved. No production PostgreSQL access is configured. No real winner is claimed, and synthetic browser fixtures do not establish a production winner.

The operator reports the production toggle OFF and is confirming it was saved. The verification script refuses to proceed if persisted automatic recognition is ON. It never changes the setting.

## Secure read-only Ubuntu verification

Use the supplied four-file verification bundle in a separate review directory, or a separately reviewed checkout containing this patch and installed project dependencies. Copying a review checkout is not deploying or restarting the service. The shared helper must accompany the updated script. Example review directory: `/var/tmp/sales-arena-hero-review`; substitute the actual review directory if different. The protected env path below is the existing runbook path.

```bash
umask 077
mkdir -p /var/tmp/sales-arena-hero-review
# Upload the supplied hero-eligibility-verification.tar.gz to your home directory first.
tar -xzf "$HOME/hero-eligibility-verification.tar.gz" -C /var/tmp/sales-arena-hero-review
# Use the already-installed dependency directory; this does not edit the deployed application.
ln -s /var/www/sales-arena/staging/node_modules /var/tmp/sales-arena-hero-review/node_modules
cd /var/tmp/sales-arena-hero-review
sudo node --env-file=/etc/sales-arena/sales-arena.env scripts/verify-daily-hero.mjs 2026-12-07 2026-12-08 > "$HOME/daily-hero-verification.json"
```

Do not run an old copy of the script from the deployed checkout. This requires Node with `--env-file`, plus the reviewed project's installed `pg` and `typescript` dependencies. Prefer a separately provisioned SELECT-only database role/environment if available; the script additionally enforces connection-level and transaction-level read-only mode and rolls back. It only issues SELECT/SHOW and authenticated SafeQuote GET requests. Credentials are loaded from the protected environment, never printed. The command does not enable recognition, migrate, sync, replay, or restart anything.

The JSON includes both dates, UTC boundaries, selected campaign, each agent's registration/source campaign, exact credits, local validations, upstream submissions/validations, count deltas, duplicate-row counts, latest ingestion timestamp, exclusions and eligible ranking. It never prints individual case IDs, customer details, passwords or tokens. Agent names/user codes are staff performance information: share only this JSON through the authorized private channel after reviewing it; do not share the env file, raw source payloads or database dump. You may consistently pseudonymize staff names/codes if needed, retaining distinct identities and their metrics.

Exit 0 means the read-only comparison completed without detected identity/count problems; it may still have no winner under an excluded campaign. Exit 2 means discrepancies were found and winner is withheld. Exit 1 means activation, connectivity or source failure. The script never silently adjusts counts. Per-agent deltas narrow the 20/19 discrepancy but do not prove a case-level cause; further separately reviewed read-only investigation may be necessary.

## Verification results

- TypeScript: passed.
- Production build: passed.
- Unit tests: 392 passed in 49 files.
- Focused Hero PostgreSQL tests: 17 passed (10 existing, 7 date/campaign/script tests).
- Final full PostgreSQL regression: 227 passed, 8 failed in 235 tests. All eight failing names occur in the existing unchanged-baseline evidence (`playwright-report/daily-hero-baseline-results.log`); no new failure names. Categories: background-sync (1), team-targets (1), teams (4), weekly-top (2). One previously recorded Team Management API failure did not recur. The suite is not fully green; unrelated failures were not suppressed or rewritten.
- Chromium: **4/4 passed**, plus the strengthened **1/1 paired-TV preview-isolation rerun**. Actual Next production build, authenticated Admin, real test PostgreSQL, controlled upstream source; valid and excluded campaigns; December 6/7/8 selection; Normal 1080p and Christmas 4K; assigned emoji; completed crown animation; audio source starts after each preview click; unchanged history and no preview on a paired TV. Normal/Christmas test captured no JS/console errors or HTTP 5xx responses. Existing two-TV durable-event/acknowledgment/reconnect behavior also passed. Screenshots were visually reviewed: no visible clipping or overlaps. Audio playback calls were verified, not human-audited loudspeaker output.

Browser fixtures are synthetic, isolated at localhost:54339/team_targets_test with the automatic scheduler and sales sync disabled. The fixture database is reset under an exact host/port/name guard. December 7 uses 20 raw validations; December 8 uses 14, deliberately not claimed to match production's 16. The preview and read-only source calculations are exercised against real PostgreSQL and the actual Next application. A standalone-script hashbang/loader incompatibility and an incomplete fixture campaign row were corrected during testing; final assertions were not weakened.

### Local evidence artifacts

- `playwright-report/hero-eligibility-unit.log`
- `playwright-report/hero-eligibility-build.log`
- `playwright-report/hero-eligibility-integration.log`
- `playwright-report/hero-eligibility-browser.log`
- `playwright-report/hero-eligibility-paired-preview.log`
- `playwright-report/hero-eligibility-review/hero-normal-1080p.png`
- `playwright-report/hero-eligibility-review/hero-christmas-4k.png`
- `playwright-report/hero-eligibility-review/hero-date-selector.png`
- `playwright-report/hero-eligibility-review/hero-campaign-exclusion.png`
- `playwright-report/hero-eligibility-verification.tar.gz` (four reviewed source files only, no credentials or dependencies).

These ignored artifacts show isolated fixture winners, not real production winners. Pre-existing untracked `AGENTS.md` is unchanged.

## Files changed

- `shared/sales/campaign-eligibility.ts`: authoritative feed identity and exact matching predicate.
- `backend/safequote/mapper.ts`: reuses the unchanged feed identity.
- `frontend/components/arena/LiveLeaderboard.tsx`: same exact filter via shared predicate.
- `backend/recognition/hero-calculation.ts`: source-based eligibility and campaign/matching evidence.
- `frontend/components/admin/celebrations/DailyHeroSettings.tsx`: actionable campaign diagnostics.
- `scripts/verify-daily-hero.mjs`: same rule, both dates and sanitized reconciliation evidence.
- `tests/unit/campaign-eligibility.test.ts`: mapper and restriction parity.
- `tests/integration/hero-preview-dates.test.ts`: null/legacy metadata, both dates, exclusions and script parity.
- `tests/e2e/daily-hero.ui.spec.ts`: real authenticated preview, campaigns, dates, emoji/crown/audio and isolation.
- `docs/DAILY-HERO-ELIGIBILITY-FIX.md`: this report.

## Manual deployment and rollback

Keep automatic recognition OFF. Review the diff, resolve the production comparison, and inspect local browser evidence before separately approving deployment through the normal runbook. No schema or data changes are needed. After any manually approved deployment, read the production diagnostics and validate both Admin-only previews before considering activation. Do not replay December 9. Rollback is the normal release rollback to `ae79d01` with recognition still OFF; no database rollback or historical-record changes are required.
