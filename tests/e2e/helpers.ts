import { expect, type BrowserContext, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import pg from "pg";

/** Wait until React has hydrated and stored data has loaded; early clicks are otherwise lost. */
export async function open(page: Page, url: string) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-ready='true']", { state: "attached", timeout: 30000 });
  await expect(page.getByText("Loading live data…")).toHaveCount(0, { timeout: 15000 });
}

/**
 * True when the server has Safe Quote configured. Then spins are server-authoritative
 * (database ledger), so browser-only simulator sales cannot unlock them by design.
 */
export async function liveDataConfigured(page: Page): Promise<boolean> {
  const res = await page.request.get("/api/arena/summary");
  return res.ok();
}

/**
 * Makes this browser context the authorized Spin Controller by seeding an authorized screen straight into the
 * local DEV database (refuses any database not named *_dev; never production) and giving the context its
 * credential cookie. Mirrors what an admin does with Generate Codes -> Authorize. Returns false if no dev DB.
 */
export async function authorizeSpinController(context: BrowserContext, baseURL: string, label = "E2E Controller TV", authorized = true): Promise<string | null> {
  if (!existsSync(".env.local")) return null;
  const url = readFileSync(".env.local", "utf8").match(/^DATABASE_URL=(.+)$/m)?.[1]?.trim();
  if (!url || !/\/sales_arena_dev(\?|$)/.test(url)) return null;
  // The server prefixes cookies with __Host- when it runs in production mode; mirror whatever the admin session uses.
  const saved = existsSync("tests/e2e/.auth/admin.json") ? readFileSync("tests/e2e/.auth/admin.json", "utf8") : "";
  const name = saved.includes("__Host-sa_admin") ? "__Host-sa_display" : "sa_display";
  const token = randomBytes(32).toString("base64url");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  let rows: { id: string }[] = [];
  try {
    if (authorized) await client.query(`UPDATE arena_devices SET spin_authorized = FALSE, spin_authorized_at = NULL WHERE spin_authorized`); // one controller only
    ({ rows } = await client.query(
      `INSERT INTO arena_devices (label, token_hash, kind, spin_authorized, spin_authorized_at, last_seen_at) VALUES ($1, $2, 'screen', $3, CASE WHEN $3 THEN NOW() END, NOW()) RETURNING id`,
      [label, createHash("sha256").update(token).digest("hex"), authorized],
    ));
  } finally {
    await client.end();
  }
  await context.addCookies([{ name, value: token, domain: new URL(baseURL).hostname, path: "/", httpOnly: true, secure: name.startsWith("__Host-"), sameSite: "Lax" }]);
  return rows[0].id;
}

/** Flips a screen's authorization straight in the DEV database, with NO server event: simulates a missed SSE event. */
export async function setSpinAuthorizedSilently(deviceId: string, authorized: boolean): Promise<void> {
  const url = readFileSync(".env.local", "utf8").match(/^DATABASE_URL=(.+)$/m)?.[1]?.trim();
  if (!url || !/\/sales_arena_dev(\?|$)/.test(url)) throw new Error("refusing: not the local dev database");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    if (authorized) await client.query(`UPDATE arena_devices SET spin_authorized = FALSE WHERE spin_authorized`);
    await client.query(`UPDATE arena_devices SET spin_authorized = $2, spin_authorized_at = CASE WHEN $2 THEN NOW() END WHERE id = $1`, [deviceId, authorized]);
  } finally {
    await client.end();
  }
}
