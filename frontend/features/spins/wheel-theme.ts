import type { Reward, SegmentColorMode, SpinnerTheme } from "@/shared/types";

export interface WheelTheme {
  label: string;
  /** Segment neon colours, cycled around the wheel. */
  palette: string[];
  /** Colour of the rim LEDs (alternating). */
  leds: [string, string];
  /** Accent for the hub ring and pointer gem. */
  accent: string;
}

/** The original default wheel look. The Christmas Edition keeps rendering with it, unchanged. */
export const LEGACY_NEON_THEME: WheelTheme = { label: "Neon Arena", palette: ["#22D3FF", "#FF3DB4", "#8B5CFF", "#4F7BFF"], leds: ["#22D3FF", "#FF3DB4"], accent: "#22D3FF" };
const LEGACY_ROYAL_THEME: WheelTheme = { label: "Royal Gold", palette: ["#FFC857", "#8B5CFF", "#E9A23B", "#6D4BFF"], leds: ["#FFC857", "#A78BFA"], accent: "#FFC857" };

/** Normal Arena: Midnight Royal. The stored id stays "neon" (the factory default) so no setting or migration changes. */
export const WHEEL_THEMES: Record<SpinnerTheme, WheelTheme> = {
  neon: { label: "Midnight Royal", palette: ["#D4AF37", "#4C7BB0", "#F6D98B", "#2F5F95"], leds: ["#FFE2A0", "#D4AF37"], accent: "#FFE2A0" },
  royal: { label: "Royal Gold", palette: ["#F6D98B", "#2F5F95", "#D4AF37", "#4C7BB0"], leds: ["#FFF0C7", "#D4AF37"], accent: "#F6D98B" },
  aurora: { label: "Aurora", palette: ["#2DE2B4", "#22D3FF", "#7C83FF", "#3BA7FF"], leds: ["#2DE2B4", "#7C83FF"], accent: "#2DE2B4" },
  sunset: { label: "Sunset", palette: ["#FF7A45", "#FF3D8B", "#FFC857", "#C24DFF"], leds: ["#FFB347", "#FF3D8B"], accent: "#FF7A45" },
};

/**
 * Colour for each segment. Theme mode cycles the palette and avoids the same
 * colour on both sides of the seam between the last and first segment.
 */
/** The theme to paint with: Christmas keeps the original palettes; the normal Arena uses Midnight Royal. */
export function resolveWheelTheme(theme: SpinnerTheme, isChristmas: boolean): WheelTheme {
  if (isChristmas) return theme === "royal" ? LEGACY_ROYAL_THEME : theme === "neon" || !WHEEL_THEMES[theme] ? LEGACY_NEON_THEME : WHEEL_THEMES[theme];
  return WHEEL_THEMES[theme] ?? WHEEL_THEMES.neon;
}

export function segmentColors(rewards: Reward[], theme: SpinnerTheme | WheelTheme, mode: SegmentColorMode): string[] {
  if (mode === "prize") return rewards.map((r) => r.color);
  const pal = (typeof theme === "string" ? WHEEL_THEMES[theme]?.palette : theme.palette) ?? WHEEL_THEMES.neon.palette;
  const colors = rewards.map((_, i) => pal[i % pal.length]);
  const n = colors.length;
  if (n > 1 && colors[n - 1] === colors[0]) {
    colors[n - 1] = pal.find((c) => c !== colors[0] && c !== colors[n - 2]) ?? colors[n - 1];
  }
  return colors;
}
