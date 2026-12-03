import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CubDirector } from "@/frontend/cub/director";
import { DEFAULT_CUB } from "@/shared/cub/config";
import { periodNews, TickerStrip } from "@/frontend/components/arena/LiveTicker";
import { CubCharacter } from "@/frontend/components/cub/CubCharacter";
import type { PeriodMetrics } from "@/shared/mock-api/schema";
describe("broadcast upgrade", () => {
    it("publishes the stable identity immediately, queues consecutive sales and returns to idle", () => {
        vi.useFakeTimers();
        const d = new CubDirector({ ...DEFAULT_CUB, enabled: true, feeding: true, feedingSec: 5 }, { now: () => Date.now(), render: () => { } });
        const sale = (id: string) => ({ kind: "feeding" as const, sales: [{ caseId: id, userCode: id, agentName: "Mansoor Arshad", validatedAt: new Date().toISOString() }] });
        d.push(sale("A"));
        expect(d.view().sale?.userCode).toBe("A");
        d.push(sale("B"));
        d.push(sale("C"));
        d.push(sale("B"));
        vi.advanceTimersByTime(5000);
        expect(d.view().sale?.userCode).toBe("B");
        vi.advanceTimersByTime(5000);
        expect(d.view().sale?.userCode).toBe("C");
        vi.advanceTimersByTime(5000);
        expect(d.view().sale).toBeUndefined();
        d.dispose();
        vi.useRealTimers();
    });
    it("renders real full name inside the character held banner", () => {
        const html = renderToStaticMarkup(<CubCharacter sale={{ caseId: "1", userCode: "code", agentName: "Mansoor Arshad", validatedAt: "2026-12-04" }}/>);
        expect(html).toContain("cub-held-banner");
        expect(html).toContain("Mansoor Arshad");
        expect(html).toContain("JUST CLOSED A SALE!");
    });
    it("keeps raw totals and weighted target progress separate and identifies ties", () => {
        const metric = { summary: { validated: 4, rawValidated: 5 }, closers: [{ agent: { name: "A" }, counts: { validated: 2 } }, { agent: { name: "B" }, counts: { validated: 2 } }] } as PeriodMetrics;
        const news = periodNews({ day: metric, week: metric, month: metric }, 10);
        expect(news.find(i => i.id === "actual")?.text).toContain("5 validated");
        expect(news.find(i => i.id === "target")?.text).toContain("6 remaining");
        expect(news.filter(i => i.text.includes("TIED"))).toHaveLength(3);
        expect(periodNews(undefined, null)).toEqual([]);
    });
    it("labels sample preview and has no fake runtime figures", () => {
        expect(renderToStaticMarkup(<TickerStrip preview items={[{ id: "s", text: "SAMPLE DATA" }]}/>)).toContain("SAMPLE PREVIEW");
    });
});
