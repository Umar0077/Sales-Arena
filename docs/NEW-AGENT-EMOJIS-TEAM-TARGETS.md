# Agent emojis and team targets — local implementation

## Scope and verified identities

The authenticated SafeQuote closer directory was read on December 8, 2026. No SafeQuote or production database records were changed. The following codes were verified against that directory, not inferred from filenames:

| Agent | Verified user_code | Supplied asset |
| --- | --- | --- |
| Mahnoor Ali | CLS-3A2FDE6B | Mahnoor Ali.png |
| Muhammad Saad | CLS-A4B0606A | Muhammad Saad.png |
| Muzamil Ali | CLS-021EDED4 | Muzamil Ali.png |
| Zeeshan Habib | CLS-7F8BE119 | Zeeshan Habib.png |

All four actual files are 1254 × 1254 PNGs with alpha transparency. Fully transparent pixels account for approximately 56.8%, 49.2%, 59.3% and 51.9%, respectively. All corners are transparent; no opaque white background was found. Original supplied files remain unchanged. The staged copies are byte-identical, with SHA-256 checksums in the manifest. No outline, background, resizing or recompression was added. Existing contain sizing and fallback rendering remain in use.

Production registered agent IDs, existing assignment statuses and missing-agent status have **not** been inspected. Those are reported by the controlled database dry run. The isolated tests use fixture IDs, never evidence of production registration. The script refuses the entire write if an agent is missing, has an identity mismatch, or has an existing different assignment without explicit replacement. It never creates agents or changes membership. A missing agent must first be investigated through the existing verified closer synchronization workflow.

The batch uses the existing PostgreSQL asset/assignment tables and stable-code lookup API. Existing AgentEmoji consumers—including sale celebrations, mascot banners, supported recognition surfaces and Admin previews—resolve the same central assignment. Initials-only leaderboard/podium surfaces were not redesigned. Sound, popup queue and event timing code is unchanged.

## Team targets

Admin → Target Management now includes Team Targets, separate from existing floor/agent targets. Active teams have independent daily, weekly and monthly targets, enabled status, effective date and optional notes. Every edit appends a version and an audit record; stale edits return 409. Live progress refresh preserves unsaved form edits. History shows the latest 200 versions for the selected period.

Targets recur until superseded. The latest effective version as of the viewed business date applies to that period's entire achieved total. A disabled version suppresses older enabled versions. Changing the target does not reset or rewrite sales. Future periods have zero progress until they begin.

Arena and Admin reuse the same existing raw count SQL: distinct validated case IDs, configured business timezone/date range and effective-dated team_memberships. The team count helper is extracted without changing its attribution rules. Weighted performance, close rates, rankings, bonuses, spins and financial history remain separate and unchanged.

Each Arena card retains its existing totals, logo and heading outline, and adds achieved / target, percentage, remaining sales and a progress bar. 18 / 15 remains 18 / 15 and 120%, with zero remaining and the bar capped at 100%. Missing/disabled targets show Target Not Set; missing raw data is never replaced with weighted data. Normal/Christmas colors and reduced-motion settings are respected.

Sales use existing refresh paths. Target saves invalidate the existing standings cache and broadcast the existing teams.updated event. Target revision is included in the existing sync fingerprint for other server instances. No new polling interval, event type, WebSocket service or sale processing path was introduced.

## Migration

`014_team_sales_targets.sql` adds only the versioned team_sales_targets table and index. Existing floor/agent target schemas are unsuitable because they serve separate business/financial rules. No existing records are modified. Public standings tolerate the table being absent during rollout; Admin target operations require migration 014. Leave the additive table in place on application rollback.

## Exact implementation files

Modified:

- app/admin/(panel)/targets/page.tsx
- backend/live/sync-state.ts
- backend/teams/standings.ts
- database/migrate-core.mjs
- frontend/components/arena/screens/TeamsScreen.tsx
- shared/teams/ranking.ts
- tests/integration/migrations.test.ts

Added:

- app/api/admin/team-targets/route.ts
- backend/targets/team-store.ts
- backend/teams/validated-counts.ts
- database/migrations/014_team_sales_targets.sql
- frontend/components/admin/teams/TeamTargets.tsx
- frontend/components/arena/teams/TeamTargetProgress.tsx
- shared/teams/targets.ts
- scripts/assign-agent-emoji-batch.mjs
- scripts/assign-agent-emoji-batch.d.mts
- assets/agent-emoji-batch-2026-12/manifest.json
- assets/agent-emoji-batch-2026-12/Mahnoor Ali.png
- assets/agent-emoji-batch-2026-12/Muhammad Saad.png
- assets/agent-emoji-batch-2026-12/Muzamil Ali.png
- assets/agent-emoji-batch-2026-12/Zeeshan Habib.png
- tests/unit/team-targets.test.tsx
- tests/unit/new-agent-emoji-surfaces.test.tsx
- tests/integration/team-targets.test.ts
- tests/integration/new-agent-emoji-batch.test.ts
- tests/e2e/new-agents-team-targets.ui.spec.ts
- team-targets.playwright.config.ts
- docs/NEW-AGENT-EMOJIS-TEAM-TARGETS.md

Pre-existing untracked AGENTS.md is not part of this change. Verification logs and browser screenshots are local ignored artifacts, not application files.

## Manual deployment plan (not executed)

1. Review the diff, test results and known baseline failures. Retain the current and rollback releases and take the normal database backup. Include the four PNGs and manifest in the release artifact; run the batch from the repository root.
2. Review/apply migration 014 using the existing migration process against the explicitly selected deployment database. Deploy the reviewed application through the normal release procedure. No production migration or deployment was performed during this work.
3. With no database variable, `node scripts/assign-agent-emoji-batch.mjs` verifies the assets only. For the assignment dry run, set **EMOJI_DATABASE_URL** securely to the intended database and run the same command without flags. It opens a read-only transaction and reports name, code, file, registered ID, previous asset ID, intended asset ID and status. Save that JSON report securely for rollback. The script deliberately does not fall back to DATABASE_URL.
4. Investigate any missing/mismatched agent through existing verified synchronization. Review any existing different assignment. Once authorized, run `node scripts/assign-agent-emoji-batch.mjs --apply --confirm-database=<database-name>`. Add `--replace-existing` only when replacement of these specific four assignments was reviewed. All writes are transactional, compare-and-swap protected and audited. Repeating the same batch is idempotent. Unrelated assignments are untouched.
5. Use Admin to configure each team's targets; none are invented or preconfigured by migration. Verify the same day/week/month counts in Admin and Arena, both themes, and the four emoji previews. Observe a genuine incoming sale through the existing stream; do not invent production sales to test celebrations.

## Rollback

Restore the previous application release. Keep the additive target table and its history; do not drop it, delete versions, or run destructive down migrations. Correct a target through a new Admin version or disable it. For an emoji rollback, use the saved dry-run report to restore only the four affected previous assignments through the existing Admin workflow or a reviewed compare-and-swap operation that first confirms the current assignment still equals this batch's asset. If previously unassigned, remove only that specific new assignment after the same check. Keep immutable asset rows; no cleanup of unrelated assets is required. Never rewrite agents, memberships, sales, payouts, spin balances or reward history.

## Verification scope

Final results (December 8, 2026):

| Check | Result |
| --- | --- |
| TypeScript (`npx tsc --noEmit`) | Passed; production build's TypeScript check also passed |
| Unit tests (`npm test`) | 360 passed, 41 files |
| Focused isolated PostgreSQL integration | 20 passed, 6 files: targets, team-targets, agent-emojis, new-agent-emoji-batch, team-sync-and-counts, migrations |
| Legacy Teams integration | 14 passed, 5 failed; the same five failures reproduce on unchanged HEAD |
| Playwright (`npx playwright test -c team-targets.playwright.config.ts`) | 6 passed: Admin CRUD/live draft preservation; day/week/month targets in Normal/Christmas at 1920/3840; all four original emoji API bytes and rendered sale celebrations |
| Production build (`npm run build`) | Passed |
| Asset-only batch inspection | Passed for all four PNGs; no database accessed |
| Diff whitespace check (`git diff --check`) | Passed |

The initial broader integration run also caught an obsolete migration-count assertion, which was updated to include all registered migrations; its final rerun passes. Local logs are in `test-results/feature-logs/`. Browser screenshots are under the corresponding `test-results/new-agents-team-targets.ui-*` folders. Existing React act warnings occur in the unrelated spin unit tests; they do not fail the suite.

The isolated database is local PostgreSQL 17, database `team_targets_test`, bound to 127.0.0.1:54339 in container `codex-team-targets-test`. Browser configuration refuses any other host/port/database. Production credentials were not used for tests. Browser tests use the production build, actual local Admin/emoji APIs, controlled public standings fixtures and injected existing SSE event types. They do not claim a live production SafeQuote/multi-TV transport soak test. The existing sales ingestion and notification code was not changed.

The broader integration run exposed five existing failures in tests/integration/teams.test.ts. All five reproduce against unchanged HEAD: legacy winner fixtures lack the now-required raw sales, an old unassigned-agent expectation predates verified closer synchronization, and a celebration fixture assumes an outdated business date. These unrelated tests were not rewritten to hide failures. Baseline output is retained with the verification logs.
