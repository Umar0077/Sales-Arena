// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { ArenaThemeScope } from "@/frontend/theme/arena-theme";
import { ChristmasSnowfall } from "@/frontend/components/theme/ChristmasSnowfall";
import { TickerStrip } from "@/frontend/components/arena/LiveTicker";
import { CubCharacter } from "@/frontend/components/cub/CubCharacter";
import { useSettingsStore, DEFAULT_SETTINGS } from "@/frontend/stores/settings-store";

let notify: () => void;
let disconnect: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches:false, addEventListener:vi.fn(), removeEventListener:vi.fn() }));
  disconnect=vi.fn();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { notify=callback; }
    observe() {} disconnect=disconnect;
  });
  useSettingsStore.setState({...DEFAULT_SETTINGS,quality:"high",motion:"full"});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.documentElement.style.removeProperty("--arena-ticker-height"); });
async function mount(node: React.ReactNode, check: (el: HTMLElement) => void | Promise<void>) {
  const el=document.createElement("div");document.body.append(el);const root=createRoot(el);
  try { await act(async()=>{root.render(node);});await check(el); }
  finally { await act(async()=>{root.unmount();});el.remove(); }
}
describe("Christmas display presentation",()=>{
  it("uses visible bounded flakes only in Christmas, with distinct density settings",async()=>{
    for (const intensity of ["light","medium"] as const) {
      await mount(<ArenaThemeScope theme="christmas" snowfall={intensity}><ChristmasSnowfall/></ArenaThemeScope>,el=>{
        const flakes=el.querySelectorAll<HTMLElement>(".xmas-flake");
        expect(flakes.length).toBe(intensity === "light" ? 42 : 72);
        expect([...flakes].every(f=>parseFloat(f.style.width)>=4 && parseFloat(f.style.width)<=9)).toBe(true);
      });
    }
    for (const theme of ["normal","christmas"] as const) await mount(<ArenaThemeScope theme={theme} snowfall="off"><ChristmasSnowfall/></ArenaThemeScope>,el=>expect(el.querySelector(".xmas-flake")).toBeNull());
    await mount(<ArenaThemeScope theme="normal" snowfall="medium"><ChristmasSnowfall/></ArenaThemeScope>,el=>expect(el.querySelector(".xmas-flake")).toBeNull());
  });
  it("retains lite/static budgets and visibility pausing",async()=>{
    useSettingsStore.setState({quality:"performance"});
    await mount(<ArenaThemeScope theme="christmas" snowfall="medium"><ChristmasSnowfall/></ArenaThemeScope>,async el=>{
      expect(el.querySelectorAll(".xmas-flake")).toHaveLength(32);
      vi.spyOn(document,"visibilityState","get").mockReturnValue("hidden");
      await act(async()=>document.dispatchEvent(new Event("visibilitychange")));
      expect(el.querySelector(".xmas-snowfall")?.getAttribute("data-snowfall-paused")).toBe("true");
    });
    useSettingsStore.setState({motion:"reduced"});
    await mount(<ArenaThemeScope theme="christmas"><ChristmasSnowfall/></ArenaThemeScope>,el=>{
      expect(el.querySelectorAll(".xmas-flake")).toHaveLength(14);
      expect(el.querySelector(".xmas-snowfall")?.getAttribute("data-snowfall-motion")).toBe("static");
    });
  });
  it("tracks the ticker's rendered safe area, preserves messages and restores it on unmount",async()=>{
    let height=76;let width=1800;
    vi.spyOn(HTMLElement.prototype,"getBoundingClientRect").mockImplementation(function(this: HTMLElement){
      return {height:this.matches("aside")?height:30,width:this.matches(".arena-ticker-copy")?width:1000} as DOMRect;
    });
    document.documentElement.style.setProperty("--arena-ticker-height","48px");
    await mount(<ArenaThemeScope theme="christmas"><TickerStrip speed={45} items={[{id:"one",text:"FICTIONAL SALE • 7 credits"}]}/></ArenaThemeScope>,async el=>{
      expect(document.documentElement.style.getPropertyValue("--arena-ticker-height")).toBe("76px");
      expect(el.querySelector<HTMLElement>(".arena-ticker-track")?.style.animationDuration).toBe("40s");
      expect(el.querySelectorAll(".arena-ticker-copy span")).toHaveLength(2);
      expect(el.querySelector(".arena-ticker-copy")?.textContent).toBe("FICTIONAL SALE • 7 credits");
      height=96;width=2250;await act(async()=>notify());
      expect(document.documentElement.style.getPropertyValue("--arena-ticker-height")).toBe("96px");
      expect(el.querySelector<HTMLElement>(".arena-ticker-track")?.style.animationDuration).toBe("50s");
    });
    expect(disconnect).toHaveBeenCalled();
    expect(document.documentElement.style.getPropertyValue("--arena-ticker-height")).toBe("48px");
  });
  it("can render on displays without ResizeObserver",async()=>{
    vi.stubGlobal("ResizeObserver",undefined);
    await mount(<TickerStrip items={[{id:"safe",text:"FICTIONAL UPDATE"}]}/>,el=>expect(el.textContent).toContain("FICTIONAL UPDATE"));
  });
  it("keeps admin ticker previews from changing the public safe area",async()=>{
    document.documentElement.style.setProperty("--arena-ticker-height","76px");
    await mount(<TickerStrip preview items={[{id:"preview",text:"SAMPLE"}]}/>,()=>expect(document.documentElement.style.getPropertyValue("--arena-ticker-height")).toBe("76px"));
    expect(document.documentElement.style.getPropertyValue("--arena-ticker-height")).toBe("76px");
  });
  it("keeps the Santa beard in the head rig and all expression paths available",async()=>{
    await mount(<ArenaThemeScope theme="christmas"><CubCharacter/></ArenaThemeScope>,el=>{
      const beard=el.querySelector('[data-testid="cub-santa-beard"]');
      expect(beard?.closest(".cub-head")).toBeTruthy();
      expect(el.querySelectorAll(".cub-mouth").length).toBeGreaterThanOrEqual(4);
    });
    await mount(<ArenaThemeScope theme="normal"><CubCharacter/></ArenaThemeScope>,el=>expect(el.querySelector('[data-testid="cub-santa-beard"]')).toBeNull());
  });
});
