// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DeviceCodePopup } from "@/frontend/components/arena/DeviceCodePopup";
import { PendingSpinsPanel } from "@/frontend/components/spinflow/PendingSpinsPanel";
import { refreshScreenAuth, useScreenAuthStore } from "@/frontend/stores/screen-auth-store";
import { useSpinBoardStore } from "@/frontend/stores/spin-board-store";
import { useSpinFlowStore } from "@/frontend/stores/spin-flow-store";
import { useSettingsStore } from "@/frontend/stores/settings-store";
import { screenRegistry } from "@/backend/arena/screen-registry";
import { claimKey } from "@/backend/auth/spin-controller";

describe("Arena device-code popup", () => {
  let el: HTMLDivElement;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    el = document.createElement("div");
    document.body.appendChild(el);
    useScreenAuthStore.setState({ authorized: false, label: null, code: null });
  });
  afterEach(() => {
    vi.useRealTimers();
    el.remove();
    vi.unstubAllGlobals();
  });

  it("shows this screen's code large for about 5 seconds, then disappears by itself", async () => {
    const root = createRoot(el);
    await act(async () => root.render(<DeviceCodePopup />));
    expect(el.querySelector('[data-testid="device-code-popup"]')).toBeNull();

    await act(async () => useScreenAuthStore.getState().showCode("482-917", 5000));
    expect(el.querySelector('[data-testid="device-code-value"]')?.textContent).toBe("482-917");
    expect(el.textContent).toContain("SALES ARENA DEVICE CODE".replace(/\b\w+/g, (w) => w[0] + w.slice(1).toLowerCase()).replace("Sales Arena Device Code", "Sales Arena Device Code"));
    expect(el.textContent).toContain("Admin → Spin Management → Authorized Spin Devices");

    await act(async () => void vi.advanceTimersByTime(4500));
    expect(el.querySelector('[data-testid="device-code-popup"]')).not.toBeNull(); // still up before 5 s
    await act(async () => void vi.advanceTimersByTime(700));
    expect(el.querySelector('[data-testid="device-code-popup"]')).toBeNull(); // gone after ~5 s
    expect(useScreenAuthStore.getState().code).toBeNull();
    await act(async () => root.unmount());
  });

  it("is silent and non-intrusive: no audio, no animation classes, does not capture pointer events, and the code is not persisted", async () => {
    const root = createRoot(el);
    await act(async () => root.render(<DeviceCodePopup />));
    await act(async () => useScreenAuthStore.getState().showCode("111-222", 5000));
    const popup = el.querySelector('[data-testid="device-code-popup"]') as HTMLElement;
    expect(popup.className).toContain("pointer-events-none");
    expect(popup.outerHTML).not.toMatch(/animate-|transition|<audio|<video/);
    expect(el.querySelectorAll("audio, video").length).toBe(0);
    expect(JSON.stringify({ ...localStorage })).not.toContain("111-222");
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("111-222");
    await act(async () => root.unmount());
  });

  it("clamps how long a code may stay on screen", () => {
    useScreenAuthStore.getState().showCode("123-456", 10 * 60 * 1000);
    const c = useScreenAuthStore.getState().code!;
    expect(c.until - Date.now()).toBeLessThanOrEqual(15_000);
  });
});

describe("view-only (spectator) Arena screens", () => {
  let el: HTMLDivElement;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    el = document.createElement("div");
    document.body.appendChild(el);
    useSpinFlowStore.getState().clear();
    useSettingsStore.setState({ arenaEnabled: true, spinFeatureEnabled: true, spinFlowEnabled: true });
    useSpinBoardStore.setState({
      pendingLoaded: true,
      pending: [{ user_code: "HAMNA", agent_id: "agt_HAMNA", name: "Hamna Nasir", available: 2 }],
      inProgress: [],
    });
  });
  afterEach(() => {
    el.remove();
    vi.unstubAllGlobals();
  });

  it("defaults to view-only, and shows no SPIN NOW button / actionable popup even if pending data is present", async () => {
    useScreenAuthStore.setState({ authorized: false });
    const root = createRoot(el);
    await act(async () => root.render(<PendingSpinsPanel />));
    expect(el.querySelector('[data-testid="pending-spins-panel"]')).toBeNull();
    expect(el.textContent).not.toContain("SPIN NOW");
    expect(el.querySelector('[data-testid="pending-spin-cta-HAMNA"]')).toBeNull();
    await act(async () => root.unmount());
  });

  it("the authorized Spin Controller does see the invitation; revocation hides it live", async () => {
    useScreenAuthStore.setState({ authorized: true });
    const root = createRoot(el);
    await act(async () => root.render(<PendingSpinsPanel />));
    expect(el.querySelector('[data-testid="pending-spin-cta-HAMNA"]')).not.toBeNull();
    await act(async () => useScreenAuthStore.getState().setAuth(false));
    expect(el.querySelector('[data-testid="pending-spin-cta-HAMNA"]')).toBeNull();
    await act(async () => root.unmount());
  });

  it("view-only screens still show spins in progress (read-only status)", async () => {
    useScreenAuthStore.setState({ authorized: false });
    useSpinBoardStore.setState({ inProgress: [{ spin_id: "s1", user_code: "HAMNA", name: "Hamna Nasir", created_at: new Date().toISOString() }] });
    const root = createRoot(el);
    await act(async () => root.render(<PendingSpinsPanel />));
    expect(el.textContent).toContain("Spin in Progress");
    expect(el.textContent).not.toContain("SPIN NOW");
    await act(async () => root.unmount());
  });
});

describe("screen registry: targeted delivery", () => {
  it("delivers an event only to the named device, drops dead connections, and can close a device", () => {
    const got: Record<string, string[]> = { a: [], b: [] };
    const closed: string[] = [];
    const offA = screenRegistry.register("dev-a", (e, d) => (got.a.push(`${e}:${JSON.stringify(d)}`), true), () => closed.push("a"));
    const offB = screenRegistry.register("dev-b", (e, d) => (got.b.push(`${e}:${JSON.stringify(d)}`), true), () => closed.push("b"));
    let dead = true;
    screenRegistry.register("dev-c", () => !dead, () => {});
    expect(screenRegistry.connectedDeviceIds().sort()).toEqual(["dev-a", "dev-b", "dev-c"]);

    expect(screenRegistry.sendToDevice("dev-a", "arena.spin.pairing_code", { code: "482-917" })).toBe(1);
    expect(got.a).toHaveLength(1);
    expect(got.b).toHaveLength(0); // nobody else sees it
    expect(screenRegistry.sendToDevice("dev-nobody", "x", {})).toBe(0);

    // A connection whose write fails is treated as disconnected and removed.
    expect(screenRegistry.sendToDevice("dev-c", "x", {})).toBe(0);
    expect(screenRegistry.isConnected("dev-c")).toBe(false);

    screenRegistry.closeDevice("dev-b");
    expect(closed).toEqual(["b"]);
    expect(screenRegistry.isConnected("dev-b")).toBe(false);
    offA();
    offB();
    dead = false;
    expect(screenRegistry.isConnected("dev-a")).toBe(false);
  });

  it("claim keys combine the server-verified device with a sanitized tab id (tabs of one device exclude each other)", () => {
    expect(claimKey("dev-1", "tab-9")).toBe("dev-1:tab-9");
    expect(claimKey("dev-1", "")).toBe("dev-1:tab");
    expect(claimKey("dev-1", undefined)).toBe("dev-1:tab");
    expect(claimKey("dev-1", "a b<script>")).toBe("dev-1:abscript");
    expect(claimKey("dev-1", "x".repeat(500)).length).toBeLessThanOrEqual(128);
    expect(claimKey("dev-1", "tab-1")).not.toBe(claimKey("dev-1", "tab-2"));
  });
});

describe("screen authorization recovery (client)", () => {
  beforeEach(() => {
    useScreenAuthStore.setState({ authorized: false, label: null, code: null });
  });
  afterEach(() => vi.unstubAllGlobals());
  const respond = (authorized: boolean, label: string | null = "TV") => ({ ok: true, json: async () => ({ ok: true, authorized, label }) });

  it("a read recovers a missed authorization, and a missed revocation", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond(true)));
    expect(await refreshScreenAuth()).toEqual({ applied: true, changed: true });
    expect(useScreenAuthStore.getState().authorized).toBe(true);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond(false)));
    expect(await refreshScreenAuth()).toEqual({ applied: true, changed: true });
    expect(useScreenAuthStore.getState().authorized).toBe(false);
  });

  it("a stale answer can never restore revoked permission: a push that lands while the read is in flight wins", async () => {
    useScreenAuthStore.getState().setAuth(true, "TV");
    let release!: (v: unknown) => void;
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise((r) => (release = r))));
    const pending = refreshScreenAuth(); // request sent while still authorized...
    useScreenAuthStore.getState().setAuth(false); // ...revocation event arrives...
    release(respond(true)); // ...then the old "authorized" answer finally lands
    expect((await pending).applied).toBe(false);
    expect(useScreenAuthStore.getState().authorized).toBe(false);
  });

  it("of two overlapping reads only the newest applies", async () => {
    const resolvers: ((v: unknown) => void)[] = [];
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => new Promise((r) => resolvers.push(r))));
    const first = refreshScreenAuth();
    const second = refreshScreenAuth();
    resolvers[1](respond(false)); // newest answers first
    resolvers[0](respond(true)); // the older answer arrives late
    expect((await second).applied).toBe(true);
    expect((await first).applied).toBe(false);
    expect(useScreenAuthStore.getState().authorized).toBe(false);
  });

  it("a network error or server error keeps what the screen knew (no accidental lock-out or grant)", async () => {
    useScreenAuthStore.getState().setAuth(true, "TV");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await refreshScreenAuth()).toEqual({ applied: false, changed: false });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));
    expect((await refreshScreenAuth()).applied).toBe(false);
    expect(useScreenAuthStore.getState().authorized).toBe(true);
  });
});
