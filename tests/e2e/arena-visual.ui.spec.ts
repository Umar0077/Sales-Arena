import { test, expect, type Page } from "@playwright/test";
import { display, ROSTER } from "./teams-ui-helpers";

/**
 * Database-free Arena screenshots for one to three agents at 1080p and a full leaderboard on TV and laptop.
 * All API responses are fixtures. Set ARENA_SHOT_LABEL to compare runs in test-results/arena-visual/<label>/.
 */
test.describe.configure({ timeout: 180_000 });
const LABEL = process.env.ARENA_SHOT_LABEL ?? "after";
const DIR = `${process.env.ARENA_SHOT_DIR ?? "test-results/arena-visual"}/${LABEL}`;

type Fx = { code: string; name: string; submitted: number; validated: number; rawValidated: number };
const FIXTURES: Fx[] = [
  { code: "UI-A", name: "Arsam Idrees", submitted: 31, validated: 23, rawValidated: 23 },
  { code: "UI-B", name: "Syed Noroz Ali Kazmi", submitted: 27, validated: 17, rawValidated: 17 },
  { code: "UI-C", name: "Kanwal Farooq", submitted: 22, validated: 12, rawValidated: 12 },
];
// 465 transactions, each closer with one half-credit sale. 450 credits reach 75% of a 600-credit target.
const FULL_BOARD: Fx[] = [...ROSTER.sigma, ...ROSTER.alpha, ...ROSTER.panthers].map((name, i) => ({
  code: i === 0 ? "UI-A" : `UI-${i + 1}`,
  name,
  submitted: 40,
  validated: 29.5 - i,
  rawValidated: 30 - i,
}));
const BONUS = {
  daily: { earned: 25_000, count: 1, currency: "PKR" },
  weekly: { earned: 270_000, count: 6, currency: "PKR" },
  monthly: { earned: 3_300_000, count: 24, currency: "PKR" },
};
const row = (f: Fx, i: number) => ({
  agent: { id: `agt_${f.code}`, name: f.name, initials: f.name.split(" ").slice(0, 2).map((p) => p[0]).join(""), teamId: "fe", campaignId: "cmp_fe", active: true, userCode: f.code },
  code: f.code,
  teamId: "fe",
  counts: { submitted: f.submitted, validated: f.validated, pending: 0, rejected: 0, duplicate: 0 },
  rate: (f.validated / f.submitted) * 100,
  rank: i + 1,
});

async function arena(page: Page, fx: Fx[], values: Record<string, unknown> = {}) {
  const full = fx.length > 3;
  const validated = fx.reduce((t, f) => t + f.validated, 0);
  const rawValidated = fx.reduce((t, f) => t + f.rawValidated, 0);
  const submitted = fx.reduce((t, f) => t + f.submitted, 0);
  const summary = { range: { from: null, to: null }, submitted, validated, rawValidated, closeRate: submitted ? (validated / submitted) * 100 : 0, returned: 2, rejected: 1, activeClosers: fx.length, premium: { total: rawValidated * 96, average: 96 } };
  // Playwright uses the most recently registered matching route first. Keep unrelated requests offline too.
  await page.route("**/api/arena/**", (r) => r.fulfill({ json: { ok: false } }));
  await display(page, { values: { celebrationPopups: false, ...values } });
  await page.route("**/api/arena/summary**", (r) => r.fulfill({ json: { ok: true, mode: "production", data: summary } }));
  await page.route("**/api/arena/closers**", (r) => r.fulfill({ json: { ok: true, closers: fx.map(row) } }));
  const sales = full ? [{
    id: "fixture-latest", agentId: "agt_UI-3", closerName: fx[2].name, product: "Final Expense",
    source: "safequote-api", status: "approved", value: 96, createdAt: new Date().toISOString(),
  }] : [];
  await page.route("**/api/arena/recent-sales**", (r) => r.fulfill({ json: { ok: true, sales } }));
  const zero = { earned: 0, count: 0, currency: "PKR" };
  const agentBonus = { currency: "PKR", byAgent: { "UI-A": { day: BONUS.daily, week: BONUS.weekly, month: BONUS.monthly } } };
  await page.route("**/api/arena/awards", (r) => r.fulfill({ json: {
    ok: true, awards: [],
    summary: full ? BONUS : { daily: zero, weekly: zero, monthly: zero },
    agentBonus: full ? agentBonus : null,
  } }));
  const target = { target: full ? 600 : null };
  await page.route("**/api/arena/targets**", (r) => r.fulfill({ json: { ok: true, targets: { day: target, week: target, month: target } } }));
  await page.route("**/api/arena/agent-emojis?**", (r) => r.fulfill({ json: { url: null } }));
  if (full) for (const { code, name } of fx.slice(0, 3)) {
    const url = `/api/arena/agent-emojis/${code}`;
    await page.route(`**/api/arena/agent-emojis?agent=${code}`, (r) => r.fulfill({ json: { url } }));
    await page.route(`**${url}`, (r) => r.fulfill({ path: `assets/Emojis of Agents/${name}-Photoroom.png` }));
  }
}

async function noClipping(page: Page, checkCub: boolean) {
  const issues = await page.evaluate((checkCub) => {
    const out: string[] = [];
    if (document.documentElement.scrollWidth > innerWidth) out.push("horizontal page overflow");
    for (const el of document.querySelectorAll<HTMLElement>("[data-col], .kpi-number")) {
      if (!el.clientWidth) continue;
      const box = el.getBoundingClientRect();
      const row = el.closest("li")?.getBoundingClientRect();
      if (el.scrollWidth > el.clientWidth + 1 || (row && (box.left < row.left - 1 || box.right > row.right + 1 || box.bottom > row.bottom + 1)))
        out.push(`clipped: ${el.textContent}`);
    }
    // Keep the original short-board check. The mascot can float over a scrolling board.
    const cub = checkCub && document.querySelector("[data-testid='arena-cub']")?.getBoundingClientRect();
    if (cub && cub.width) {
      for (const el of document.querySelectorAll("[data-testid='closer-rows'] li")) {
        const r = el.getBoundingClientRect();
        if (r.width && cub.right > r.left && cub.left < r.right && cub.bottom > r.top && cub.top < r.bottom)
          out.push(`covered by cub: ${el.textContent?.slice(0, 40)}`);
      }
    }
    return out;
  }, checkCub);
  expect(issues).toEqual([]);
}

for (const n of [1, 2, 3]) {
  for (const screen of ["daily", "weekly", "monthly"] as const) {
    test(`${screen} with ${n} agent${n > 1 ? "s" : ""} at 1080p`, async ({ page }) => {
      await page.setViewportSize({ width: 1920, height: 1080 });
      await arena(page, FIXTURES.slice(0, n));
      await page.goto(`/?screen=${screen}`);
      await expect(page.locator(`[data-arena-mode="${screen}"]`)).toBeVisible({ timeout: 120_000 });
      await expect(page.locator("[data-testid='closer-rows'] li[data-code]")).toHaveCount(n, { timeout: 30_000 });
      await page.waitForTimeout(2500); // counters and entrance animations settle
      await page.screenshot({ path: `${DIR}/${screen}-${n}.png`, timeout: 45_000 });
      await noClipping(page, true);
    });
  }
}

for (const screen of ["daily", "weekly", "monthly"] as const) {
  for (const [width, height] of [[1920, 1080], [1366, 768], [1280, 720]] as const) {
    test(`${screen} with 30 agents at ${width}×${height} keeps raw totals, weighted performance and scrollable rows`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await arena(page, FULL_BOARD);
      await page.goto(`/?screen=${screen}`);
      const mode = page.locator(`[data-arena-mode="${screen}"]`);
      await expect(mode).toBeVisible({ timeout: 120_000 });
      const list = mode.getByTestId("closer-rows");
      const rows = list.locator("li[data-code]");
      const podium = mode.getByTestId(screen === "monthly" ? "top3-monthly" : "top3-weekly");
      await expect(rows).toHaveCount(30, { timeout: 30_000 });
      await expect(podium.locator("li[data-code]")).toHaveCount(3);
      const total = screen === "daily" ? mode.getByTestId("kpi-bar").locator(".kpi-number").first() : mode.getByTestId("period-validated");
      await expect(total).toHaveText("465");
      if (screen === "daily") {
        await expect(mode.getByTestId("kpi-bar")).toContainText("75%");
      } else {
        await expect(mode.getByRole("progressbar", { name: /target/i })).toHaveAttribute("aria-valuenow", "75");
        await expect(mode.getByTestId("period-bonuses-earned")).toHaveText(`PKR ${BONUS[screen].earned.toLocaleString("en-US")}`);
      }

      // Daily shows the weekly podium beside today's leaderboard.
      const champion = podium.locator('li[data-code="UI-A"]');
      await expect(champion).toHaveAttribute("data-rank", "1");
      await expect(champion.getByTestId("podium-standing")).toHaveText(screen === "daily" ? "WEEK LEADER" : `${screen.toUpperCase()} CHAMPION`);
      for (const leader of [rows.first(), champion]) {
        await expect(leader.getByAltText("Arsam Idrees emoji")).toBeVisible();
        await expect(leader.locator('[data-col="validated"]')).toBeVisible();
        await expect(leader.locator('[data-col="submitted"]')).toBeVisible();
        await expect(leader.locator('[data-col="validated"]')).toHaveText("29.5");
        await expect(leader.locator('[data-col="submitted"]')).toHaveText("40");
        await expect(leader.locator('[data-col="rate"]')).toHaveText("74%");
      }
      await expect(rows.first().getByTestId("earned-bonus")).toHaveAttribute("data-amount", String(BONUS[screen].earned));
      await expect(champion.getByTestId("earned-bonus")).toHaveAttribute("data-amount", String(BONUS[screen === "daily" ? "weekly" : screen].earned));
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(Array.from(document.querySelectorAll<HTMLImageElement>("[data-rank] img"), (img) => img.decode()));
      });
      await page.waitForTimeout(1000); // settle portrait entrances and the counter animations
      await page.screenshot({ path: `${DIR}/${screen}-30-${width}x${height}.png`, timeout: 45_000 });
      await noClipping(page, false);
      await expect(podium).toBeInViewport({ ratio: 0.99 });
      const ticker = await page.locator(".arena-ticker").boundingBox();
      const box = (await podium.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(ticker?.y ?? height);
      const name = rows.nth(1).getByTitle(FULL_BOARD[1].name);
      expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await expect(list).toBeInViewport({ ratio: 0.99 });
      await expect(rows.first()).toBeInViewport({ ratio: 0.99 });
      await expect(rows.last()).not.toBeInViewport();
      await expect(list).toHaveCSS("overflow-y", /auto|scroll/);
      await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await expect(rows.last()).toBeInViewport({ ratio: 0.99 });
      await expect(rows.last()).toHaveAttribute("data-code", "UI-30");
      await expect(rows.last().locator('[data-col="validated"]')).toBeInViewport();
      await expect(rows.last().locator('[data-col="validated"]')).toHaveText("0.5");
      const cub = await page.getByTestId("arena-cub").boundingBox();
      const last = (await rows.last().boundingBox())!;
      if (cub && cub.x + cub.width > last.x && cub.x < last.x + last.width) {
        expect(last.y + last.height).toBeLessThanOrEqual(cub.y + 1);
      }
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    });
  }
}

for (const screen of ["daily", "weekly", "monthly"] as const) {
  test(`${screen} on mobile and a reduced-motion Christmas display`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await arena(page, FULL_BOARD, { arenaTheme: "christmas", motion: "reduced", quality: "performance" });
    await page.goto(`/?screen=${screen}`);
    const mode = page.locator(`[data-arena-mode="${screen}"]`);
    await expect(mode.locator(".podium-place")).toHaveCount(3);
    await expect(mode.getByTestId("closer-rows").locator("li[data-code]")).toHaveCount(30);
    await expect(page.locator('[data-arena-theme="christmas"]').first()).toBeVisible();
    await noClipping(page, false);
    await page.setViewportSize({ width: 1600, height: 900 });
    await expect(mode.locator(".podium-insignia").first()).toHaveCSS("animation-name", "none");
    await noClipping(page, false);
    await expect(mode.locator(".period-podium")).toBeInViewport({ ratio: 0.99 });
    const board = (await mode.getByRole("region", { name: "Leaderboard", exact: true }).boundingBox())!;
    const ticker = await page.locator(".arena-ticker").boundingBox();
    expect(board.y + board.height).toBeLessThanOrEqual(ticker?.y ?? 900);
    await page.screenshot({ path: `${DIR}/${screen}-christmas.png` });
  });
}
