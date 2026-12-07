import {test,expect} from "@playwright/test";
import {display,TWO} from "./teams-ui-helpers";
import {DEFAULT_SETTINGS} from "@/shared/settings/defaults";
for(const theme of ["normal","christmas"] as const)test(`Teams refinement ${theme}`,async({page})=>{
 await display(page,{slugs:TWO,values:{...DEFAULT_SETTINGS,arenaTheme:theme,arenaModes:{...DEFAULT_SETTINGS.arenaModes,teams:true},defaultArenaMode:"teams",teamsTabVisible:true,arenaCub:{...DEFAULT_SETTINGS.arenaCub,allowOnLiveArena:true}}});
 await page.route("**/api/arena/stream",r=>r.fulfill({contentType:"text/event-stream",body:"retry: 60000\n\nevent: ready\ndata: {}\n\n"}));
 await page.route("**/api/arena/summary?**",r=>r.fulfill({json:{ok:true,mode:"production",data:{range:{from:null,to:null},submitted:0,validated:0,rawValidated:0,closeRate:0,returned:0,rejected:0,activeClosers:0,premium:{total:0,average:0}}}}));
 await page.route("**/api/arena/closers?**",r=>r.fulfill({json:{ok:true,closers:[]}}));
 await page.route("**/api/arena/recent-sales?**",r=>r.fulfill({json:{ok:true,sales:[]}}));
 await page.goto("/?screen=teams");
 await page.getByRole("tab",{name:"Teams Arena"}).click();
 await expect(page.getByTestId("teams-screen")).toBeVisible();
 await expect(page.getByTestId("team-card")).toHaveCount(2);
 if(theme==="christmas"){
 await expect(page.getByTestId("cub-santa-beard")).toHaveCount(1);
 const tabBackground=await page.locator('[role="tab"][aria-selected="true"] > .absolute').evaluate(el=>getComputedStyle(el).backgroundImage);
 expect(tabBackground).toContain("18, 107, 70");
 const colors=await page.getByTestId("team-validated").evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).color));
 expect(colors).not.toContain("rgb(139, 92, 246)");
 } else await expect(page.getByTestId("cub-santa-beard")).toHaveCount(0);
 await page.screenshot({path:`test-results/christmas-refinement-${theme}.png`});
});
