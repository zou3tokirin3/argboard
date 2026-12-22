import { cardBox } from "./link-geometry.ts";
import type { Board, Card } from "./types.ts";

export type Viewport = { x: number; y: number; zoom: number };
export type FitRect = { x: number; y: number; w: number; h: number };

const FIT_MIN_ZOOM = 0.15;
const FIT_MAX_ZOOM = 2.5;

function clampFitZoom(zoom: number): number {
  return Math.min(FIT_MAX_ZOOM, Math.max(FIT_MIN_ZOOM, zoom));
}

/** 四角が画面に収まる位置と拡大率。 */
export function fitViewportToRect(
  rect: FitRect,
  canvas: { width: number; height: number },
  padding = 16,
): Viewport {
  const width = Math.max(rect.w, 1);
  const height = Math.max(rect.h, 1);
  const zoom = clampFitZoom(
    Math.min(
      (canvas.width - padding * 2) / width,
      (canvas.height - padding * 2) / height,
    ),
  );
  return {
    zoom,
    x: (canvas.width - width * zoom) / 2 - rect.x * zoom,
    y: (canvas.height - height * zoom) / 2 - rect.y * zoom,
  };
}

/** 枠とカードを全部含む範囲。何もなければ null。 */
export function boardContentBounds(
  board: Pick<Board, "cardIds" | "positions" | "frames">,
  cards: readonly Card[],
): FitRect | null {
  const rects: FitRect[] = [];
  for (const frame of board.frames ?? []) {
    // 題名の札は枠の上端の外に出る。全体表示で切れないように含める。
    const tag = 30;
    rects.push({
      x: frame.x,
      y: frame.y - tag,
      w: frame.w,
      h: frame.h + tag,
    });
  }
  for (const id of board.cardIds) {
    if (!board.positions[id]) continue;
    const box = cardBox(id, board.positions, cards);
    rects.push({ x: box.x, y: box.y, w: box.w, h: box.h });
  }
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.w));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.h));
  return { x, y, w: right - x, h: bottom - y };
}
