"use client";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { adminApi } from "../admin-api";
import { Section, Toggle, Range, TextField, PrimaryButton, GhostButton } from "../ui";
import { DEFAULT_HERO, type HeroConfig, type HeroEvent } from "@/shared/recognition/daily-hero";
import type { heroDiagnostics } from "@/backend/recognition/daily-hero";
import { DailyHeroCelebration } from "@/frontend/components/celebrations/DailyHeroCelebration";
import { audioEngine } from "@/frontend/audio/engine";
import { playCelebrationSound, stopCelebrationSound } from "@/frontend/audio/celebration-sounds";

type Diagnostics = Awaited<ReturnType<typeof heroDiagnostics>>;
const endpoint = "/api/admin/celebrations/daily-hero";
const when = (v: string | null | undefined, zone = "Asia/Karachi") => v ? new Date(v).toLocaleString("en-GB", { timeZone: zone, hour12: false }) + ` (${zone})` : "Not recorded";
export function DailyHeroSettings() {
  const [state, setState] = useState<Diagnostics | null>(null);
  const [config, setConfig] = useState<HeroConfig>(DEFAULT_HERO);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ hero: HeroEvent; christmas: boolean } | null>(null);
  const load = useCallback(async (settings = false) => {
    setBusy(true);
    const result = await adminApi<Diagnostics>(endpoint);
    if (result.ok) { setState(result.data); if (settings) setConfig(result.data.config); setError(""); }
    else setError(result.error);
    setBusy(false);
  }, []);
  useEffect(() => { void load(true); }, [load]);
  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(() => setPreview(null), preview.hero.config.duration * 1000);
    return () => { clearTimeout(timer); stopCelebrationSound(["bonus"], 0.12, preview.hero.id); };
  }, [preview]);
  async function save() {
    setBusy(true);
    const result = await adminApi(endpoint, { method: "PUT", body: config });
    if (!result.ok) { setError(result.error); setBusy(false); return; }
    await load(true);
  }
  function startPreview(christmas: boolean) {
    if (!state?.calculation?.winner || preview) return;
    const hero: HeroEvent = { id: `preview-hero:${Date.now()}`, scheduledAt: state.now, expiresAt: state.nextRun, snapshot: state.calculation, config };
    audioEngine.init(); audioEngine.unlock();
    if (config.trumpet) playCelebrationSound("bonus", { allowed: true, key: hero.id });
    setPreview({ hero, christmas });
  }
  const calculation = state?.calculation;
  const last = state?.history[0];
  const published = state?.history.find(r => r.status === "published");
  return <Section title="Daily Top Scorer — Hero of the Day" description="Automatic at 05:50:00 Asia/Karachi every day. Disabled until you enable and save. Existing celebrations and rewards remain independent.">
    <div data-testid="daily-hero-settings" className="space-y-5">
      {error && <p role="alert" className="text-red-300">{error}</p>}
      <Toggle label="Automatic Daily Celebration" checked={config.enabled} onChange={enabled => setConfig({ ...config, enabled })} />
      <p className="text-sm text-text-secondary">Fixed schedule: <strong className="text-gold">05:50 AM · Asia/Karachi</strong>. Activation applies to future occurrences only.</p>
      <TextField label="Business-day finalization cutoff (HH:MM)" value={config.cutoff} onChange={cutoff => setConfig({ ...config, cutoff })} maxLength={5} />
      <p className="text-xs text-text-muted">Uses the previous complete calendar day in the Arena business timezone. Before this cutoff, uses the day before that. This is a finalization delay, not a shift-boundary change; SafeQuote supplies date-based submitted totals.</p>
      <Range label="Ceremony duration" min={10} max={30} value={config.duration} onChange={duration => setConfig({ ...config, duration })} format={v => `${v} seconds`} />
      <Toggle label="Trumpet sound" checked={config.trumpet} onChange={trumpet => setConfig({ ...config, trumpet })} />
      <Toggle label="Crown animation" checked={config.crown} onChange={crown => setConfig({ ...config, crown })} />
      <PrimaryButton disabled={busy || !state} onClick={() => void save()}>Save Daily Hero Settings</PrimaryButton>
      <div className="rounded-xl border border-gold/25 bg-gold/5 p-5">
        <p className="text-xs uppercase tracking-widest text-gold">Current calculated winner · saved reporting settings</p>
        <h3 className="mt-2 text-2xl font-bold">{calculation?.winner?.name ?? "No eligible winner"}</h3>
        {state?.calculationError && <p role="alert" className="text-red-300">Calculation unavailable: {state.calculationError}</p>}
        {calculation && <><p>{calculation.winner?.submitted ?? 0} Submitted Sales · {calculation.winner?.validated ?? 0} Validated Sales · {calculation.winner?.credited ?? 0} credited</p><p className="text-sm text-text-muted">Reporting date: {calculation.date} ({calculation.timezone})</p></>}
        <div className="mt-4 flex flex-wrap gap-3"><GhostButton disabled={!calculation?.winner || !!preview} onClick={() => startPreview(false)}>Preview Normal</GhostButton><GhostButton disabled={!calculation?.winner || !!preview} onClick={() => startPreview(true)}>Preview Christmas</GhostButton></div>
        <p className="mt-2 text-xs text-text-muted">Preview is Admin-only. Uses the calculated real winner and emoji. Creates no event, history, sale or TV broadcast.</p>
      </div>
      <div className="grid gap-3 text-sm md:grid-cols-2"><p>Next scheduled run: <strong>{when(state?.nextRun)}</strong></p><p>Last successful publication: {when(published?.published_at)}</p><p>Last announced winner: {published?.snapshot?.winner?.name ?? "None"}</p><p>Last attempted run: {when(last?.attempted_at)}</p></div>
      <details open className="rounded-xl border border-white/10 p-4"><summary className="cursor-pointer font-bold">Diagnostics — {state?.status ?? "Loading"}</summary>
        <div className="mt-4 space-y-2 text-sm">
          <GhostButton disabled={busy} onClick={() => void load()}>Refresh Diagnostics / Recalculate Read Only</GhostButton>
          <p>Scheduler: {state?.config.enabled ? "Enabled" : "Disabled"} · heartbeat {when(state?.health?.heartbeat_at)}</p>
          {state?.health?.error && <p className="text-red-300">{state.health.error}</p>}
          <p>Server UTC: {when(state?.now, "UTC")}</p><p>Pakistan: {when(state?.now)}</p><p>New York: {when(state?.now, "America/New_York")}</p>
          <p>Selected interval: [{calculation?.start ?? "unavailable"}, {calculation?.end ?? "unavailable"})</p>
          <p>Eligible agents: {calculation?.candidates.length ?? "unavailable"} · Submitted: {calculation?.candidates.reduce((n, c) => n + c.submitted, 0) ?? "unavailable"} · Validated: {calculation?.candidates.reduce((n, c) => n + c.validated, 0) ?? "unavailable"}</p>
          <p>Winner user_code: {calculation?.winner?.userCode ?? "None"}</p><p>{calculation?.tieBreak}</p>
          <p>Fresh upstream response: {when(calculation?.freshness.upstreamFetchedAt)} · Latest stored eligible sale: {when(calculation?.freshness.lastStoredSale)}</p>
          <p className="text-text-muted">{state?.deliveryNote}</p>
          <p>Last event: {last?.id ?? "None"} · {last?.status ?? "Not run"} · attempts {last?.attempts ?? 0}</p>
          <details><summary>Inspect Last Event</summary><pre className="max-h-80 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(last ?? null, null, 2)}</pre></details>
        </div>
      </details>
      <details className="rounded-xl border border-white/10 p-4"><summary className="cursor-pointer font-bold">View Scheduler History (latest 30)</summary><div className="overflow-auto"><table className="mt-4 w-full text-left text-sm"><thead><tr><th>Scheduled (PKT)</th><th>Reporting day</th><th>Winner</th><th>Status</th><th>Details</th></tr></thead><tbody>{state?.history.map(r => <tr key={r.id} className="border-t border-white/10"><td className="py-3">{when(r.scheduled_at)}</td><td>{r.snapshot?.date ?? "—"}</td><td>{r.snapshot?.winner?.name ?? "—"}</td><td>{r.status}</td><td>{r.reason || r.error || "Published; see browser acknowledgments"}</td></tr>)}</tbody></table></div></details>
      {preview && createPortal(<><DailyHeroCelebration key={preview.hero.id} hero={preview.hero} christmas={preview.christmas} preview /><button className="fixed right-6 top-6 z-[60] rounded-lg bg-black/80 px-5 py-3 text-white" onClick={() => setPreview(null)}>Close Hero Preview</button></>, document.body)}
    </div>
  </Section>;
}
