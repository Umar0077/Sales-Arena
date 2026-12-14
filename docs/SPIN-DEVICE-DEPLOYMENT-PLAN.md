# Authorized Spin Devices — security audit, migration review and release plan

**Status: PLAN ONLY. Nothing here has been run against production.** Production: repo `Umar0077/Sales-Arena`, branch `main`,
server `203.215.160.44`, service `sales-arena` (port 3102), DB `sales_arena`, current commit `17be9eb`.

## A. Security audit (15 points)

| # | Requirement | Result | Evidence |
|---|---|---|---|
| 1 | Only the authorized controller can start spins | PASS | `requireSpinController` on `/api/arena/spin`, `/spin/start` (POST+DELETE), `/spin/complete`; plus `assertSpinControllerTx` (`FOR SHARE`) inside the spin transaction. Test "every spin mutation refuses unauthorized callers". |
| 2 | Direct API calls from unauthorized browsers fail | PASS | Anonymous, view-only, legacy paired display, admin-session-only and forged token all get 401/403 on claim/start/release/complete; balance unchanged. |
| 3 | Codes unique, unpredictable, short-lived, single-use | PASS | `crypto.randomInt` 6 digits, one distinct code per screen per batch, sha256-hashed at rest, TTL 15–300 s (default 60), consumed in the same transaction that authorizes; regenerating supersedes older codes. |
| 4 | Codes cannot be stolen from other SSE streams | PASS | Written only to the matching device's own connection (`screenRegistry`), never through `arenaBroadcaster` or the public NOTIFY channel; the HTTP response contains no code. Tests check every other tab's buffer and the NOTIFY channels. |
| 5 | No credentials / internal device ids in public events | PASS (1 fix) | **Fixed:** `spin.started` used to broadcast `deviceId:tabId`; now only the tab id. Test asserts the device id never appears. `ready`/status expose only the caller's own `authorized` + label. |
| 6 | Admin endpoints need auth, permission, CSRF | PASS | `requireAdmin` (session + same-origin + CSRF on mutations); covered by the admin-api-protection suite (64/64) and tests for missing session/CSRF. |
| 7 | Pairing attempts rate-limited | PASS | 5 wrong codes / 15 min per admin (shared `admin_login_attempts`), audited; stream registration capped 40 / 10 min per IP and 500 rows. |
| 8 | Survives refresh, not credential deletion | PASS | HttpOnly credential cookie (`__Host-` in production); hash only in DB. Cleared cookie = new view-only screen. |
| 9 | Revocation immediate server-side | PASS | Next request is 401; token hash wiped; streams closed; in-flight spins serialize on the row lock. |
| 10 | Multiple tabs cannot run one spin twice | PASS | Claim key `deviceId:tabId`; atomic claim + idempotency key; test with two tabs + retries. |
| 11 | Concurrent requests transaction-safe | PASS | 12 parallel start+spin on 2 credits = exactly 2 spins; revoke racing spins leaves no spin after revoke. |
| 12 | Controller replacement preserves pending | PASS | Old controller demoted, its unspun claims released, queue intact. |
| 13 | Credentials stored/transmitted securely | PASS | 256-bit random token, sha256 at rest, HttpOnly, SameSite, `Secure`+`__Host-` in production; never logged or audited. |
| 14 | Legacy device endpoints can't bypass | PASS | `resolveDeviceId` (Daily Hero / Cub) only for `kind='paired'`; paired alone grants no spin right; legacy revoke also clears `spin_authorized`. |
| 15 | URL params / browser events can't trigger spins | PASS | Client state is cosmetic; the server ignores `controller`/`deviceId` hints and spoofed headers (tested). |

**SSE audit:** `/api/arena/stream` is public (IP-policy gated) by design. It carries only broadcast events that were already public plus
targeted messages that are written to a single connection selected by the server-verified cookie. Pairing codes were never part of a
broadcast event. Verdict: no cross-screen code exposure found.

## B. Missed-event recovery (fixed)

Authoritative read `GET /api/arena/screen/status` (one indexed read, no writes, own state only). The browser calls it on load, after
each stream (re)connect (`ready` carries the state too), on window focus, visibility change and `online` (max 1 per 5 s), and the 15 s
background sync already re-reads the pending list, which also reports `authorized`. The server stream additionally re-sends a changed
authorization on its 15 s heartbeat (rides on the existing presence UPDATE: no new query, works across processes).
Stale answers are discarded: a pushed event, or a newer read, outranks any read still in flight.
Authorization/revocation therefore reaches a TV within seconds (event) and at worst ~15 s (heartbeat/poll). The server never trusts the browser state.

## C. Multi-process event delivery

Production = one systemd Node process, so delivery is in-process. If `SALES_ARENA_EVENT_BUS=postgres` is ever enabled, codes and
authorization changes are relayed over a **separate, server-only** channel `sales_arena_screen_direct` (allow-list: `arena.spin.pairing_code`,
`arena.screen.authorization`, plus "close device"); each process writes a message only to the matching device's own stream. The plaintext
code is visible only to server processes/DB superusers for that moment (same trust level as the database itself). Verified with a real
`pg_notify` test. Limitation: remote-process delivery is best-effort (`delivered` is reported optimistically).

## D. Migration 016 review

- Additive only: `ADD COLUMN IF NOT EXISTS` (constant defaults: metadata-only on PostgreSQL 11+, no table rewrite), one CHECK, one new table, indexes. No UPDATE/DELETE; sales, spins, credits, prizes, rewards, history untouched (migration test checks a seeded agent, spin credit and paired display survive unchanged).
- Existing `arena_devices` rows get `kind='paired'`, `spin_authorized=FALSE`: every existing display is view-only after deploy.
- At most one controller is enforced by the DB: unique partial index `uq_arena_devices_single_spin_controller`.
- Idempotent and registered once; the app never runs migrations at startup, and nothing resets `spin_authorized` on restart (state is in PostgreSQL; tested).
- Old code (`17be9eb`) ignores the new columns/table, so the **application can be rolled back without touching the database**.
- Rollback SQL (only if ever required, NOT recommended; it deletes pairing/authorization history and nothing else):
  `DROP TABLE arena_spin_pairing_codes; DROP INDEX uq_arena_devices_single_spin_controller, idx_arena_devices_last_seen; ALTER TABLE arena_devices DROP CONSTRAINT chk_arena_devices_kind, DROP COLUMN kind, ... spin_authorized, spin_authorized_at, spin_authorized_by, first_seen_ip, user_agent;` plus `DELETE FROM schema_migrations WHERE version = '016...'`. Review `SELECT count(*) FROM arena_devices WHERE kind='screen'` first; take a backup. Prefer leaving the schema in place.

## E. Production compatibility

Unchanged and re-tested by the existing suites: legacy TV pairing (`/pair`, paired devices keep working and can themselves be authorized), Arena SSE
(same route; one extra `screen` object in `ready`), Daily Hero 05:50 PKT scheduler/acks (untouched; `resolveDeviceId` still resolves paired devices),
live sale announcements, leaderboard, spin queue/weights/prizes (engine logic untouched), Admin Spin Management (one new tab), IP policy (`/api/arena/screen/status` falls under the existing "arena" scope).
**Behavior change:** until a screen is authorized, nobody can spin, and spectators don't see the SPIN AVAILABLE panel/popups.

## F. Release plan (do NOT execute without approval)

Follow `docs/DEPLOYMENT.md` mechanics (release-new directory, systemd). Pick a quiet moment, with someone **physically at the office TV and an admin logged in**.

1. Confirm the diff: `git status`, `git diff --stat`, review the files listed in the final report; commit (after your approval) and push to `main`.
2. Migration review: read `database/migrations/016_spin_device_authorization.sql` once more; `node scripts/db-migrate.mjs status` shows only 016 pending.
3. **Backup:** `pg_dump --format=custom` to `/var/backups/sales-arena/` and verify with `pg_restore --list`.
4. **Preserve the current release:** keep `/var/www/sales-arena/staging` (at `17be9eb`) renamed as `staging-17be9eb`; do not delete it.
5. **Build & test the new release** in `release-new`: `npm ci`, `npm run build`, unit tests; run the integration suite only against `sales_arena_test`.
6. **Apply migration** from `release-new`: `node --env-file=/etc/sales-arena/sales-arena.env scripts/db-migrate.mjs up` (seconds; additive). Old service keeps running meanwhile and is unaffected.
7. **Switch:** move `release-new` to `staging`, `sudo systemctl restart sales-arena` (SSE clients reconnect by themselves).
8. **Health:** `curl 127.0.0.1:3102/api/arena/screen/status` → `{"ok":true,"authorized":false,...}`; `/admin/login` 200; `journalctl -u sales-arena -n 50` clean; sales sync + Daily Hero scheduler log lines present.
9. **Generate codes:** Admin → Spin Management → *Authorized Spin Devices* → *Generate Codes* (TV must be on the Arena page).
10. **Authorize the office TV:** read the 6-digit code from the TV's top-right popup (~5 s; click Generate again to re-show), type it, Authorize. The TV becomes controller at once.
11. **Verify the authorized TV spins:** allocate/ use a test credit for a test agent; SPIN NOW works exactly once.
12. **Verify spectators can't:** open the Arena on a phone/laptop: no SPIN AVAILABLE panel, and a direct `POST /api/arena/spin` returns 401/403.
13. **Verify Daily Hero & leaderboard:** leaderboard loads and updates; Daily Hero state/next ceremony unchanged (05:50 PKT); live sale popups still arrive.
14. **Rollback:** see G.

### Transition window (important)
From step 7 to step 10 (typically 1–3 minutes if prepared) **no screen can spin and pending-spin popups are hidden everywhere**. Credits are not lost: they stay in
the ledger and appear on the controller as soon as it is authorized. Admin can authorize immediately after the restart because the existing TV reconnects and registers itself
within seconds (a TV already paired the old way is recognized with its current credential and listed as "paired" in the device table). If the TV was off, turn it on first.
If anything is wrong, the admin can generate a new code any number of times; there is no lock-out of admin functions.

## G. Rollback
1. `sudo systemctl stop sales-arena`; `mv staging staging-failed`; `mv staging-17be9eb staging`; `sudo systemctl start sales-arena`.
2. **Do not restore or drop anything in the database.** `17be9eb` runs against the migrated schema (extra columns/table are ignored). Production resumes public spinning exactly as before.
3. Any spin, credit or reward created between deploy and rollback is kept (no destructive step). A full `pg_restore` of the backup would discard those and is a last resort; review row counts first.
4. Re-deploying later is safe: migration 016 is idempotent and authorization rows are preserved.
