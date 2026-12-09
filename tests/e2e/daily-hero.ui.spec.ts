import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { Pool } from 'pg';
import { hash } from '@node-rs/argon2';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { runMigrations } from '@/database/migrate-core.mjs';
import { DEFAULT_HERO, heroReportingDate } from '@/shared/recognition/daily-hero';
import { display, TWO } from './teams-ui-helpers';
import { DEFAULT_SETTINGS } from '@/shared/settings/defaults';
const url = process.env.TEST_DATABASE_URL!;
if (new URL(url).hostname !== '127.0.0.1' || new URL(url).port !== '54339' || new URL(url).pathname !== '/team_targets_test') throw new Error('Isolated test DB required');
const pool = new Pool({ connectionString: url });
test.beforeAll(async () => {
  // URL guard above confines cleanup to this dedicated browser-test database.
  await pool.query("DROP SCHEMA public CASCADE");
  await pool.query("CREATE SCHEMA public");
  await runMigrations(pool);
  const password = await hash('Hero-Preview-2026', { memoryCost: 19456, timeCost: 2, parallelism: 1 });
  await pool.query("INSERT INTO admin_users(email,display_name,password_hash,role) VALUES('hero@example.test','Hero Tester',$1,'owner') ON CONFLICT(lower(email)) DO UPDATE SET password_hash=EXCLUDED.password_hash", [password]);
  await pool.query("DELETE FROM daily_hero_acks"); await pool.query("DELETE FROM daily_hero_runs");
  await pool.query("DELETE FROM validated_sales WHERE user_code LIKE 'HERO-%'");
  await pool.query("INSERT INTO admin_settings(key,value) VALUES('recognition.daily_hero',$1) ON CONFLICT(key) DO UPDATE SET value=$1", [JSON.stringify(DEFAULT_HERO)]);
  await pool.query("INSERT INTO admin_settings(key,value) VALUES('arena.config',$1) ON CONFLICT(key) DO UPDATE SET value=$1", [JSON.stringify({values:{leaderboardCampaignId:'cmp_fe'}})]);
  const date = heroReportingDate(new Date(), 'America/New_York', '00:00');
  for (const [code, name] of [['HERO-MAN', 'Mansoor Arshad'], ['HERO-ADE', 'Adeel Afzal'], ['HERO-ROG', 'Roger Robinson']]) {
    await pool.query("INSERT INTO agents(id,user_code,name,initials) VALUES($1,$1,$2,'HT') ON CONFLICT(user_code) DO NOTHING", [code, name]);
  }
  for (const d of new Set([date,'2026-12-07','2026-12-08'])) {
    if(d==='2026-12-06')continue;
    const counts: Array<[string,number,number]> = d==='2026-12-07' ? [['HERO-MAN',12,4],['HERO-ADE',8,0]] : d==='2026-12-08' ? [['HERO-MAN',4,4],['HERO-ADE',10,0]] : [['HERO-MAN',3,2],['HERO-ADE',1,0],['HERO-ROG',1,0]];
    for(const [code,count,half] of counts) for(let i=0;i<count;i++) await pool.query("INSERT INTO validated_sales(id,case_id,user_code,carrier,validated_at,status) VALUES($1,$1,$2,$3,$4,'validated')", [`hero-fixture-${d}-${code}-${i}`,code,i<half?'Corebridge Financial':'Aetna',d+'T16:00:00Z']);
  }
  for (const [code,file] of [['HERO-MAN','Mansoor Arshad'],['HERO-ADE','Muhammad Adeel Afzal']]) {
  const bytes = readFileSync(`assets/Emojis of Agents/${file}-Photoroom.png`);
  const asset = createHash('sha256').update(bytes).digest('hex'), meta = await sharp(bytes).metadata();
  await pool.query("INSERT INTO agent_emoji_assets(id,filename,mime,width,height,content) VALUES($1,'Mansoor Arshad.png','image/png',$2,$3,$4) ON CONFLICT DO NOTHING", [asset,meta.width,meta.height,bytes]);
  await pool.query("INSERT INTO agent_emoji_assignments(agent_id,asset_id) VALUES($2,$1) ON CONFLICT(agent_id) DO UPDATE SET asset_id=$1", [asset,code]);
  }
});
test.afterAll(async () => pool.end());
async function login(page: Page) {
  await page.goto('/admin/login'); await page.getByLabel(/email/i).fill('hero@example.test'); await page.getByLabel(/password/i).fill('Hero-Preview-2026');
  const response = page.waitForResponse(r => r.url().includes('/api/admin/auth/login') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /sign in/i }).click(); expect((await response).status()).toBe(200);
  await page.goto('/admin/celebrations'); await expect(page.getByTestId('daily-hero-settings').getByRole('button', { name: 'Preview Normal' })).toBeEnabled();
}
async function paired(context: BrowserContext) {
  const token = randomBytes(32).toString('base64url');
  const row = (await pool.query("INSERT INTO arena_devices(label,token_hash,paired_at) VALUES('Hero test TV',$1,NOW()) RETURNING id", [createHash('sha256').update(token).digest('hex')])).rows[0];
  await context.addCookies([{ name: 'sa_display', value: token, url: 'http://127.0.0.1:3100', httpOnly: true }]); return row.id;
}
async function arena(page: Page) {
  await page.route('**/api/**', r => /\/api\/arena\/(stream|daily-hero|agent-emojis)/.test(r.request().url()) ? r.continue() : r.fulfill({ json: { ok:true, awards:[], winners:[], agents:[], programs:[], rewards:[], spins:[] } }));
  await display(page, { slugs:TWO, values:{ ...DEFAULT_SETTINGS, quality:'performance', particles:false, arenaModes:{daily:true,weekly:true,monthly:true,teams:true,spin:true} } });
  await page.unroute('**/api/arena/stream');
  await page.route('**/api/arena/summary**', r => r.fulfill({json:{ok:true,mode:'production',data:{range:{from:null,to:null},submitted:5,validated:4,rawValidated:5,closeRate:80,returned:0,rejected:0,activeClosers:3,premium:{total:0,average:0}}}}));
  await page.route('**/api/arena/closers**', r => r.fulfill({json:{ok:true,closers:[]}}));
  await page.route('**/api/arena/recent-sales**', r => r.fulfill({json:{ok:true,sales:[]}}));
  await page.goto('/'); await page.locator('body').click({position:{x:10,y:10}});
}
test('real calculated winner, assigned emoji, isolated normal and Christmas previews at 1080p/4K', async ({page}, info) => {
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    const original=AudioBufferSourceNode.prototype.start;
    (window as unknown as {heroAudioStarts:number}).heroAudioStarts=0;
    AudioBufferSourceNode.prototype.start=function(...args:Parameters<typeof original>){(window as unknown as {heroAudioStarts:number}).heroAudioStarts++;return original.apply(this,args);};
  });
  await login(page);
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  page.on('response',response=>{if(response.status()>=500)errors.push(`HTTP ${response.status()} ${new URL(response.url()).pathname}`);});
  const state = await (await page.request.get('/api/admin/celebrations/daily-hero')).json();
  expect(state.config.enabled).toBe(false); expect(state.calculation.winner).toBeTruthy();
  const section = page.getByTestId('daily-hero-settings');
  for (const christmas of [false,true]) {
    await page.setViewportSize(christmas ? {width:3840,height:2160} : {width:1920,height:1080});
    const audioBefore=await page.evaluate(()=>(window as unknown as {heroAudioStarts:number}).heroAudioStarts);
    await section.getByRole('button',{name: christmas ? 'Preview Christmas' : 'Preview Normal',exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>(window as unknown as {heroAudioStarts:number}).heroAudioStarts)).toBeGreaterThan(audioBefore);
    const ceremony = page.getByTestId('daily-hero-ceremony'); await expect(ceremony).toBeVisible();
    expect(await ceremony.boundingBox()).toEqual({x:0,y:0,...page.viewportSize()!});
    await expect(ceremony.locator('img.hero-emoji')).toBeVisible();
    await expect(ceremony.getByTestId('hero-validated')).toHaveText(String(state.calculation.winner.validated));
    await expect.poll(() => page.getByTestId('hero-crown').evaluate(el => el.getAnimations()[0]?.playState)).toBe('finished');
    await page.screenshot({path:info.outputPath(christmas ? 'hero-christmas-4k.png' : 'hero-normal-1080p.png')});
    await page.getByRole('button',{name:'Close Hero Preview'}).click();
  }
  expect(errors).toEqual([]);
  expect(await page.evaluate(()=>(window as unknown as {heroAudioStarts:number}).heroAudioStarts)).toBeGreaterThanOrEqual(2);
  expect((await pool.query('SELECT * FROM daily_hero_runs')).rowCount).toBe(0);
  expect((await pool.query("SELECT value FROM admin_settings WHERE key='recognition.daily_hero'")).rows[0].value.enabled).toBe(false);
});
test('same durable ceremony reaches two paired TVs, acknowledges once and never replays on reconnect or expiry', async ({page,browser}, info) => {
  await login(page);
  const snapshot = (await (await page.request.get('/api/admin/celebrations/daily-hero')).json()).calculation;
  const ca = await browser.newContext(), cb = await browser.newContext();
  await paired(ca); await paired(cb);
  const a = await ca.newPage(), b = await cb.newPage(); await arena(a); await arena(b);
  const now = new Date(), id = 'daily-hero:'+now.toISOString(), config = {...DEFAULT_HERO,enabled:true,enabledAt:new Date(now.getTime()-86400000).toISOString(),duration:10};
  await pool.query("UPDATE admin_settings SET value=$1 WHERE key='recognition.daily_hero'",[JSON.stringify(config)]);
  await pool.query("INSERT INTO daily_hero_runs(id,scheduled_at,status,snapshot,config,attempted_at,generated_at,published_at,expires_at) VALUES($1,$2,'published',$3,$4,$2,$2,$2,$5)",[id,now,JSON.stringify(snapshot),JSON.stringify(config),new Date(now.getTime()+60000)]);
  // Existing SSE heartbeat also repairs a missed PG notification, without a second browser poll.
  await expect(a.getByTestId('daily-hero-ceremony')).toBeVisible({timeout:20000});
  await expect(b.getByTestId('daily-hero-ceremony')).toBeVisible({timeout:20000});
  await expect(a.getByTestId('hero-validated')).toHaveText(String(snapshot.winner.validated)); await expect(b.getByTestId('hero-validated')).toHaveText(String(snapshot.winner.validated));
  expect(await a.getByTestId('daily-hero-ceremony').boundingBox()).toEqual({x:0,y:0,...a.viewportSize()!});
  await a.screenshot({path:info.outputPath('hero-live-tv.png')});
  await expect.poll(async () => Number((await pool.query("SELECT COUNT(*) FROM daily_hero_acks WHERE ceremony_id=$1 AND phase='completed'",[id])).rows[0].count),{timeout:20000}).toBe(2);
  await a.reload(); await b.reload(); await expect(a.getByTestId('daily-hero-ceremony')).toHaveCount(0); await expect(b.getByTestId('daily-hero-ceremony')).toHaveCount(0);
  await pool.query("UPDATE daily_hero_runs SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",[id]);
  const cc=await browser.newContext();const c=await cc.newPage();await arena(c); await expect(c.getByTestId('daily-hero-ceremony')).toHaveCount(0);
  expect((await pool.query("SELECT COUNT(*) FROM daily_hero_acks WHERE ceremony_id=$1 AND phase='started'",[id])).rows[0].count).toBe('2');
  await ca.close();await cb.close();await cc.close();
});

// These are isolated date-total fixtures, never evidence of the production winner.
test('Admin selects empty Dec 6 and real fixture Dec 7; preview is read-only and never appears on a TV', async ({page,browser},info) => {
  await pool.query("UPDATE admin_settings SET value=$1 WHERE key='recognition.daily_hero'",[JSON.stringify(DEFAULT_HERO)]);
  const before=(await pool.query('SELECT id,status,snapshot FROM daily_hero_runs ORDER BY id')).rows;
  await login(page);
  const section=page.getByTestId('daily-hero-settings');
  const context=await browser.newContext(),tv=await context.newPage();await paired(context);await arena(tv);
  await page.getByLabel('Preview Reporting Date',{exact:true}).fill('2026-12-06');
  await expect(section.getByRole('button',{name:'Preview Normal',exact:true})).toBeDisabled();
  await section.getByRole('button',{name:'Load Preview Date',exact:true}).click();
  await expect(page.getByTestId('hero-calculation-outcome')).toContainText('No Eligible Winner');
  await expect(page.getByTestId('hero-source-totals')).toContainText('0 local validated');
  await page.getByLabel('Preview Reporting Date',{exact:true}).fill('2026-12-07');
  await section.getByRole('button',{name:'Load Preview Date',exact:true}).click();
  await expect(page.getByTestId('hero-source-totals')).toContainText('20 local validated cases');
  await expect(page.getByTestId('hero-calculation-outcome')).toHaveText('Mansoor Arshad');
  const result=await(await page.request.get('/api/admin/celebrations/daily-hero?previewDate=2026-12-07')).json();
  expect(result.inspection.localValidated).toBe(20);expect(result.inspection.upstreamSubmitted).toBe(25);
  expect(result.calculation.winner).toMatchObject({userCode:'HERO-MAN',validated:12,credited:10,submitted:15});
  await section.scrollIntoViewIfNeeded();await page.screenshot({path:info.outputPath('hero-date-selector.png')});
  await section.getByRole('button',{name:'Preview Normal',exact:true}).click();
  await expect(page.getByTestId('daily-hero-ceremony')).toBeVisible();await expect(page.getByTestId('hero-validated')).toHaveText('12');
  await expect.poll(()=>page.getByTestId('hero-crown').evaluate(el=>el.getAnimations()[0]?.playState)).toBe('finished');
  await page.screenshot({path:info.outputPath('hero-dec7-fixture-preview.png')});
  await expect(tv.getByTestId('daily-hero-ceremony')).toHaveCount(0);
  await page.getByRole('button',{name:'Close Hero Preview'}).click();
  expect((await pool.query('SELECT id,status,snapshot FROM daily_hero_runs ORDER BY id')).rows).toEqual(before);
  expect((await pool.query("SELECT value FROM admin_settings WHERE key='recognition.daily_hero'")).rows[0].value.enabled).toBe(false);
  expect((await page.request.get('/api/admin/celebrations/daily-hero?previewDate=2026-02-30')).status()).toBe(400);
  await context.close();
});

test('campaign diagnostics retain restrictions and Dec 8 preview uses weighted winner',async({page},info)=>{
  await login(page);
  const section=page.getByTestId('daily-hero-settings');
  await expect(page.getByTestId('hero-campaign-diagnostics')).toContainText('Final Expense (cmp_fe)');
  await page.getByLabel('Preview Reporting Date',{exact:true}).fill('2026-12-08');
  await section.getByRole('button',{name:'Load Preview Date',exact:true}).click();
  await expect(page.getByTestId('hero-calculation-outcome')).toHaveText('Adeel Afzal');
  await expect(page.getByTestId('hero-source-totals')).toContainText('14 local validated');
  for(const name of ['Preview Normal','Preview Christmas']) {
    await section.getByRole('button',{name,exact:true}).click();
    await expect(page.getByTestId('daily-hero-ceremony')).toBeVisible();
    await expect(page.getByTestId('hero-validated')).toHaveText('10');
    await page.getByRole('button',{name:'Close Hero Preview'}).click();
  }
  await pool.query("UPDATE admin_settings SET value=$1 WHERE key='arena.config'",[JSON.stringify({values:{leaderboardCampaignId:'other'}})]);
  try {
    await section.getByRole('button',{name:'Load Preview Date',exact:true}).click();
    await expect(page.getByTestId('hero-calculation-outcome')).toContainText('excluded by eligibility');
    await expect(section.getByRole('button',{name:'Preview Normal',exact:true})).toBeDisabled();
    await expect(section.getByRole('button',{name:'Preview Christmas',exact:true})).toBeDisabled();
    await expect(page.getByTestId('hero-campaign-diagnostics')).toContainText('Selected campaign excludes');
    await section.scrollIntoViewIfNeeded();await page.screenshot({path:info.outputPath('hero-campaign-exclusion.png')});
  } finally { await pool.query("UPDATE admin_settings SET value=$1 WHERE key='arena.config'",[JSON.stringify({values:{leaderboardCampaignId:'cmp_fe'}})]); }
});
