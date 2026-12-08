// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import manifest from "@/assets/agent-emoji-batch-2026-12/manifest.json";
import { CubCharacter } from "@/frontend/components/cub/CubCharacter";
import { AgentEmoji } from "@/frontend/components/celebrations/AgentEmoji";
import { useSettingsStore } from "@/frontend/stores/settings-store";

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
it.each(manifest.entries)("$name uses its verified code in the mascot banner and shared emoji renderer",async entry=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("matchMedia",vi.fn(()=>({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn(),addListener:vi.fn(),removeListener:vi.fn()})));
  useSettingsStore.setState({quality:"performance",motion:"reduced"});
  const url='/api/arena/agent-emojis/'+entry.sha256;
  const fetcher=vi.fn(async()=>({ok:true,json:async()=>({url})}));vi.stubGlobal("fetch",fetcher);
  const host=document.createElement("div");document.body.append(host);const root=createRoot(host);
  try{
    await act(async()=>{root.render(<><CubCharacter sale={{caseId:"local-test",agentName:entry.name,userCode:entry.userCode,validatedAt:"2026-12-08T18:00:00Z"}}/><AgentEmoji agentId={entry.userCode} name={entry.name}/></>);});
    expect(fetcher.mock.calls.length).toBe(2);
    for(const call of fetcher.mock.calls as unknown as Array<[string]>)expect(call[0]).toBe('/api/arena/agent-emojis?agent='+entry.userCode);
    expect(host.querySelector('[data-testid="cub-sale-banner"] img')?.getAttribute("src")).toBe(url);
    expect(host.querySelectorAll(`img[src="${url}"]`)).toHaveLength(2);
  }finally{await act(async()=>root.unmount());host.remove();}
});
