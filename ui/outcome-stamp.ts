/** Base stamp radius in board units, matching the corner-stamp mock. */
export const OUTCOME_STAMP_RADIUS = 12;
/**
 * Stamp center inset from the card's top-left corner, in board units.
 * Keeps the whole stamp inside the card and its header band.
 */
export const OUTCOME_STAMP_CENTER = 18;
/**
 * Header text (role label and tags) starts here so the stamp never covers it,
 * even at the largest zoomed-out scale.
 */
export const BOARD_HEADER_TEXT_X = 36;
/** Start growing the stamp once it would be smaller than this on screen. */
export const OUTCOME_STAMP_MIN_SCREEN_PX = 12;
/**
 * Cap growth so the stamp stays inside the card's left header band instead of
 * dominating the card or overlapping labels when zoomed far out.
 */
export const OUTCOME_STAMP_MAX_SCALE = 1.25;

export function outcomeStampScale(zoom: number): number {
  const diameter = OUTCOME_STAMP_RADIUS * 2;
  const safeZoom = zoom > 0 ? zoom : 1;
  const grow = Math.max(1, OUTCOME_STAMP_MIN_SCREEN_PX / (diameter * safeZoom));
  return Math.min(grow, OUTCOME_STAMP_MAX_SCALE);
}
