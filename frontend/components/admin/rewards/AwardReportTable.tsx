"use client";

import { Fragment, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, Files } from "lucide-react";
import { formatAmount, STATUS_LABEL, type AwardReport, type AwardReportFilters, type ReportAward } from "@/shared/rewards/award-report";
import { cn } from "@/shared/utils";

type Status = ReportAward["status"];
const NEXT: Record<Status, Status[]> = {
  earned: ["pending_approval", "approved", "cancelled"],
  pending_approval: ["approved", "cancelled"],
  approved: ["paid", "cancelled"],
  paid: ["reversed"],
  reversed: [],
  cancelled: [],
};
const COLORS: Record<ReportAward["displayStatus"], string> = {
  paid: "bg-emerald-400/10 text-emerald-300",
  approved: "bg-sky-400/10 text-sky-200",
  earned: "bg-primary/10 text-secondary",
  pending_approval: "bg-orange-400/10 text-orange-200",
  cancelled: "bg-rose-400/10 text-rose-300",
  reversed: "bg-rose-400/10 text-rose-300",
  superseded: "bg-slate-300/10 text-slate-300",
};

const COLUMNS = [
  ["agent", "Agent", "17%"], ["kind", "Type / tier", "16%"], ["period", "Period", "13%"],
  ["amount", "Bonus", "13%"], ["status", "Status", "13%"], ["createdAt", "Awarded", "10%"], ["paidAt", "Paid date", "10%"],
] as const;
const muted = "mt-1 text-xs text-text-secondary";
const cell = "px-2 py-3 [overflow-wrap:anywhere]";

function emptyText(f: AwardReportFilters) {
  const kind = f.kind === "all" ? "" : f.kind + " ";
  const agent = f.userCode || f.search ? " for this agent" : "";
  return `No ${kind}bonus records found${agent} in the selected period.`;
}

function AuditDetails({ award: a, time }: { award: ReportAward; time: Intl.DateTimeFormat }) {
  return (
    <dl className="grid gap-5 border-l-2 border-primary bg-background/80 p-4 text-xs leading-relaxed text-text-secondary [overflow-wrap:anywhere] sm:grid-cols-3">
      <div>
        <dt className="font-semibold text-secondary">Award ID</dt>
        <dd className="select-all text-white">{a.id}</dd>
        <dd>{a.periodKey} · Award #{a.n}{a.programRevision && ` · Program revision ${a.programRevision}`}</dd>
        <dd>Threshold · {a.salesRequired} credits</dd>
        {a.triggerCaseId && <dd>Trigger case · {a.triggerCaseId}</dd>}
      </div>
      <div>
        <dt className="font-semibold text-secondary">Award history</dt>
        <dd>Awarded {time.format(new Date(a.createdAt))}</dd>
        {a.supersedesId && <dd>Upgraded from {a.supersedesId} ({a.currency} {formatAmount(a.previousAmount)})</dd>}
        {a.supersededBy && <dd>Superseded by {a.supersededByName} ({a.supersededBy}){a.supersededAt && ` · ${time.format(new Date(a.supersededAt))}`}</dd>}
        {a.recoveredBy && <dd>Recovered by {a.recoveredBy}{a.recoveredAt && ` · ${time.format(new Date(a.recoveredAt))}`}</dd>}
        {a.recoveryReason && <dd>{a.recoveryReason}</dd>}
      </div>
      <div>
        <dt className="font-semibold text-secondary">Recorded status</dt>
        <dd>{STATUS_LABEL[a.status]}{a.statusChangedAt && ` · ${time.format(new Date(a.statusChangedAt))}`}</dd>
        {a.statusChangedBy && <dd>{a.statusChangedBy}</dd>}
        {a.statusNote && <dd>{a.statusNote}</dd>}
        {a.rewardType === "cash" && <dd>Stored payable amount · {a.currency} {formatAmount(a.payableAmount)}</dd>}
      </div>
    </dl>
  );
}

interface Props {
  report: AwardReport;
  disabled: boolean;
  busy: string | null;
  change: (award: ReportAward, to: Status) => void;
  pick: (userCode: string) => void;
  sort: (column: AwardReportFilters["sort"]) => void;
}

export function AwardReportTable({ report, disabled, busy, change, pick, sort }: Props) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const { filters, awards, timezone } = report;
  const date = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, dateStyle: "medium" });
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="overflow-x-auto rounded-xl border border-white/10">
      <table className="w-full min-w-[1000px] table-fixed text-left text-[13px]" data-testid="award-history">
        <caption className="sr-only">Award history for {report.periodLabel}. Dates in {timezone}. Expand an agent row to see its award ID and audit details.</caption>
        <thead>
          <tr>
            {COLUMNS.map(([key, text, width]) => {
              const active = key === filters.sort;
              const Icon = active ? (filters.direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
              return (
                <th key={key} scope="col" style={{ width }} className="px-2 first:pl-4" aria-sort={active ? (filters.direction === "asc" ? "ascending" : "descending") : "none"}>
                  <button className={cn("flex items-center gap-1 py-3 text-left uppercase hover:text-white", active && "text-secondary")} onClick={() => sort(key)}>
                    {text}<Icon className="size-3 shrink-0" />
                  </button>
                </th>
              );
            })}
            <th scope="col" className="px-2">Action</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/5">
          {!awards.length && (
            <tr><td colSpan={8} className="px-4 py-12 text-center text-sm text-text-secondary">
              <Files className="mx-auto mb-3 size-7 text-primary" />
              {emptyText(filters)}
            </td></tr>
          )}
          {awards.map((a) => (
            <Fragment key={a.id}>
              <tr data-testid="award-row" data-effective={a.effective}>
                <td className={cell}>
                  <div className="flex items-center gap-1.5">
                    <button type="button" aria-label={`Audit details for ${a.agentName} · ${a.programName}`} aria-expanded={expanded === a.id}
                      className="shrink-0 rounded-md p-1 text-text-secondary hover:bg-white/10 hover:text-secondary" onClick={() => setExpanded(expanded === a.id ? null : a.id)}>
                      <ChevronDown className={cn("size-4", expanded === a.id && "rotate-180 text-secondary")} />
                    </button>
                    <button type="button" className="min-w-0 text-left font-semibold text-white hover:text-secondary" title={`Filter by ${a.userCode}`} onClick={() => pick(a.userCode)}>
                      {a.agentName}
                      <span className={cn(muted, "block font-normal")}>{a.userCode}</span>
                    </button>
                  </div>
                </td>
                <td className={cell}>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-secondary">{a.kind}</span>
                  <div className="mt-0.5 text-text-primary">{a.programName}</div>
                </td>
                <td className={cell}>
                  <div title={a.periodKey}>{a.periodLabel}</div>
                  <div className={muted}>{a.validatedAtAward} qualifying {a.validatedAtAward === 1 ? "credit" : "credits"}</div>
                </td>
                <td className={cn(cell, "tabular-nums")} data-testid="award-amount">
                  <span className={cn("font-semibold", a.effective ? "text-white" : "text-text-muted line-through")}>
                    {a.rewardType === "cash" ? `${a.currency} ${formatAmount(a.amount)}` : a.prizeLabel}
                  </span>
                  {a.supersedesId && <div className="mt-1 text-xs text-emerald-300">Upgrade +{formatAmount(a.incrementAmount)}</div>}
                  {a.supersededBy && <div className={muted}>Replaced by {a.supersededByName ?? "higher tier"}</div>}
                  {a.effective && a.rewardType === "cash" && a.payableAmount !== a.amount && <div className={muted}>Payable {formatAmount(a.payableAmount)}</div>}
                </td>
                <td className={cell}>
                  <span data-testid="award-status" className={cn("inline-block rounded-md px-2 py-1 text-xs font-semibold", COLORS[a.displayStatus])}>{STATUS_LABEL[a.displayStatus]}</span>
                  <div data-testid="award-source" className={muted}>
                    {a.source === "recovery" ? "Owner recovery" : a.recoveredBy ? "Automatic (Owner catch-up)" : "Automatic"}
                  </div>
                </td>
                <td className={cn(cell, "text-xs text-text-secondary")}>{date.format(new Date(a.createdAt))}</td>
                <td className={cn(cell, "text-xs text-text-secondary")}>{a.paidAt ? date.format(new Date(a.paidAt)) : "—"}</td>
                <td className={cn(cell, "text-xs text-text-muted")}>
                  {a.supersededBy ? "Closed" : NEXT[a.status].length ? (
                    <select aria-label="Change award status" value="" disabled={disabled || busy === a.id}
                      onChange={(e) => e.target.value && change(a, e.target.value as Status)}
                      className="w-full rounded-lg border border-white/10 bg-background px-1 py-1.5 text-xs text-white">
                      <option value="">Edit</option>
                      {NEXT[a.status].map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                    </select>
                  ) : "Final"}
                </td>
              </tr>
              {expanded === a.id && <tr><td colSpan={8}><AuditDetails award={a} time={time} /></td></tr>}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
