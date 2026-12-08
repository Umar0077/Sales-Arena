import {test,expect,type Page} from '@playwright/test';
import {Pool} from 'pg';
import {hash} from '@node-rs/argon2';
import {runMigrations} from '@/database/migrate-core.mjs';
import {DANCES} from '@/shared/cub/dance';
import {display,TWO} from './teams-ui-helpers';
import {DEFAULT_SETTINGS} from '@/shared/settings/defaults';
import {DEFAULT_CUB} from '@/shared/cub/config';
const db=process.env.TEST_DATABASE_URL!;
if(new URL(db).hostname!=='127.0.0.1'||new URL(db).port!=='54339'||new URL(db).pathname!=='/team_targets_test')throw new Error('Isolated database required');
const pool=new Pool({connectionString:db});
test.beforeAll(async()=>{await runMigrations(pool);const pass=await hash('Dance-Preview-2026',{memoryCost:19456,timeCost:2,parallelism:1});await pool.query("INSERT INTO admin_users(email,display_name,password_hash,role) VALUES('dance@example.test','Dance Tester',$1,'owner') ON CONFLICT(lower(email)) DO UPDATE SET password_hash=EXCLUDED.password_hash",[pass]);});
test.beforeEach(async()=>{await pool.query("DELETE FROM admin_settings WHERE key='arena.mascot.dance'");});
test.afterAll(async()=>pool.end());
async function login(page:Page){await page.goto('/admin/login');await page.getByLabel(/email/i).fill('dance@example.test');await page.getByLabel(/password/i).fill('Dance-Preview-2026');const r=page.waitForResponse(r=>r.url().includes('/api/admin/auth/login')&&r.request().method()==='POST');await page.getByRole('button',{name:/sign in/i}).click();expect((await r).status()).toBe(200);await page.goto('/admin/mascot-actions');await expect(page.getByRole('button',{name:'Enable Mascot Dance on Live Arena',exact:true})).toBeEnabled();}
async function arena(page:Page){
 page.on('pageerror',e=>console.log('ARENA PAGE ERROR',e.stack));
 page.on('console',m=>{if(m.type()==='error')console.log('ARENA CONSOLE',m.text());});
 await page.addInitScript(()=>{const Original=window.EventSource;(window as any).__danceStreams=[];(window as any).__danceMessages=[];window.EventSource=class extends Original {constructor(url:string|URL,init?:EventSourceInit){super(url,init);(window as any).__danceStreams.push(this);for(const kind of ['mascot.dance.command','mascot.dance.config'])this.addEventListener(kind,e=>(window as any).__danceMessages.push({kind,data:(e as MessageEvent).data,at:Date.now(),hidden:document.hidden}));}};});
 await page.route('**/api/**',r=>/\/api\/arena\/(stream|mascot-dance)/.test(r.request().url())?r.continue():r.fulfill({json:{ok:true,awards:[],winners:[],agents:[],programs:[],rewards:[],spins:[]}}));
 await display(page,{slugs:TWO,values:{...DEFAULT_SETTINGS,quality:"performance",particles:false,arenaModes:{daily:true,weekly:true,monthly:true,teams:true,spin:true},teamsTabVisible:true,arenaCub:{...DEFAULT_CUB,enabled:true,allowOnLiveArena:true,intro:false,activeStart:'00:00',activeEnd:'23:59',activeDays:[0,1,2,3,4,5,6]}}});
 await page.unroute('**/api/arena/stream');
 await page.route('**/api/arena/summary**',r=>r.fulfill({json:{ok:true,mode:'production',data:{range:{from:null,to:null},submitted:20,validated:10,rawValidated:20,closeRate:50,returned:0,rejected:0,activeClosers:0,premium:{total:0,average:0}}}}));
 await page.route('**/api/arena/closers**',r=>r.fulfill({json:{ok:true,closers:[]}}));
 await page.route('**/api/arena/recent-sales**',r=>r.fulfill({json:{ok:true,sales:[]}}));
 await page.goto('/');await expect(page.getByTestId('arena-cub')).toBeVisible();
}
test('all routines rehearse locally; music stops by five seconds, dance at fifteen; both themes and TV sizes',async({page},info)=>{
 test.setTimeout(200000);await page.setViewportSize({width:1920,height:1080});await login(page);
 const preview=page.getByTestId('dance-preview');
 for(const d of DANCES){
  await page.getByRole('button',{name:'Preview '+d.name,exact:true}).click();
  await expect(preview.locator('[data-dance]')).not.toHaveAttribute('data-dance','idle');
  await expect.poll(()=>preview.locator('.cub-arm-l').evaluate(el=>getComputedStyle(el).transform)).not.toBe('none');
  await preview.scrollIntoViewIfNeeded();
  await expect(page.getByTestId('dance-preview-status')).toContainText('Music playing');
  await expect.poll(()=>preview.locator('.cub-arm-l').evaluate(el=>Number(el.getAnimations()[0]?.currentTime??0))).toBeGreaterThan(750);
  await preview.screenshot({path:info.outputPath(d.id+'-preview.png')});
  await expect(page.getByTestId('dance-preview-status')).toContainText('Dancing silently',{timeout:7000});
  await expect(preview.locator('[data-dance]')).toHaveAttribute('data-dance','idle',{timeout:11000});
  expect((await pool.query("SELECT value FROM admin_settings WHERE key='arena.mascot.dance'")).rowCount).toBe(0);
 }
 await page.getByLabel('Christmas appearance').check();await page.setViewportSize({width:3840,height:2160});await page.getByRole('button',{name:'Preview Disco Party',exact:true}).click();await expect(preview.locator('[data-santa=true]')).toBeVisible();await page.screenshot({path:info.outputPath('christmas-4k.png')});await page.getByRole('button',{name:'Stop preview',exact:true}).click();await expect(preview.locator('[data-dance]')).toHaveAttribute('data-dance','idle');
 await page.getByRole('button',{name:'Save settings',exact:true}).click();await expect(page.getByRole('status')).toHaveText('Settings saved');expect((await pool.query("SELECT value FROM admin_settings WHERE key='arena.mascot.dance'")).rows[0].value.config.liveEnabled).toBe(false);
});
test('a validated sale retains its popup; automatic dance is gated and starts only after completion',async({page,context})=>{
 await login(page);const tv=await context.newPage();await arena(tv);
 const dance=tv.getByTestId('arena-cub-root').locator('[data-dance]');
 const sale=async(caseId:string)=>tv.evaluate(id=>{const at=new Date().toISOString();for(const stream of (window as any).__danceStreams)stream.dispatchEvent(new MessageEvent('sale.validated',{data:JSON.stringify({caseId:id,userCode:'DANCE-TEST',closerName:'Local Dance Tester',validatedAt:at,firstSeenAt:at,storedAt:at,broadcastAt:at,source:'sse'})}));},caseId);
 await sale('dance-off');await expect(tv.getByText('Local Dance Tester',{exact:true}).first()).toBeVisible();await expect(dance).toHaveAttribute('data-dance','idle');
 await page.getByRole('button',{name:'Enable Mascot Dance on Live Arena',exact:true}).click();await page.getByRole('button',{name:'Confirm live activation',exact:true}).click();
 // This first sale was received while off and must never become a deferred dance.
 await expect(tv.getByTestId('sale-celebration-popup')).toHaveCount(0,{timeout:25000});
 await sale('dance-on');await expect(tv.getByText('Local Dance Tester',{exact:true}).first()).toBeVisible();await expect(dance).toHaveAttribute('data-dance','idle');
 await expect(dance).not.toHaveAttribute('data-dance','idle',{timeout:30000});
 await expect(tv.getByTestId('sale-celebration-popup')).toHaveCount(0);
 await sale('dance-on'); // replay never adds another popup/dance
 await page.getByRole('button',{name:'Global Stop Dance',exact:true}).click();await expect(dance).toHaveAttribute('data-dance','idle');
 await tv.close();
});
test('changing reduced motion mid-preview does not restart the fifteen-second timer or music',async({page})=>{
 await login(page);await page.getByRole('button',{name:'Preview Robot Dance',exact:true}).click();
 await expect(page.getByTestId('dance-preview-status')).toContainText(/Robot Dance.*[2-4]\.\d \/ 15/,{timeout:6000});
 await page.emulateMedia({reducedMotion:'reduce'});
 await expect(page.getByTestId('dance-preview').locator('[data-low-motion=true]')).toBeVisible();
 await expect(page.getByTestId('dance-preview').locator('[data-dance]')).toHaveAttribute('data-dance','idle',{timeout:14000});
});
test('confirmed activation reaches two TVs; preview stays local; global disable stops both',async({page,browser})=>{
 const ca=await browser.newContext(),cb=await browser.newContext();
 await login(page);const a=await ca.newPage(),b=await cb.newPage();await arena(a);await arena(b);
 const liveDance=(p:Page)=>p.getByTestId('arena-cub-root').locator('[data-dance]');
 await page.getByRole('button',{name:'Preview Robot Dance',exact:true}).click();await expect(liveDance(a)).toHaveAttribute('data-dance','idle');await expect(liveDance(b)).toHaveAttribute('data-dance','idle');
 await page.getByRole('button',{name:'Enable Mascot Dance on Live Arena',exact:true}).click();await expect(page.getByRole('dialog')).toBeVisible();await page.getByRole('button',{name:'Confirm live activation',exact:true}).click();await expect(page.getByRole('heading',{name:'Live Arena Enabled',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Stop preview',exact:true}).click();await page.locator('article').filter({has:page.getByRole('heading',{name:'Robot Dance',exact:true})}).getByRole('button',{name:'Broadcast to Arena',exact:true}).click();
 await expect(liveDance(a)).toHaveAttribute('data-dance','robot').catch(async e=>{console.log('DANCE DELIVERY',await a.evaluate(()=>({events:(window as any).__danceMessages,hidden:document.hidden,url:location.href,text:document.body.innerText.slice(0,1600),cub:document.querySelector('[data-testid=arena-cub-root]')?.outerHTML.slice(0,400)})));throw e;});await expect(liveDance(b)).toHaveAttribute('data-dance','robot');
 await page.getByRole('button',{name:'Disable Mascot Dance on Live Arena',exact:true}).click();await expect(page.getByRole('heading',{name:/Preview Only.*Not Active on Live Arena/})).toBeVisible();await expect(liveDance(a)).toHaveAttribute('data-dance','idle');await expect(liveDance(b)).toHaveAttribute('data-dance','idle');
 await ca.close();await cb.close();
});
