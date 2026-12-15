# Midnight Royal deployment plan (NOT EXECUTED — awaiting explicit approval)

Scope: UI/theme only. No DB migrations, no backend or business-logic changes.
Production reference: server 203.215.160.44, service `sales-arena`, port 3102, DB `sales_arena`,
current release `/var/www/sales-arena/release-20261214-164909` (commit `0b95d7f`).

1. Get explicit written approval to commit and to deploy.
2. Review the final diff (`git diff --stat`); confirm no screenshots, temp scripts, `.env*` or test-results are staged.
3. Commit on a branch (e.g. `feat/midnight-royal`), never directly on a deploy branch.
4. Push the branch; open a PR against `main`; confirm CI (tsc, lint on changed files, unit, build) is green.
5. Review/approve the PR; merge to `main`.
6. SSH to the server (no changes yet); record the current release path and `git rev-parse HEAD` as the rollback target.
7. Check disk space (>= 5 GB free; ~22 GB expected) and that `sales_arena` is healthy.
8. Back up the production DB (`pg_dump`) even though no migration runs; store it outside the release folder.
9. Back up the current `.env` and the Nginx/systemd unit files (copy only, do not edit).
10. Create a NEW release directory (e.g. `/var/www/sales-arena/release-<timestamp>`); never build in the live one.
11. Fetch the merged commit into it; link or copy the existing `.env` and any uploaded-assets directory exactly as the current release does.
12. `npm ci` then `npm run build` in the new release; stop if the build fails (live site unaffected).
13. Pre-flight the new build on a spare port (e.g. 3112) against the production DB read-only paths: `/api/health`, `/`, `/admin/login`.
14. Confirm the arena theme setting in `admin_settings` (`arena.config`) is what the business expects (normal vs christmas); do not change it.
15. Switch the `current` symlink (or service WorkingDirectory) to the new release and restart `sales-arena` once; no other service is touched.
16. Smoke-test: public Daily/Weekly/Monthly/Teams/Spin, admin login, a spin-device pairing screen (spectator by default), SSE stream connects, console clean.
17. Verify Authorized Spin Devices still enforce controller-only actions (existing authorizations preserved) and the Daily Hero 05:50 PKT schedule is unchanged.
18. Monitor logs and error rate for 30 minutes; watch memory/CPU and SSE reconnects.
19. Rollback (if anything is wrong): point back to `release-20261214-164909` and restart `sales-arena`; no DB restore is needed because there are no migrations.
20. Record the release id, commit SHA and verification results; keep the previous release for at least 7 days.
