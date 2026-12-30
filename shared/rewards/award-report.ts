import type { AwardRow, AwardStatus } from "@/backend/rewards/awards";

export const STATUS_LABEL: Record<AwardStatus | "superseded", string> = {
  paid: "Fulfilled / paid",
  earned: "Earned",
  pending_approval: "Pending approval",
  approved: "Approved",
  superseded: "Superseded",
  cancelled: "Cancelled",
  reversed: "Reversed",
};

export interface AwardReportFilters {
  /** Last business month included, YYYY-MM. */
  month: string;
  months: 1 | 3;
  kind: "all" | "daily" | "weekly" | "monthly";
  status: "all" | keyof typeof STATUS_LABEL;
  audience: "all" | "senior" | "junior";
  search: string;
  userCode: string;
  sort: "createdAt" | "period" | "agent" | "amount" | "status" | "kind" | "paidAt";
  direction: "asc" | "desc";
  page: number;
  pageSize: number;
}

type MoneyField = "amount" | "payableAmount" | "previousAmount" | "incrementAmount";
/** Money travels as fixed-scale PostgreSQL NUMERIC text, including in JSON. */
export type ReportAward = Omit<AwardRow, MoneyField> & Record<MoneyField, string> & {
  displayStatus: keyof typeof STATUS_LABEL;
  paidAt: string | null;
  periodLabel: string;
};

export interface AwardReport {
  filters: AwardReportFilters;
  years: number[];
  currentMonth: string;
  timezone: string;
  generatedAt: string;
  periodLabel: string;
  agents: Array<{ userCode: string; agentName: string }>;
  awards: ReportAward[];
  totals: {
    count: number;
    uniqueAgents: number;
    paidCount: number;
    supersededCount: number;
    cancelledCount: number;
    reversedCount: number;
    paid: string;
    paidPayable: string;
    outstanding: string;
    superseded: string;
    cancelled: string;
    reversed: string;
    cash: string;
  };
}

export function formatAmount(decimal: string): string {
  const [whole, fraction] = decimal.split(".");
  return BigInt(whole).toLocaleString("en-US") + (fraction && fraction !== "00" ? "." + fraction : "");
}
