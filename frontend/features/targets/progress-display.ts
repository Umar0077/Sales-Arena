/** Display-only target progress for the Admin Sales & Performance card (never feeds eligibility or payouts). */
export interface TargetStatusDisplay {
  /** A valid positive target exists. */
  isSet: boolean;
  /** Whole percent for the bar, clamped to 0–100 (0 when no target is set). */
  percent: number;
  /** Text for the big number: "42%" or "Not set". */
  label: string;
  /** Text for the small caption under the sales count. */
  targetText: string;
}

export function targetStatusDisplay(credited: unknown, goal: unknown): TargetStatusDisplay {
  const target = typeof goal === "number" && Number.isFinite(goal) && goal > 0 ? goal : null;
  if (target === null) return { isSet: false, percent: 0, label: "Not set", targetText: "Target: not set" };
  const done = typeof credited === "number" && Number.isFinite(credited) && credited > 0 ? credited : 0;
  const percent = Math.min(100, Math.max(0, Math.round((done / target) * 100)));
  return { isSet: true, percent, label: `${percent}%`, targetText: `Target: ${target} sales` };
}
