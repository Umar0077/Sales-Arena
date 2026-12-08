/**
 * SALES ARENA — core domain types.
 *
 * These interfaces are the contract between the UI and any data provider.
 * The demo ships with mock providers (see `frontend/mock-api` and `shared/mock-api`), but a production
 * implementation only needs to satisfy the same shapes.
 */

export type ID = string;
export type ISODate = string;

export interface Campaign {
  id: ID;
  name: string;
  /** Hex colour used for chips and charts. */
  color: string;
  product: string;
}

export interface Team {
  id: ID;
  name: string;
  color: string;
  campaignId: ID;
  leadName: string;
  active: boolean;
}

export interface Agent {
  id: ID;
  name: string;
  initials: string;
  teamId: ID;
  campaignId: ID;
  active: boolean;
  title: string;
  /** Avatar gradient hue (0–360). */
  hue: number;
  joinedAt: ISODate;
  /** Safe Quote userCode (live data only). Server spin APIs are keyed by it. */
  userCode?: string;
}

/** "approved" = validated sale. All other statuses are submitted leads that never earn spins. */
export type SaleStatus = "approved" | "pending" | "rejected" | "duplicate";
export type SaleSource = "seed" | "demo-simulator" | "integration-preview" | "safequote-api";

export interface Sale {
  id: ID;
  agentId: ID;
  teamId: ID;
  campaignId: ID;
  status: SaleStatus;
  product: string;
  value: number;
  createdAt: ISODate;
  approvedAt: ISODate | null;
  source: SaleSource;
  carrier?: string;
  state?: string;
  coverage?: string | number;
  closerName?: string;
  closerCode?: string;
}

export type TargetPeriod = "daily" | "weekly";

export interface TargetRule {
  id: ID;
  /** `null` means the default rule applied to teams without a specific rule. */
  teamId: ID | null;
  /** Approved sales required to earn one spin credit. */
  salesPerSpin: number;
  period: TargetPeriod;
  enabled: boolean;
  /** Team-level approved sales target per day. */
  teamDailyTarget: number;
  /** Individual agent target per day. */
  agentDailyTarget: number;
}

export interface SpinCredit {
  agentId: ID;
  earned: number;
  bonus: number;
  used: number;
  available: number;
  /** Approved sales counted towards the current rule period. */
  periodSales: number;
  salesPerSpin: number;
  /** Sales still needed for the next credit (null when targets are disabled). */
  salesToNext: number | null;
  ruleEnabled: boolean;
}

export type RewardIcon =
  | "trophy"
  | "gift"
  | "package"
  | "headphones"
  | "badge"
  | "sparkles"
  | "coffee"
  | "ticket"
  | "star"
  | "crown"
  | "rocket"
  | "medal";

export interface Reward {
  id: ID;
  title: string;
  description: string;
  icon: RewardIcon;
  color: string;
  active: boolean;
  /** `null` = unlimited. */
  quantity: number | null;
  /** Relative selection weight for the simulated selector. */
  weight: number;
  order: number;
}

export type SpinStatus = "in-progress" | "completed" | "fulfilled" | "cancelled";
export type SpinSelectionMode = "simulated" | "seeded-test" | "server";

export interface SpinResult {
  id: ID;
  agentId: ID;
  rewardId: ID;
  /** Snapshot so history stays readable if a reward is renamed or deleted. */
  rewardTitle: string;
  rewardColor: string;
  rewardIcon: RewardIcon;
  createdAt: ISODate;
  completedAt: ISODate | null;
  status: SpinStatus;
  mode: SpinSelectionMode;
  seed: number | null;
}

export type CelebrationTier =
  | "daily-hero"
  | "sale"
  | "milestone"
  | "spin-unlocked"
  | "top-performer"
  | "team-target"
  | "special"
  /** Admin-triggered Weekly Top Performer ceremony (recognition only, no reward). */
  | "weekly-top"
  /** Admin-triggered Weekly Top Team Performers ceremony (recognition only, no reward). */
  | "weekly-top-team";

export interface CelebrationTeamMember {
  userCode: string;
  name: string;
  validated?: number;
  designation?: string | null;
}

export interface CelebrationEvent {
  hero?: import("@/shared/recognition/daily-hero").HeroEvent;
  id: ID;
  tier: CelebrationTier;
  headline: string;
  subline: string;
  agentId: ID | null;
  agentName: string | null;
  teamName: string | null;
  teamColor: string | null;
  value: number | null;
  createdAt: ISODate;
  /** True for previews that did not change data. */
  preview: boolean;
  /** Optional team logo URL for team-wide celebrations (e.g. weekly-top-team). */
  teamLogoUrl?: string | null;
  /** Optional team roster for squad celebrations (e.g. weekly-top-team). */
  teamMembers?: CelebrationTeamMember[];
  /**
   * Live sales only: the server's team attribution (team on the sale's business day, by user_code).
   * Absent = unknown (old server or failed lookup), null = no team that day. Used only to choose the
   * Teams Arena presentation on a display; it never changes the sale, a bonus or a spin.
   */
  saleTeam?: import("@/shared/teams/celebration").SaleTeamInfo | null;
}

export type ActivityType =
  | "sale-approved"
  | "sale-pending"
  | "spin-unlocked"
  | "milestone"
  | "top-performer"
  | "team-target"
  | "special"
  | "spin-completed"
  | "admin-change"
  | "bonus-awarded"
  | "integration";

export interface ActivityEvent {
  id: ID;
  type: ActivityType;
  message: string;
  agentId: ID | null;
  teamId: ID | null;
  createdAt: ISODate;
  simulated: boolean;
}

export interface ArenaStatistics {
  approvedToday: number;
  pendingToday: number;
  targetToday: number;
  remaining: number;
  completion: number;
  achievementsToday: number;
  activeAgents: number;
  totalAgents: number;
  spinsUnlocked: number;
  spinsUsed: number;
  spinsAvailable: number;
  rewardsIssued: number;
  teams: number;
  activeTargets: number;
}

export type QualityPreset = "ultra" | "high" | "balanced" | "low" | "performance";
export type QualitySetting = "auto" | "high" | "performance" | "ultra" | "balanced" | "low";
export type VisualIntensity = "calm" | "standard" | "epic";
export type MotionPreference = "system" | "reduced" | "full";
export type AccentTheme = "violet" | "cyan" | "emerald" | "gold";
export type ArenaThemeId = "normal" | "christmas";
export type SnowfallIntensity = "off" | "light" | "medium";

export type SoundCategory =
  | "sale"
  | "target"
  | "spinUnlocked"
  | "wheelActivate"
  | "wheelMove"
  | "tick"
  | "reveal"
  | "ui"
  | "special";

/** Live Arena screens. "spin" is the original Spin & Win screen. */
export type ArenaMode = "daily" | "weekly" | "monthly" | "teams" | "spin";

export type SpinnerTheme = "neon" | "royal" | "aurora" | "sunset";
export type SegmentColorMode = "theme" | "prize";
export type BackgroundEffects = "full" | "subtle" | "off";
export type LeaderboardCriteria = "sales" | "value";
export type LeaderboardSize = "compact" | "comfortable";
export type TopPerformerStyle = "podium" | "highlight" | "minimal";
export type SaleCelebrationStyle = "toast" | "banner" | "off";
export type RevealStyle = "cinematic" | "minimal";

export interface DisplaySettings {
  tickerEnabled: boolean;
  tickerSpeed: number;
  tickerModes: { daily: boolean; weekly: boolean; monthly: boolean; teams: boolean; spin: boolean };

  intensity: VisualIntensity;
  particles: boolean;
  soundEnabled: boolean;
  volume: number;
  soundCategories: Record<SoundCategory, boolean>;
  /** Base celebration duration in seconds. */
  celebrationDuration: number;
  /** Teams Arena: show its tab in the public screen selector (the screen itself is enabled in arenaModes). */
  teamsTabVisible: boolean;
  /** Seconds between background sync checks on every display / admin tab (10–120; SSE stays instant). */
  liveSyncSeconds: number;
  quality: QualitySetting;
  spinnerFallback2D?: boolean;
  motion: MotionPreference;
  accent: AccentTheme;
  /** Global broadcast theme: "normal" (default) or "christmas" (seasonal Christmas Edition). */
  arenaTheme: ArenaThemeId;
  /** Snowfall density when Christmas Edition is active ("off" | "light" | "medium"). */
  christmasSnowfall: SnowfallIntensity;
  /** Play festive seasonal sound profile when Christmas Edition is active. */
  christmasSounds: boolean;
  /** Dress Arena Cub in Santa costume when Christmas Edition is active. */
  christmasSantaCub: boolean;
  /** Festive visual effects intensity when Christmas Edition is active. */
  christmasEffectsIntensity: VisualIntensity;
  diagnostics: boolean;
  tvMode: boolean;
  /** Use a deterministic seed for the simulated reward selector. */
  seededSpins: boolean;
  spinSeed: number;

  // ---- Spinner appearance ----
  spinnerTheme: SpinnerTheme;
  /** "theme" uses the theme palette for segments; "prize" uses each reward's own colour. */
  segmentColorMode: SegmentColorMode;
  /** Neon glow strength, 0 (off) – 1.5. */
  glowIntensity: number;
  /** Idle light-chase animation around the wheel. */
  spinnerLights: boolean;
  /** Speed multiplier for the light chase, 0.5 – 2. */
  lightSpeed: number;
  /** Multiplier on spin duration, 0.6 – 1.6. */
  spinDurationScale: number;

  // ---- Live Arena ----
  /** Master switch for the public Live Arena display. Off shows an "offline" screen. */
  arenaEnabled: boolean;
  arenaOfflineMessage: string;
  brandName: string;
  brandTagline: string;
  /** Uploaded logo as a data URL (browser storage only), or null for the default logo. */
  customLogo: string | null;
  backgroundEffects: BackgroundEffects;
  showKpis: boolean;
  showHero: boolean;
  showActivity: boolean;
  /** Generate demo sales automatically on the Live Arena display. */
  autoSimulate: boolean;
  autoSimulateEverySec: number;
  /** Small "Demo spin" button on the Live Arena for presentations. */
  showDemoSpinButton: boolean;

  // ---- Leaderboard ----
  leaderboardVisible: boolean;
  leaderboardCount: number;
  leaderboardCriteria: LeaderboardCriteria;
  leaderboardPeriod: LeaderboardPeriod;
  leaderboardTeamId: string | null;
  leaderboardCampaignId: string | null;
  leaderboardAnimations: boolean;
  leaderboardSize: LeaderboardSize;
  topPerformerStyle: TopPerformerStyle;

  // ---- Celebrations & spin flow ----
  saleCelebrationStyle: SaleCelebrationStyle;
  /** Teams Arena only: a validated sale of a competing team plays that team's celebration (instead of the sale card). */
  teamSaleCelebrations: boolean;
  /** Teams Arena only: the team celebration's own stinger (still follows the global sound switch and volume). */
  teamSaleSound: boolean;
  /** Teams Arena only: "full" mascot animation or "lite" (no particles / rays, shorter motion). */
  teamSaleMotion: "full" | "lite";
  announceMilestones: boolean;
  announceTeamTargets: boolean;
  /** Master switch for spin rewards on the Live Arena. */
  spinFeatureEnabled: boolean;
  /** Show the "target completed → SPIN NOW" popup when a spin is earned. */
  spinFlowEnabled: boolean;
  /** Close an unanswered SPIN NOW popup after N seconds (0 = keep open). The spin stays available. */
  spinPopupTimeoutSec: number;
  /** Templates: {agent}, {sales}, {spins}, {prize}. */
  achievementHeadline: string;
  achievementMessage: string;
  achievementReward: string;
  revealHeadline: string;
  revealMessage: string;
  revealStyle: RevealStyle;

  // ---- Arena screens & reward programs ----
  /** Which Live Arena screens are available. */
  /** Screens enabled on the Live Arena. "teams" may be missing in settings saved before Teams Arena (= off). */
  arenaModes: Record<Exclude<ArenaMode, "teams">, boolean> & { teams?: boolean };
  defaultArenaMode: ArenaMode;
  /** Show the screen selector on the Live Arena display. */
  showModeSelector: boolean;
  /** Off (default): a validated sale only counts for the bonus program of the default screen. Spin & Win is separate. */
  programsConcurrent: boolean;
  /** IANA timezone for day/week/month boundaries; "" = this device's timezone. */
  businessTimezone: string;
  /** 0 = Sunday … 6 = Saturday. */
  weekStartDay: number;
  weeklyFloorTarget: number;
  monthlyFloorTarget: number;
  currencyLabel: string;

  // ---- Reward categories & public announcements (global, from PostgreSQL) ----
  /** Per category: Program Active (awards can be earned) vs Show on Live Arena (public popups/cards). */
  rewardCategories: Record<"daily" | "weekly" | "monthly", { active: boolean; showOnArena: boolean }>;
  announceCash: boolean;
  announcePrizes: boolean;
  announceAutoSpins: boolean;
  announceManualSpins: boolean;
  /** Master switch for reward / spin celebration popups on the Live Arena. */
  celebrationPopups: boolean;
  /** Friendly voice announcer after validated sale sound effects. */
  voiceAnnouncerEnabled: boolean;
  /** Preferred browser SpeechSynthesis voice name (empty = auto-select best English female voice). */
  voiceAnnouncerVoice: string;
  /** Voice announcer volume (0..1). */
  voiceAnnouncerVolume: number;
  /** Voice announcer speech rate (0.7..1.4). */
  voiceAnnouncerRate: number;
  /** Announcement template, e.g. "{Agent Name} got a sale!". */
  voiceAnnouncerTemplate: string;
  /** Arena Cub mascot (global, admin_settings "arena.config"). */
  arenaCub: import("@/shared/cub/config").ArenaCubConfig;
}

export type LeaderboardPeriod = "daily" | "weekly" | "monthly";

export interface LeaderboardEntry {
  agent: Agent;
  team: Team | undefined;
  sales: number;
  rank: number;
  /** Positive = moved up compared with one hour ago. */
  movement: number;
  progress: number;
}

export interface TeamStanding {
  team: Team;
  sales: number;
  target: number;
  progress: number;
  agents: number;
  rank: number;
}
