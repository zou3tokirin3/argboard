/** Optional frame colors. Omit = default sage, so old files stay valid. */
export const FRAME_COLORS = ["sage", "sand", "clay", "moss"] as const;
export type FrameColor = (typeof FRAME_COLORS)[number];
export const DEFAULT_FRAME_COLOR: FrameColor = "sage";

export const isFrameColor = (v: unknown): v is FrameColor =>
  typeof v === "string" && (FRAME_COLORS as readonly string[]).includes(v);

export function frameColorOf(frame: { color?: string }): FrameColor {
  return isFrameColor(frame.color) ? frame.color : DEFAULT_FRAME_COLOR;
}

type Rect = { x: number; y: number; width: number; height: number };
const PICK_GAP = 4;
const PICK_PAD = 4;

function overlapsRect(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(min, value), Math.max(min, max));
}

/** 色の丸は名前（タップ位置）と重ねず、ボードの中に収める。 */
export function placeFrameColorPick(opts: {
  label: Rect;
  pick: { width: number; height: number };
  canvas: { width: number; height: number };
}): { x: number; y: number } {
  const { label, pick, canvas } = opts;
  const maxX = canvas.width - pick.width - PICK_PAD;
  const maxY = canvas.height - pick.height - PICK_PAD;
  const clampX = (x: number) => clamp(x, PICK_PAD, maxX);
  const clampY = (y: number) => clamp(y, PICK_PAD, maxY);
  // 題名の札は枠の上の縁の外にある。下に置くと左上のつまみに重なるので、右を先に試す。
  const candidates = [
    { x: label.x + label.width + PICK_GAP, y: label.y },
    { x: label.x, y: label.y + label.height + PICK_GAP },
    { x: label.x, y: label.y - PICK_GAP - pick.height },
    { x: label.x - PICK_GAP - pick.width, y: label.y },
  ];
  for (const raw of candidates) {
    const placed = {
      x: clampX(raw.x),
      y: clampY(raw.y),
      width: pick.width,
      height: pick.height,
    };
    const inside =
      placed.x >= PICK_PAD - 0.5 &&
      placed.y >= PICK_PAD - 0.5 &&
      placed.x + pick.width <= canvas.width - PICK_PAD + 0.5 &&
      placed.y + pick.height <= canvas.height - PICK_PAD + 0.5;
    if (inside && !overlapsRect(placed, label)) {
      return { x: placed.x, y: placed.y };
    }
  }
  const below = label.y + label.height + PICK_GAP;
  const y =
    below + pick.height <= canvas.height - PICK_PAD
      ? below
      : label.y - PICK_GAP - pick.height;
  return { x: clampX(label.x), y: clampY(y) };
}
