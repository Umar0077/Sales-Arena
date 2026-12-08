export const DANCES = [
  { id: 'horse', name: 'Horse-Riding Party', description: 'Crossed paws, alternating bounces and playful footwork.' },
  { id: 'shuffle', name: 'Side Shuffle', description: 'Side steps with coordinated arms and head sway.' },
  { id: 'glide', name: 'Moonwalk-Inspired Glide', description: 'Sliding footwork, heel lifts and a relaxed head nod.' },
  { id: 'robot', name: 'Robot Dance', description: 'Angular paws, mechanical turns and deliberate pauses.' },
  { id: 'disco', name: 'Disco Party', description: 'Alternating overhead points with hip rhythm.' },
  { id: 'victory', name: 'Victory Dance', description: 'Arms up, celebratory two-step and a final cheer.' },
  { id: 'freestyle', name: 'Funny Freestyle', description: 'Quirky poses, alternating kicks and expressive head turns.' },
  { id: 'random', name: 'Random Mix', description: 'Rotates through enabled routines without an immediate repeat.' },
] as const;
export type DanceStyle = typeof DANCES[number]['id'];
export type Routine = Exclude<DanceStyle,'random'>;
export interface DanceConfig {
  liveEnabled: boolean; automatic: boolean; music: boolean; volume: number;
  danceSeconds: 15; musicSeconds: number; style: DanceStyle; rotation: boolean;
  manual: boolean; manualMusic: boolean; respectReducedMotion: boolean;
  offset: number; fadeIn: number; fadeOut: number; enabled: Routine[];
}
export const DEFAULT_DANCE: DanceConfig = { liveEnabled:false,automatic:true,music:true,volume:.2,danceSeconds:15,musicSeconds:5,style:'random',rotation:true,manual:true,manualMusic:true,respectReducedMotion:true,offset:12,fadeIn:.08,fadeOut:.35,enabled:['horse','shuffle','glide','robot','disco','victory','freestyle'] };
export function isDance(v:unknown):v is DanceStyle{return DANCES.some(d=>d.id===v);}
export function validateDance(v:unknown):DanceConfig {
  if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('Invalid dance settings');
  const x=v as Record<string,unknown>;
  for(const k of Object.keys(x))if(!(k in DEFAULT_DANCE))throw new Error('Unknown setting: '+k);
  const c={...DEFAULT_DANCE,...x};
  for(const k of ['liveEnabled','automatic','music','rotation','manual','manualMusic','respectReducedMotion'] as const)if(typeof c[k]!=='boolean')throw new Error('Invalid switch: '+k);
  for(const [k,min,max] of [['volume',0,1],['musicSeconds',0,5],['offset',0,74],['fadeIn',.02,.5],['fadeOut',.05,1]] as const)if(typeof c[k]!=='number'||!Number.isFinite(c[k])||c[k]<min||c[k]>max)throw new Error('Invalid '+k);
  if(c.danceSeconds!==15||!isDance(c.style))throw new Error('Dance must last 15 seconds and use a library routine');
  if(!Array.isArray(c.enabled)||!c.enabled.length||c.enabled.some((s:unknown)=>!isDance(s)||s==='random')||new Set(c.enabled).size!==c.enabled.length)throw new Error('Choose at least one unique routine');
  return c as DanceConfig;
}
export function readDance(v:unknown):DanceConfig {try{return validateDance(v);}catch{return {...DEFAULT_DANCE,enabled:[...DEFAULT_DANCE.enabled]};}}
export function chooseDance(c:DanceConfig,key:string,last?:Routine):Routine {
  if(c.style!=='random'&&!c.rotation)return c.style;
  const choices=c.enabled.filter(s=>s!==last);const pool=choices.length?choices:c.enabled;
  let h=0;for(const ch of key)h=(Math.imul(h,31)+ch.charCodeAt(0))>>>0;
  return pool[h%pool.length];
}
export interface DanceCommand {id:string;action:'play'|'stop';style:DanceStyle;music:boolean;issuedAt:number;expiresAt:number;revision:number}
