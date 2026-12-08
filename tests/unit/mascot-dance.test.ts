import { describe,it,expect } from 'vitest';
import { DEFAULT_DANCE,readDance,validateDance,chooseDance,DANCES } from '@/shared/cub/dance';
import { POSES } from '@/frontend/components/cub/DanceMotion';
import { readFileSync } from 'node:fs';
describe('mascot dance safety and choreography',()=>{
 it('defaults off for absent, corrupt and invalid configurations',()=>{for(const x of [undefined,null,{},'bad',{liveEnabled:'true'},{liveEnabled:true,volume:2}])expect(readDance(x).liveEnabled).toBe(false);});
 it('fixes dance duration and bounds music, offsets and fade envelopes',()=>{for(const x of [{danceSeconds:16},{musicSeconds:6},{musicSeconds:-1},{offset:75},{volume:2},{enabled:[]},{enabled:['random']}])expect(()=>validateDance({...DEFAULT_DANCE,...x})).toThrow();expect(validateDance(DEFAULT_DANCE)).toEqual(DEFAULT_DANCE);});
 it('seven distinct articulated routines include independent arm and foot movement',()=>{expect(DANCES).toHaveLength(8);expect(Object.keys(POSES)).toHaveLength(7);expect(new Set(Object.values(POSES).map(x=>JSON.stringify(x))).size).toBe(7);for(const p of Object.values(POSES)){expect(new Set(p.map(x=>x[0])).size).toBeGreaterThan(1);expect(new Set(p.map(x=>x[2])).size).toBeGreaterThan(1);}});
 it('random rotation avoids repeats; explicit selection is stable',()=>{let last=chooseDance(DEFAULT_DANCE,'sale1');for(let i=0;i<1000;i++){const next=chooseDance(DEFAULT_DANCE,String(i),last);expect(next).not.toBe(last);last=next;}expect(chooseDance({...DEFAULT_DANCE,style:'robot',rotation:false},'a')).toBe('robot');});
 it('the optimized clip is exactly five seconds with quiet endpoints and no clipping',()=>{const b=readFileSync('public/audio/mascot/dance-5s.wav');expect(b.readUInt32LE(40)/b.readUInt32LE(28)).toBe(5);expect(b.readInt16LE(44)).toBe(0);expect(b.readInt16LE(b.length-2)).toBe(0);let peak=0;for(let i=44;i<b.length;i+=2)peak=Math.max(peak,Math.abs(b.readInt16LE(i)));expect(peak).toBeLessThan(32767);});
});
