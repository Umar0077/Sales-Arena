// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArenaCub } from "@/frontend/components/cub/ArenaCub";
import { ArenaCubSettings } from "@/frontend/components/admin/cub/ArenaCubSettings";
import { useSettingsStore } from "@/frontend/stores/settings-store";
import { useLiveStore } from "@/frontend/stores/live-store";
import { charHeight } from "@/frontend/cub/motion";
import { DEFAULT_CUB, readCub, validateCubPatch } from "@/shared/cub/config";

const birthday = Date.parse("2026-12-31T19:00:00Z");
const serverNow = new Date(birthday - 1000).toISOString();
const request = vi.fn(async (_url: string, _init?: RequestInit) =>
  Response.json({ ok: true, serverNow, lastSaleAt: null, devices: [], connectedDisplays: 0 }));
let root: ReturnType<typeof createRoot>;
let el: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(birthday - 60_000);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", request.mockClear());
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 960, height: 440 } as DOMRect);
  useSettingsStore.setState({ arenaCub: { ...DEFAULT_CUB, intro: false } });
  useLiveStore.setState({ cubPermission: "on" });
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
});

afterEach(async () => {
  await act(async () => root.unmount());
  el.remove();
  useSettingsStore.setState({ arenaCub: DEFAULT_CUB });
  useLiveStore.setState({ cubPermission: "unknown" });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Arena Cub birthday", () => {
  it("defaults existing settings to Auto and only accepts known ages", () => {
    expect(readCub({ sizePreset: "small" })).toMatchObject({ ageMode: "auto", sizePreset: "small" });
    for (const ageMode of ["auto", "baby", "young"]) {
      expect(validateCubPatch({ ageMode })).toEqual({ ageMode });
    }
    expect(() => validateCubPatch({ ageMode: "unknown" })).toThrow(/ageMode/);
  });

  it("grows on an open TV at midnight PKT using server time even when the TV is behind", async () => {
    await act(async () => root.render(<ArenaCub />));
    const svg = el.querySelector(".cub-svg");
    const height = () => Number(el.querySelector('[data-testid="arena-cub-root"]')?.getAttribute("data-char-height"));
    const before = height();
    expect(before).toBeGreaterThan(0);
    await act(async () => vi.advanceTimersByTime(999));
    expect(svg?.getAttribute("data-age")).toBe("baby");
    await act(async () => vi.advanceTimersByTime(1));
    expect(svg?.getAttribute("data-age")).toBe("young");
    expect(height()).toBeGreaterThan(before);
    await act(async () => useSettingsStore.setState({ arenaCub: { ...DEFAULT_CUB, ageMode: "baby" } }));
    expect(el.querySelector(".cub-svg")?.getAttribute("data-age")).toBe("baby");
    expect(height()).toBe(before);
  });

  it("previews both ages and resets locally while live visibility is off", async () => {
    useLiveStore.setState({ cubPermission: "off" });
    await act(async () => root.render(<><ArenaCubSettings /><ArenaCub /></>));
    const group = el.querySelector('[aria-label="Preview mascot age"]')!;
    const preview = () => el.querySelector('[data-testid="cub-preview"] svg')?.getAttribute("data-age");
    const choose = async (name: string) => {
      const button = [...group.querySelectorAll("button")].find((b) => b.textContent === name)!;
      await act(async () => button.click());
    };
    await choose("Compare both");
    const pair = el.querySelectorAll('[data-testid="cub-age-comparison"] .cub-svg');
    expect([...pair].map((svg) => svg.getAttribute("data-age"))).toEqual(["baby", "young"]);
    await choose("Young tiger");
    expect(preview()).toBe("young");
    await choose("Baby cub");
    expect(preview()).toBe("baby");
    await choose("Young tiger");
    await act(async () => [...el.querySelectorAll("button")].find((b) => b.textContent === "Reset Preview")!.click());
    await act(async () => vi.advanceTimersByTime(1000));
    expect(preview()).toBe("baby");
    expect(el.querySelector('[data-testid="arena-cub"]')).toBeNull();
    expect(useSettingsStore.getState().arenaCub.ageMode).toBe("auto");
    expect(request.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(true);
  });

  it("keeps the young tiger within the existing phone and TV size limits", () => {
    expect(charHeight(DEFAULT_CUB, { w: 1920, h: 1080 }, "young")).toBe(353);
    expect(charHeight(DEFAULT_CUB, { w: 360, h: 840 }, "young")).toBe(198);
    expect(charHeight({ sizePreset: "custom", size: 450 }, { w: 1920, h: 1080 }, "young")).toBe(486);
  });
});
