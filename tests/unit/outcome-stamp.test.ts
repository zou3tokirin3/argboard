import assert from "node:assert/strict";
import { test } from "node:test";
import { ADHESIVE_HEIGHT } from "../../ui/node-size.ts";
import {
  BOARD_HEADER_TEXT_X,
  OUTCOME_STAMP_CENTER,
  OUTCOME_STAMP_MAX_SCALE,
  OUTCOME_STAMP_MIN_SCREEN_PX,
  OUTCOME_STAMP_RADIUS,
  outcomeStampScale,
} from "../../ui/outcome-stamp.ts";

test("outcomeStampScale stays 1 at zoom 0.5 and above", () => {
  assert.equal(outcomeStampScale(0.5), 1);
  assert.equal(outcomeStampScale(1), 1);
  assert.equal(outcomeStampScale(2.5), 1);
});

test("outcomeStampScale grows to keep the stamp 12px on screen at zoom 0.4", () => {
  const scale = outcomeStampScale(0.4);
  const screen = OUTCOME_STAMP_RADIUS * 2 * scale * 0.4;
  assert.ok(scale > 1);
  assert.ok(screen + 1e-9 >= OUTCOME_STAMP_MIN_SCREEN_PX);
});

test("outcomeStampScale caps growth on a far zoomed-out view", () => {
  const scale = outcomeStampScale(0.15);
  assert.equal(scale, OUTCOME_STAMP_MAX_SCALE);
  assert.ok(OUTCOME_STAMP_RADIUS * 2 * scale * 0.15 < OUTCOME_STAMP_MIN_SCREEN_PX);
});

test("stamp footprint stays inside the card header band and before header text", () => {
  const outer = (OUTCOME_STAMP_RADIUS + 1) * OUTCOME_STAMP_MAX_SCALE;
  assert.ok(OUTCOME_STAMP_CENTER - outer > 0);
  assert.ok(OUTCOME_STAMP_CENTER + outer < BOARD_HEADER_TEXT_X);
  assert.ok(OUTCOME_STAMP_CENTER + outer < ADHESIVE_HEIGHT);
});
