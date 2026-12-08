import { test, expect, type Page } from "@playwright/test";
import { Pool } from "pg";
import { hash } from "@node-rs/argon2";
import { display, TWO, standings } from "./teams-ui-helpers";
import { DEFAULT_SETTINGS } from "@/shared/settings/defaults";
import { businessToday } from "@/shared/time/business";
import { runMigrations } from "@/database/migrate-core.mjs";
import { inspectEmojiBatch, assignEmojiBatch } from "@/scripts/assign-agent-emoji-batch.mjs";

const db=process.env.TEST_DATABASE_URL;
if(!db || new URL(db).hostname!=="127.0.0.1" || new URL(db).port!=="54339" || new URL(db).pathname!=="/team_targets_test")throw new Error("Isolated test DB required");
const pool=new Pool({connectionString:db});
const today=()=>businessToday({timezone:"America/New_York",weekStartDay:1});

test.beforeAll(async()=>{
  await runMigrations(pool);
  const password=await hash("Browser-Target-Password-2026",{memoryCost:19456,timeCost:2,parallelism:1});
  await pool.query(`INSERT INTO admin_users(email,display_name,password_hash,role) VALUES('targets@example.test','Test Owner',$1,'owner') ON CONFLICT(lower(email)) DO UPDATE SET password_hash=EXCLUDED.password_hash`,[password]);
  await pool.query(`INSERT INTO teams(id,name,slug,color) VALUES('e2e_target','E2E Target Team','e2e-target','#126B46') ON CONFLICT(id) DO NOTHING`);
  await pool.query(`DELETE FROM team_sales_targets WHERE team_id='e2e_target'`);
  await pool.query(`DELETE FROM validated_sales WHERE user_code='E2E-TARGET'`);
  await pool.query(`INSERT INTO agents(id,user_code,name,initials) VALUES('e2e_target_agent','E2E-TARGET','Target Test Agent','TT') ON CONFLICT(user_code) DO NOTHING`);
  if(!(await pool.query(`SELECT id FROM team_memberships WHERE user_code='E2E-TARGET'`)).rowCount)await pool.query(`INSERT INTO team_memberships(team_id,user_code,effective_from) VALUES('e2e_target','E2E-TARGET',$1)`,[today()]);
  for(const a of await inspectEmojiBatch())await pool.query(`INSERT INTO agents(id,user_code,name,initials) VALUES($1,$2,$3,'EA') ON CONFLICT(user_code) DO NOTHING`,['agt_'+a.userCode,a.userCode,a.name]);
  await assignEmojiBatch(pool,{apply:true,replaceExisting:true});
});
test.afterAll(async()=>pool.end());

async function streams(page:Page) {
  await page.addInitScript(()=>{
    const streams:EventTarget[]=[];(window as any).__arenaTestStreams=streams;
    class TestStream extends EventTarget {
      readyState=1;url:string;onerror=null;onmessage=null;onopen=null;withCredentials=false;
      constructor(url:string){super();this.url=url;streams.push(this);setTimeout(()=>this.dispatchEvent(new MessageEvent("ready",{data:"{}"})),10);}
      close(){this.readyState=2;}
      static CONNECTING=0;static OPEN=1;static CLOSED=2;
    }
    (window as any).EventSource=TestStream;
  });
}
async function event(page:Page,type:string,payload:unknown={}) {
  await page.evaluate(({type,payload})=>{for(const stream of (window as any).__arenaTestStreams)stream.dispatchEvent(new MessageEvent(type,{data:JSON.stringify(payload)}));},{type,payload});
}
async function publicData(page:Page) {
  await page.route("**/api/**",r=>r.request().url().includes("/api/arena/agent-emojis")?r.continue():r.fulfill({json:{ok:true,awards:[],winners:[],agents:[],programs:[],rewards:[],spins:[]}}));
  await page.route("**/api/arena/summary**",r=>r.fulfill({json:{ok:true,mode:"production",data:{range:{from:today(),to:today()},submitted:20,validated:10,rawValidated:20,closeRate:50,returned:0,rejected:0,activeClosers:2,premium:{total:0,average:0}}}}));
  await page.route("**/api/arena/closers**",r=>r.fulfill({json:{ok:true,closers:[]}}));
  await page.route("**/api/arena/recent-sales**",r=>r.fulfill({json:{ok:true,sales:[]}}));
  await page.route("**/api/arena/states**",r=>r.fulfill({json:{ok:true,states:[]}}));
}

test("Admin creates, edits and disables a target; live progress updates without losing draft",async({page})=>{
  await streams(page);
  await page.goto("/admin/login");
  await page.getByLabel(/email/i).fill("targets@example.test");await page.getByLabel(/password/i).fill("Browser-Target-Password-2026");
  const signedIn=page.waitForResponse(r=>r.url().includes("/api/admin/auth/login")&&r.request().method()==="POST");
  await page.getByRole("button",{name:/sign in/i}).click();
  expect((await signedIn).status()).toBe(200);
  await page.goto("/admin/targets");
  const section=page.getByRole("region",{name:"Team Targets"});
  await section.getByLabel("Target team",{exact:true}).selectOption("e2e_target");
  await section.getByLabel("Team sales target",{exact:true}).fill("15");
  await section.getByRole("button",{name:"Save team target",exact:true}).click();
  await expect(section.getByRole("status")).toContainText("saved");
  await expect(section.getByTestId("admin-team-target-progress").filter({hasText:"E2E Target Team"})).toContainText("/ 15 Sales");
  await section.getByLabel("Team sales target",{exact:true}).fill("20");
  const id=`e2e-live-${Date.now()}`;
  await pool.query(`INSERT INTO validated_sales(id,case_id,user_code,carrier,validated_at) VALUES($1,$1,'E2E-TARGET','Corebridge Financial',NOW())`,[id]);
  await event(page,"sale.validated",{caseId:id});
  await expect(section.getByTestId("admin-team-target-progress").filter({hasText:"E2E Target Team"})).toContainText("1 / 15 Sales");
  await expect(section.getByLabel("Team sales target",{exact:true})).toHaveValue("20");
  await section.getByRole("button",{name:"Save team target",exact:true}).click();
  await expect(section.getByTestId("admin-team-target-progress").filter({hasText:"E2E Target Team"})).toContainText("1 / 20 Sales");
  await section.getByLabel("Enabled",{exact:true}).uncheck();await section.getByRole("button",{name:"Save team target",exact:true}).click();
  await expect(section.getByTestId("admin-team-target-progress").filter({hasText:"E2E Target Team"})).toContainText("Target Not Set");
  for(const period of ["week","month"]){await section.getByLabel("Team target period").selectOption(period);await section.getByLabel("Team sales target",{exact:true}).fill("30");await section.getByRole("button",{name:"Save team target",exact:true}).click();await expect(section.getByTestId("admin-team-target-progress").filter({hasText:"E2E Target Team"})).toContainText("/ 30 Sales");}
});

for(const theme of ["normal","christmas"] as const)for(const width of [1920,3840])test(`${theme} raw team targets at ${width}, periods and live updates`,async({page},info)=>{
  await page.setViewportSize({width,height:width===1920?1080:2160});await streams(page);await publicData(page);
  await display(page,{slugs:TWO,values:{...DEFAULT_SETTINGS,arenaModes:{daily:true,weekly:true,monthly:true,teams:true,spin:true},arenaTheme:theme,teamsTabVisible:true,tickerEnabled:true,celebrationPopups:false}});
  let raw=8;
  await page.route("**/api/arena/teams?**",route=>{
    const period=new URL(route.request().url()).searchParams.get("period")??"day";
    const s=standings(period,{panthers:[[4.5,10]],sigma:[[5.5,10]]},TWO);
    return route.fulfill({json:{...s,teams:s.teams.map(t=>({...t,rawValidated:t.slug==="panthers"?raw:12,target:{target:period==="day"?15:period==="week"?30:60,enabled:true}}))}});
  });
  await page.goto("/?screen=teams");
  await page.getByRole("tab",{name:"Teams Arena",exact:true}).click();
  const panthers=page.locator('[data-testid="team-card"][data-team="panthers"]');
  await expect(panthers.getByTestId("team-target-sales")).toHaveText("8 / 15 Sales");
  await expect(panthers.getByTestId("team-submitted")).toHaveAttribute("data-value","10");
  for(const [label,target] of [["This Week",30],["This Month",60]] as const){await page.getByRole("tab",{name:label,exact:true}).click();await expect(panthers.getByTestId("team-target-sales")).toHaveText(`8 / ${target} Sales`);}
  await page.getByRole("tab",{name:"Today",exact:true}).click();raw=18;await event(page,"teams.updated");
  await expect(panthers.getByTestId("team-target-sales")).toHaveText("18 / 15 Sales");
  await expect(panthers.getByRole("progressbar")).toHaveAttribute("aria-valuenow","100");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const rect=await panthers.getByTestId("team-target-progress").boundingBox();const ticker=await page.getByTestId("live-ticker").boundingBox();expect(rect!.y+rect!.height).toBeLessThan(ticker!.y);
  await page.screenshot({path:info.outputPath(`${theme}-${width}.png`),animations:"disabled"});
});

test("all four original emojis resolve centrally and render in existing sale celebrations",async({page})=>{
  await streams(page);await publicData(page);await display(page,{slugs:TWO,values:{...DEFAULT_SETTINGS,arenaModes:{daily:true,weekly:true,monthly:true,teams:true,spin:true},celebrationPopups:true,teamsTabVisible:true}});
  await page.goto("/?screen=teams");await page.getByRole("tab",{name:"Teams Arena",exact:true}).click();await expect(page.getByTestId("team-card")).toHaveCount(2);
  for(const a of await inspectEmojiBatch()){
    const response=await page.request.get('/api/arena/agent-emojis?agent='+a.userCode);const {url}=await response.json();expect(url).toContain(a.sha256);
    const png=await page.request.get(url);expect(await png.body()).toEqual(a.bytes);
    const at=new Date().toISOString();
    await event(page,"sale.validated",{caseId:'e2e-emoji-'+a.userCode,userCode:a.userCode,closerName:a.name,validatedAt:at,firstSeenAt:at,storedAt:at,broadcastAt:at,source:"sse",team:{id:"team_sigma",slug:"sigma",name:"Team Sigma",color:"#126B46",logoUrl:"/teams/team-sigma.webp"}});
    await expect(page.getByAltText(a.name+" emoji").first()).toBeVisible();
    await expect.poll(()=>page.getByAltText(a.name+" emoji").first().evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBe(1254);
    await expect(page.getByTestId("team-celebration")).toBeHidden({timeout:20000});
  }
});

