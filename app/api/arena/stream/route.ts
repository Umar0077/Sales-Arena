import { NextRequest } from "next/server";
import { safeQuoteSseConsumer } from "@/backend/safequote/sse-consumer";
import { arenaBroadcaster } from "@/backend/events/broadcaster";
import { startPgEventBus } from "@/backend/events/pg-bus";
import { deniedResponse, evaluateAccess } from "@/backend/security/enforce";
import { resolveDeviceId } from "@/backend/auth/arena-device";
import { getDbPool } from "@/database/client";
import { readDanceState } from "@/backend/cub/dance";
import { activeHero } from "@/backend/recognition/daily-hero";
import { HERO_EVENT } from "@/shared/recognition/daily-hero";

export const dynamic = "force-dynamic";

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

  const encoder = new TextEncoder();
  let pingInterval: NodeJS.Timeout | null = null;
  let unsubscribe: (() => void) | null = null;
  let revoked = false;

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
      };
      controller.enqueue(
        // retry: reconnect delay hint for the browser (ms).
        encoder.encode(`retry: 3000\nevent: ready\ndata: ${JSON.stringify(initialPayload)}\n\n`)
      );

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
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          if (pingInterval) clearInterval(pingInterval);
        }
      }, 15_000);

      req.signal.addEventListener("abort", () => {
        if (pingInterval) clearInterval(pingInterval);
        if (unsubscribe) unsubscribe();
      });
    },
    cancel() {
      if (pingInterval) clearInterval(pingInterval);
      if (unsubscribe) unsubscribe();
    },
  });

  return new Response(stream, {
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
}
