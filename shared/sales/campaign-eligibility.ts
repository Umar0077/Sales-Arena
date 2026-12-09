/** Existing SafeQuote feed identity used by the production Daily Arena mapper. */
export const SAFEQUOTE_CAMPAIGN = { id: "cmp_fe", name: "Final Expense" } as const;

/** No selection means all campaigns; otherwise require an exact source campaign match. */
export function matchesLeaderboardCampaign(selected: string | null | undefined, source: string | null | undefined): boolean {
  return !selected || selected === source;
}
