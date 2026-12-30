"use client";

import { useEffect, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, CircleCheck, CircleOff, Clock3, Download, Layers, LoaderCircle, ReceiptText, RotateCcw, Search, Users } from "lucide-react";
import { adminApi } from "@/frontend/components/admin/admin-api";
import { Notice } from "@/frontend/components/admin/spins/shared";
import { GhostButton, PrimaryButton, inputClass } from "@/frontend/components/admin/ui";
import { useAdminSync } from "@/frontend/components/admin/AdminLiveSync";
import { formatAmount, STATUS_LABEL, type AwardReport, type AwardReportFilters, type ReportAward } from "@/shared/rewards/award-report";
import { cn } from "@/shared/utils";
import { AwardReportTable } from "./AwardReportTable";
import { RecoveryPanel } from "./RecoveryPanel";

const ENDPOINT = "/api/admin/awards/report";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const PRESETS = [["this", "This month"], ["previous", "Previous month"], ["three", "Last 3 months"], ["custom", "Custom month"]] as const;
type Preset = (typeof PRESETS)[number][0];
const INITIAL: AwardReportFilters = {
  month: "", months: 1, kind: "all", audience: "all", status: "all", search: "", userCode: "",
  sort: "createdAt", direction: "desc", page: 1, pageSize: 25,
};
const field = cn(inputClass, "h-10 min-w-0 rounded-lg px-3 py-1.5");
const label = "grid min-w-0 gap-1.5 text-xs font-medium text-text-secondary";

function previousMonth(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}

function Summary({ totals: t }: { totals: AwardReport["totals"] }) {
  const cards = [
    { label: "Award records", value: t.count.toLocaleString("en-US"), icon: ReceiptText, color: "text-white" },
    { label: "Unique agents", value: t.uniqueAgents.toLocaleString("en-US"), icon: Users, color: "text-white" },
    { label: "Fulfilled / paid", value: formatAmount(t.paid), icon: CircleCheck, color: "text-emerald-300" },
    { label: "Earned / pending", value: formatAmount(t.outstanding), icon: Clock3, color: "text-secondary", id: "totals-outstanding" },
    { label: "Superseded", value: formatAmount(t.superseded), icon: Layers, color: "text-slate-300" },
    { label: "Cancelled", value: formatAmount(t.cancelled), icon: CircleOff, color: "text-rose-300" },
  ];
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2.5 @min-[480px]:grid-cols-3 @min-[980px]:grid-cols-6">
        {cards.map(({ label, value, icon: Icon, color, id }) => (
          <div key={label} className="rounded-xl border border-white/10 bg-gradient-to-br from-surface to-background px-3 py-3.5">
            <div className="flex items-center gap-2 text-xs font-medium text-text-secondary">
              <Icon className={cn("size-4 shrink-0", color)} />{label}
            </div>
            <div data-testid={id} className={cn("mt-2 tabular-nums font-bold tracking-tight [overflow-wrap:anywhere]", color, value.length > 10 ? "text-lg" : "text-xl")}>
              {value}
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs text-text-secondary">
        <span>Effective entitlement <b data-testid="totals-effective" className="text-white">PKR {formatAmount(t.cash)}</b></span>
        <span>{t.paidCount} marked paid · PKR {formatAmount(t.paidPayable)} payable on those awards</span>
        <span>PKR cash totals · Payment status is recorded by Admin.</span>
        {t.reversedCount > 0 && <span>Reversed · PKR {formatAmount(t.reversed)}</span>}
      </div>
    </div>
  );
}

export function AwardHistoryTab() {
  const awardsRev = useAdminSync((s) => s.awardsRev);
  const [filters, setFilters] = useState(INITIAL);
  const [preset, setPreset] = useState<Preset>("this");
  const [result, setResult] = useState<{ url: string; report?: AwardReport; error?: string }>();
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== "") query.set(key, String(value));
  }
  const url = `${ENDPOINT}?${query}`;
  const data = result?.report;
  const loading = result?.url !== url;
  const reload = () => setRefresh((v) => v + 1);

  useEffect(() => {
    // Coalesce typing and discard late responses after a filter change or live update.
    let active = true;
    const timer = setTimeout(async () => {
      const r = await adminApi<AwardReport>(url);
      if (!active) return;
      if (r.ok) setResult({ url, report: r.data });
      else setResult((old) => ({ url, report: old?.report, error: r.error }));
    }, filters.search ? 250 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [url, filters.search, refresh, awardsRev]);

  const update = (patch: Partial<AwardReportFilters>) => {
    setFilters((f) => ({ ...f, page: 1, ...patch }));
    setMsg(null);
  };
  const month = filters.month || data?.currentMonth || "";
  const years = [...new Set([...(data?.years ?? []), ...(data ? [Number(data.currentMonth.slice(0, 4)), Number(month.slice(0, 4))] : [])])].sort((a, b) => b - a);
  const choosePeriod = (key: Preset) => {
    if (!data) return;
    setPreset(key);
    update({ month: key === "custom" ? month : key === "previous" ? previousMonth(data.currentMonth) : "", months: key === "three" ? 3 : 1 });
  };
  const chooseMonth = (next: string) => {
    setPreset("custom");
    update({ month: next, months: 1 });
  };
  const searchAgent = (text: string) => {
    const exact = data?.agents.find((a) => a.userCode === text);
    update(exact ? { userCode: exact.userCode, search: "" } : { userCode: "", search: text });
  };

  const change = async (a: ReportAward, to: ReportAward["status"]) => {
    let note: string | null = "";
    if (to === "cancelled" || to === "reversed") {
      note = prompt(`Reason for marking this award ${STATUS_LABEL[to].toLowerCase()}`);
      if (!note?.trim()) return;
    }
    setBusy(a.id);
    const r = await adminApi(`/api/admin/awards/${encodeURIComponent(a.id)}`, { method: "PATCH", body: { status: to, note } });
    setBusy(null);
    if (!r.ok) return setMsg({ kind: "error", text: r.error });
    setMsg({ kind: "ok", text: `${a.agentName} · ${a.programName} → ${STATUS_LABEL[to]}.` });
    reload();
  };

  const exportPdf = async () => {
    if (!data || loading || result.error) return;
    setExporting(true);
    setMsg(null);
    try {
      // Pin the business month in case it changes between viewing and downloading.
      const params = new URLSearchParams(query);
      params.set("month", data.filters.month);
      params.set("format", "pdf");
      const response = await fetch(`${ENDPOINT}?${params}`, { credentials: "same-origin", cache: "no-store" });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/pdf")) {
        const body = await response.json().catch(() => null);
        setMsg({ kind: "error", text: body?.error || "Could not export this report. Refresh and try again." });
        return;
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download = `FE-Awards-${data.filters.month}${filters.months === 3 ? "-3months" : ""}-${filters.kind}-${filters.status}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {
      setMsg({ kind: "error", text: "Download failed. Check the connection and try again." });
    } finally {
      setExporting(false);
    }
  };

  const page = data?.filters.page ?? filters.page;
  const count = data?.totals.count ?? 0;
  const pages = Math.max(1, Math.ceil(count / filters.pageSize));
  return (
    <section className="@container min-w-0 space-y-5 rounded-2xl border border-white/10 bg-elevated/80 p-4 lg:p-5" data-testid="award-report">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="rounded-xl border border-primary/30 bg-primary/10 p-2.5 text-secondary"><CalendarDays className="size-5" /></span>
          <div>
            <h2 className="font-heading text-xl font-bold text-white">Award history</h2>
            <p className="mt-0.5 text-xs text-text-secondary">{data?.periodLabel ?? "Reporting period"}{data && ` · ${data.timezone}`}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 has-[[data-testid=recovery-panel]]:w-full">
          <RecoveryPanel onCreated={reload} />
          <PrimaryButton type="button" data-testid="report-export" disabled={!data || loading || !!result?.error || exporting} onClick={() => void exportPdf()}>
            {exporting ? <LoaderCircle className="size-4 animate-spin" /> : <Download className="size-4" />}
            {exporting ? "Preparing PDF…" : "Export PDF"}
          </PrimaryButton>
        </div>
      </div>

      <form className="space-y-3 rounded-xl border border-white/10 bg-background/50 p-3.5" onSubmit={(e) => { e.preventDefault(); reload(); }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Quick periods" className="flex flex-wrap gap-1">
            {PRESETS.map(([key, text]) => (
              <button key={key} type="button" disabled={!data} data-testid={`report-${key}`} aria-pressed={preset === key} onClick={() => choosePeriod(key)}
                className={cn("rounded-lg border px-2.5 py-2 text-sm font-medium transition-colors", preset === key ? "border-primary/40 bg-primary/10 text-secondary" : "border-transparent text-text-secondary hover:bg-white/5 hover:text-white")}>
                {text}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <select aria-label="Month" data-testid="report-month" disabled={!data} className={cn(field, "w-auto")} value={month.slice(5)} onChange={(e) => chooseMonth(`${month.slice(0, 4)}-${e.target.value}`)}>
              {MONTHS.map((name, i) => <option key={name} value={String(i + 1).padStart(2, "0")}>{name}</option>)}
            </select>
            <select aria-label="Year" data-testid="report-year" disabled={!data} className={cn(field, "w-auto")} value={month.slice(0, 4)} onChange={(e) => chooseMonth(`${e.target.value}-${month.slice(5)}`)}>
              {years.map((year) => <option key={year}>{year}</option>)}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 items-end gap-2.5 @min-[530px]:grid-cols-3 @min-[940px]:grid-cols-[1fr_1.4fr_1fr_2fr_auto_auto]">
          <label className={label}>Bonus type
            <select className={field} data-testid="report-kind" value={filters.kind} onChange={(e) => update({ kind: e.target.value as AwardReportFilters["kind"] })}>
              <option value="all">All types</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
            </select>
          </label>
          <label className={label}>Award status
            <select className={field} data-testid="report-status" value={filters.status} onChange={(e) => update({ status: e.target.value as AwardReportFilters["status"] })}>
              <option value="all">All statuses</option>
              {Object.entries(STATUS_LABEL).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
            </select>
          </label>
          <label className={cn(label, "col-span-2 @min-[530px]:col-span-1")}>Audience
            <select className={field} data-testid="report-audience" value={filters.audience} onChange={(e) => update({ audience: e.target.value as AwardReportFilters["audience"] })}>
              <option value="all">All agents</option><option value="senior">Senior</option><option value="junior">Junior</option>
            </select>
          </label>
          <label className={cn(label, "col-span-2 @min-[530px]:col-span-1")}>Agent name or code
            <input type="search" list="award-agents" className={field} placeholder="Search all agents" data-testid="report-agent" autoComplete="off" maxLength={128}
              value={filters.userCode || filters.search} onChange={(e) => searchAgent(e.target.value)} />
          </label>
          <datalist id="award-agents">{data?.agents.map((a) => <option key={a.userCode} value={a.userCode}>{a.agentName}</option>)}</datalist>
          <GhostButton type="submit" className="h-10 rounded-lg border-primary/40 text-secondary" data-testid="report-search"><Search className="size-4" />Search</GhostButton>
          <button type="button" className="flex h-10 items-center justify-center gap-1.5 px-2 text-sm font-medium text-text-secondary hover:text-white" data-testid="report-reset"
            onClick={() => { setPreset("this"); update(INITIAL); reload(); }}><RotateCcw className="size-3.5" />Reset filters</button>
        </div>
      </form>

      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {result?.error && !loading && <Notice kind="error">{result.error} <button className="underline" onClick={reload}>Retry</button></Notice>}
      {!data && !result?.error && <p role="status" className="text-sm text-text-secondary">Loading award history…</p>}
      {data && !result?.error && (
        <div className={cn("space-y-4", loading && "opacity-60")} aria-busy={loading}>
          <Summary totals={data.totals} />
          <AwardReportTable report={data} disabled={loading} busy={busy} change={change} pick={searchAgent}
            sort={(sort) => update({ sort, direction: filters.sort === sort && filters.direction === "asc" ? "desc" : "asc" })} />
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
            <div className="flex items-center gap-3">
              <span aria-live="polite">{count ? `${(page - 1) * filters.pageSize + 1}–${Math.min(page * filters.pageSize, count)} of ${count} awards` : "0 awards"}</span>
              <select aria-label="Rows per page" className={cn(field, "h-8 w-auto px-2 text-xs")} value={filters.pageSize} onChange={(e) => update({ pageSize: Number(e.target.value) })}>
                {[10, 25, 50, 100].map((size) => <option key={size} value={size}>{size} per page</option>)}
              </select>
            </div>
            <div className="flex items-center gap-3">
              <GhostButton data-testid="report-prev" aria-label="Previous page" className="size-8 rounded-lg p-0" disabled={loading || page <= 1} onClick={() => update({ page: page - 1 })}><ChevronLeft className="size-4" /></GhostButton>
              Page {page} of {pages}
              <GhostButton data-testid="report-next" aria-label="Next page" className="size-8 rounded-lg p-0" disabled={loading || page >= pages} onClick={() => update({ page: page + 1 })}><ChevronRight className="size-4" /></GhostButton>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
