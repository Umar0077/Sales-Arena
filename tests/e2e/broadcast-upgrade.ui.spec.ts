import {readFileSync} from "node:fs";
import { test, expect } from "@playwright/test";
import { display, TWO } from "./teams-ui-helpers";
import { DEFAULT_CUB } from "@/shared/cub/config";
import { ALWAYS_ON } from "./cub-helpers";
import { sse } from "./cub-helpers";
for (const width of [1920, 1366])
    test(`broadcast banner and ticker at ${width}`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 1920 ? 1080 : 768 });
        const d = await display(page, { slugs: TWO, values: { celebrationPopups:false,tickerEnabled: true, arenaTheme: "christmas", arenaCub:{...DEFAULT_CUB,...ALWAYS_ON,feedingSec:8,screens:{daily:true,weekly:true,monthly:true,teams:true,spin:false}} } });
        await page.route("**/api/arena/stream", r=>{
          const events=d.st.deliveries>0 ? d.st.events : "";
          if(d.st.deliveries>0)d.st.deliveries--;
          return r.fulfill({contentType:"text/event-stream",body:`retry: 1000\n\nevent: ready\ndata: {}\n\n${events}`});
        });
        await page.route("**/api/arena/agent-emojis**", r => r.request().url().includes("?agent=") ? r.fulfill({json:{url:"/api/arena/agent-emojis/test-original"}}) : r.fulfill({contentType:"image/png",body:readFileSync("assets/Emojis of Agents/Mansoor Arshad-Photoroom.png")}));
        page.on("pageerror",e=>console.log("PAGE ERROR",e.stack));
        await page.goto("/?screen=teams");
        await expect(page.getByTestId("live-ticker")).toBeVisible();
        await expect(page.getByTestId("arena-cub")).toBeVisible();
        const at = new Date().toISOString();
        d.stream(sse("sale.validated", { caseId: `banner-${width}`, userCode: "UI-SIGMA-0", closerName: "Mansoor Arshad", validatedAt: at, source: "sse", firstSeenAt: at, storedAt: at, broadcastAt: at }), 2);
        await expect(page.getByTestId("cub-sale-banner")).toContainText("Mansoor Arshad");
        await expect(page.getByTestId("cub-sale-banner")).toHaveCount(1);
        await expect(page.getByTestId("cub-sale-banner").getByAltText("Mansoor Arshad emoji")).toBeVisible();
        await page.getByTestId("arena-cub-root").evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{}))));
        await page.screenshot({ path: `test-results/broadcast-${width}.png` });
        await expect(page.getByTestId("cub-sale-banner")).toHaveCount(0, { timeout: 20000 });
        await page.screenshot({path:`test-results/broadcast-idle-${width}.png`});
    });
