# Christmas refinement

Local code and asset changes only. No migrations, financial changes, commit or deployment.

- Teams screen: presentation-only copies replace team/performer accents with red and green in Christmas mode. Original API data, rankings and Normal colors are unchanged. Scoped CSS covers tab gradients, designation badges, top-three glow and logo tint.
- Live cash bonuses already use /audio/celebrations/cash-bonus-trumpet.wav through the deduplicated celebration sound player. The Admin Christmas bonus preview now uses that same player instead of a holiday target chime.
- public/audio/christmas/ho-ho-ho.wav is exactly source seconds 0.000–1.000, mono PCM 44.1 kHz, with a 5 ms fade-in and 25 ms fade-out. No full MP3 is shipped. scripts/prepare-christmas-voice.cjs prepares the asset once using Chrome's decoder, not at runtime. The original Downloads file is unchanged.
- Explicit Christmas Ho Ho Ho calls use the prepared WAV through the existing cached Howl. No new sale/bonus trigger or overlapping playback was introduced. The current live Cub sound routing is unchanged; existing explicit Ho Ho Ho requests are in the Christmas preview path.
- Beard is a small SVG shape inside the head rig, behind mouth paths, gated by the existing Santa-costume flag. It does not alter poses or animation timing.

Audio limitation: the first-second boundary is verified from PCM samples; an independent listening/transcription check of the spoken words has not been performed. Review the prepared clip before release if the exact third syllable boundary needs adjustment.


Changed files:
- app/globals.css
- frontend/components/arena/screens/TeamsScreen.tsx
- frontend/components/admin/ThemeTvPreview.tsx
- frontend/components/cub/CubCharacter.tsx
- frontend/cub/sounds.ts
- public/audio/christmas/ho-ho-ho.wav
- scripts/prepare-christmas-voice.cjs
- tests/unit/christmas-refinement.test.tsx
- tests/e2e/christmas-refinement.ui.spec.ts
- docs/CHRISTMAS-REFINEMENT.md

Validation: TypeScript and 22 targeted tests passed. Production build passed. Normal and Christmas Teams browser cases passed using mocked read-only data on a local production server; screenshots inspected. Screenshot review additionally corrected the active header tab's inner gradient and mascot portal rings. The browser runner's Windows server teardown lingered and was stopped after completed cases. No production writes, migrations, commit, push or deployment.
