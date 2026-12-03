# Broadcast experience upgrade

Local implementation; no commit, deployment, production write or migration performed.

## Behavior

The Cub displays each queued validated sale separately using the existing priority director. The banner is inside its SVG rig: connected sleeves and foreground gripping paws surround the agent name and PostgreSQL-backed emoji. The validated payload supplies user_code. Banner rendering starts synchronously when the director permits a sale (bonus/spin priorities still apply). Existing approved-sale audio owns the sound; the Cub adds no feeding sound. Other Cub actions remain available.

The ticker uses the shared period metrics, live targets, team standings, rewards store and authoritative spin-winner board. LiveApiSync owns SSE, polling, wake and reconnect reconciliation. No additional stream or per-animation network work is introduced. Recent event messages are deduplicated and bounded to eight; animation uses CSS transforms. Raw transactions and credited target progress are explicitly labeled. Tied credited leaders are named together. Unknown data is omitted or marked as awaiting verified updates.

Admin Appearance & Sound provides ticker enable, speed (20–100 px/s), per-mode visibility and an isolated SAMPLE preview. Values use the existing validated arena.config PostgreSQL row, audit and SSE revision path. No database migration is required. Christmas-only CSS adds evergreen/burgundy panels and gold borders. Existing snowfall, voice selection, mute and volume remain intact. Live celebration, team and Cub sounds use the original variants in both themes; existing explicitly selected local holiday sound previews remain available.

## Rollout

1. Complete isolated PostgreSQL and browser QA before deploying; inspect 1920×1080 and 1366×768 screenshots, particularly custom mascot positions.
2. Build this revision with the existing release process. Do not run migrations for this feature.
3. Start with the ticker disabled if staged rollout is desired, then enable it in Appearance & Sound. Verify a genuine sale on two displays, consecutive sales, a spin, bonus, theme switch and reconnect.
4. Roll back using the previous application release. The added JSON settings are backward-compatible; do not alter sales, awards or membership records.

## Limits

Immediate means no added delay once existing higher-priority celebrations allow the Cub to run. A disabled/hidden Cub retains its existing visibility behavior. No synthetic production events or payout changes are needed. Ticker news is read-only; historical recognition messages are not reconstructed when there is no authoritative stored item in the existing client state. Sample data is restricted to the labeled Admin preview.

## Changed files

- `app/(arena)/layout.tsx`
- `app/admin/(panel)/settings/page.tsx`
- `app/globals.css`
- `backend/settings/arena-config.ts`
- `frontend/audio/engine.ts`
- `frontend/components/arena/LiveApiSync.tsx`
- `frontend/components/cub/ArenaCub.tsx`
- `frontend/components/cub/CubCharacter.tsx`
- `frontend/components/cub/CubPlayer.tsx`
- `frontend/components/cub/CubStage.tsx`
- `frontend/components/cub/arena-cub.css`
- `frontend/cub/director.ts`
- `frontend/cub/machine.ts`
- `frontend/events/bus.ts`
- `shared/settings/defaults.ts`
- `shared/settings/global-keys.ts`
- `shared/types/index.ts`
- `tests/unit/cub-director.test.ts`
- `frontend/components/admin/TickerSettings.tsx`
- `frontend/components/arena/LiveTicker.tsx`
- `tests/e2e/broadcast-upgrade.ui.spec.ts`
- `tests/unit/broadcast-upgrade.test.tsx`
- `docs/BROADCAST-UPGRADE.md`
- `broadcast.playwright.config.ts`

Additional audio files: `frontend/audio/team-stingers.ts`, `frontend/cub/sounds.ts`.

## Verification

- TypeScript: passed; final production build also completed TypeScript successfully.
- Full unit suite: 37 files, 340 tests passed.
- Focused final tests: 29 passed (banner identity/lifecycle/queue, ticker metrics/ties, existing Christmas behavior).
- Browser checks: banner, original emoji, duplicate delivery and lifecycle at 1920x1080 and 1366x768, using installed Chrome and a local production server. Screenshots are under test-results/broadcast-*.png.
- Targeted ESLint and git diff --check: passed.
- PostgreSQL integration attempt: blocked by ECONNREFUSED 127.0.0.1:54329; Docker daemon is stopped. No production database was used. Re-run the isolated suite before release.
- The browser fixture does not provide a complete SafeQuote dataset: these are focused presentation checks, not certification of all populated leaderboard layouts or multi-TV soak performance. No CPU/GPU benchmark or extended load test was performed.

The runtime ticker adds no animation-frame fetches. It reuses shared refreshes; its separate team-standings consumer may issue one additional coalesced read per shared data refresh. This is bounded by the existing refresh cycle, but should be observed during multi-display staging QA.

Browser cases both reported success; the Windows Playwright/server wrapper lingered during teardown and was stopped after the completed cases. Logs are retained in `test-results/broadcast-logs/`, including the unavailable test-database run. Screenshots were inspected and the compact banner/footer overlap was corrected.

Commands: `npm run typecheck`, `npm test`, `npm run test:integration`, `npm run build`, and `npx playwright test -c broadcast.playwright.config.ts tests/e2e/broadcast-upgrade.ui.spec.ts` (requires a completed production build and installed Chrome).
