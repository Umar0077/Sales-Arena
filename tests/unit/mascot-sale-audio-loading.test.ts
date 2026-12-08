// @vitest-environment jsdom
import {it,expect,vi} from 'vitest';
vi.mock('howler',()=>({Howl:class {},Howler:{ctx:{state:'running'},volume:vi.fn(),mute:vi.fn()}}));
import {audioEngine} from '@/frontend/audio/engine';
it('a sale whose Howler metadata is still loading keeps one playback and resolves through the existing completion fallback',async()=>{
 vi.useFakeTimers();
 const howl={play:vi.fn(()=>1),volume:vi.fn(),duration:vi.fn(()=>{throw new TypeError('sprite not ready');}),once:vi.fn(),off:vi.fn()};
 const engine=audioEngine as unknown as {ready:boolean;howls:object;prefs:object;lastPlayed:object};
 engine.ready=true;engine.howls={sale:howl};engine.prefs={enabled:true,volume:.7,categories:{sale:true}};engine.lastPlayed={};
 vi.advanceTimersByTime(500); // outside the existing same-category debounce window
 try{const result=audioEngine.playWithCompletion('sale');expect(howl.play).toHaveBeenCalledOnce();expect(howl.duration).toHaveBeenCalledOnce();await vi.advanceTimersByTimeAsync(1800);expect(await result).toBe('played');expect(howl.once).toHaveBeenCalledWith('end',expect.any(Function),1);}finally{engine.ready=false;vi.useRealTimers();}
});
