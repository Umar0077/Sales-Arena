// Mascot-only interruption hook. Existing sounds never wait on or get stopped by dance music.
let stop:()=>void=()=>{};
export function registerDanceAudioStop(fn:()=>void){stop=fn;}
export function interruptDanceAudio(){stop();}
