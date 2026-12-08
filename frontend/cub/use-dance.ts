'use client';
import { useCallback,useEffect,useRef,useState } from 'react';
import { arenaBus } from '@/frontend/events/bus';
import { useCelebrationStore } from '@/frontend/stores/celebration-store';
import { useTeamCelebrationStore,teamCelebrationBusy } from '@/frontend/stores/team-celebration-store';
import { useBonusFlowStore } from '@/frontend/stores/bonus-flow-store';
import { useSpinFlowStore } from '@/frontend/stores/spin-flow-store';
import { useSettingsStore } from '@/frontend/stores/settings-store';
import { useLiveStore } from '@/frontend/stores/live-store';
import { DEFAULT_DANCE,readDance,chooseDance,isDance,type Routine,type DanceConfig } from '@/shared/cub/dance';
import { isFreshSale,RecentIds } from './machine';
import { playDanceMusic,stopDanceMusic } from './dance-audio';
function busy(){const s=useCelebrationStore.getState(),b=useBonusFlowStore.getState();return !!s.current||s.queue.length>0||s.paused||!!b.active||b.queue.length>0||b.exiting||teamCelebrationBusy(useTeamCelebrationStore.getState())||useSpinFlowStore.getState().stage!=='idle';}
export function useMascotDance(visible:boolean){
 const [routine,setRoutine]=useState<Routine|null>(null);const [cfg,setCfg]=useState(DEFAULT_DANCE);
 const cfgRef=useRef(cfg),visibleRef=useRef(visible),last=useRef<Routine|undefined>(undefined),timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const current=useRef<{id:string;music:boolean;started?:boolean}|null>(null),pending=useRef<string|null>(null),generation=useRef(0);
 const revision=useRef(0);const alive=useRef(true);const loadSequence=useRef(0),appliedLoad=useRef(0);
 cfgRef.current=cfg;visibleRef.current=visible;
 const stop=useCallback(()=>{generation.current++;current.current=null;pending.current=null;if(timer.current)clearTimeout(timer.current);timer.current=null;stopDanceMusic();setRoutine(null);},[]);
 const refresh=useCallback(async()=>{
  const sequence=++loadSequence.current;
  try{const r=await fetch('/api/arena/mascot-dance',{cache:'no-store'}),j=await r.json();if(!alive.current)return null;if(sequence<appliedLoad.current)return cfgRef.current;if(!r.ok||!j.ok)throw new Error();appliedLoad.current=sequence;const c=readDance(j.config);revision.current=j.revision;cfgRef.current=c;setCfg(c);if(!c.liveEnabled)stop();return c;}
  catch{if(sequence<appliedLoad.current)return cfgRef.current;if(alive.current){appliedLoad.current=sequence;cfgRef.current=DEFAULT_DANCE;setCfg(DEFAULT_DANCE);stop();}return null;}
 },[stop]);
 const start=useCallback(async(id:string,manualStyle?:unknown,music=true)=>{
  const token=++generation.current;const c=await refresh();
  if(token!==generation.current||!c?.liveEnabled||!visibleRef.current||busy()||document.hidden)return;
  if(manualStyle&&!c.manual)return;
  const style=isDance(manualStyle)?manualStyle:c.style;
  const next=chooseDance({...c,style,rotation:manualStyle?style==='random':c.rotation},id,last.current);last.current=next;
  current.current={id,music};setRoutine(next);
 },[refresh]);
 const started=useCallback(()=>{
  if(!current.current||current.current.started)return;current.current.started=true;const c=cfgRef.current;const s=useSettingsStore.getState();
  if(current.current.music&&c.music&&s.soundEnabled)void playDanceMusic(c);
  if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(stop,15000);
 },[stop]);
 const lastCheck=useLiveStore(s=>s.lastSuccessAt);
 useEffect(()=>{void refresh();},[refresh,lastCheck]); // reuse the existing sync cadence, no new interval
 useEffect(()=>{if(!visible)stop();},[visible,stop]);
 useEffect(()=>{
  alive.current=true;const seen=new RecentIds(300,'arena:mascot-dance-sales'),commands=new RecentIds(100,'arena:mascot-dance-commands');
  const eligible=new Set<string>();let teamId:string|null=null;
  const complete=(id:string)=>{const key=id.replace(/^celeb_sale_/,'');if(!eligible.delete(key)||!cfgRef.current.liveEnabled||!cfgRef.current.automatic)return;pending.current=key;};
  const pump=()=>{if(busy()){if(current.current){current.current=null;generation.current++;setRoutine(null);stopDanceMusic();if(timer.current)clearTimeout(timer.current);}return;}const id=pending.current;if(id){pending.current=null;void start(id);}};
  const off=[
   arenaBus.on('cub:sale',(p,m)=>{if(m.remote||!cfgRef.current.liveEnabled||!cfgRef.current.automatic||!isFreshSale(p,Date.now())||!seen.add(p.caseId))return;eligible.add(p.caseId);if(eligible.size>300)eligible.delete(eligible.values().next().value!);}),
   useCelebrationStore.subscribe((s,p)=>{if(p.current&&!s.current&&p.current.tier==='sale')complete(p.current.id);pump();}),
   useTeamCelebrationStore.subscribe((s,p)=>{if(s.phase==='playing'&&s.current&&!s.current.preview)teamId=s.current.event.id;if(p.phase==='finishing'&&s.phase==='idle'&&teamId){complete(teamId);teamId=null;}pump();}),
   useBonusFlowStore.subscribe(pump),useSpinFlowStore.subscribe(pump),
   arenaBus.on('dance:refresh',()=>{stop();void refresh();}),arenaBus.on('cub:resync',()=>{void refresh();}),
   arenaBus.on('dance:command',(c,m)=>{if(m.remote||!c||!commands.add(c.id))return;if(c.action==='stop'){stop();return;}if(c.expiresAt<Date.now()||c.issuedAt>Date.now()+5000||c.revision<revision.current)return;stop();void start(c.id,c.style,c.music);}),
  ];
  const hidden=()=>{if(document.hidden)stop();};document.addEventListener('visibilitychange',hidden);
  return()=>{alive.current=false;off.forEach(fn=>fn());document.removeEventListener('visibilitychange',hidden);if(timer.current)clearTimeout(timer.current);stopDanceMusic();generation.current++;};
 },[refresh,start,stop]);
 return {routine,started,respectReducedMotion:cfg.respectReducedMotion};
}
