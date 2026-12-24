import type { NodeDims } from "./node-size.ts";

/** Base stamp radius in board units, matching the corner-stamp mock. */
export const OUTCOME_STAMP_RADIUS = 12;
/** Keep the stamp at least this large on screen while zoomed out. */
export const OUTCOME_STAMP_MIN_SCREEN_PX = 16;
/**
 * Cap stamp diameter against the card's shorter side so a far-zoomed phone
 * view does not let the stamp dominate the card.
 */
export const OUTCOME_STAMP_MAX_CARD_FRACTION = 0.32;

export function outcomeStampScale(
  zoom: number,
  card: Pick<NodeDims, "w" | "h">,
): number {
  const diameter = OUTCOME_STAMP_RADIUS * 2;
  const safeZoom = zoom > 0 ? zoom : 1;
  const grow = Math.max(1, OUTCOME_STAMP_MIN_SCREEN_PX / (diameter * safeZoom));
  const maxDiameter =
    Math.min(card.w, card.h) * OUTCOME_STAMP_MAX_CARD_FRACTION;
  const cap = Math.max(1, maxDiameter / diameter);
  return Math.min(grow, cap);
}
