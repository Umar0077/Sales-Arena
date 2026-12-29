"use client";

import { useState } from "react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { Archive, CloudDownload, LoaderCircle, RotateCcw } from "lucide-react";
import { adminApi } from "./admin-api";
import { GhostButton, PrimaryButton } from "./ui";
import { cn } from "@/shared/utils";

type Feedback = { kind: "ok" | "error"; text: string };

export function FetchAgentsButton({ testId, onResult }: {
  testId: string;
  onResult: (message: Feedback, created: number) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const fetchAgents = async () => {
    setBusy(true);
    try {
      const result = await adminApi<{ sync: { discovered: number; created: number } }>("/api/admin/agents/sync", { method: "POST" });
      if (!result.ok) return await onResult({ kind: "error", text: result.error }, 0);
      const { discovered, created } = result.data.sync;
      const summary = created
        ? `Added ${created} new ${created === 1 ? "agent" : "agents"} to Unassigned.`
        : "No new agents found.";
      await onResult({ kind: "ok", text: `${summary} Checked ${discovered} verified SafeQuote ${discovered === 1 ? "closer" : "closers"}.` }, created);
    } finally {
      setBusy(false);
    }
  };
  return (
    <PrimaryButton data-testid={testId} className="px-3.5 py-2 text-sm" onClick={fetchAgents} disabled={busy} aria-busy={busy}>
      {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}
      {busy ? "Checking SafeQuote…" : "Fetch from SafeQuote"}
    </PrimaryButton>
  );
}

export function RosterTabs({ archived, activeCount, archivedCount, onChange }: {
  archived: boolean;
  activeCount: number;
  archivedCount: number;
  onChange: (archived: boolean) => void;
}) {
  return (
    <div className="inline-flex gap-1 rounded-xl border border-white/10 bg-black/15 p-1" role="group" aria-label="Agent status">
      {[false, true].map((value) => (
        <button key={String(value)} type="button" aria-pressed={archived === value} onClick={() => onChange(value)}
          className={cn("flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
            archived === value ? "bg-primary text-white" : "text-text-secondary hover:text-white")}>
          {value ? "Archived" : "Active"}
          <span className="rounded-md bg-black/10 px-1.5 py-0.5 tabular-nums">{value ? archivedCount : activeCount}</span>
        </button>
      ))}
    </div>
  );
}

export function AgentStatusButton({ userCode, name, teamId, active, onSaved, disabled }: {
  userCode: string;
  name: string;
  teamId: string | null;
  active: boolean;
  onSaved: (message: Feedback) => Promise<void>;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const action = active ? "Archive" : "Restore";
  const Icon = active ? Archive : RotateCcw;
  const save = async () => {
    setBusy(true);
    const r = await adminApi<{ membershipEndsOn: string | null }>("/api/admin/agents/status", {
      method: "PATCH",
      body: active ? { userCode, active: false, expectedTeamId: teamId } : { userCode, active: true },
    });
    if (!r.ok) {
      setError(r.error);
      setBusy(false);
      return;
    }
    setOpen(false);
    const end = r.data.membershipEndsOn;
    await onSaved({ kind: "ok", text: active
      ? `${name} archived.${end ? ` Team membership ends on ${end}.` : ""} You can restore this agent from Archived.`
      : `${name} restored to the active roster.` });
    setBusy(false);
  };
  return (
    <AlertDialog.Root open={open} onOpenChange={(next) => { if (!busy) { setOpen(next); setError(""); } }}>
      <AlertDialog.Trigger asChild>
        <GhostButton disabled={busy || disabled} aria-label={`${action} ${name}`} className="px-2.5 py-1 text-xs" data-testid={active ? "archive-agent" : "restore-agent"}>
          <Icon className="h-3.5 w-3.5" /> {action}
        </GhostButton>
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm" />
        <AlertDialog.Content className="fixed left-1/2 top-1/2 z-[101] max-h-[90dvh] w-[min(28rem,92vw)] -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-2xl border border-white/15 bg-elevated p-6 shadow-2xl">
          <div>
            <AlertDialog.Title className="break-words font-heading text-lg font-bold text-white">{action} {name}?</AlertDialog.Title>
            <p className="break-all font-mono text-xs text-text-muted">{userCode}</p>
          </div>
          <AlertDialog.Description className="text-sm leading-relaxed text-text-secondary">
            {active
              ? `This removes the agent from the active roster now. ${teamId ? "Team membership ends next business day so today's sales stay with the team. " : ""}Sales, rewards and spin history are preserved. Fetching from SafeQuote will keep this agent archived.`
              : "This returns the agent to Unassigned. Earlier team assignments stay in history. If a membership still covers today, a new one can start next business day."}
          </AlertDialog.Description>
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <AlertDialog.Cancel asChild><GhostButton disabled={busy}>Cancel</GhostButton></AlertDialog.Cancel>
            <PrimaryButton disabled={busy} onClick={save} data-testid="agent-status-confirm">{busy ? "Saving…" : `${action} agent`}</PrimaryButton>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
