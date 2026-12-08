// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {useMascotDance} from '@/frontend/cub/use-dance';
import {DEFAULT_DANCE} from '@/shared/cub/dance';
import {arenaBus} from '@/frontend/events/bus';
import {useCelebrationStore} from '@/frontend/stores/celebration-store';
import {useBonusFlowStore} from '@/frontend/stores/bonus-flow-store';
import {useSpinFlowStore} from '@/frontend/stores/spin-flow-store';
import {playDanceMusic,stopDanceMusic} from '@/frontend/cub/dance-audio';
vi.mock('@/frontend/cub/dance-audio',()=>({playDanceMusic:vi.fn(async()=> 'Music playing'),stopDanceMusic:vi.fn()}));
let host:HTMLDivElement,root:Root;let config={...DEFAULT_DANCE};
function Harness(){const d=useMascotDance(true);return <button onClick={d.started}>{d.routine??'idle'}</button>;}
const flush=()=>act(async()=>{await Promise.resolve();await Promise.resolve();});
beforeEach(async()=>{vi.useFakeTimers();vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);localStorage.clear();config={...DEFAULT_DANCE};vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({ok:true,config,revision:1})})));useCelebrationStore.getState().clear();useBonusFlowStore.getState().clear();useSpinFlowStore.setState({stage:'idle'});host=document.createElement('div');document.body.append(host);root=createRoot(host);await act(async()=>root.render(<Harness/>));});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.clearAllMocks();vi.unstubAllGlobals();vi.useRealTimers();});
async function enable(){config={...DEFAULT_DANCE,liveEnabled:true};await act(async()=>arenaBus.emit('dance:refresh',{}, {broadcast:false}));await flush();}
async function sale(id:string,source='sse'){
 await act(async()=>{arenaBus.emit('cub:sale',{caseId:id,closerName:'Fixture',validatedAt:new Date().toISOString(),source},{broadcast:false});useCelebrationStore.setState({current:{id:'celeb_sale_'+id,tier:'sale',headline:'Sale',subline:'',agentId:null,agentName:'Fixture',teamName:null,teamColor:null,value:1,createdAt:new Date().toISOString(),preview:false}});});
}
async function finish(){await act(async()=>useCelebrationStore.getState().finishCurrent());await flush();}
it('an older configuration response cannot cancel a newer authorized command',async()=>{
 await enable();let resolve!:(v:unknown)=>void;
 vi.mocked(fetch).mockImplementationOnce(()=>new Promise(r=>{resolve=r as (v:unknown)=>void;}));
 await act(async()=>arenaBus.emit('cub:resync',{}, {broadcast:false}));
 await act(async()=>arenaBus.emit('dance:command',{id:'newer',action:'play',style:'robot',music:false,issuedAt:Date.now(),expiresAt:Date.now()+15000,revision:1},{broadcast:false}));await flush();expect(host.textContent).toBe('robot');
 await act(async()=>resolve({ok:true,json:async()=>({ok:true,config:DEFAULT_DANCE,revision:0})}));await flush();expect(host.textContent).toBe('robot');
});
it('default off and backfills never dance or play music',async()=>{await sale('off');await finish();expect(host.textContent).toBe('idle');expect(playDanceMusic).not.toHaveBeenCalled();await enable();await sale('history','backfill');await finish();expect(host.textContent).toBe('idle');});
it('waits for popup and bonus completion; starts its own fifteen-second clock; duplicates do not replay',async()=>{await enable();await sale('one');expect(host.textContent).toBe('idle');await act(async()=>useBonusFlowStore.setState({exiting:true}));await finish();expect(host.textContent).toBe('idle');await act(async()=>useBonusFlowStore.getState().exited());await flush();expect(host.textContent).not.toBe('idle');await act(async()=>host.querySelector('button')!.click());await act(async()=>vi.advanceTimersByTime(14999));expect(host.textContent).not.toBe('idle');await act(async()=>vi.advanceTimersByTime(1));expect(host.textContent).toBe('idle');await sale('one');await finish();expect(host.textContent).toBe('idle');});
it('new sales interrupt only mascot playback; disable cancels pending and active work',async()=>{await enable();await sale('a');await finish();await act(async()=>host.querySelector('button')!.click());await sale('b');expect(host.textContent).toBe('idle');expect(stopDanceMusic).toHaveBeenCalled();expect(useCelebrationStore.getState().current?.id).toBe('celeb_sale_b');await finish();expect(host.textContent).not.toBe('idle');config={...DEFAULT_DANCE};await act(async()=>arenaBus.emit('dance:refresh',{}, {broadcast:false}));await flush();expect(host.textContent).toBe('idle');});
it('manual commands wait for no spin, reject expired commands and stop without touching the spin',async()=>{await enable();await act(async()=>useSpinFlowStore.setState({stage:'spin'}));await act(async()=>arenaBus.emit('dance:command',{id:'blocked',action:'play',style:'robot',music:true,issuedAt:Date.now(),expiresAt:Date.now()+15000,revision:1},{broadcast:false}));await flush();expect(host.textContent).toBe('idle');expect(useSpinFlowStore.getState().stage).toBe('spin');await act(async()=>arenaBus.emit('dance:command',{id:'expired',action:'play',style:'robot',music:true,issuedAt:0,expiresAt:0,revision:1},{broadcast:false}));expect(host.textContent).toBe('idle');});
