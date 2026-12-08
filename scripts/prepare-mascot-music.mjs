import fs from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';
// Offline asset preparation only. The supplied original is read, never modified.
const source=process.argv[2];if(!source)throw new Error('Pass the supplied MP3 path');
const bytes=await fs.readFile(source);
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
 const page=await browser.newPage();
 const result=await page.evaluate(async base64=>{
  const data=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
  const ctx=new OfflineAudioContext(2,1,48000);const b=await ctx.decodeAudioData(data.buffer);
  const channels=[b.getChannelData(0),b.getChannelData(Math.min(1,b.numberOfChannels-1))];
  const windows=[];
  for(let offset=4;offset<=Math.floor(b.duration)-5;offset++){
   let energy=0,peak=0;const pulses=[];
   for(let j=0;j<20;j++){let e=0;for(let i=Math.floor((offset+j*.25)*b.sampleRate);i<Math.floor((offset+(j+1)*.25)*b.sampleRate);i++){const x=(channels[0][i]+channels[1][i])/2;e+=x*x;peak=Math.max(peak,Math.abs(x));}pulses.push(Math.sqrt(e/(b.sampleRate*.25)));energy+=e;}
   const rms=Math.sqrt(energy/(b.sampleRate*5));const min=Math.min(...pulses);windows.push({offset,rms,peak,min,variation:Math.max(...pulses)-min});
  }
  // Default 12 s: a sustained rhythmic section, with measured energy and no silent quarter-second.
  const selected=windows.find(w=>w.offset===12);if(!selected||selected.min<.005)throw new Error('Review the default section: insufficient rhythmic energy');
  const gain=Math.min(.18/selected.rms,.85/selected.peak,1);const rate=24000,n=rate*5;
  const samples=new Int16Array(n*2);
  for(let i=0;i<n;i++){const pos=(12+i/rate)*b.sampleRate;const at=Math.floor(pos),f=pos-at;const fade=Math.min(1,i/(rate*.08),(n-1-i)/(rate*.35));for(let ch=0;ch<2;ch++){const x=channels[ch][at]*(1-f)+channels[ch][at+1]*f;samples[i*2+ch]=Math.round(Math.max(-1,Math.min(1,x*gain*fade))*32767);}}
  let bin='';const u=new Uint8Array(samples.buffer);for(let i=0;i<u.length;i+=8192)bin+=String.fromCharCode(...u.subarray(i,i+8192));
  return {duration:b.duration,rate:b.sampleRate,channels:b.numberOfChannels,selected,gain,pcm:btoa(bin)};
 },bytes.toString('base64'));
 const pcm=Buffer.from(result.pcm,'base64');const h=Buffer.alloc(44);h.write('RIFF');h.writeUInt32LE(36+pcm.length,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(2,22);h.writeUInt32LE(24000,24);h.writeUInt32LE(96000,28);h.writeUInt16LE(4,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(pcm.length,40);
 await fs.mkdir('public/audio/mascot',{recursive:true});await fs.writeFile('public/audio/mascot/dance-5s.wav',Buffer.concat([h,pcm]));
 await fs.writeFile('public/audio/mascot/source.mp3',bytes);
 delete result.pcm;const report={...result,sourceSha256:createHash('sha256').update(bytes).digest('hex'),clipSeconds:5,clipBytes:44+pcm.length,fadeIn:.08,fadeOut:.35,license:'User-supplied; license certificate not supplied. Verify rights before public use.'};
 await fs.writeFile('public/audio/mascot/manifest.json',JSON.stringify(report,null,2));console.log(report);
}finally{await browser.close();}
