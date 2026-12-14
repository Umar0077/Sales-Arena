import { NextRequest, NextResponse } from "next/server";
import { safeQuoteSseConsumer } from "@/backend/safequote/sse-consumer";
import { arenaBroadcaster } from "@/backend/events/broadcaster";
import { startPgEventBus } from "@/backend/events/pg-bus";
import { deniedResponse, evaluateAccess } from "@/backend/security/enforce";
import { resolveDeviceId } from "@/backend/auth/arena-device";
import { getDbPool } from "@/database/client";
import { readScreenByToken, registerScreen, setScreenCookie, type ScreenIdentity } from "@/backend/auth/spin-controller";
import { deviceCookieName } from "@/backend/auth/arena-device";
import { screenRegistry } from "@/backend/arena/screen-registry";
import { requestIp, requestUserAgent } from "@/backend/auth/guard";
import { readDanceState } from "@/backend/cub/dance";
import { activeHero } from "@/backend/recognition/daily-hero";
import { HERO_EVENT } from "@/shared/recognition/daily-hero";

export const dynamic = "force-dynamic";

// New-screen registrations per client IP (many office TVs share one IP, so the allowance is generous).
const registrations = new Map<string, { n: number; since: number }>();
function mayRegister(ip: string | null): boolean {
  const key = ip ?? "unknown";
  const now = Date.now();
  const e = registrations.get(key);
  if (!e || now - e.since > 10 * 60_000) {
    registrations.set(key, { n: 1, since: now });
    if (registrations.size > 5000) registrations.clear();
    return true;
  }
  e.n++;
  return e.n <= 40;
}

export async function GET(req: NextRequest) {
  // Start the upstream consumer only where background sync is enabled (it writes to PostgreSQL).
  const flag = process.env.SALES_ARENA_SYNC_ENABLED;
  if (flag === "true" || (flag !== "false" && process.env.NODE_ENV === "production")) safeQuoteSseConsumer.start();
  // Optional: deliver events between several Node processes (SALES_ARENA_EVENT_BUS=postgres).
  void startPgEventBus();

  // IP perimeter: checked again here (the proxy already did) and re-checked while the stream is open,
  // so turning the restriction on or removing a rule also cuts streams that are already connected.
  const reqHeaders = new Headers(req.headers);
  const first = await evaluateAccess("/api/arena/stream", reqHeaders);
  if (!first.decision.allowed) return deniedResponse("/api/arena/stream", first.decision.reason);

  // Paired display identity (server-side, from its httpOnly cookie): device-targeted Arena Cub actions
  // are delivered only to the displays they name.
  const deviceId = await resolveDeviceId(req).catch(() => null);

  // Server-registered screen identity (HttpOnly credential). A browser without a valid credential — first
  // visit, cleared cookies, a different browser, or a revoked device — is registered here as a NEW,
  // VIEW-ONLY screen. It never inherits another browser's authorization.
  const dbPool = getDbPool();
  let screen: ScreenIdentity | null = null;
  let newToken: string | null = null;
  if (dbPool) {
    try {
      screen = await readScreenByToken(dbPool, req.cookies.get(deviceCookieName())?.value);
      if (!screen && mayRegister(requestIp(req))) {
        const reg = await registerScreen(dbPool, { ip: requestIp(req), userAgent: requestUserAgent(req) });
        if (reg) {
          screen = { id: reg.id, label: reg.label, kind: "screen", spinAuthorized: false };
          newToken = reg.token;
        }
      }
    } catch {
      screen = null; // spectator mode; never blocks the live stream
    }
  }
  const screenId = screen?.id ?? null;

  const encoder = new TextEncoder();
  let pingInterval: NodeJS.Timeout | null = null;
  let unsubscribe: (() => void) | null = null;
  let revoked = false;
  let lastAuth = Boolean(screen?.spinAuthorized); // what this connection's browser was last told
  let unregisterScreen: (() => void) | null = null;

  const stream = new ReadableStream({
    start(controller) {
      const sendHero = async () => {
        if (revoked) return;
        try {
          const pool = getDbPool();
          const hero = pool ? await activeHero(pool) : null;
          if (!hero || revoked) return;
          if (deviceId && (await pool!.query("SELECT 1 FROM daily_hero_acks WHERE ceremony_id=$1 AND display_id=$2 AND phase IN ('started','completed') LIMIT 1", [hero.id, deviceId])).rowCount) return;
          controller.enqueue(encoder.encode(`event: ${HERO_EVENT}\ndata: ${JSON.stringify(hero)}\n\n`));
        } catch { /* Fail closed before migration, after expiry, or on disconnect. */ }
      };
      const recheck = async () => {
        if (revoked) return;
        const a = await evaluateAccess("/api/arena/stream", reqHeaders).catch(() => null);
        if (!a || a.decision.allowed || revoked) return;
        revoked = true;
        if (pingInterval) clearInterval(pingInterval);
        if (unsubscribe) unsubscribe();
        try {
          controller.enqueue(encoder.encode(`event: access.revoked\ndata: {}\n\n`));
          controller.close();
        } catch {
          // already closed
        }
      };
      // Send initial connection event with current SSE consumer health
      const initialPayload = {
        connected: true,
        health: safeQuoteSseConsumer.getHealth(),
        timestamp: new Date().toISOString(),
        // Only this screen's own state: a label and whether it may run spins. No ids, tokens or codes.
        screen: { authorized: Boolean(screen?.spinAuthorized), label: screen?.label ?? null },
      };
      controller.enqueue(
        // retry: reconnect delay hint for the browser (ms).
        encoder.encode(`retry: 3000\nevent: ready\ndata: ${JSON.stringify(initialPayload)}\n\n`)
      );

      // Targeted delivery (pairing codes, authorization changes): written to THIS screen's stream only.
      if (screenId) {
        unregisterScreen = screenRegistry.register(
          screenId,
          (event, data) => {
            try {
              controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
              return true;
            } catch {
              return false;
            }
          },
          () => {
            if (pingInterval) clearInterval(pingInterval);
            if (unsubscribe) unsubscribe();
            try {
              controller.close();
            } catch {
              /* already closed */
            }
          },
        );
      }

      // Subscribe to internal real-time broadcaster
      unsubscribe = arenaBroadcaster.subscribe(async (event) => {
        if (event.type === HERO_EVENT) { await sendHero(); return; }
        if (event.type === "mascot.dance.command" && (event.payload as {action?:string}).action !== "stop") {
          // Fail closed at delivery, too: queued/relayed play commands cannot bypass deactivation.
          try { const p=getDbPool(); if(!p || !(await readDanceState(p)).config.liveEnabled) return; } catch { return; }
        }
        if (event.type === "security.policy.updated") void recheck();
        let data = event.payload;
        if (event.type === "arena.cub.action" || event.type === "arena.sound.test") {
          const t = (data as { target?: { scope?: string; devices?: string[] } }).target;
          if (t?.scope === "devices") {
            if (!deviceId || !t.devices?.includes(deviceId)) return; // not for this display
            data = { ...(data as object), target: { scope: "devices", devices: [deviceId] } };
          }
        }
        try {
          const payload = `event: ${event.type}\ndata: ${JSON.stringify(data)}\n\n`;
          controller.enqueue(encoder.encode(payload));
        } catch {
          // Client disconnected
        }
      });
      void sendHero(); // Durable recovery for a fresh connection inside the delivery window only.

      // Keep-alive heartbeat ping every 15 seconds
      pingInterval = setInterval(() => {
        void recheck(); // also covers rule expiry and changes made by another process
        void sendHero(); // Reuses existing heartbeat; repairs missed NOTIFY without a new browser poll.
        if (screenId && dbPool) {
          // Presence ("last seen") + credential check: a revoked device's stream ends, and its browser
          // reconnects as a brand-new view-only screen.
          dbPool
            .query(`UPDATE arena_devices SET last_seen_at = NOW() WHERE id = $1 AND revoked_at IS NULL RETURNING spin_authorized, label`, [screenId])
            .then((r) => {
              if (!r.rowCount) return screenRegistry.closeDevice(screenId);
              // Self-healing: if this screen's authorization changed (e.g. on another process, or its event was
              // lost), tell this one stream now. Costs nothing extra: it rides on the presence update above.
              const now = Boolean(r.rows[0].spin_authorized);
              if (now !== lastAuth && !revoked) {
                lastAuth = now;
                try {
                  controller.enqueue(encoder.encode(`event: arena.screen.authorization\ndata: ${JSON.stringify({ authorized: now, label: r.rows[0].label })}\n\n`));
                } catch {
                  /* closed */
                }
              }
            })
            .catch(() => {});
        }
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          if (pingInterval) clearInterval(pingInterval);
        }
      }, 15_000);

      req.signal.addEventListener("abort", () => {
        if (pingInterval) clearInterval(pingInterval);
        if (unsubscribe) unsubscribe();
        if (unregisterScreen) unregisterScreen();
      });
    },
    cancel() {
      if (pingInterval) clearInterval(pingInterval);
      if (unsubscribe) unsubscribe();
      if (unregisterScreen) unregisterScreen();
    },
  });

  const res = new NextResponse(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      // Nginx: never buffer THIS response (per-response, no global proxy change). Without it a proxy that
      // buffers can hold events back until its buffer fills or the stream ends.
      "X-Accel-Buffering": "no",
      // No "Connection" header: connection-specific headers are forbidden in HTTP/2 (RFC 9113 §8.2.2) and
      // make a strict HTTP/2 hop treat the response as malformed (ERR_HTTP2_PROTOCOL_ERROR). Keep-alive is
      // the default for HTTP/1.1 anyway.
    },
  });
  if (newToken) setScreenCookie(res, newToken);
  return res;
}
