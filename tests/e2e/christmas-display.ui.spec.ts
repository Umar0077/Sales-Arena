import { test, expect, type Page } from "@playwright/test";
import { display, TWO } from "./teams-ui-helpers";
import { DEFAULT_SETTINGS } from "@/shared/settings/defaults";
import { DEFAULT_CUB } from "@/shared/cub/config";
import { ALWAYS_ON } from "./cub-helpers";

async function fixture(page: Page, theme: "normal" | "christmas", extra = {}) {
  // Every API request is fulfilled locally: no database, settings writes or external sales API.
  await page.route("**/api/**", r=>r.fulfill({json:{ok:true,awards:[],winners:[],agents:[],programs:[],rewards:[],spins:[]}}));
  await display(page,{slugs:TWO,values:{...DEFAULT_SETTINGS,arenaTheme:theme,christmasSnowfall:"medium",
    tickerEnabled:true,quality:"high",motion:"full",celebrationPopups:false,teamsTabVisible:true,
    arenaModes:{daily:true,weekly:true,monthly:true,teams:true,spin:true},
    arenaCub:{...DEFAULT_CUB,...ALWAYS_ON,allowOnLiveArena:true,screens:{daily:true,weekly:true,monthly:true,teams:true,spin:false}},...extra}});
  await page.route("**/api/arena/stream",r=>r.fulfill({contentType:"text/event-stream",body:"retry: 60000\n\nevent: ready\ndata: {}\n\n"}));
  const summary={range:{from:null,to:null},submitted:20,validated:12,rawValidated:12,closeRate:60,returned:1,rejected:1,activeClosers:2,premium:{total:1200,average:100}};
  const closers=["Fictional Agent A","Fictional Agent B"].map((name,i)=>({agent:{id:`fixture-${i}`,name,initials:i?"FB":"FA",teamId:"fe",campaignId:"demo",active:true,title:"Closer",hue:45+i*40,joinedAt:"2026-12-01T00:00:00Z",userCode:`FIX-${i}`},code:`FIX-${i}`,teamId:"fe",counts:{submitted:10,validated:7-i*2,pending:0,rejected:0,duplicate:0},rate:70-i*20,rank:i+1}));
  await page.route("**/api/arena/summary**",r=>r.fulfill({json:{ok:true,mode:"production",data:summary}}));
  await page.route("**/api/arena/closers**",r=>r.fulfill({json:{ok:true,closers}}));
  await page.route("**/api/arena/recent-sales**",r=>r.fulfill({json:{ok:true,sales:[]}}));
  await page.route("**/api/arena/awards",r=>r.fulfill({json:{ok:true,awards:[],summary:{daily:{earned:0,count:0,currency:"PKR"},weekly:{earned:0,count:0,currency:"PKR"},monthly:{earned:0,count:0,currency:"PKR"}}}}));
}

async function purplePaint(page: Page) {
  return page.locator('[data-arena-theme="christmas"]').first().evaluate(root=>{
    const issues:string[]=[];
    const purple=(value:string)=>[...value.matchAll(/rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)(?:[, /]+([.\d]+))?\)/g)].some(m=>{
      if(m[4]!==undefined && +m[4]===0)return false;
      const [r,g,b]=[+m[1]/255,+m[2]/255,+m[3]/255];const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;
      if(d<.06||max<.18||d/max<.2)return false;
      let h=max===r?((g-b)/d)%6:max===g?(b-r)/d+2:(r-g)/d+4;h=(h*60+360)%360;
      return h>=245 && h<=305;
    });
    for(const el of root.querySelectorAll<HTMLElement>("*")){
      const rect=el.getBoundingClientRect();if(!rect.width||!rect.height)continue;
      for(const pseudo of [null,"::before","::after"]){
        const s=getComputedStyle(el,pseudo);
        if(s.visibility==="hidden"||s.opacity==="0"||(pseudo&&(s.content==="none"||s.content==="normal")))continue;
        for(const key of ["color","backgroundColor","backgroundImage","borderTopColor","boxShadow","textShadow"] as const){
          if(purple(s[key]))issues.push(`${el.getAttribute("data-testid")||el.className} ${pseudo||""} ${key}: ${s[key]}`);
        }
      }
    }
    return [...new Set(issues)].slice(0,30);
  });
}

for(const width of [1366,1920,3840])for(const theme of ["normal","christmas"] as const){
  test(`public ${theme} display at ${width}`,async({page},testInfo)=>{
    await page.setViewportSize({width,height:width===1366?768:width===1920?1080:2160});
    const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
    await fixture(page,theme);
    await page.goto("/?screen=daily");
    for(const [screen,label] of [["daily","Daily Arena"],["weekly","Weekly Arena"],["monthly","Monthly Arena"],["teams","Teams Arena"]]){
      await page.getByRole("tab",{name:label,exact:true}).click();
      if(screen!=="teams")await expect(page.getByRole("heading",{name:screen==="daily"?"Today's Bonus Floor":screen==="weekly"?"This Week's Race":"This Month's Championship",exact:true})).toBeVisible();
      await expect(page.getByTestId("live-ticker")).toBeVisible();
      await expect(page.locator(screen==="teams"?'[data-testid="teams-screen"]':".ac-kpi").first()).toBeVisible();
      if(screen==="teams")await expect(page.getByTestId("team-card")).toHaveCount(2);
      const metrics=await page.getByTestId("live-ticker").evaluate(el=>({height:el.getBoundingClientRect().height,font:parseFloat(getComputedStyle(el).fontSize),reserved:parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--arena-ticker-height"))}));
      expect(metrics.reserved).toBeCloseTo(metrics.height,1);
      if(theme==="christmas"){
        expect(metrics.height).toBeGreaterThanOrEqual(64);expect(metrics.font).toBeGreaterThanOrEqual(22);
        await expect(page.locator(".xmas-flake")).toHaveCount(72);
        expect(await purplePaint(page)).toEqual([]);
      }else{
        expect(metrics.height).toBe(48);expect(metrics.font).toBe(18);
        await expect(page.locator(".xmas-flake")).toHaveCount(0);
        expect(await page.locator('[data-arena-theme="normal"]').first().evaluate(el=>getComputedStyle(el).getPropertyValue("--color-primary").trim().toLowerCase())).toBe("#7568ff");
      }
      const overflow=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,
        elements:[...document.querySelectorAll("body *")].filter(el=>el.getBoundingClientRect().right>innerWidth+1).slice(0,15).map(el=>({tag:el.tagName,cls:el.getAttribute("class"),right:el.getBoundingClientRect().right}))}));
      expect(overflow.scroll,JSON.stringify(overflow)).toBeLessThanOrEqual(overflow.width);
      await page.screenshot({path:testInfo.outputPath(`${theme}-${screen}-${width}.png`),animations:"disabled"});
    }
    await expect(page.getByTestId("arena-cub")).toBeVisible();
    if(theme==="christmas"){
      const beard=page.getByTestId("cub-santa-beard");await expect(beard).toBeVisible();
      const box=await beard.evaluate(el=>{const b=(el as unknown as SVGGraphicsElement).getBBox();return {width:b.width,height:b.height};});
      expect(box.width).toBeGreaterThan(70);expect(box.height).toBeGreaterThan(50);
      const overlaps=await page.evaluate(()=>{
        const cub=document.querySelector('[data-testid="arena-cub"]')!.getBoundingClientRect();
        const ticker=document.querySelector('[data-testid="live-ticker"]')!.getBoundingClientRect();
        return cub.bottom>ticker.top+1;
      });expect(overlaps).toBe(false);
    }else await expect(page.getByTestId("cub-santa-beard")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test("Christmas lite and reduced motion stay bounded",async({page})=>{
  await fixture(page,"christmas",{quality:"performance",motion:"reduced"});
  await page.goto("/?screen=daily");
  await expect(page.locator(".xmas-flake")).toHaveCount(14);
  expect(await page.locator(".xmas-flake").first().evaluate(el=>getComputedStyle(el).animationName)).toBe("none");
  expect(await page.locator(".arena-ticker-track").evaluate(el=>getComputedStyle(el).animationName)).toBe("none");
});
