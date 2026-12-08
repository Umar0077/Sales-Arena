import type { Pool } from 'pg';
import { randomUUID } from 'crypto';
import { DEFAULT_DANCE, readDance, validateDance, isDance, type DanceCommand } from '@/shared/cub/dance';
import { writeAudit } from '@/backend/auth/guard';
import { arenaBroadcaster } from '@/backend/events/broadcaster';
const KEY='arena.mascot.dance';
export async function readDanceState(pool:Pool){
  const r=await pool.query('SELECT value FROM admin_settings WHERE key=$1',[KEY]);
  const v=r.rows[0]?.value;return {config:readDance(v?.config),revision:Number(v?.revision)||0};
}
type Actor={adminId:string;ip:string|null;userAgent:string|null};
export async function changeDance(pool:Pool,body:Record<string,unknown>,actor:Actor){
  const c=await pool.connect();
  try{
    await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[KEY]);
    const old=await readDanceState(c as unknown as Pool);
    if(body.revision!==old.revision)throw new Error('Settings changed. Reload before saving.');
    let config=old.config;
    if(body.action==='activation'){
      if(typeof body.enabled!=='boolean'||(body.enabled&&body.confirm!==true))throw new Error('Explicit confirmation required');
      config={...config,liveEnabled:body.enabled};
    }else if(body.action==='save'){
      if(!body.config||typeof body.config!=='object'||'liveEnabled' in body.config)throw new Error('Live activation uses its separate confirmed control');
      config=validateDance({...body.config,liveEnabled:old.config.liveEnabled});
    }else if(body.action==='reset')config={...DEFAULT_DANCE};
    else throw new Error('Unknown action');
    const state={config,revision:old.revision+1};
    await c.query('INSERT INTO admin_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()',[KEY,JSON.stringify(state)]);
    await writeAudit(c,{...actor,action:'mascot_dance.'+String(body.action),targetType:'settings',targetId:KEY,details:{previous:old,next:state}});
    await c.query('COMMIT');arenaBroadcaster.broadcast('mascot.dance.config',state);return state;
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function broadcastDance(pool:Pool,b:Record<string,unknown>,actor:Actor){
  const c=await pool.connect();
  try{
    await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[KEY]);
    const s=await readDanceState(c as unknown as Pool);
    if(b.action!=='stop'&&(!s.config.liveEnabled||!s.config.manual))throw new Error('Live dance is disabled');
    if(b.action!=='play'&&b.action!=='stop')throw new Error('Unknown command');
    if(!isDance(b.style))throw new Error('Unknown dance');
    const command:DanceCommand={id:randomUUID(),action:b.action,style:b.style,music:b.music===true&&s.config.music&&s.config.manualMusic,issuedAt:Date.now(),expiresAt:Date.now()+15000,revision:s.revision};
    await writeAudit(c,{...actor,action:'mascot_dance.command',targetType:'mascot_dance',targetId:command.id,details:{...command}});
    await c.query('COMMIT');arenaBroadcaster.broadcast('mascot.dance.command',command);return command;
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
