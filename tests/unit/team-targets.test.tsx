// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { TeamTargetProgress } from "@/frontend/components/arena/teams/TeamTargetProgress";
import { TeamTargets } from "@/frontend/components/admin/teams/TeamTargets";
import { ArenaThemeScope } from "@/frontend/theme/arena-theme";
import { teamTargetProgress } from "@/shared/teams/targets";
import { validateTeamTarget } from "@/backend/targets/team-store";
import { useAdminSync } from "@/frontend/components/admin/AdminLiveSync";
import { businessToday } from "@/shared/time/business";
import { useSettingsStore } from "@/frontend/stores/settings-store";

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();});
it.each([0,5,15,18])("uses uncapped raw counts (%i), not half-credit rounding",raw=>{
  const p=teamTargetProgress(raw,{target:15,enabled:true})!;
  expect(p.completed).toBe(raw);expect(p.remaining).toBe(Math.max(0,15-raw));
  expect(teamTargetProgress(undefined,{target:15,enabled:true})).toBeNull();
});
it("renders raw progress above target, caps only the bar, and supports both themes",()=>{
  for(const theme of ["normal","christmas"] as const){
    const html=renderToStaticMarkup(<ArenaThemeScope theme={theme}><TeamTargetProgress rawValidated={18} target={{target:15,enabled:true}} color="#A61F32"/></ArenaThemeScope>);
    expect(html).toContain("18 / 15");expect(html).toContain("120%");expect(html).toContain("width:100%");expect(html).toContain("Remaining: 0 Sales");
  }
  expect(renderToStaticMarkup(<TeamTargetProgress rawValidated={5} target={{target:15,enabled:false}} color="#fff"/>)).toContain("Target Not Set");
});
it("rejects invalid targets, periods, dates and missing edit versions",()=>{
  const good={teamId:"panthers",periodType:"day",effectiveFrom:"2026-12-08",target:15,enabled:true,expectedVersion:null};
  expect(validateTeamTarget(good)).toMatchObject(good);
  for(const patch of [{target:1.5},{target:0},{target:"15"},{target:Infinity},{periodType:"year"},{effectiveFrom:"2026-02-30"},{enabled:"yes"},{expectedVersion:undefined}])expect(()=>validateTeamTarget({...good,...patch})).toThrow();
});
it("refreshes Admin progress on sales/team events without overwriting an unsaved edit, then saves a versioned disable",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);vi.useFakeTimers();
  const date=businessToday({timezone:useSettingsStore.getState().businessTimezone||"America/New_York",weekStartDay:1});
  let completed=8;
  const fetcher=vi.fn(async(_url:unknown,init?:RequestInit)=>({ok:true,status:200,json:async()=>init?.method==="PUT"?{ok:true}:{ok:true,period:"day",date,from:date,to:date,timezone:"America/New_York",history:[],teams:[{id:"p",name:"Panthers",rawValidated:completed,version:null,target:null}]}}));
  vi.stubGlobal("fetch",fetcher);
  const host=document.createElement("div");document.body.append(host);const root=createRoot(host);
  try{
    await act(async()=>{root.render(<TeamTargets/>);});await act(async()=>{await vi.advanceTimersByTimeAsync(300);});
    const input=host.querySelector<HTMLInputElement>('[aria-label="Team sales target"]')!;
    await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"15");input.dispatchEvent(new Event("input",{bubbles:true}));});
    completed=12;await act(async()=>{useAdminSync.getState().bump("salesRev");});await act(async()=>{await vi.advanceTimersByTimeAsync(300);});
    expect(host.textContent).toContain("12 Sales");expect(input.value).toBe("15");
    await act(async()=>{host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();});
    await act(async()=>{[...host.querySelectorAll("button")].find(b=>b.textContent==="Save team target")!.click();});
    const put=fetcher.mock.calls.find(([,i])=>i?.method==="PUT")!;
    expect(JSON.parse(put[1]!.body as string)).toMatchObject({teamId:"p",target:15,enabled:false,expectedVersion:null});
  }finally{await act(async()=>root.unmount());host.remove();}
});
