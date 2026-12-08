'use client';
import { Howler } from 'howler';
import { audioEngine } from '@/frontend/audio/engine';
import type { DanceConfig } from '@/shared/cub/dance';
import { registerDanceAudioStop } from './dance-priority';
let active:AudioBufferSourceNode|null=null;let generation=0;
const buffers=new Map<string,Promise<AudioBuffer>>();
export function stopDanceMusic(){generation++;try{active?.stop();}catch{}active=null;}
registerDanceAudioStop(stopDanceMusic);
export async function playDanceMusic(c:DanceConfig,preview=false):Promise<string>{
 stopDanceMusic();const token=generation;const started=performance.now();
 if(!c.music||!c.volume||!c.musicSeconds)return 'Silent';
 if(preview)audioEngine.unlock();
 if(!await audioEngine.whenRunning(200)||token!==generation)return 'Audio locked — activate sound';
 const ctx=Howler.ctx as AudioContext;
 const standard=c.offset===12&&c.fadeIn===.08&&c.fadeOut===.35&&c.musicSeconds===5;
 const url=standard?'/audio/mascot/dance-5s.wav':'/audio/mascot/source.mp3';
 const requested=performance.now();
 try{
  if(!buffers.has(url))buffers.set(url,fetch(url).then(r=>{if(!r.ok)throw new Error();return r.arrayBuffer();}).then(b=>ctx.decodeAudioData(b)));
  const b=await buffers.get(url)!;
  // A delayed/blocked audio request is discarded, never played after its visual window.
  if(token!==generation||ctx.state!=='running'||performance.now()-requested>500)return 'Audio skipped (not ready)';
  const src=ctx.createBufferSource(),gain=ctx.createGain();src.buffer=b;src.connect(gain);gain.connect(Howler.masterGain);
  const at=ctx.currentTime,duration=Math.min(5,c.musicSeconds)-(performance.now()-started)/1000;const offset=standard?0:c.offset;
  if(duration<=0){src.disconnect();gain.disconnect();return 'Audio expired';}
  gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(c.volume,at+Math.min(c.fadeIn,duration/2));gain.gain.setValueAtTime(c.volume,at+Math.max(duration/2,duration-c.fadeOut));gain.gain.linearRampToValueAtTime(0,at+duration);
  active=src;src.onended=()=>{src.disconnect();gain.disconnect();if(active===src)active=null;};
  src.start(at,offset,duration);src.stop(at+duration);return 'Music playing';
 }catch{buffers.delete(url);return 'Audio unavailable';}
}
