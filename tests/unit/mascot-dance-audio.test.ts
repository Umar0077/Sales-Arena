// @vitest-environment jsdom
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({running:vi.fn(async()=>true),start:vi.fn(),stop:vi.fn(),ramp:vi.fn(),set:vi.fn(),decode:vi.fn(async()=>({duration:79.08})),unlock:vi.fn()}));
vi.mock('@/frontend/audio/engine',()=>({audioEngine:{whenRunning:mocks.running,unlock:mocks.unlock}}));
vi.mock('howler',()=>({Howler:{masterGain:{},ctx:{state:'running',currentTime:10,decodeAudioData:mocks.decode,createBufferSource:()=>({connect:vi.fn(),disconnect:vi.fn(),start:mocks.start,stop:mocks.stop}),createGain:()=>({connect:vi.fn(),disconnect:vi.fn(),gain:{setValueAtTime:mocks.set,linearRampToValueAtTime:mocks.ramp}})}}}));
import {playDanceMusic,stopDanceMusic} from '@/frontend/cub/dance-audio';
import {interruptDanceAudio} from '@/frontend/cub/dance-priority';
import {DEFAULT_DANCE} from '@/shared/cub/dance';
beforeEach(()=>{vi.clearAllMocks();mocks.running.mockResolvedValue(true);vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(8)})));});
afterEach(()=>{stopDanceMusic();vi.unstubAllGlobals();});
it('caps source playback and scheduled stop to the first five seconds, at separate mascot gain',async()=>{expect(await playDanceMusic(DEFAULT_DANCE,true)).toBe('Music playing');expect(mocks.unlock).toHaveBeenCalledOnce();const [at,offset,duration]=mocks.start.mock.calls[0];expect(at).toBe(10);expect(offset).toBe(0);expect(duration).toBeGreaterThan(4.5);expect(duration).toBeLessThanOrEqual(5);expect(mocks.stop).toHaveBeenCalledWith(10+duration);expect(mocks.ramp).toHaveBeenCalledWith(.2,expect.any(Number));});
it('music off, zero volume and blocked autoplay remain silent without replay',async()=>{await playDanceMusic({...DEFAULT_DANCE,music:false});await playDanceMusic({...DEFAULT_DANCE,volume:0});mocks.running.mockResolvedValue(false);expect(await playDanceMusic(DEFAULT_DANCE)).toContain('locked');expect(mocks.start).not.toHaveBeenCalled();});
it('priority audio immediately stops only the active mascot source',async()=>{await playDanceMusic(DEFAULT_DANCE);mocks.stop.mockClear();interruptDanceAudio();expect(mocks.stop).toHaveBeenCalledWith();});
it('custom offset uses the supplied source with fades, never full-track playback',async()=>{await playDanceMusic({...DEFAULT_DANCE,offset:20,musicSeconds:3,volume:.1});const args=mocks.start.mock.calls[0];expect(args[1]).toBe(20);expect(args[2]).toBeLessThanOrEqual(3);expect(mocks.ramp).toHaveBeenLastCalledWith(0,expect.any(Number));});
