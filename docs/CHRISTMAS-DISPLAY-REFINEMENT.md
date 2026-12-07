# Christmas display refinement

## Scope

UI-only completion of the existing uncommitted Christmas refinement. The pending implementation was preserved and reviewed. This pass additionally corrected Christmas background stars, podium/MVP surfaces, small-screen header overflow, loading-title paint, reward-label contrast, and browser fixture/assertion issues.

- Snow: 42 light / 72 medium particles, larger 4–9px flakes; lite mode remains bounded and reduced motion uses 14 static flakes.
- Christmas ticker: 64–96px tall with 22–34px text; measured height reserves space above the strip and measured text width maintains scroll speed. Messaging and event subscriptions are unchanged.
- Santa beard: larger soft shape inside the existing head rig, with expression paths preserved.
- Seasonal paint: red, green, warm white and gold across cards, podiums, celebrations and rewards. Normal-mode colors and ticker dimensions remain unchanged.
- Christmas header wraps below 1600px so the seasonal badge does not push display controls off-screen.

## Exact implementation files

- `app/(arena)/layout.tsx`
- `app/globals.css`
- `frontend/components/arena/ArenaLeaderboard.tsx`
- `frontend/components/arena/BroadcastHero.tsx`
- `frontend/components/arena/LiveTicker.tsx`
- `frontend/components/arena/screens/parts.tsx`
- `frontend/components/arena/teams/TeamSaleCelebration.tsx`
- `frontend/components/celebrations/CelebrationOverlay.tsx`
- `frontend/components/celebrations/ConfettiCanvas.tsx`
- `frontend/components/celebrations/WeeklyTopCelebration.tsx`
- `frontend/components/celebrations/WeeklyTopTeamCelebration.tsx`
- `frontend/components/cub/CubCharacter.tsx`
- `frontend/components/spinflow/PrizeReveal.tsx`
- `frontend/components/spinflow/RecentSpinWinners.tsx`
- `frontend/components/theme/ChristmasSnowfall.tsx`

Tests: `tests/unit/christmas-display.test.tsx`, `tests/e2e/christmas-display.ui.spec.ts`.
Report: `docs/CHRISTMAS-DISPLAY-REFINEMENT.md`. Existing untracked `AGENTS.md` was left untouched.

## Verification

- `npm run typecheck`: passed.
- Targeted Vitest suites: 96 tests passed across 10 files, covering Christmas rendering, ticker measurement/cleanup, mascot rig, celebrations, queues, sounds, and spin UI.
- `npm run build`: passed.
- Chrome: all 7 cases passed. Normal and Christmas Daily, Weekly, Monthly and populated Teams screens at 1366×768, 1920×1080 and 3840×2160, plus reduced-motion/lite behavior. Checks cover horizontal overflow, ticker dimensions/reserved space, computed purple colors, beard dimensions, mascot/ticker clearance and browser errors. Screen-specific headings and loaded team cards are awaited before inspection. The Windows test-server teardown remained running after all case results and was stopped manually; this is not a clean runner exit.
- `git diff --check`: passed (only Windows line-ending notices).

## Limits and safety

Browser data is intercepted locally; no production writes or live sales integration tests were performed. Screenshots and bounded particle/motion checks are not a hardware frame-rate benchmark or a pixel-for-pixel Normal-theme baseline comparison. Raster branding is unchanged. Celebration surfaces also have component coverage; not every live event variant was exercised in Chrome.

No backend, API, database, calculation, reward eligibility, audio, SSE, event queue or financial-history changes. No commit, push or deployment.
