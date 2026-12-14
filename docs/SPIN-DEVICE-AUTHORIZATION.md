# Authorized Spin Devices

Only one explicitly authorized Sales Arena screen (the **Spin Controller**) can start, claim or complete spins.
Every other screen is view-only: leaderboard, sales, celebrations and Daily Hero are unchanged.

## Admin flow (Admin -> Spin Management -> Authorized Spin Devices)
1. **Generate Codes** - every Arena screen connected right now shows its own 6-digit code (e.g. `482-917`) in a small silent popup for ~5 s. The code stays valid for 60 s by default (15-300 s configurable per request, or `SPIN_PAIRING_CODE_TTL_SECONDS`). The admin API never returns a code.
2. **Allow Spins** - type the code read off the intended TV and press **Authorize**. The code works once.
3. The table shows each device, Online/Offline, permission, last seen; admins can rename a device, **Revoke** access, and read the audit history.

## How it is enforced
- Each browser gets a server-registered identity (`arena_devices`, `kind = 'screen'`) with a random credential in an HttpOnly cookie; only its hash is stored. Clearing cookies or using another browser creates a new view-only identity.
- `/api/arena/spin`, `/spin/start` (POST and DELETE) and `/spin/complete` call `requireSpinController()` and, inside the spin transaction, re-check authorization under a shared row lock (`assertSpinControllerTx`). Revocation and controller replacement take the exclusive lock, so they serialize with in-flight spins.
- A signed-in admin session is NOT a spin credential on these public endpoints.
- `/spin/pending` returns pending spins only to the controller; `/spin/status` reports the caller's real `authorized` flag.
- One controller at a time is enforced by a unique partial index. Authorizing another screen demotes the previous one and releases its unspun claims; the pending queue is untouched. A disconnecting controller never hands the role to another screen.
- Claims are keyed `deviceId:tabId`, so two tabs of one device cannot start the same spin. Prize logic, weights and idempotency are unchanged.
- Code redemption is admin-only + CSRF, rate limited (5 failures / 15 min per admin, 20 per IP, PostgreSQL-backed), hashed at rest, one-time, newest batch only.

## Deploy notes
- Run `npm run db:migrate` (migration `016_spin_device_authorization`, additive). After deploy **no screen can spin until an admin authorizes one**.
- Pairing codes and authorization changes are delivered to the one screen's own SSE connection. Production runs ONE Node process, where this is in-process. With `SALES_ARENA_EVENT_BUS=postgres` and several processes they are also relayed on a private PostgreSQL channel (`sales_arena_screen_direct`, server-only, allow-listed to two event names, never re-broadcast to other screens), and "connected screens" is widened to screens whose heartbeat is under 40 s old.
- Missed events self-heal: the browser re-reads `/api/arena/screen/status` on load, on every stream (re)connect, on focus / visibility / coming online (max once per 5 s) and with the 15 s background sync; the stream heartbeat also re-sends a changed authorization (this works across processes). A stale read can never restore revoked access. See `docs/SPIN-DEVICE-DEPLOYMENT-PLAN.md` for the audit, migration review and release plan.
