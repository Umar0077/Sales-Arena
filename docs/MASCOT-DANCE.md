# Mascot Actions — local implementation and release checklist

## Default safety

The additional admin-only brief takes precedence over the first brief's automatic-live default. The new system starts in **Preview Only — Not Active on Live Arena**. `liveEnabled` defaults to false when settings are absent, invalid or unavailable. Admin Preview is independent. Saving music/dance preferences cannot change the master flag: the server rejects that field in ordinary saves. Activation is a separate authenticated, CSRF-protected action requiring explicit confirmation and the current revision. Activation, deactivation, reset and manual commands are audited.

No production connection, migration, deployment, service restart, commit or push was performed. Tests write only to the explicitly isolated localhost test database. Existing AGENTS.md is not part of this feature.

## Admin controls

Admin → Mascot Actions provides the master live switch and confirmation dialog; automatic dance, music, random rotation, manual permission, manual music and reduced-motion controls; 0–100% mascot volume; default style; enabled rotation routines; configurable source offset, music length and fades; local music preview/stop; a full rehearsal; Normal/Christmas appearance; global mascot-only stop; safe reset and reload.

Dance duration remains fixed at 15 seconds for this release. Music defaults to 5 seconds and may be reduced, never extended beyond 5. Preview buttons never call a broadcast endpoint. Broadcast to Arena is a separate button, disabled while live activation is off. The server independently enforces the gate, including at SSE delivery. Global Stop remains available as a safety action while disabled.

Settings use a separate `admin_settings` key, `arena.mascot.dance`, with revision checking, transactional advisory locking and existing audit logs. **No migration is required.** No rows are written merely by deploying or loading the page. Migration 014, agent emojis, team targets and all financial tables are untouched.

## Articulated choreography

The existing cub is already a layered SVG. Its original drawing, branding, colors, proportions, Santa suit and beard are reused. The new choreography animates independent shoulder, hip, neck, body and rig groups with the Web Animations API; it is not a replacement image or a whole-image bounce.

| Selection | Motion |
| --- | --- |
| Horse-Riding Party | Alternating paw positions, bounce and left/right footwork |
| Side Shuffle | Side steps, coordinated arm swings and head/body sway |
| Moonwalk-Inspired Glide | Horizontal glide with alternating foot lifts and counter-motion |
| Robot Dance | Angular arms, stepped timing, mechanical head turns and pauses |
| Disco Party | Alternating raised arms, hip rhythm and side steps |
| Victory Dance | Arms-up cheer with alternating two-step footwork |
| Funny Freestyle | Mixed kicks, asymmetrical paws and expressive head turns |
| Random Mix | Deterministic selection from enabled routines, excluding the previous routine when alternatives exist |

Each routine blends through entry/exit poses. Reduced motion uses a static celebratory pose. Existing global accessibility settings remain stronger than the feature preference on live displays. The existing CubPlayer controls placement, TV bounds and ticker clearance; no extra mascot is inserted over a screen that has disabled the existing cub. The shared Arena layout supplies the same controller to eligible modes. Active spin ceremonies hide/block it through the existing visibility rules.

## Supplied music

Source: `desifreemusic-quirk-amp-bounce-funny-yet-banging-dance-track-with-quirky-synths-367724.mp3`, supplied by the user. The original Downloads file is unchanged. SHA-256: `17f51e815c3500ea40966d1ee29b78ffb3a0d6d1d3a574f67612eaa9c76217ba`.

The source decodes as 79.08 seconds, stereo, 48 kHz. The default segment is **12.00–17.00 seconds**. Analysis found sustained energy across each quarter-second: RMS 0.1205, mono peak 0.6228 and minimum quarter-second RMS 0.0220. The preparation script does not amplify the source; its conservative gain cap was 1.0. This is an energy/peak check, not a certified integrated-LUFS mastering measurement.

The default asset is a 5.000-second stereo PCM WAV at 24 kHz/16 bit, 480,044 bytes, with 80 ms fade-in and 350 ms fade-out. Endpoints are zero and the clip does not hit the PCM limit. An unchanged MP3 copy supports other configured offsets, but playback always specifies a bounded segment—never the full song. Decoded buffers are reused. The script and manifest record the processing details for reproduction.

Attribution supplied by the filename: DesiFreeMusic, “Quirk & Bounce”. **No license certificate accompanied the file; verify its public/commercial-use terms before deployment.** No other third-party music was added. Existing audio and attribution files are unchanged.

## Timing, concurrency and audio priority

The live controller consumes the already-verified, deduplicated `cub:sale` notification from the existing sale pipeline. Backfills, stale events and duplicate IDs do not qualify. A qualifying sale becomes eligible only after its existing standard popup finishes or the Teams popup reports its exit lifecycle. Bonus queues/exits, other sale queues and spin stages block the dance. No bonus or sale sound is replayed by this feature.

The dance timer starts with the visible animation callback, not the sale arrival. Music uses the existing Howler AudioContext/master gain with a dedicated per-source gain. It plays at 20% by default, is explicitly stopped within the first five seconds, and cannot resume later after a blocked/late request. The remainder of the 15-second dance is silent. Audio failure leaves the visual routine functional.

Existing sale, bonus, voice, team-stinger and spin engine entry points have a small mascot-only interruption hook. They never wait for dance audio and retain their existing sounds, volume rules and sequencing. The new controller never stops or modifies those sounds. Global Stop, disable, hidden tab, unmount and interrupted dances clear their own timers/audio only.

The automatic-sale browser check exposed an existing early-load exception in Howler's duration metadata read. That read now falls back to the already-existing completion timeout if metadata is unavailable, preserving the one playback request, end/error listeners and queue order. A focused regression test covers the throwing metadata case.

Busy policy: at most **one pending automatic dance** (latest completed eligible sale). Further completions coalesce that optional dance, not sales, bonuses or their queues. A new priority popup cancels an active dance rather than restarting its timer. Manual play while busy is skipped, never held in an unbounded queue. Global Stop clears active/pending dance work; it does not turn off future automatic celebrations.

## Multi-display behavior

New settings and commands travel over the existing SSE connection and existing PostgreSQL event relay, not another socket or polling service. Commands carry IDs, timestamps, expiry and a configuration revision. Each tab ignores repeats/expired commands and rereads authoritative settings before playing. The server rechecks the master gate before delivering play commands. Missing settings/database errors deny live activation. Disabling sends an update that stops active dance/music; reconnection and the existing refresh cadence also reconcile settings.

Displays start after their own priority celebration finishes and honor their local audio permission state. They are not sample-locked across separate devices. Shared deterministic selection normally picks the same routine for the same sale, but different previous routines can change no-repeat selection. No expired music is queued for a later user gesture. Existing display pairing/IP security is retained.

## Exact changed files

Modified:

- app/api/arena/stream/route.ts
- backend/events/broadcaster.ts
- frontend/audio/celebration-sounds.ts
- frontend/audio/engine.ts
- frontend/audio/team-stingers.ts
- frontend/audio/voice-announcer.ts
- frontend/components/admin/AdminShell.tsx
- frontend/components/arena/LiveApiSync.tsx
- frontend/components/cub/ArenaCub.tsx
- frontend/components/cub/CubPlayer.tsx
- frontend/events/bus.ts

Added:

- app/admin/(panel)/mascot-actions/page.tsx
- app/api/admin/mascot-dance/route.ts
- app/api/arena/mascot-dance/route.ts
- backend/cub/dance.ts
- shared/cub/dance.ts
- frontend/components/admin/MascotActions.tsx
- frontend/components/cub/DanceMotion.tsx
- frontend/components/cub/dance.css
- frontend/cub/dance-audio.ts
- frontend/cub/dance-priority.ts
- frontend/cub/use-dance.ts
- public/audio/mascot/dance-5s.wav
- public/audio/mascot/source.mp3
- public/audio/mascot/manifest.json
- scripts/prepare-mascot-music.mjs
- mascot-dance.playwright.config.ts
- tests/unit/mascot-dance.test.ts
- tests/unit/mascot-dance-runtime.test.tsx
- tests/unit/mascot-dance-audio.test.ts
- tests/unit/mascot-sale-audio-loading.test.ts
- tests/integration/mascot-dance.test.ts
- tests/e2e/mascot-dance.ui.spec.ts
- docs/MASCOT-DANCE.md

## Manual release and rollback

1. Review the diff and actual preview recordings, confirm music rights, and retain the current production and rollback releases. No Git operation is executed by this task.
2. If approved later, create a reviewed commit/PR through the normal workflow. Deploy code and all three audio assets together. There is no migration or automatic settings write.
3. Sign in to Mascot Actions and verify **Preview Only**. Rehearse styles, volume and both themes. Ordinary Save must leave live activation off.
4. Only after explicit operator approval, use the confirmation dialog to enable live mode. Existing mascot visibility/screen permissions must also allow it. Observe genuine incoming sales; never create production sales for testing. Check each TV's existing audio activation state.
5. To disable immediately, use the master switch or Global Stop (which stops only the current/pending dance). For full rollback, turn the master off, then restore the previous application release. Keep the additive settings/audit data; no schema rollback or financial/data deletion is needed. Before a future redeployment, verify the persisted master is still off.

## Final verification — December 8, 2026

Baseline: `a878d36`. Final results:

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm test` | 375 passed, 45 files |
| Isolated PostgreSQL integration | 19 passed, 6 files (new dance, existing cub/config/commands/reliability, agent emojis, team targets) |
| `npx playwright test -c mascot-dance.playwright.config.ts` | 4 passed |
| `npm run build` | Passed |
| `git diff --check` | Passed |
| Original MP3 vs application source copy | SHA-256 identical |

The browser suite runs every routine for its complete rehearsal, verifies music status and silent remainder, captures Normal/Christmas previews at 1080p/4K, exercises automatic sale completion, changes reduced motion mid-rehearsal, and uses two independent TV browser contexts with the existing performance mode for real local SSE commands and disable propagation. The Admin/database APIs are real local endpoints. Public sales metrics are controlled fixtures; the sale event is injected only into the local test page. No production sale is generated.

An earlier full unit run hit the existing randomized sales-scheduler timing assertion; the final full run passed without changing that scheduler or its test. Browser test iteration also corrected a Unicode locator and separated TV browser storage from Admin storage to model separate devices. Existing React act warnings in unrelated spin tests remain non-failing.

Settings refresh responses are applied in request order so an older response cannot overwrite newer permission state; a regression test covers this race. Changing reduced motion mid-preview retains the original timer and never starts a second music request.

Review artifacts (local, ignored by Git):

- `playwright-report/mascot-review/final/video.webm`: all eight local rehearsals and Christmas preview (browser video, no captured speaker audio).
- `playwright-report/mascot-review/final/horse-preview.png`, `shuffle-preview.png`, `glide-preview.png`, `robot-preview.png`, `disco-preview.png`, `victory-preview.png`, `freestyle-preview.png`, `random-preview.png`.
- `playwright-report/mascot-review/final/christmas-4k.png`.
- `playwright-report/mascot-review/logs/`: final check logs and earlier diagnostic attempts.

The test database was `team_targets_test` on `127.0.0.1:54339`, in the dedicated `codex-team-targets-test` PostgreSQL 17 container. It was stopped after verification; no other container or database was stopped, reset or modified by cleanup.

## Limits

Automated browser recordings demonstrate motion, not a subjective approval of choreography. Physical TV/speaker performance, long-duration production soak testing, and human listening approval remain operator checks. Browser recordings do not capture speaker output; automated audio tests inspect source scheduling, duration, gain and interruption. The source clip has not been certified for loudness standards or licensed by this implementation.
