import type { CelebrationTier, SoundCategory } from "@/shared/types";

export interface TierMeta {
  tier: CelebrationTier;
  label: string;
  /** Higher = more important. Used for queue ordering and visual scale. */
  priority: number;
  color: string;
  /** Duration multiplier against the base celebration duration. */
  durationFactor: number;
  /** Particle budget multiplier (scaled by quality + intensity). */
  particles: number;
  sound: SoundCategory;
  /** Whether this tier takes over the full screen (vs. hero/toast only). */
  fullscreen: boolean;
}

export const TIERS: Record<CelebrationTier, TierMeta> = {
  "daily-hero": { tier: "daily-hero", label: "Hero of the Day", priority: 0, color: "#FFC857", durationFactor: 1, particles: 1, sound: "special", fullscreen: true },
  sale: { tier: "sale", label: "Approved Sale", priority: 1, color: "#36E0B5", durationFactor: 0.9, particles: 0.35, sound: "sale", fullscreen: false },
  "spin-unlocked": { tier: "spin-unlocked", label: "Spin Unlocked", priority: 2, color: "#7568FF", durationFactor: 1, particles: 0.6, sound: "spinUnlocked", fullscreen: false },
  milestone: { tier: "milestone", label: "Target Milestone", priority: 3, color: "#27D5FF", durationFactor: 1.15, particles: 0.75, sound: "target", fullscreen: false },
  "top-performer": { tier: "top-performer", label: "New #1", priority: 4, color: "#FFC857", durationFactor: 1.25, particles: 0.85, sound: "special", fullscreen: false },
  "team-target": { tier: "team-target", label: "Team Target Completed", priority: 5, color: "#FFC857", durationFactor: 1.5, particles: 1, sound: "target", fullscreen: true },
  special: { tier: "special", label: "Special Achievement", priority: 6, color: "#FF8FD8", durationFactor: 1.5, particles: 1, sound: "special", fullscreen: true },
  // Admin-triggered ceremonies: their own views, length and sound (CelebrationOverlay / WeeklyTopCelebration / WeeklyTopTeamCelebration);
  // not in TIER_ORDER, so the Admin test-trigger list is unchanged.
  "weekly-top": { tier: "weekly-top", label: "Top Performer of the Week", priority: 7, color: "#FFC857", durationFactor: 1.9, particles: 1, sound: "special", fullscreen: true },
  "weekly-top-team": { tier: "weekly-top-team", label: "Weekly Top Team Performers", priority: 7, color: "#FFC857", durationFactor: 1.9, particles: 1, sound: "special", fullscreen: true },
};

/** Minimum total on-screen duration for a standard validated-sale celebration (~8s). */
export const NORMAL_SALE_CELEBRATION_MS = 8000;
/** Hard upper bound when extending for speech completion so a stalled TTS engine never hangs the queue. */
export const SALE_CELEBRATION_MAX_MS = 10500;

/** Central duration resolver for standard validated-sale celebrations (other tiers keep their own durations). */
export function saleCelebrationDurationMs(configuredSeconds: number): number {
  const configuredMs = Math.round(configuredSeconds * TIERS.sale.durationFactor * 1000);
  return Math.max(NORMAL_SALE_CELEBRATION_MS, configuredMs);
}

export const TIER_ORDER: CelebrationTier[] = ["sale", "spin-unlocked", "milestone", "top-performer", "team-target", "special"];
