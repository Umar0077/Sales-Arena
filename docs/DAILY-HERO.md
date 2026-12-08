# Daily Top Scorer / Hero of the Day

Local implementation against `7b7c044`. Automatic recognition defaults **OFF**. No commit, push, deployment, production restart, production migration or production-data change was performed.

## Schedule and reporting interval

The existing production architecture is an always-running Next.js Node server managed by the Ubuntu `sales-arena` systemd service (see `DEPLOYMENT.md`). `instrumentation.ts` starts the new server scheduler separately from sales ingestion. No Admin/TV browser is needed. It never runs migrations.

The due time is fixed at **05:50:00 Asia/Karachi, daily** (`00:50 UTC`). A deadline timer wakes at that instant; a 30-second server heartbeat also handles recovery and retries. Work does not overlap within a process. PostgreSQL transaction advisory locking coordinates all processes. The schedule is not an operating-system hard-real-time guarantee: database/upstream work takes time, and a busy TV waits for higher-priority celebrations.

The existing Daily Arena uses business calendar dates and SafeQuote's `from=YYYY-MM-DD&to=YYYY-MM-DD` submissions. There is no established custom end-of-shift interval in that pipeline. Therefore this feature selects a **fully completed business calendar day**, using the existing configured business timezone (default `America/New_York`). It does not redefine Daily Arena boundaries.

Admin's configurable **finalization cutoff** is a local `HH:MM`, default `00:00`. At/after the cutoff, select yesterday in the business timezone; before the cutoff, select the day before yesterday. This setting delays finalization; it is not an intraday shift boundary. A custom shift spanning parts of two dates would require authoritative timestamped submissions, which the current date-based API does not supply.

Example: the December 9, 2026 ceremony at 05:50 PKT is December 8 at 19:50 New York. With the default cutoff, its reporting day is **December 7**, exactly `[2026-12-07T05:00:00Z, 2026-12-08T05:00:00Z)`. December 8 is still open and is never presented as final. PostgreSQL `AT TIME ZONE` calculates both boundaries independently, including 23/25-hour DST days.

Admin diagnostics show the selected date, exclusive-end UTC interval, business timezone, current UTC/PKT/New York clocks and next scheduled occurrence. Review this interval before activation.

## Winner and source integrity

The winner follows the existing Daily Arena's priority: **exact carrier-weighted credits descending**, then submitted sales descending. Remaining ties use normalized stable `user_code` ascending, avoiding dependence on name changes, locale or random ordering. Existing Daily/Weekly/Monthly rankings are not edited.

The ceremony displays **raw unique validated transactions**, plus submitted sales. The snapshot also retains exact credited values and every eligible candidate's ranking inputs. Thus Mansoor's two Corebridge transactions plus one Aetna transaction display **3 validated, 3 submitted**, while ranking credit remains **2**. Gerber/Corebridge weighting reuses `sqlCarrierWeight` unchanged.

Sources:

- `validated_sales`, `status='validated'`, matching `validated_at` interval; `COUNT(DISTINCT case_id)` and existing unique case constraint.
- Fresh authenticated SafeQuote `/closers` response for exactly that date; repeated aggregate rows are never summed.
- Existing registered agents matched by normalized stable `user_code`, with the existing leaderboard campaign filter. No agent creation, name-based identity matching or team-membership rewrite.
- Existing emoji assignment by agent ID, immutable asset URL and original stored PNG bytes.

Missing verified source identities, conflicting duplicate aggregate rows, ambiguous registered codes, or disagreement between upstream raw validations and local validations fail calculation. A failure retries within the delivery window; it never invents zero submissions or finalizes a potentially incomplete winner. No qualifying sales produce a persisted **No Eligible Winner** skip.

SafeQuote is exercised through an isolated local fixture in tests, not production. Its date-filtered endpoint contract remains a deployment dependency. Freshness reports distinguish a fresh upstream response from the most recent eligible sale stored locally; neither claims external data is infallible.

## Persistence, restart and delivery

Additive migration **015_daily_hero.sql**, after unchanged migrations 001–014, creates:

- `daily_hero_runs`: one unique scheduled timestamp and deterministic ceremony ID; frozen configuration, ranking/winner snapshot, interval, attempted/generated/published times, attempts, status, reason/error.
- `daily_hero_health`: persistent scheduler heartbeat/error.
- `daily_hero_acks`: idempotent paired-display `started`, `completed`, or `interrupted` browser reports.

Configuration is isolated under `admin_settings['recognition.daily_hero']`. Admin changes use existing session, same-origin and CSRF guards and are audited. Activation time is server-owned; enabling does not announce an occurrence that predates activation.

Each attempt holds a transaction advisory lock shared with configuration writes. The snapshot, final status, audit and PostgreSQL `NOTIFY` are committed together. A crash before commit rolls back the attempt; after commit, the durable outbox remains available even if the local broadcast did not happen. Final published/skipped records cannot be recalculated by a retry. Failed attempts may retry without replacing a finalized winner.

Recovery evaluates only the latest due scheduled occurrence. It may publish within **10 minutes** of its original deadline. Older missed occurrences are recorded as skipped without fetching a stale winner or sending a late ceremony. It does not generate a backlog of ceremonies after a long outage.

Delivery uses the existing `sales_arena_events` PostgreSQL relay and `arena.recognition.daily_hero` SSE event. The NOTIFY payload contains only the ceremony ID; the stream loads the committed snapshot. Existing stream connection and heartbeat recover a still-valid outbox item. No additional browser timer, polling service or WebSocket is introduced. For multiple Node processes, retain/set `SALES_ARENA_EVENT_BUS=postgres`; the existing heartbeat also repairs a missed relay notification.

Existing IP access checks and device-cookie resolution remain in force. A paired display that has started/completed a ceremony is excluded from reconnect delivery. Client storage suppresses repeat starts across refreshes, and current/queued IDs suppress duplicate transport messages. Expired queued ceremonies are discarded without audio. Full queues may defer/drop low-priority Hero entries; heartbeat delivery can requeue them until expiry. A screen that remains busy for the entire window will not play a stale ceremony.

**Published is not proof of TV playback.** Run status remains `published`; per-display acknowledgment phases are separate. Only same-origin, currently paired display cookies can persist a recent acknowledgment. These are browser reports, not microphone/physical-screen verification. Unpaired displays retain existing read access rules but cannot create verified device acknowledgments. There is no manual live replay endpoint.

## Presentation and audio

`DailyHeroCelebration` uses the existing `CubCharacter` SVG, including the Christmas variant. Separate shoulder/head motions present the crown; a five-second crown path settles onto the agent artwork, followed by golden sparkles and title/stat reveal. It does not trigger the mascot sale-dance event.

The server scans actual PNG alpha values to derive normalized artwork bounds. The client maps them through `object-contain` letterboxing before positioning the crown. No asset bytes, faces, clothing, colors or backgrounds are changed. Missing/broken emoji images use the existing shared emoji renderer's supplied safe medal/initial fallback. Reduced-motion mode displays the final composition without the crown travel. CSS scales for 1080p/4K; Admin preview is portaled to the viewport to avoid clipping by its settings card.

Hero is its own low-priority tier in the existing celebration queue. It waits behind sales and existing team, bonus and spin flows. A newly active higher-priority spin/bonus/team flow interrupts Hero and records that phase. It calls the existing **cash-bonus trumpet** once, keyed by ceremony ID, subject to existing audio permissions/category settings. The only shared audio helper extension is an optional owner key when stopping a sound; Hero cancellation cannot stop another award's trumpet, including a deferred decode owned by Hero. Existing callers and original sound files are unchanged.

Admin includes saved enable/duration/cutoff/trumpet/crown settings, real calculated winner and exact counts, upcoming/last runs, last announced winner, Normal/Christmas local preview, diagnostics refresh/read-only recalculation, last-event inspection, and 30 recent history rows. Preview never writes a run, sends a live event, changes a reward or acknowledges playback.

## Verification

- TypeScript: passed.
- Full unit suite: **389 passed, 48 files**. Includes exact scheduling with virtual clocks, DST/reporting cutoff, weighted tie ordering, alpha placement, rendered counts/fallback, queue priority, one trumpet, interruption, stale-event and preview isolation tests. Existing original-sound fingerprint, sale/voice, weekly/team, spin, bonus and dance tests pass.
- New isolated PostgreSQL suite: **10 passed**. Includes concurrent workers, restart/retry, duplicate imports, snapshot immutability, default-off/activation boundary, missed-run expiry, inconsistent upstream rejection, Admin session/CSRF and paired acknowledgment checks.
- Full isolated PostgreSQL suite: **219 passed / 9 failed (228 tests, 28 files)**. All ten new Hero tests passed in the final full run.
- All nine failures were reproduced in an archived **unchanged `7b7c044`** baseline: five `teams.test.ts`, two `weekly-top.test.ts`, one `background-sync.test.ts`, one `team-targets.test.ts`. The old assertions include full-week-end versus week-to-date boundaries, old sync payload keys, old team expectations and a stale test session. No unrelated behavior/test assertions were edited to hide these failures.
- Production build: passed, including the final rebuild after the retry-configuration correction.
- Browser suite: **2 passed**, production-build Chromium/Chrome, real isolated PostgreSQL, local SafeQuote fixture. Tests cover real calculated snapshot and assigned asset, previews at 1920×1080 and 3840×2160, exact viewport bounds, two independently paired browser contexts, completion acknowledgments, refresh suppression and stale-event exclusion.
- Screenshots were visually inspected. The first inspection caught a clipped 4K Admin preview; the portal fix and regression assertions are included. Physical office TV/speaker output and the live Ubuntu process were not tested or changed.

Local evidence (ignored build/test artifacts):

- `playwright-report/daily-hero-review/hero-normal-1080p.png`
- `playwright-report/daily-hero-review/hero-christmas-4k.png`
- `playwright-report/daily-hero-review/hero-live-tv.png` (crown in flight)
- `playwright-report/daily-hero-review/hero-preview.webm`
- `playwright-report/daily-hero-unit.log`
- `playwright-report/daily-hero-integration-final.log`
- `playwright-report/daily-hero-baseline-results.log`
- `playwright-report/daily-hero-build.log`

Test PostgreSQL was exclusively the existing local container `codex-team-targets-test`, bound to `127.0.0.1:54339`, database `team_targets_test`. Test harness resets/migrations/fixtures were limited to that test database.

## Deployment plan — manual, not executed

1. Review the diff, reporting-date example and documented baseline test failures. Build a separate candidate release; preserve the current `7b7c044` release for rollback.
2. Take the normal database backup. Review migration 015 and run the existing migration command manually using the correct protected production environment. No startup auto-migration is added. Migrations 001–014 and all existing business records remain unchanged.
3. Confirm the existing Ubuntu service is always running and configured to restart on failure. Confirm system time synchronization. No new cron job or separate service is required; the scheduler starts from Node instrumentation.
4. Keep automatic Hero disabled. `DAILY_HERO_SCHEDULER=false` additionally disables the server scheduler if an operational kill switch is needed. In development it runs only with `DAILY_HERO_SCHEDULER=true`; in production it runs by default when DATABASE_URL is configured.
5. Manually switch/restart the service using the existing deployment runbook. For more than one server process enable the existing PostgreSQL event bus. Confirm a fresh heartbeat in Admin within 30 seconds and healthy calculations using actual date-filtered upstream responses.
6. Review the completed reporting interval, counts, real emoji and both previews. Check existing sales/bonus/spin audio and paired-display permissions. Browser audio must already be unlocked by the existing Arena flow.
7. Enable **Automatic Daily Celebration** and save only after review. The next future 05:50 PKT occurrence is eligible. Inspect the resulting snapshot, publication and individual browser acknowledgments separately.

## Rollback — manual, not executed

Disable Automatic Daily Celebration in Admin to prevent future publication/delivery, or set `DAILY_HERO_SCHEDULER=false` and restart through the normal operational process. A ceremony already started may finish; it never modifies financial data. Restore the prior release if needed. **Leave migration 015 tables and finalized history intact**: the old release ignores them, and keeping them prevents duplicate announcements on a later redeployment. Do not delete sales, memberships, rewards, emoji assignments, team targets or existing configuration. No destructive down-migration is provided.

## Exact changed files

Existing files with focused integration edits:

1. `app/admin/(panel)/celebrations/page.tsx`
2. `app/api/arena/stream/route.ts`
3. `backend/events/broadcaster.ts`
4. `database/migrate-core.mjs`
5. `frontend/audio/celebration-sounds.ts`
6. `frontend/components/arena/LiveApiSync.tsx`
7. `frontend/components/celebrations/CelebrationOverlay.tsx`
8. `frontend/features/celebrations/tiers.ts`
9. `instrumentation.ts`
10. `shared/types/index.ts`

New implementation, migration, documentation and tests:

11. `app/api/admin/celebrations/daily-hero/route.ts`
12. `app/api/arena/daily-hero/ack/route.ts`
13. `backend/recognition/daily-hero.ts`
14. `backend/recognition/daily-hero-scheduler.ts`
15. `shared/recognition/daily-hero.ts`
16. `database/migrations/015_daily_hero.sql`
17. `frontend/recognition/daily-hero.ts`
18. `frontend/components/celebrations/DailyHeroCelebration.tsx`
19. `frontend/components/celebrations/daily-hero.css`
20. `frontend/components/admin/celebrations/DailyHeroSettings.tsx`
21. `daily-hero.playwright.config.ts`
22. `tests/e2e/daily-hero.ui.spec.ts`
23. `tests/e2e/hero-upstream.mjs`
24. `tests/integration/daily-hero.test.ts`
25. `tests/unit/daily-hero.test.ts`
26. `tests/unit/daily-hero-ui.test.tsx`
27. `tests/unit/daily-hero-scheduler.test.ts`
28. `docs/DAILY-HERO.md`

The pre-existing untracked `AGENTS.md` was read and left unchanged; it is not part of this implementation. Preview images/videos and logs are ignored artifacts, not application assets.
