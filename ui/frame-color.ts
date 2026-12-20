/** Optional frame colors. Omit = default sage, so old files stay valid. */
export const FRAME_COLORS = ["sage", "sand", "clay", "moss"] as const;
export type FrameColor = (typeof FRAME_COLORS)[number];
export const DEFAULT_FRAME_COLOR: FrameColor = "sage";

export const isFrameColor = (v: unknown): v is FrameColor =>
  typeof v === "string" && (FRAME_COLORS as readonly string[]).includes(v);

export function frameColorOf(frame: { color?: string }): FrameColor {
  return isFrameColor(frame.color) ? frame.color : DEFAULT_FRAME_COLOR;
}
