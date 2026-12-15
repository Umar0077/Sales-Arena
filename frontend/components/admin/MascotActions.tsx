'use client';
import { useEffect,useRef,useState } from 'react';
import { adminApi } from './admin-api';
import { DEFAULT_DANCE,DANCES,chooseDance,type DanceConfig,type DanceStyle,type Routine } from '@/shared/cub/dance';
import { DanceMotion } from '@/frontend/components/cub/DanceMotion';
import { CubCharacter } from '@/frontend/components/cub/CubCharacter';
import '@/frontend/components/cub/arena-cub.css';
import { playDanceMusic,stopDanceMusic } from '@/frontend/cub/dance-audio';
import { audioEngine } from '@/frontend/audio/engine';
import { useReducedMotion } from '@/frontend/performance/reduced-motion';
const field='rounded-lg border border-white/20 bg-slate-950 px-3 py-2';
const button='rounded-lg border border-white/20 px-3 py-2 text-sm font-semibold hover:bg-white/10 disabled:opacity-40';
export function MascotActions(){
 const [cfg,setCfg]=useState<DanceConfig>(DEFAULT_DANCE),[live,setLive]=useState(false),[revision,setRevision]=useState(0),[loaded,setLoaded]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[confirm,setConfirm]=useState(false),[saving,setSaving]=useState(false);
 const [routine,setRoutine]=useState<Routine|null>(null),[run,setRun]=useState(0),[elapsed,setElapsed]=useState(0),[status,setStatus]=useState('Ready for local rehearsal'),[santa,setSanta]=useState(false),[previewMusic,setPreviewMusic]=useState(true);
 const previewRef=useRef<HTMLDivElement>(null);
 const timer=useRef<ReturnType<typeof setInterval>|null>(null),generation=useRef(0),last=useRef<Routine|undefined>(undefined);const reduced=useReducedMotion();
 const stop=()=>{generation.current++;if(timer.current)clearInterval(timer.current);timer.current=null;stopDanceMusic();setRoutine(null);setStatus('Stopped');};
 const load=async()=>{const r=await adminApi<{config:DanceConfig;revision:number}>('/api/admin/mascot-dance');if(!r.ok){setLoaded(false);setLive(false);setError(r.error);return;}setCfg(r.data.config);setLive(r.data.config.liveEnabled);setRevision(r.data.revision);setLoaded(true);};
 useEffect(()=>{const t0=setTimeout(()=>{void load();},0);return()=>{clearTimeout(t0);generation.current++;if(timer.current)clearInterval(timer.current);stopDanceMusic();};},[]);
 const save=async(action:string,enabled?:boolean)=>{
  setSaving(true);setError('');const {liveEnabled:_,...preview}=cfg;
  const r=await adminApi<{config:DanceConfig;revision:number}>('/api/admin/mascot-dance',{method:'PUT',body:{action,revision,...action==='save'?{config:preview}:action==='activation'?{enabled,confirm:enabled===true}:{}}});
  setSaving(false);setConfirm(false);if(!r.ok){setError(r.error);return;}setCfg(r.data.config);setLive(r.data.config.liveEnabled);setRevision(r.data.revision);setMessage(action==='activation'?(r.data.config.liveEnabled?'Live Arena Enabled':'Preview Only — Not Active on Live Arena'):'Settings saved');
 };
 const preview=(style:DanceStyle)=>{stop();audioEngine.unlock();const next=chooseDance({...cfg,style,rotation:style==='random'},String(Date.now()),last.current);last.current=next;setElapsed(0);setRoutine(next);setRun(x=>x+1);setStatus('Starting local rehearsal');previewRef.current?.scrollIntoView({behavior:reduced?'instant':'smooth',block:'center'});};
 const started=()=>{if(timer.current)return;const token=++generation.current;const at=performance.now();if(previewMusic)void playDanceMusic(cfg,true).then(s=>{if(generation.current===token)setStatus(s);});else setStatus('Silent rehearsal');
  timer.current=setInterval(()=>{const t=(performance.now()-at)/1000;setElapsed(Math.min(15,t));if(t>=cfg.musicSeconds){stopDanceMusic();setStatus('Dancing silently');}if(t>=15){if(timer.current)clearInterval(timer.current);timer.current=null;setRoutine(null);setStatus('Rehearsal complete');}},50);
 };
 const broadcast=async(style:DanceStyle,action='play')=>{setError('');const r=await adminApi('/api/admin/mascot-dance',{method:'POST',body:{action,style,music:cfg.manualMusic}});if(!r.ok)setError(r.error);else setMessage(action==='stop'?'Global mascot dance stop sent':'Dance sent to eligible Live Arena displays');};
 const toggle=(key:keyof DanceConfig,label:string)=><label className="flex items-center gap-2"><input type="checkbox" checked={cfg[key]===true} onChange={e=>setCfg(c=>({...c,[key]:e.target.checked}))}/>{label}</label>;
 return <div className="space-y-6" data-testid="mascot-actions">
  <div><h1 className="font-heading text-3xl font-bold">Mascot Actions</h1><p className="mt-2 text-text-secondary">Rehearse locally. Live broadcasts require separate, confirmed activation.</p></div>
  <section className="rounded-2xl border border-amber-300/30 bg-amber-300/5 p-5 space-y-3"><h2 className="text-xl font-bold">{live?'Live Arena Enabled':'Preview Only — Not Active on Live Arena'}</h2>
   <button className={button} disabled={!loaded||saving} onClick={()=>live?void save('activation',false):setConfirm(true)}>{live?'Disable Mascot Dance on Live Arena':'Enable Mascot Dance on Live Arena'}</button>
   <button className={button+' ml-3'} disabled={!loaded} onClick={()=>void broadcast('random','stop')}>Global Stop Dance</button>
   <p className="text-sm text-text-secondary">Existing mascot visibility and screen settings still apply. Sales, bonuses and spins always take priority.</p>
  </section>
  {confirm&&<div role="dialog" aria-modal="true" aria-label="Confirm live mascot activation" className="rounded-xl border border-rose-300 bg-slate-900 p-6"><h2 className="text-xl font-bold">Enable dances on live TVs?</h2><p className="my-3">Automatic and manual dancing may run on eligible Arena displays. Confirm only after reviewing your preview.</p><button className={button} onClick={()=>void save('activation',true)}>Confirm live activation</button><button className={button+' ml-3'} onClick={()=>setConfirm(false)}>Cancel</button></div>}
  {error&&<p role="alert" className="text-rose-300">{error}</p>}{message&&<p role="status" className="text-emerald-300">{message}</p>}
  <div className="grid gap-6 xl:grid-cols-2">
   <section className="rounded-2xl border border-white/10 bg-slate-900/60 p-5 space-y-4"><h2 className="text-xl font-bold">Local rehearsal</h2>
    <div ref={previewRef} className={`relative flex h-[400px] items-center justify-center overflow-hidden rounded-xl border border-white/10 ${santa?'bg-gradient-to-br from-red-950 to-emerald-950':'bg-gradient-to-br from-[#192C44] to-[#0A1524]'}`} data-testid="dance-preview">
     <div style={{width:320,height:355}}><DanceMotion key={run} routine={routine} reduced={cfg.respectReducedMotion&&reduced} onStarted={started}><div className="cub" data-pose="idle" data-motion={cfg.respectReducedMotion&&reduced?'reduced':'full'} style={{width:'100%',height:'100%'}}><CubCharacter santa={santa}/></div></DanceMotion></div>
     <span className="absolute left-4 top-4 text-xs uppercase tracking-widest">Admin preview · never broadcast</span>
    </div>
    <div className="flex flex-wrap gap-4"><label className="flex gap-2"><input type="checkbox" checked={santa} onChange={e=>setSanta(e.target.checked)}/>Christmas appearance</label><label className="flex gap-2"><input type="checkbox" checked={previewMusic} onChange={e=>{setPreviewMusic(e.target.checked);if(!e.target.checked)stopDanceMusic();}}/>Preview music</label></div>
    <progress aria-label="Rehearsal progress" className="w-full" max={15} value={elapsed}/><p data-testid="dance-preview-status">{routine?DANCES.find(d=>d.id===routine)?.name:'Idle'} · {elapsed.toFixed(1)} / 15 seconds · {status}</p>
    <button className={button} onClick={()=>preview(cfg.style)}>15-second rehearsal</button><button className={button+' ml-3'} onClick={stop}>Stop preview</button>
   </section>
   <section className="rounded-2xl border border-white/10 p-5 space-y-4"><h2 className="text-xl font-bold">Dance & music settings</h2>
    {toggle('automatic','Enable Automatic Dance on Sale')}{toggle('music','Enable Dance Music')}{toggle('rotation','Random Dance Rotation')}{toggle('manual','Allow Manual Live Dance')}{toggle('manualMusic','Include music in manual broadcasts')}{toggle('respectReducedMotion','Respect Reduced Motion')}
    <label className="grid gap-2">Mascot music volume: {Math.round(cfg.volume*100)}%<input aria-label="Mascot music volume" type="range" min={0} max={100} value={cfg.volume*100} onChange={e=>{stopDanceMusic();setCfg(c=>({...c,volume:+e.target.value/100}));}}/></label>
    <label className="grid gap-2">Default dance<select className={field} value={cfg.style} onChange={e=>setCfg(c=>({...c,style:e.target.value as DanceStyle}))}>{DANCES.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
    <p>Dance duration: <strong>15 seconds</strong> (fixed for this release)</p>
    {([['musicSeconds','Music duration (0–5 seconds)',0,5,.1],['offset','Source segment start offset (seconds)',0,74,.1],['fadeIn','Fade-in (seconds)',.02,.5,.01],['fadeOut','Fade-out (seconds)',.05,1,.01]] as const).map(([key,label,min,max,step])=><label key={key} className="grid gap-1">{label}<input className={field} type="number" min={min} max={max} step={step} value={cfg[key]} onChange={e=>setCfg(c=>({...c,[key]:+e.target.value}))}/></label>)}
    <p className="text-xs text-text-secondary">Selected music: DesiFreeMusic — Quirk & Bounce. Default source segment 12–17s; maximum playback 5s. License certificate not supplied; verify rights before public use.</p>
    <div className="flex flex-wrap gap-2"><button className={button} onClick={()=>{stop();void playDanceMusic(cfg,true).then(setStatus);}}>Preview music segment</button><button className={button} onClick={()=>{stopDanceMusic();setStatus('Music stopped');}}>Stop music</button></div>
    <div className="flex gap-2"><button disabled={!loaded||saving} className={button+' bg-primary/30'} onClick={()=>void save('save')}>Save settings</button><button disabled={!loaded||saving} className={button} onClick={()=>{stop();void save('reset');}}>Reset to safe defaults</button><button className={button} onClick={()=>void load()}>Reload</button></div>
   </section>
  </div>
  <section><h2 className="mb-4 text-xl font-bold">Dance library</h2><div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">{DANCES.map(d=><article className="rounded-xl border border-white/10 bg-surface/60 p-4 space-y-3" key={d.id}><h3 className="font-bold">{d.name}</h3><p className="min-h-12 text-sm text-text-secondary">{d.description}</p>
   {d.id!=='random'&&<label className="flex gap-2 text-sm"><input type="checkbox" checked={cfg.enabled.includes(d.id)} onChange={e=>{const id=d.id as Routine;setCfg(c=>({...c,enabled:e.target.checked?[...c.enabled,id]:c.enabled.filter(s=>s!==id)}));}}/>Include in random rotation</label>}
   <div className="flex flex-wrap gap-2"><button className={button} onClick={()=>preview(d.id)}>Preview {d.name}</button><button className={button} onClick={stop}>Stop</button><button className={button} onClick={()=>setCfg(c=>({...c,style:d.id,rotation:d.id==='random'}))}>Set as default</button><button disabled={!loaded||!live||!cfg.manual} className={button} onClick={()=>void broadcast(d.id)}>Broadcast to Arena</button></div>
  </article>)}</div></section>
 </div>;
}
