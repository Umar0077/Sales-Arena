import { beforeAll,it,expect } from 'vitest';
import { pool,resetDatabase,createAdmin,req,sessionFrom } from './helpers';
import { POST as login } from '@/app/api/admin/auth/login/route';
import { GET,PUT,POST } from '@/app/api/admin/mascot-dance/route';
import { GET as publicConfig } from '@/app/api/arena/mascot-dance/route';
import { arenaBroadcaster } from '@/backend/events/broadcaster';
import { DEFAULT_DANCE } from '@/shared/cub/dance';
let session:{cookie:string;csrf:string};
beforeAll(async()=>{await resetDatabase();const a=await createAdmin();session=sessionFrom(await login(req('/api/admin/auth/login',{method:'POST',body:{email:a.email,password:a.password}})));});
it('is off without settings, blocks unauthenticated/CSRF and manual broadcasts',async()=>{
 expect((await (await publicConfig()).json()).config.liveEnabled).toBe(false);
 expect((await GET(req('/api/admin/mascot-dance'))).status).toBe(401);
 expect((await PUT(req('/api/admin/mascot-dance',{method:'PUT',cookie:session.cookie,body:{}}))).status).toBe(403);
 expect((await POST(req('/api/admin/mascot-dance',{...session,method:'POST',body:{action:'play',style:'robot'}}))).status).toBe(409);
});
it('preview saves cannot activate; activation requires confirmation, persists and audits; disable blocks broadcasts',async()=>{
 const events:string[]=[];const off=arenaBroadcaster.subscribe(e=>events.push(e.type));
 try{
  const {liveEnabled:_,...c}=DEFAULT_DANCE;
  const put=(b:unknown)=>PUT(req('/api/admin/mascot-dance',{...session,method:'PUT',body:b}));
  expect((await put({action:'save',revision:0,config:{...c,liveEnabled:true}})).status).toBe(409);
  expect((await put({action:'save',revision:0,config:{...c,volume:.3}})).status).toBe(200);
  expect((await (await publicConfig()).json()).config.liveEnabled).toBe(false);
  expect((await put({action:'activation',revision:1,enabled:true})).status).toBe(409);
  expect((await put({action:'activation',revision:1,enabled:true,confirm:true})).status).toBe(200);
  expect((await (await publicConfig()).json()).config.liveEnabled).toBe(true);
  expect((await POST(req('/api/admin/mascot-dance',{...session,method:'POST',body:{action:'play',style:'robot',music:true}}))).status).toBe(200);
  expect(events.filter(e=>e==='mascot.dance.command')).toHaveLength(1);
  expect((await put({action:'activation',revision:2,enabled:false})).status).toBe(200);
  expect((await POST(req('/api/admin/mascot-dance',{...session,method:'POST',body:{action:'play',style:'robot'}}))).status).toBe(409);
  expect((await put({action:'reset',revision:3})).status).toBe(200);
  expect((await (await publicConfig()).json()).config.liveEnabled).toBe(false);
  expect((await pool().query("SELECT COUNT(*)::int n FROM audit_logs WHERE action LIKE 'mascot_dance.%'")).rows[0].n).toBe(5);
  for(const table of ['validated_sales','bonus_awards','team_sales_targets','agent_emoji_assignments'])expect((await pool().query(`SELECT COUNT(*)::int n FROM ${table}`)).rows[0].n).toBe(0);
 }finally{off();}
});
it('database failure returns a false live permission, never cached true',async()=>{
 await pool().query('ALTER TABLE admin_settings RENAME TO dance_test_settings');
 try{const r=await publicConfig();expect(r.status).toBe(503);expect((await r.json()).config.liveEnabled).toBe(false);}finally{await pool().query('ALTER TABLE dance_test_settings RENAME TO admin_settings');}
});
