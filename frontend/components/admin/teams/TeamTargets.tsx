"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { adminApi } from "@/frontend/components/admin/admin-api";
import { useAdminSync } from "@/frontend/components/admin/AdminLiveSync";
import { useSettingsStore } from "@/frontend/stores/settings-store";
import { businessToday } from "@/shared/time/business";
import { formatPercent, type TargetPeriod } from "@/shared/live/targets";
import { teamTargetProgress, type TeamTarget } from "@/shared/teams/targets";

interface TargetTeam { id: string; name: string; rawValidated: number; target: TeamTarget | null; version: string | null }
interface Response { teams: TargetTeam[]; history: TeamTarget[]; from: string; to: string; timezone: string; period: TargetPeriod; date: string }
const field = "rounded-lg border border-white/15 bg-background px-3 py-2 text-sm text-white [color-scheme:dark]";

export function TeamTargets() {
  const timezone = useSettingsStore(s => s.businessTimezone) || "America/New_York";
  const weekStartDay = useSettingsStore(s => s.weekStartDay) ?? 1;
  const lastCheckAt = useAdminSync(s=>s.lastCheckAt);
  const today = businessToday({timezone,weekStartDay},new Date(lastCheckAt ?? Date.now()));
  const previousToday = useRef(today);
  const [period,setPeriod] = useState<TargetPeriod>("day");
  const [date,setDate] = useState(() => businessToday({ timezone, weekStartDay }));
  useEffect(()=>{setDate(d=>d===previousToday.current?today:d);previousToday.current=today;},[today]);
  const [teamId,setTeamId] = useState("");
  const [data,setData] = useState<Response | null>(null);
  const [amount,setAmount] = useState("");
  const [effective,setEffective] = useState(date);
  const [enabled,setEnabled] = useState(true);
  const [note,setNote] = useState("");
  const [version,setVersion] = useState<string | null>(null);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState("");
  const [message,setMessage] = useState("");
  const draftKey = useRef("");
  const sequence = useRef(0);
  const salesRev = useAdminSync(s=>s.salesRev);
  const teamsRev = useAdminSync(s=>s.teamsRev);
  const load = useCallback(async()=>{
    const seq=++sequence.current;
    const result=await adminApi<Response>(`/api/admin/team-targets?period=${period}&date=${date}`);
    if(seq!==sequence.current)return;
    if(!result.ok){setError(result.error);return;}
    setError("");setData(result.data);
    setTeamId(id=>result.data.teams.some(t=>t.id===id)?id:result.data.teams[0]?.id ?? "");
  },[period,date]);
  useEffect(()=>{const t=setTimeout(()=>void load(),250);return ()=>{clearTimeout(t);sequence.current++;};},[load,salesRev,teamsRev]);
  const shown=data?.period===period && data.date===date?data:null;
  const selected=shown?.teams.find(t=>t.id===teamId);
  useEffect(()=>{
    if(!selected)return;
    const key=`${period}|${date}|${teamId}`;
    if(draftKey.current===key)return; // Live progress must never overwrite an unsaved form.
    draftKey.current=key;
    setAmount(selected.target?String(selected.target.target):"");
    setEffective(date);setEnabled(selected.target?.enabled ?? true);setNote(selected.target?.note ?? "");setVersion(selected.version);
  },[selected,period,date,teamId]);
  const save=async()=>{
    const target=Number(amount);
    if(!amount || !Number.isInteger(target)||target<1||target>1000000){setError("Enter a whole-number target from 1 to 1,000,000.");return;}
    setSaving(true);setError("");setMessage("");
    const r=await adminApi("/api/admin/team-targets",{method:"PUT",body:{teamId,periodType:period,target,effectiveFrom:effective,enabled,note,expectedVersion:version}});
    setSaving(false);
    if(!r.ok){setError(r.error);return;}
    draftKey.current="";
    setMessage("Team target saved. Previous settings remain in history.");
    await load();
  };
  return <section className="space-y-4 rounded-2xl border border-white/10 bg-surface/40 p-5" aria-label="Team Targets">
    <div><h2 className="font-heading text-xl font-bold text-white">Team Targets</h2>
      <p className="mt-1 text-sm text-text-secondary">Raw validated transactions only. Targets repeat each day, week or month until changed. Business timezone: {shown?.timezone ?? timezone}.</p></div>
    <div className="flex flex-wrap gap-3">
      <label className="grid gap-1 text-sm">Target period<select aria-label="Team target period" className={field} value={period} disabled={saving} onChange={e=>setPeriod(e.target.value as TargetPeriod)}><option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option></select></label>
      <label className="grid gap-1 text-sm">View through business date<input aria-label="Team target business date" type="date" className={field} value={date} disabled={saving} onChange={e=>e.target.value&&setDate(e.target.value)}/></label>
    </div>
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    {message && <p role="status" className="text-sm text-emerald-300">{message}</p>}
    {shown && <>
      <p className="text-xs text-text-muted">Progress: {shown.from} – {shown.to}</p>
      <div className="grid gap-3 md:grid-cols-2">{shown.teams.map(t=>{const p=teamTargetProgress(t.rawValidated,t.target)!;return <div key={t.id} className="rounded-xl border border-white/10 p-4" data-testid="admin-team-target-progress">
        <h3 className="font-bold text-white">{t.name}</h3><p className="mt-1 text-xl font-bold text-white">{p.target===null?`${p.completed} Sales · Target Not Set`:`${p.completed} / ${p.target} Sales`}</p>
        <p className="text-sm text-text-secondary">{formatPercent(p.percent)} · Remaining: {p.remaining ?? "—"} Sales{t.target && !t.target.enabled?" · Disabled":""}</p>
      </div>;})}</div>
      {!shown.teams.length?<p>No active teams available.</p>:<fieldset disabled={saving} className="space-y-3">
        <div className="flex flex-wrap gap-3">
          <label className="grid gap-1 text-sm">Team<select aria-label="Target team" className={field} value={teamId} onChange={e=>setTeamId(e.target.value)}>{shown.teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label className="grid gap-1 text-sm">Sales target<input aria-label="Team sales target" type="number" min={1} max={1000000} step={1} className={field} value={amount} onChange={e=>setAmount(e.target.value)}/></label>
          <label className="grid gap-1 text-sm">Effective from<input aria-label="Team target effective from" type="date" className={field} value={effective} onChange={e=>setEffective(e.target.value)}/></label>
          <label className="flex items-center gap-2 self-end py-2"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>Enabled</label>
        </div>
        <label className="grid gap-1 text-sm">Notes (optional)<input aria-label="Team target notes" maxLength={300} className={field} value={note} onChange={e=>setNote(e.target.value)}/></label>
        <p className="text-xs text-text-muted">A change applies to the whole period's target from its effective date. Previous versions remain available in history. Disabling affects only this team's selected target period.</p>
        <div className="flex gap-3"><button type="button" className="rounded-lg bg-primary px-4 py-2 font-semibold text-white disabled:opacity-50" disabled={!selected} onClick={()=>void save()}>{saving?"Saving…":"Save team target"}</button>
          <button type="button" className="rounded-lg border border-white/15 px-4 py-2 text-sm" onClick={()=>{draftKey.current="";void load();}}>Reload saved target</button></div>
      </fieldset>}
      <details><summary className="cursor-pointer font-semibold">Team target history</summary><div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{["Team","Effective from","Target","Status","Notes","Recorded"].map(x=><th className="p-2" key={x}>{x}</th>)}</tr></thead><tbody>{shown.history.map(h=><tr key={h.id} className="border-t border-white/10"><td className="p-2">{shown.teams.find(t=>t.id===h.teamId)?.name ?? h.teamId}</td><td className="p-2">{h.effectiveFrom}</td><td className="p-2">{h.target}</td><td className="p-2">{h.enabled?"Enabled":"Disabled"}</td><td className="p-2">{h.note ?? "—"}</td><td className="p-2">{new Date(h.createdAt).toLocaleString()}</td></tr>)}</tbody></table></div></details>
    </>}
  </section>;
}
