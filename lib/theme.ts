/** App-wide OLED / glass / heatmap tokens. Visual only — no DCA math. */

export {
  HEAT,
  RSI_INVERSE_GRADIENT,
  getHeatmapColor,
  getHeatmapGlow,
  heatFillStyle,
  heatTextStyle,
  hexToRgba,
  pnlColor,
  pnlSurfaceStyle,
  pnlTextStyle,
} from "@/lib/dca/heatmap";

export const OLED = "#000000";
export const OLED_ELEVATED = "#090B11";

export const glassPanel =
  "glass-panel terminal-lift relative overflow-hidden rounded-3xl";

export const glassInset = "glass-inset rounded-2xl";

export const glassNav = "glass-nav";

export const neonText = "text-neon-profit";
