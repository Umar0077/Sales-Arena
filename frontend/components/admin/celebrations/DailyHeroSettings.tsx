"use client";
import { useCallback, useEffect, useRef, useState } from "react";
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
  const [selectedDate, setSelectedDate] = useState("");
  const requestSequence = useRef(0);
  const [preview, setPreview] = useState<{ hero: HeroEvent; christmas: boolean } | null>(null);
  const load = useCallback(async (settings = false, date?: string) => {
    const sequence = ++requestSequence.current;
    setBusy(true);
    const result = await adminApi<Diagnostics>(endpoint + (date ? `?previewDate=${encodeURIComponent(date)}` : ""));
    if (sequence !== requestSequence.current) return;
    if (result.ok) { setState(result.data); setSelectedDate(result.data.previewDate); if (settings) setConfig(result.data.config); setError(""); }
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
    await load(true, selectedDate || undefined);
  }
  function startPreview(christmas: boolean) {
    if (!state?.calculation?.winner || state.calculationError || preview || busy || selectedDate !== state.previewDate) return;
    const hero: HeroEvent = { id: `preview-hero:${Date.now()}`, scheduledAt: state.now, expiresAt: state.nextRun, snapshot: state.calculation, config };
    audioEngine.init(); audioEngine.unlock();
    if (config.trumpet) playCelebrationSound("bonus", { allowed: true, key: hero.id });
    setPreview({ hero, christmas });
  }
  const calculation = state?.calculation;
  const inspection = state?.inspection;
  const previewReady = !busy && !error && selectedDate === state?.previewDate && !state?.calculationError && !!calculation?.winner && !preview;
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
        <label className="block text-sm font-semibold" htmlFor="hero-preview-date">Preview Reporting Date</label>
        <div className="my-3 flex flex-wrap items-center gap-3"><input id="hero-preview-date" type="date" value={selectedDate} max={state?.latestPreviewDate} className="rounded-lg border border-white/20 bg-black/30 px-3 py-2 text-white" onChange={e => { requestSequence.current++; setSelectedDate(e.target.value); setBusy(false); }} /><GhostButton disabled={busy || !selectedDate} onClick={() => void load(false, selectedDate)}>Load Preview Date</GhostButton></div>
        <p className="text-xs text-text-muted">Read-only selection in {calculation?.timezone ?? "the business timezone"}. Latest finalized date: {state?.latestPreviewDate ?? "Loading"}. Does not alter the automatic schedule.</p>
        {selectedDate !== state?.previewDate && <p role="status" className="mt-2 text-amber-200">Load the selected date before previewing. Results below belong to {state?.previewDate ?? "no loaded date"}.</p>}
        <p className="mt-4 text-xs uppercase tracking-widest text-gold">Calculated preview winner · {state?.previewDate ?? "Loading"}</p>
        <h3 className="mt-2 text-2xl font-bold" data-testid="hero-calculation-outcome">{busy ? "Calculating…" : error || state?.calculationError ? "Winner calculation blocked" : calculation?.winner?.name ?? (inspection?.outcome === "excluded" ? "Sales exist — excluded by eligibility rules" : state ? "No Eligible Winner — no qualifying validated sales" : "Loading calculation")}</h3>
        {state?.calculationError && <p role="alert" className="text-red-300">Calculation unavailable: {state.calculationError}</p>}
        {calculation?.winner && <p>{calculation.winner.submitted} Submitted Sales · {calculation.winner.validated} Validated Sales · {calculation.winner.credited} credited</p>}
        {inspection && <p className="text-sm text-text-muted" data-testid="hero-source-totals">Period totals: {inspection.localValidated} local validated cases · {inspection.upstreamSubmitted ?? "Unavailable"} upstream submitted · {inspection.upstreamValidated ?? "Unavailable"} upstream validated</p>}
        <div className="mt-4 flex flex-wrap gap-3"><GhostButton disabled={!previewReady} onClick={() => startPreview(false)}>Preview Normal</GhostButton><GhostButton disabled={!previewReady} onClick={() => startPreview(true)}>Preview Christmas</GhostButton></div>
        <p className="mt-2 text-xs text-text-muted">Preview is Admin-only. Uses the calculated real winner and emoji. Creates no event, history, sale or TV broadcast.</p>
      </div>
      <div className="grid gap-3 text-sm md:grid-cols-2"><p>Next scheduled run: <strong>{when(state?.nextRun)}</strong></p><p>Last successful publication: {when(published?.published_at)}</p><p>Last announced winner: {published?.snapshot?.winner?.name ?? "None"}</p><p>Last attempted run: {when(last?.attempted_at)}</p></div>
      <div className="space-y-2 rounded-xl border border-white/10 p-4 text-sm">
        <p>Previous scheduled ceremony: {when(state?.previousAutomatic?.scheduledAt)} · reporting date <strong data-testid="hero-previous-date">{state?.previousAutomatic?.date}</strong> (scheduled occurrence, not proof of execution)</p>
        <p>Next automatic ceremony: {when(state?.nextAutomatic?.scheduledAt)} · reporting date <strong data-testid="hero-next-date">{state?.nextAutomatic?.date}</strong></p>
        <p>Selected preview reporting date: <strong>{selectedDate || "Not selected"}</strong> · loaded result: {state?.previewDate ?? "None"}</p>
        <p className="text-text-muted">Next automatic UTC interval: [{state?.nextAutomatic?.start}, {state?.nextAutomatic?.end}). This is the planned interval; the scheduler evaluates it only when due.</p>
      </div>
      <details open className="rounded-xl border border-white/10 p-4"><summary className="cursor-pointer font-bold">Diagnostics — {state?.status ?? "Loading"}</summary>
        <div className="mt-4 space-y-2 text-sm">
          <GhostButton disabled={busy || !selectedDate} onClick={() => void load(false, selectedDate)}>Refresh Diagnostics / Recalculate Read Only</GhostButton>
          <p>Scheduler: {state?.config.enabled ? "Enabled" : "Disabled"} · heartbeat {when(state?.health?.heartbeat_at)}</p>
          {state?.health?.error && <p className="text-red-300">{state.health.error}</p>}
          <p>Server UTC: {when(state?.now, "UTC")}</p><p>Pakistan: {when(state?.now)}</p><p>New York: {when(state?.now, "America/New_York")}</p>
          <p>Selected interval: [{calculation?.start ?? "unavailable"}, {calculation?.end ?? "unavailable"})</p>
          <p>Business interval: {when(calculation?.start, calculation?.timezone)} to {when(calculation?.end, calculation?.timezone)} (end exclusive)</p>
          {inspection?.campaign && <div data-testid="hero-campaign-diagnostics"><p>Active leaderboard campaign: {inspection.campaign.selectedName} ({inspection.campaign.selectedId ?? "all"}) · Source: {inspection.campaign.sourceName} ({inspection.campaign.sourceId})</p><p>{inspection.campaign.rule}</p>{!inspection.campaign.eligible && <p className="text-amber-200">Selected campaign excludes the SafeQuote FE feed. Review Admin → Leaderboard → Campaign filter; no configuration has been changed.</p>}<p>Matched registered agents: {inspection.agentMappings.filter(a => a.sourceMatched && !inspection.missingRegistrations.includes(a.userCode)).length}</p><ul>{inspection.agentMappings.map(a => <li key={a.userCode}>{a.userCode}: registered campaign {a.registeredCampaignId ?? "unassigned"} · source campaign {a.sourceCampaignId} · source {a.sourceMatched ? "matched" : "not matched"}</li>)}</ul></div>}
          <p>Eligible matched agents: {calculation?.candidates.length ?? "unavailable"} · Eligible submitted: {calculation?.candidates.reduce((n, c) => n + c.submitted, 0) ?? "unavailable"} · Eligible validated: {calculation?.candidates.reduce((n, c) => n + c.validated, 0) ?? "unavailable"}</p>
          <p>Total local validated cases (before matching/campaign exclusions): {inspection?.localValidated ?? "Unavailable"}</p>
          <p>Total upstream submitted cases: {inspection?.upstreamSubmitted ?? "Unavailable"} · upstream validated: {inspection?.upstreamValidated ?? "Unavailable"}</p>
          <p>Unmatched SafeQuote user codes: {inspection?.unmatchedSafeQuoteCodes.join(", ") || "None"}</p>
          <p>Missing agent registrations: {inspection?.missingRegistrations.join(", ") || "None"}</p>
          {inspection?.sourceError && <p role="alert" className="text-red-300">SafeQuote source error: {inspection.sourceError}</p>}
          <div className="overflow-auto"><table className="w-full text-left"><caption className="text-left font-bold">Eligible agent ranking inputs</caption><thead><tr><th>Agent / user_code</th><th>Credits</th><th>Submitted</th><th>Validated</th></tr></thead><tbody>{calculation?.candidates.map(c => <tr key={c.agentId}><td>{c.name} / {c.userCode}</td><td>{c.credited}</td><td>{c.submitted}</td><td>{c.validated}</td></tr>)}</tbody></table></div>
          <div><p className="font-bold">Excluded records and reasons</p>{inspection?.excluded.length ? <ul className="list-disc pl-5">{inspection.excluded.map((e, i) => <li key={i} className={e.blocking ? "text-red-200" : "text-text-muted"}>{e.userCode}: {e.validated} local cases — {e.reason}{e.blocking ? " (blocks winner)" : ""}</li>)}</ul> : <p>None</p>}</div>
          <p>Winner user_code: {calculation?.winner?.userCode ?? "None"}</p><p>{calculation?.tieBreak}</p>
          <p>Fresh upstream response: {when(inspection?.sourceFetchedAt)} · Latest stored local sale: {when(calculation?.freshness.lastStoredSale)}</p>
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
