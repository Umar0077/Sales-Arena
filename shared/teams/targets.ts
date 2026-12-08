import { targetProgress, type TargetPeriod } from "@/shared/live/targets";

export interface TeamTarget {
  id: string;
  teamId: string;
  periodType: TargetPeriod;
  target: number;
  effectiveFrom: string;
  enabled: boolean;
  note: string | null;
  createdAt: string;
  createdBy: string | null;
}

/** Never substitute weighted credits when the authoritative transaction count is unavailable. */
export function teamTargetProgress(rawValidated: number | undefined, target: Pick<TeamTarget, "target" | "enabled"> | null | undefined) {
  if (rawValidated === undefined || !Number.isSafeInteger(rawValidated) || rawValidated < 0) return null;
  return targetProgress(rawValidated, target?.enabled ? target.target : null);
}
