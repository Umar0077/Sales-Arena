import {test,expect,type Page,type BrowserContext} from '@playwright/test';
import {Pool} from 'pg';
import {hash} from '@node-rs/argon2';
import {createHash,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import sharp from 'sharp';
import {runMigrations} from '@/database/migrate-core.mjs';
import {DEFAULT_HERO} from '@/shared/recognition/daily-hero';
import {display,TWO} from './teams-ui-helpers';
import {DEFAULT_SETTINGS} from '@/shared/settings/defaults';
const url=process.env.TEST_DATABASE_URL!;
if(new URL(url).hostname!=='127.0.0.1'||new URL(url).port!=='54339'||new URL(url).pathname!=='/team_targets_test')throw new Error('Isolated DB required');
const pool=new Pool({connectionString:url});
type Sale={caseId:string;closer:{userCode:string};carrier:string;validatedAt:string};
type HeroTestWindow = typeof window & { heroSaleEvents: number; heroAudio: number };
let sourceSales:Sale[]=[];
test.beforeAll(async()=>{
  await pool.query('DROP SCHEMA public CASCADE');await pool.query('CREATE SCHEMA public');await runMigrations(pool);
  await pool.query("INSERT INTO admin_users(email,display_name,password_hash,role) VALUES('hero@example.test','Hero Tester',$1,'owner')",[await hash('Hero-Preview-2026',{memoryCost:19456,timeCost:2,parallelism:1})]);
  await pool.query("INSERT INTO admin_settings(key,value) VALUES('recognition.daily_hero',$1),('arena.config',$2)",[JSON.stringify(DEFAULT_HERO),JSON.stringify({values:{leaderboardCampaignId:'cmp_fe'}})]);
  for(const[code,name,file]of[['HERO-MAN','Mansoor Arshad','Mansoor Arshad'],['HERO-ADE','Adeel Afzal','Muhammad Adeel Afzal']]){
    await pool.query("INSERT INTO agents(id,user_code,name,initials) VALUES($1,$1,$2,'HT')",[code,name]);
    const bytes=readFileSync(`assets/Emojis of Agents/${file}-Photoroom.png`),id=createHash('sha256').update(bytes).digest('hex'),meta=await sharp(bytes).metadata();
    await pool.query("INSERT INTO agent_emoji_assets(id,filename,mime,width,height,content) VALUES($1,'fixture.png','image/png',$2,$3,$4)",[id,meta.width,meta.height,bytes]);
    await pool.query('INSERT INTO agent_emoji_assignments(agent_id,asset_id) VALUES($1,$2)',[code,id]);
  }
});
test.beforeEach(async({page})=>{
  // The fixture server uses Dec 9, 2026 while PostgreSQL checks expiry against its real clock.
  // Align only the synthetic owner's session lifetime after authenticating normally.
  await page.route('**/api/admin/auth/login',async route=>{
    const response=await route.fetch();
    if(response.ok())await pool.query(`UPDATE admin_sessions SET expires_at=now()+interval '12 hours', idle_expires_at=now()+interval '2 hours'
      WHERE admin_id=(SELECT id FROM admin_users WHERE email='hero@example.test') AND idle_expires_at<=now()`);
    await route.fulfill({response});
  },{times:1});
  sourceSales=[];await page.request.post('http://127.0.0.1:54340/__fixture',{data:{sales:[]}});
  await pool.query('DELETE FROM daily_hero_acks');await pool.query('DELETE FROM daily_hero_runs');await pool.query('DELETE FROM validated_sales');
  await pool.query("UPDATE admin_settings SET value=$1 WHERE key='recognition.daily_hero'",[JSON.stringify(DEFAULT_HERO)]);
  await pool.query("UPDATE admin_settings SET value=$1 WHERE key='arena.config'",[JSON.stringify({values:{leaderboardCampaignId:'cmp_fe'}})]);
});
test.afterAll(()=>pool.end());
async function login(page:Page){await page.goto('/admin/login');await page.getByLabel(/email/i).fill('hero@example.test');await page.getByLabel(/password/i).fill('Hero-Preview-2026');await page.getByRole('button',{name:/sign in/i}).click();await page.waitForURL(/\/admin(?!\/login)/);await page.goto('/admin/celebrations');await expect(page.getByTestId('hero-current-session')).toHaveText('Wednesday Night Session');}
async function source(page:Page){expect((await page.request.post('http://127.0.0.1:54340/__fixture',{data:{sales:sourceSales}})).ok()).toBe(true);}
async function add(page:Page,id:string,code:string,carrier='Aetna',date='2026-12-09T14:00:00Z',notify=false){sourceSales.push({caseId:id,closer:{userCode:code},carrier,validatedAt:date});await source(page);await pool.query("INSERT INTO validated_sales(id,case_id,user_code,carrier,validated_at,status) VALUES($1,$1,$2,$3,$4,'validated')",[id,code,carrier,date]);if(notify)await pool.query("SELECT pg_notify('sales_arena_events',$1)",[JSON.stringify({o:'night-session-browser-fixture',t:'sale.validated',p:{caseId:id}})]);}
async function paired(context:BrowserContext){const token=randomBytes(32).toString('base64url');await pool.query("INSERT INTO arena_devices(label,token_hash,paired_at) VALUES('Night test TV',$1,NOW())",[createHash('sha256').update(token).digest('hex')]);await context.addCookies([{name:'sa_display',value:token,url:'http://127.0.0.1:3100',httpOnly:true}]);}
async function arena(page:Page){
  await page.clock.setFixedTime(new Date('2026-12-09T15:40:00Z'));
  await page.route('**/api/**',r=>/\/api\/arena\/(stream|daily-hero|agent-emojis)/.test(r.request().url())?r.continue():r.fulfill({json:{ok:true,awards:[],winners:[],agents:[],programs:[],rewards:[],spins:[]}}));
  await display(page,{slugs:TWO,values:{...DEFAULT_SETTINGS,quality:'performance',particles:false,arenaModes:{daily:true,weekly:true,monthly:true,teams:true,spin:true}}});
  await page.unroute('**/api/arena/stream');await page.goto('/');await page.locator('body').click({position:{x:10,y:10}});
}

test('live empty → first sale → overtaking via shared stream/fallback; historical previews, audio, crown and paired TV isolation',async({page,browser},info)=>{
  test.setTimeout(120000);
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    const counters = window as HeroTestWindow;
    counters.heroSaleEvents=0;
    const eventOriginal=EventSource.prototype.addEventListener;
    EventSource.prototype.addEventListener=function(this:EventSource,type:string,listener:EventListenerOrEventListenerObject,options?:boolean|AddEventListenerOptions){
      if(type==='sale.validated'&&typeof listener==='function')return eventOriginal.call(this,type,function(this:EventSource,event:Event){counters.heroSaleEvents++;listener.call(this,event);},options);
      return eventOriginal.call(this,type,listener,options);
    } as typeof eventOriginal;
    const original=AudioBufferSourceNode.prototype.start;counters.heroAudio=0;AudioBufferSourceNode.prototype.start=function(...args:Parameters<typeof original>){counters.heroAudio++;return original.apply(this,args);};});
  await source(page);await login(page);
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  page.on('response',r=>{if(r.status()>=500)errors.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`);});
  const section=page.getByTestId('daily-hero-settings'),outcome=page.getByTestId('hero-calculation-outcome');
  await expect(outcome).toHaveText('No Top Scorer Yet — Waiting for First Validated Sale');
  await expect(page.getByTestId('hero-header-cutoff')).toHaveText('05:50 AM Asia/Karachi');
  await expect(page.getByTestId('hero-diagnostics-cutoff')).toHaveText('05:50 AM Asia/Karachi');
  const timing=await(await page.request.get('/api/admin/celebrations/daily-hero')).json();
  expect(timing.currentSession.end).toBe('2026-12-10T00:50:00.000Z');
  expect(timing.nextRun).toBe(timing.currentSession.end);expect(timing.config.enabled).toBe(false);
  await expect(section).toContainText('Saved automatic setting: OFF');await expect(section).toContainText('Confirmed official session start: 18:00 Asia/Karachi');await expect(section).toContainText('Official shift end: 06:00 PKT');
  sourceSales.push({caseId:'outside-only',closer:{userCode:'FORMER'},carrier:'Aetna',validatedAt:'2026-12-03T14:00:00Z'});
  await add(page,'night-a','HERO-MAN','Corebridge Financial');await section.getByRole('button',{name:'Refresh Live Ranking',exact:true}).click();await expect(outcome).toHaveText('Mansoor Arshad');
  await expect(page.getByTestId('hero-source-totals')).toContainText('1 local validated cases · 1 verified source session validations');
  await expect(section).toContainText('0.5 credits');await expect(section).toContainText('Submitted: Unavailable');
  await add(page,'night-b','HERO-ADE','Aetna','2026-12-09T14:00:00Z',true);await expect.poll(()=>page.evaluate(()=>(window as HeroTestWindow).heroSaleEvents)).toBeGreaterThan(0);await expect(outcome).toHaveText('Adeel Afzal',{timeout:20000});
  const result=await(await page.request.get('/api/admin/celebrations/daily-hero')).json();expect(result.calculation.winner).toMatchObject({userCode:'HERO-ADE',credited:1,submitted:null});expect(result.currentSession.start).toBe('2026-12-09T13:00:00.000Z');
  const tvContext=await browser.newContext();await paired(tvContext);const tv=await tvContext.newPage();await arena(tv);
  for(const christmas of[false,true]){
    await page.setViewportSize(christmas?{width:3840,height:2160}:{width:1920,height:1080});
    const before=await page.evaluate(()=>(window as HeroTestWindow).heroAudio);
    await section.getByRole('button',{name:christmas?'Preview Christmas':'Preview Normal',exact:true}).click();
    const ceremony=page.getByTestId('daily-hero-ceremony');await expect(ceremony).toBeVisible();expect(await ceremony.boundingBox()).toEqual({x:0,y:0,...page.viewportSize()!});await expect(ceremony.locator('img.hero-emoji')).toBeVisible();await expect(page.getByTestId('hero-submitted')).toHaveText('Unavailable');
    await expect.poll(()=>page.getByTestId('hero-crown').evaluate(el=>el.getAnimations()[0]?.playState)).toBe('finished');await expect.poll(()=>page.evaluate(()=>(window as HeroTestWindow).heroAudio)).toBeGreaterThan(before);
    await page.screenshot({path:info.outputPath(christmas?'night-christmas-4k.png':'night-normal-1080p.png')});await expect(tv.getByTestId('daily-hero-ceremony')).toHaveCount(0);await page.getByRole('button',{name:'Close Hero Preview'}).click();
  }
  await add(page,'historical','HERO-MAN','Aetna','2026-12-08T14:00:00Z');
  await page.getByLabel('Historical session starting date',{exact:true}).fill('2026-12-08');await section.getByRole('button',{name:'Load Session Preview',exact:true}).click();await expect(outcome).toHaveText('Mansoor Arshad');
  await expect(section).toContainText('Loaded session: 2026-12-08');await section.getByRole('button',{name:'Preview Normal',exact:true}).click();await expect(page.getByTestId('hero-validated')).toHaveText('1');await page.getByRole('button',{name:'Close Hero Preview'}).click();await section.getByRole('button',{name:'Refresh Live Ranking',exact:true}).click();await expect(outcome).toHaveText('Adeel Afzal');
  expect((await pool.query('SELECT * FROM daily_hero_runs')).rowCount).toBe(0);expect(errors).toEqual([]);await tvContext.close();
});
test('source outage and campaign exclusion block preview; unconfirmed custom schedule blocks activation',async({page})=>{
  await add(page,'blocked-case','HERO-MAN');await login(page);const section=page.getByTestId('daily-hero-settings');
  await page.request.post('http://127.0.0.1:54340/__fixture',{data:{sales:sourceSales,unavailable:true}});await section.getByRole('button',{name:'Refresh Live Ranking',exact:true}).click();await expect(page.getByTestId('hero-calculation-outcome')).toHaveText('Winner verification blocked');await expect(section.getByRole('button',{name:'Preview Normal',exact:true})).toBeDisabled();
  await source(page);await pool.query("UPDATE admin_settings SET value=$1 WHERE key='arena.config'",[JSON.stringify({values:{leaderboardCampaignId:'other'}})]);await section.getByRole('button',{name:'Refresh Live Ranking',exact:true}).click();await expect(page.getByTestId('hero-calculation-outcome')).toContainText('excluded');await expect(section.getByRole('button',{name:'Preview Christmas',exact:true})).toBeDisabled();
  await pool.query("UPDATE admin_settings SET value=$1 WHERE key='arena.config'",[JSON.stringify({values:{leaderboardCampaignId:'cmp_fe'}})]);
  await section.getByLabel('Night-session start (PKT)',{exact:true}).fill('19:00');await section.getByRole('switch',{name:'Automatic Daily Celebration',exact:true}).click();await section.getByRole('button',{name:'Save Daily Hero Settings',exact:true}).click();await expect(section.getByRole('alert')).toContainText('Confirm the actual business session start');
  expect((await pool.query("SELECT value FROM admin_settings WHERE key='recognition.daily_hero'")).rows[0].value.enabled).toBe(false);
});
test('durable session snapshot reaches two paired TVs once; acknowledgments persist and restart does not replay',async({page,browser},info)=>{
  test.setTimeout(90000);await add(page,'delivery-case','HERO-ADE');await login(page);
  const data=await(await page.request.get('/api/admin/celebrations/daily-hero')).json();expect(data.calculation.winner).toBeTruthy();
  const contexts=await Promise.all([browser.newContext(),browser.newContext()]);for(const c of contexts)await paired(c);
  const screens=await Promise.all(contexts.map(c=>c.newPage()));for(const p of screens)await arena(p);
  const config={...DEFAULT_HERO,enabled:true,scheduleConfirmed:true,enabledAt:'2026-12-08T00:00:00Z',duration:10},id='daily-hero:'+data.now;
  // Persisted delivery fixture only. Automatic scheduler remains disabled in this isolated server.
  await pool.query("UPDATE admin_settings SET value=$1 WHERE key='recognition.daily_hero'",[JSON.stringify(config)]);
  await pool.query("INSERT INTO daily_hero_runs(id,scheduled_at,status,snapshot,config,attempted_at,generated_at,published_at,expires_at) VALUES($1,$2,'published',$3,$4,$2,$2,$2,NOW()+INTERVAL '2 minutes')",[id,'2026-12-09T15:39:00Z',JSON.stringify(data.calculation),JSON.stringify(config)]);
  for(const p of screens)await expect(p.getByTestId('daily-hero-ceremony')).toBeVisible({timeout:20000});
  await screens[0].screenshot({path:info.outputPath('night-paired-tv.png')});
  await expect.poll(async()=>Number((await pool.query("SELECT COUNT(*) FROM daily_hero_acks WHERE ceremony_id=$1 AND phase='completed'",[id])).rows[0].count),{timeout:20000}).toBe(2);
  for(const p of screens){await p.reload();await expect(p.getByTestId('daily-hero-ceremony')).toHaveCount(0);}
  await pool.query("UPDATE admin_settings SET value=$1 WHERE key='recognition.daily_hero'",[JSON.stringify(DEFAULT_HERO)]);for(const c of contexts)await c.close();
});
