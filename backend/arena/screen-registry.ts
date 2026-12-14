/**
 * Live Arena screens currently holding an open /api/arena/stream connection (this process).
 *
 * Why a registry instead of the broadcaster: broadcaster events go to EVERY subscriber (and, with the
 * optional PostgreSQL bus, through NOTIFY). Spin pairing codes must reach exactly one screen and must
 * never be fanned out, relayed or logged, so they are written straight to that screen's own stream.
 */

export interface ScreenConnection {
  id: number;
  deviceId: string;
  send: (event: string, data: unknown) => boolean;
  close: () => void;
  openedAt: number;
}

type DirectRelay = (m: { d: string; e?: string; p?: unknown; close?: true }) => void;

class ScreenRegistry {
  private relay: DirectRelay | null = null;
  /** Set by the optional PostgreSQL bus so targeted messages also reach screens connected to OTHER processes. */
  setRelay(fn: DirectRelay | null) {
    this.relay = fn;
  }
  /** Local delivery, plus a targeted relay to other processes when the bus is on. Returns LOCAL receivers. */
  sendToDeviceEverywhere(deviceId: string, event: string, data: unknown): number {
    const n = this.sendToDevice(deviceId, event, data);
    try {
      this.relay?.({ d: deviceId, e: event, p: data });
    } catch {
      /* best effort */
    }
    return n;
  }
  closeDeviceEverywhere(deviceId: string) {
    this.closeDevice(deviceId);
    try {
      this.relay?.({ d: deviceId, close: true });
    } catch {
      /* best effort */
    }
  }
  private conns = new Map<number, ScreenConnection>();
  private seq = 0;

  register(deviceId: string, send: ScreenConnection["send"], close: () => void): () => void {
    const id = ++this.seq;
    this.conns.set(id, { id, deviceId, send, close, openedAt: Date.now() });
    return () => {
      this.conns.delete(id);
    };
  }

  /** Device ids with at least one live connection (dead connections are dropped as they are found). */
  connectedDeviceIds(): string[] {
    return [...new Set([...this.conns.values()].map((c) => c.deviceId))];
  }

  isConnected(deviceId: string): boolean {
    for (const c of this.conns.values()) if (c.deviceId === deviceId) return true;
    return false;
  }

  /** Sends one event to every open connection of ONE device. Returns how many connections received it. */
  sendToDevice(deviceId: string, event: string, data: unknown): number {
    let n = 0;
    for (const c of [...this.conns.values()]) {
      if (c.deviceId !== deviceId) continue;
      let ok = false;
      try {
        ok = c.send(event, data);
      } catch {
        ok = false;
      }
      if (ok) n++;
      else this.conns.delete(c.id);
    }
    return n;
  }

  /** Closes a device's streams (used on revocation: the browser reconnects and must register again). */
  closeDevice(deviceId: string): void {
    for (const c of [...this.conns.values()]) {
      if (c.deviceId !== deviceId) continue;
      this.conns.delete(c.id);
      try {
        c.close();
      } catch {
        /* already closed */
      }
    }
  }
}

const KEY = Symbol.for("sales_arena.screen_registry");
const g = globalThis as unknown as { [KEY]?: ScreenRegistry };
if (!g[KEY]) g[KEY] = new ScreenRegistry();
export const screenRegistry = g[KEY]!;
