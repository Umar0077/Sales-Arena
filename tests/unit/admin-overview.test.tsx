// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import Overview from "@/app/admin/(panel)/page";
import { mapClosersToCloserRows } from "@/backend/safequote/mapper";
import { SafeQuoteCloserItemSchema } from "@/backend/safequote/schemas";
import { withCredits } from "@/backend/sales/credited-metrics";

vi.mock("recharts", () => {
  const Chart = ({data}: {data: {sales:number}[]}) => <output>{data.reduce((n,p)=>n+p.sales,0)}</output>;
  return { ResponsiveContainer: ({children}:{children:React.ReactNode})=>children, AreaChart: Chart, BarChart: Chart, Area: "g", Bar: "g", XAxis:"g", YAxis:"g", Tooltip:"g" };
});
vi.mock("@/frontend/components/admin/AdminLiveSync",()=>({useAdminSync:()=>0}));
vi.mock("@/frontend/stores/settings-store",()=>({useSettingsStore:(select:(s:{businessTimezone:string;weekStartDay:number})=>unknown)=>select({businessTimezone:"Asia/Karachi",weekStartDay:1})}));
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

it.each([[0.5],[0.5,0.5],[0.5,1],[1.5],[0.75],[0.5,0.5,0.5,1,1]].map(weights=>({weights})))("shows actual sales for $weights across all Overview tabs",async({weights})=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-18T20:00:00+05:00"));
  const rawValidated=weights.length, validated=weights.reduce((a,b)=>a+b);
  const row=withCredits(SafeQuoteCloserItemSchema.parse({name:"Test Closer",userCode:"CLS-A",submitted:10,validated:rawValidated,closeRate:0}),{rawValidated,validated});
  const closers=mapClosersToCloserRows([row]);
  expect(closers[0].counts.validated).toBe(validated);
  const sale={id:"sale_1",status:"approved",approvedAt:"2026-12-18T14:00Z"};
  const starts=new Set<string>();
  vi.stubGlobal("fetch",async(path:string)=>{
    const url=new URL(path,"http://localhost");
    const today=url.searchParams.get("to")==="2026-12-18";
    if(today)starts.add(url.searchParams.get("from")!);
    const target={target:10};
    return {ok:true,status:200,json:async()=>({ok:true,targets:{day:target,week:target,month:target},closers,
      sales:[sale,sale,{...sale,id:"pending",status:"pending"}],
      data:{...row,activeClosers:1,rawValidated:today?rawValidated:0},
      hourlyValidated:url.searchParams.has("hourly")?[rawValidated,...Array(23).fill(0)]:undefined})};
  });
  const host=document.createElement("div"), root=createRoot(host);
  const read=(id:string)=>host.querySelector(`[data-testid="${id}"]`)?.textContent;
  try {
    await act(async()=>root.render(<Overview/>));
    for(const [index,start] of ["2026-12-18","2026-12-14","2026-12-01"].entries()){
      if(index)await act(async()=>host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index].click());
      await act(async()=>{await vi.advanceTimersByTimeAsync(10);});
      expect(starts.has(start)).toBe(true);
      expect(read("ov-validated")).toBe(String(rawValidated));
      expect(read("ov-completed")).toBe(String(rawValidated));
      expect(read("ov-remaining")).toBe(String(10-rawValidated));
      expect(read("ov-percent")).toBe(rawValidated*10+"%");
      expect(read("ov-submitted")).toBe("10");
      expect(host.querySelector('[data-testid="ov-top-closers"] li span:last-child')?.textContent).toBe(String(rawValidated));
      expect(host.querySelector("output")?.textContent).toBe(String(rawValidated));
      if(!index)expect(host.querySelectorAll('[data-testid="ov-latest-sales"] li')).toHaveLength(1);
    }
  } finally {await act(async()=>root.unmount());}
});
