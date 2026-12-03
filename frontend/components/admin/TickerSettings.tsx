"use client";
import { useSettingsStore } from "@/frontend/stores/settings-store";
import { saveSettings } from "@/frontend/admin/global-settings";
import { TickerStrip } from "@/frontend/components/arena/LiveTicker";
export function TickerSettings() {
    const enabled = useSettingsStore(s => s.tickerEnabled), speed = useSettingsStore(s => s.tickerSpeed), modes = useSettingsStore(s => s.tickerModes);
    return <section className="space-y-4 rounded-xl border border-white/10 p-6"><h2 className="text-xl font-bold">Live Arena News Ticker</h2>
 <label className="flex gap-3"><input type="checkbox" checked={enabled} onChange={e => void saveSettings({ tickerEnabled: e.target.checked })}/>Enable ticker</label>
 <label className="flex gap-3">Speed: {speed} pixels/second<input type="range" min="20" max="100" value={speed} onChange={e => void saveSettings({ tickerSpeed: Number(e.target.value) })}/></label>
 <div className="flex gap-5">{(["daily", "weekly", "monthly", "teams", "spin"] as const).map(m => <label key={m}><input type="checkbox" checked={modes[m]} onChange={e => void saveSettings({ tickerModes: { ...modes, [m]: e.target.checked } })}/> {m}</label>)}</div>
 <TickerStrip preview speed={speed} items={[{ id: "sample", text: "SAMPLE DATA • Alex Example closed a sale • Daily target: 20 credits • 8 credits remaining" }]}/>
 </section>;
}
