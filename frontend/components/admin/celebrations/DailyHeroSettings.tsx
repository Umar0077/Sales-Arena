"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { adminApi } from "../admin-api";
import { Section, Toggle, Range, TextField, PrimaryButton, GhostButton } from "../ui";
import { useAdminSync } from "../AdminLiveSync";
import { DEFAULT_HERO, type HeroConfig, type HeroEvent } from "@/shared/recognition/daily-hero";
import { OFFICIAL_NIGHT_SCHEDULE } from "@/shared/recognition/night-session";
import type { heroDiagnostics } from "@/backend/recognition/daily-hero";
import { DailyHeroCelebration } from "@/frontend/components/celebrations/DailyHeroCelebration";
import { audioEngine } from "@/frontend/audio/engine";
import { playCelebrationSound, stopCelebrationSound } from "@/frontend/audio/celebration-sounds";
type Diagnostics=Awaited<ReturnType<typeof heroDiagnostics>>;
const endpoint="/api/admin/celebrations/daily-hero";
const when=(value:string|null|undefined)=>value?new Date(value).toLocaleString("en-GB",{timeZone:"Asia/Karachi",hour12:false})+" PKT":"None";
const cutoffTime=(value:string|null|undefined)=>value?new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Karachi",hour:"2-digit",minute:"2-digit",hour12:true}).format(new Date(value)).toUpperCase()+" Asia/Karachi":"None";
export function DailyHeroSettings(){
  const [state,setState]=useState<Diagnostics|null>(null),[config,setConfig]=useState<HeroConfig>(DEFAULT_HERO);
  const [selectedDate,setSelectedDate]=useState(""),[loadedSelection,setLoadedSelection]=useState<string|null>(null);
  const [error,setError]=useState(""),[busy,setBusy]=useState(false),[clock,setClock]=useState(Date.now());
  const [preview,setPreview]=useState<{hero:HeroEvent;christmas:boolean}|null>(null);
  const selection=useRef(""),inFlight=useRef(false),queued=useRef(false),sequence=useRef(0),alive=useRef(true),received=useRef(Date.now());
  const refreshRef=useRef<(initial?:boolean)=>Promise<void>>(async()=>{});
  const refresh=useCallback(async(initial=false)=>{
    if(inFlight.current){queued.current=true;return;}
    inFlight.current=true;setBusy(true);
    const request=++sequence.current,date=selection.current;
    try{
      const result=await adminApi<Diagnostics>(endpoint+(date?`?previewDate=${encodeURIComponent(date)}`:""));
      if(!alive.current||request!==sequence.current)return;
      if(result.ok){setState(result.data);setLoadedSelection(date);received.current=Date.now();if(initial)setConfig(result.data.config);setError("");}
      else setError(result.error);
    }finally{
      inFlight.current=false;
      if(alive.current){setBusy(false);if(queued.current){queued.current=false;void refreshRef.current();}}
    }
  },[]);
  refreshRef.current=refresh;
  const salesRev=useAdminSync(s=>s.salesRev),stream=useAdminSync(s=>s.stream);
  useEffect(()=>{alive.current=true;void refresh(true);const poll=setInterval(()=>{if(document.visibilityState==="visible"&&!selection.current)void refresh();},15000);const tick=setInterval(()=>setClock(Date.now()),1000);return()=>{alive.current=false;sequence.current++;clearInterval(poll);clearInterval(tick);};},[refresh]);
  useEffect(()=>{if(salesRev&&!selection.current)void refresh();},[salesRev,refresh]);
  useEffect(()=>{if(!preview)return;const timer=setTimeout(()=>setPreview(null),preview.hero.config.duration*1000);return()=>{clearTimeout(timer);stopCelebrationSound(["bonus"],.12,preview.hero.id);};},[preview]);
  async function save(){setBusy(true);const result=await adminApi(endpoint,{method:"PUT",body:config});if(!result.ok){setError(result.error);setBusy(false);return;}await refresh(true);}
  function choose(date:string){selection.current=date;sequence.current++;setSelectedDate(date);setLoadedSelection(null);}
  const inspection=state?.inspection,calculation=state?.calculation;
  const previewReady=!busy&&!error&&loadedSelection===selectedDate&&!state?.calculationError&&!!calculation?.winner&&!preview;
  function startPreview(christmas:boolean){if(!previewReady||!calculation||!state)return;const hero:HeroEvent={id:`preview-hero:${Date.now()}`,scheduledAt:state.now,expiresAt:state.nextRun,snapshot:calculation,config};audioEngine.init();audioEngine.unlock();if(config.trumpet)playCelebrationSound("bonus",{allowed:true,key:hero.id});setPreview({hero,christmas});}
  const serverClock=state?Date.parse(state.now)+clock-received.current:clock;
  const remaining=Math.max(0,Math.ceil((Date.parse(state?.currentSession?.end??state?.nextRun??"")-serverClock)/1000));
  const countdown=Number.isFinite(remaining)?`${Math.floor(remaining/3600)}h ${Math.floor(remaining%3600/60)}m ${remaining%60}s`:"Loading";
  const finalized=state?.history.find(r=>r.status==="published");
  return <Section title="Daily Hero — Live Night Session" description="Monday–Saturday nights · cutoff 05:50 PKT Tuesday–Sunday. No Sunday-night session or Monday ceremony.">
    <div data-testid="daily-hero-settings" className="space-y-5">
      {error&&<p role="alert" className="text-red-300">{error}</p>}
      <Toggle label="Automatic Daily Celebration" checked={config.enabled} onChange={enabled=>setConfig({...config,enabled})}/>
      <TextField label="Night-session start (PKT)" value={config.sessionStart??"18:00"} maxLength={5} onChange={sessionStart=>setConfig({...config,sessionStart,scheduleConfirmed:sessionStart===OFFICIAL_NIGHT_SCHEDULE.startTime,enabled:false})}/>
      {config.sessionStart===OFFICIAL_NIGHT_SCHEDULE.startTime?<p>Confirmed official session start: 18:00 Asia/Karachi. Official shift end: {OFFICIAL_NIGHT_SCHEDULE.shiftEnd} PKT the following morning.</p>:<Toggle label="Business session start has been confirmed" checked={config.scheduleConfirmed===true} onChange={scheduleConfirmed=>setConfig({...config,scheduleConfirmed,enabled:scheduleConfirmed?config.enabled:false})}/>}
      {!config.scheduleConfirmed&&<p className="text-amber-200">This custom start differs from the confirmed official 18:00 schedule. Automatic activation is blocked until the custom start is confirmed.</p>}
      <p>Hero ranking cutoff and ceremony (10 minutes before official shift end): <strong>05:50:00 Asia/Karachi</strong>. Ranking: exact weighted credits, then normalized user_code (approved fallback). Submitted counts: <strong>Unavailable</strong>.</p>
      <Range label="Ceremony duration" min={10} max={30} value={config.duration} onChange={duration=>setConfig({...config,duration})} format={v=>`${v} seconds`}/>
      <Toggle label="Trumpet sound" checked={config.trumpet} onChange={trumpet=>setConfig({...config,trumpet})}/><Toggle label="Crown animation" checked={config.crown} onChange={crown=>setConfig({...config,crown})}/>
      <PrimaryButton disabled={busy} onClick={()=>void save()}>Save Daily Hero Settings</PrimaryButton>
      <div className="space-y-3 rounded-xl border border-gold/25 bg-gold/[0.04] p-5">
        <h3 className="text-xl font-bold" data-testid="hero-current-session">{state?.currentSession?.label??"No active night session"}</h3>
        <p>Pakistan now: {state?when(new Date(serverClock).toISOString()):"Loading"} · {state?.currentSession?"Closes in":"Next ceremony in"} {countdown}</p>
        <p>Current start: {when(state?.currentSession?.start)} · cutoff: <span data-testid="hero-header-cutoff">{cutoffTime(state?.currentSession?.end)}</span></p>
        <div className="flex flex-wrap gap-3"><GhostButton disabled={busy} onClick={()=>{choose("");void refresh();}}>Refresh Live Ranking</GhostButton><label>Historical session starting date <input aria-label="Historical session starting date" type="date" max={state?.latestPreviewDate} value={selectedDate} onChange={e=>choose(e.target.value)} className="ml-2 rounded bg-surface px-3 py-2"/></label><GhostButton disabled={busy||!selectedDate} onClick={()=>void refresh()}>Load Session Preview</GhostButton></div>
        <p>{selectedDate?`Historical selection: ${selectedDate}`:"Current-session live view"} · Loaded session: {calculation?.date??"None"}</p>
        <h3 className="text-2xl font-bold" data-testid="hero-calculation-outcome">{error||state?.calculationError?"Winner verification blocked":loadedSelection!==selectedDate?"Load selected session":calculation?.winner?.name??(inspection?.outcome==="excluded"?"Sales exist — excluded by eligibility rules":state?.currentSession||selectedDate?"No Top Scorer Yet — Waiting for First Validated Sale":"No active night session")}</h3>
        {state?.calculationError&&<p role="alert" className="text-red-300">{state.calculationError}</p>}
        {!error&&loadedSelection===selectedDate&&calculation?.winner&&<div className="flex items-center gap-4">{calculation.winner.emojiUrl&&<img src={calculation.winner.emojiUrl} alt={`${calculation.winner.name} emoji`} className="h-24 w-24 object-contain"/>}<p>{calculation.winner.credited} credits · {calculation.winner.validated} unique validations · Submitted: Unavailable</p></div>}
        <p data-testid="hero-source-totals">{inspection?.localValidated??"Unavailable"} local validated cases · {inspection?.upstreamValidated??"Unavailable"} verified source session validations · Submitted: Unavailable</p>
        <div className="flex gap-3"><GhostButton disabled={!previewReady} onClick={()=>startPreview(false)}>Preview Normal</GhostButton><GhostButton disabled={!previewReady} onClick={()=>startPreview(true)}>Preview Christmas</GhostButton></div>
        <p className="text-xs text-text-muted">Admin-only preview: no TV event, history, rewards or sales writes. Calendar-day submission aggregates are never used for this ranking.</p>
      </div>
      <div className="overflow-auto"><table className="w-full text-left"><caption className="text-left">{error||state?.calculationError?"Observed credits — winner verification blocked":"Eligible session ranking"}</caption><thead><tr><th>Agent / user_code</th><th>Credits</th><th>Validated</th><th>Submitted</th></tr></thead><tbody>{calculation?.candidates.map(c=><tr key={c.agentId}><td>{c.name} / {c.userCode}</td><td>{c.credited}</td><td>{c.validated}</td><td>Unavailable</td></tr>)}</tbody></table></div>
      <details open className="space-y-2 rounded-xl border border-white/10 p-4"><summary>Session diagnostics</summary>
        <p>Current-session cutoff: <span data-testid="hero-diagnostics-cutoff">{cutoffTime(state?.currentSession?.end)}</span></p>
        <p>Saved automatic setting: {state?.config.enabled?"ON":"OFF"} · stream: {stream} · scheduler: {state?.status}</p>
        <p>Last successful refresh: {when(state?.now)} · source fetched: {when(inspection?.sourceFetchedAt)} · last stored validation: {when(calculation?.freshness.lastStoredSale)}</p>
        <p>Validation interval: [{calculation?.start??"None"}, {calculation?.end??"None"}) · snapshot as of {when(calculation?.calculatedAt)}</p>
        <p data-testid="hero-campaign-diagnostics">Campaign: {inspection?.campaign.selectedName??"Unavailable"} ({inspection?.campaign.selectedId??"all"}) · source: cmp_fe · registered user_code matching required</p>
        {inspection?.excluded.map((e,i)=><p key={i}>{e.userCode}: {e.reason}</p>)}
        <p>{calculation?.tieBreak}</p><p>{state?.deliveryNote}</p>
        <p>Previous scheduled session: {state?.previousAutomatic.label} ({state?.previousAutomatic.date}) → {when(state?.previousAutomatic.end)}</p>
        <p>Next scheduled session: {state?.nextAutomatic.label} ({state?.nextAutomatic.date}) → {when(state?.nextAutomatic.end)}</p>
        <p>Last finalized session: {finalized?.snapshot?.date??"None"} · {finalized?.snapshot?.winner?.name??"None"} · {finalized?.snapshot?.periodKind??"legacy calendar day"}</p>
      </details>
      <details><summary>Immutable ceremony history</summary><div className="overflow-auto"><table className="w-full text-left"><thead><tr><th>Scheduled PKT</th><th>Period</th><th>Winner</th><th>Status</th></tr></thead><tbody>{state?.history.map(r=><tr key={r.id}><td>{when(r.scheduled_at)}</td><td>{r.snapshot?.date??"—"} ({r.snapshot?.periodKind??"legacy calendar day"})</td><td>{r.snapshot?.winner?.name??"None"}</td><td>{r.status} {r.error||r.reason}</td></tr>)}</tbody></table></div></details>
      {preview&&createPortal(<><DailyHeroCelebration hero={preview.hero} christmas={preview.christmas} preview/><button className="fixed right-6 top-6 z-[60] rounded-lg bg-black/80 px-5 py-3 text-white" onClick={()=>setPreview(null)}>Close Hero Preview</button></>,document.body)}
    </div>
  </Section>;
}
