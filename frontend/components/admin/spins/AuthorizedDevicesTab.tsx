"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, MonitorCheck, MonitorSmartphone, Pencil } from "lucide-react";
import { adminApi } from "@/frontend/components/admin/admin-api";
import { Section, Field, PrimaryButton, inputClass } from "@/frontend/components/admin/ui";
import { fmtDate, Notice, Table, td } from "./shared";

interface SpinDevice {
  id: string;
  label: string;
  kind: "paired" | "screen";
  spinAuthorized: boolean;
  spinAuthorizedAt: string | null;
  lastSeenAt: string | null;
  online: boolean;
}
interface AuditRow {
  id: string;
  action: string;
  label: string | null;
  by: string | null;
  at: string;
}
interface Overview {
  devices: SpinDevice[];
  audit: AuditRow[];
  connectedNow: number;
  defaultTtlSeconds: number;
  popupSeconds: number;
}

const AUDIT_TEXT: Record<string, string> = {
  "spin_device.authorized": "Authorized as Spin Controller",
  "spin_device.controller_replaced": "Replaced as Spin Controller",
  "spin_device.revoked": "Access revoked",
  "spin_device.renamed": "Renamed",
  "spin_device.codes_generated": "Codes generated",
  "spin_device.authorize_failed": "Incorrect or expired code entered",
  "spin_device.authorize_blocked": "Code entry blocked (too many attempts)",
  "spin_device.denied": "Spin attempt refused (view-only screen)",
  "spins.claim_start": "Spin started",
  "spins.execute": "Spin executed",
  "spins.complete": "Spin completed",
};

function ago(iso: string | null, online: boolean): string {
  if (online) return "Live";
  if (!iso) return "Never";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s} seconds ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** Admin → Spin Management → Authorized Spin Devices. Codes are read off the TV; the API never returns them. */
export function AuthorizedDevicesTab() {
  const [data, setData] = useState<Overview | null>(null);
  const [code, setCode] = useState("");
  const [ttlInput, setTtl] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null);

  const load = useCallback(async () => {
    const r = await adminApi<Overview>("/api/admin/spin-devices");
    if (r.ok) setData(r.data);
    else setMsg({ kind: "error", text: r.error });
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const t = setInterval(() => void load(), 5000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);
  const ttl = ttlInput ?? data?.defaultTtlSeconds ?? 60;

  const generate = async () => {
    setBusy("generate");
    setMsg(null);
    const r = await adminApi<{ screens: { label: string; delivered: boolean }[]; ttlSeconds: number; message?: string }>("/api/admin/spin-devices/codes", { method: "POST", body: { ttlSeconds: ttl } });
    setBusy(null);
    if (!r.ok) return setMsg({ kind: "error", text: r.error });
    const n = r.data.screens.filter((s) => s.delivered).length;
    setMsg(
      n
        ? { kind: "info", text: `A code is showing for ${data?.popupSeconds ?? 5} seconds on ${n} connected Arena screen${n === 1 ? "" : "s"}. Read the code on the TV you want to authorize. It stays valid for ${r.data.ttlSeconds} seconds.` }
        : { kind: "error", text: r.data.message ?? "No Arena screens are connected right now." },
    );
    void load();
  };

  const authorize = async () => {
    setBusy("authorize");
    const r = await adminApi<{ device: { label: string }; replaced: string | null }>("/api/admin/spin-devices/authorize", { method: "POST", body: { code } });
    setBusy(null);
    if (!r.ok) return setMsg({ kind: "error", text: r.error });
    setCode("");
    setMsg({ kind: "ok", text: `“${r.data.device.label}” is now authorized as the Spin Controller.${r.data.replaced ? ` “${r.data.replaced}” is now view-only.` : ""}` });
    void load();
  };

  const revoke = async (d: SpinDevice) => {
    if (!confirm(`Revoke access for "${d.label}"? It will stop being able to run spins immediately and must be authorized again.`)) return;
    const r = await adminApi(`/api/admin/spin-devices/${d.id}`, { method: "DELETE" });
    setMsg(r.ok ? { kind: "ok", text: `“${d.label}” can no longer run spins.` } : { kind: "error", text: r.error });
    void load();
  };

  const rename = async () => {
    if (!editing) return;
    const r = await adminApi(`/api/admin/spin-devices/${editing.id}`, { method: "PATCH", body: { label: editing.label } });
    if (r.ok) setEditing(null);
    else setMsg({ kind: "error", text: r.error });
    void load();
  };

  const devices = data?.devices ?? [];
  return (
    <div className="space-y-6">
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}

      <Section
        title="1 · Generate Codes"
        description="Only an authorized Spin Controller screen can start or complete spins. Every other Arena screen stays view-only (leaderboard, sales and celebrations keep working). Generating codes shows a different small code on each connected Arena screen for a few seconds, without any sound."
      >
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Code valid for (seconds)">
            <input type="number" min={15} max={300} value={ttl} onChange={(e) => setTtl(Number(e.target.value))} className={`${inputClass} w-32`} data-testid="code-ttl" />
          </Field>
          <PrimaryButton disabled={busy !== null} onClick={generate} data-testid="generate-codes">
            <KeyRound className="mr-1.5 inline h-4 w-4" />
            {busy === "generate" ? "Generating…" : "Generate Codes"}
          </PrimaryButton>
          <span className="pb-2 text-xs text-text-muted" data-testid="connected-now">{data ? `${data.connectedNow} Arena screen${data.connectedNow === 1 ? "" : "s"} connected now` : ""}</span>
        </div>
      </Section>

      <Section title="2 · Allow Spins" description="Enter the code shown on the office TV you want to use for spins. Authorizing a new screen makes the previous Spin Controller view-only; pending spins are kept.">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Device code">
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^\d-]/g, "").slice(0, 7))}
              inputMode="numeric"
              autoComplete="off"
              placeholder="482-917"
              className={`${inputClass} w-40 text-center font-heading text-xl tracking-[0.2em]`}
              data-testid="device-code-input"
            />
          </Field>
          <PrimaryButton disabled={busy !== null || code.replace(/\D/g, "").length !== 6} onClick={authorize} data-testid="authorize-device">
            <MonitorCheck className="mr-1.5 inline h-4 w-4" />
            {busy === "authorize" ? "Authorizing…" : "Authorize"}
          </PrimaryButton>
        </div>
      </Section>

      <Section title="Connected Arena Screens & Authorized Devices">
        <Table head={["Device", "Status", "Spin Permission", "Last Seen", "Action"]} empty={!devices.length} testId="spin-devices-table">
          {devices.map((d) => (
            <tr key={d.id}>
              <td className={`${td} font-medium text-white`}>
                {editing?.id === d.id ? (
                  <span className="flex gap-2">
                    <input value={editing.label} maxLength={64} onChange={(e) => setEditing({ id: d.id, label: e.target.value })} className={`${inputClass} max-w-[14rem]`} aria-label="Device name" autoFocus />
                    <button onClick={rename} className="text-xs font-semibold text-secondary hover:underline">Save</button>
                    <button onClick={() => setEditing(null)} className="text-xs text-text-muted hover:underline">Cancel</button>
                  </span>
                ) : (
                  <span className="flex items-center gap-2">
                    <MonitorSmartphone className="h-4 w-4 text-text-muted" />
                    {d.label}
                    <button onClick={() => setEditing({ id: d.id, label: d.label })} aria-label={`Rename ${d.label}`} className="text-text-muted hover:text-white"><Pencil className="h-3.5 w-3.5" /></button>
                  </span>
                )}
              </td>
              <td className={td}>{d.online ? <span className="text-emerald-300">Online</span> : <span className="text-text-muted">Offline</span>}</td>
              <td className={td}>{d.spinAuthorized ? <span className="font-semibold text-gold">Authorized · Spin Controller</span> : <span className="text-text-secondary">View Only</span>}</td>
              <td className={td} title={fmtDate(d.lastSeenAt)}>{ago(d.lastSeenAt, d.online)}</td>
              <td className={td}>{d.spinAuthorized ? <button onClick={() => revoke(d)} className="text-xs font-semibold text-rose-300 hover:underline">Revoke</button> : "—"}</td>
            </tr>
          ))}
        </Table>
      </Section>

      <Section title="Audit History">
        <Table head={["When", "Event", "Device", "By"]} empty={!data?.audit.length}>
          {(data?.audit ?? []).map((a) => (
            <tr key={a.id}>
              <td className={td}>{fmtDate(a.at)}</td>
              <td className={td}>{AUDIT_TEXT[a.action] ?? a.action}</td>
              <td className={td}>{a.label ?? "—"}</td>
              <td className={td}>{a.by ?? "—"}</td>
            </tr>
          ))}
        </Table>
      </Section>
    </div>
  );
}
