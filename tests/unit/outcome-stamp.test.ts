import assert from "node:assert/strict";
import { test } from "node:test";
import { NODE_DIMS } from "../../ui/node-size.ts";
import {
  OUTCOME_STAMP_MAX_CARD_FRACTION,
  OUTCOME_STAMP_MIN_SCREEN_PX,
  OUTCOME_STAMP_RADIUS,
  outcomeStampScale,
} from "../../ui/outcome-stamp.ts";

test("outcomeStampScale stays 1 at normal zoom", () => {
  assert.equal(outcomeStampScale(1, NODE_DIMS.m), 1);
  assert.equal(outcomeStampScale(1.4, NODE_DIMS.l), 1);
});

test("outcomeStampScale grows when zoomed out so the stamp stays readable", () => {
  const scale = outcomeStampScale(0.4, NODE_DIMS.m);
  const screen = OUTCOME_STAMP_RADIUS * 2 * scale * 0.4;
  assert.ok(scale > 1);
  assert.ok(screen + 1e-9 >= OUTCOME_STAMP_MIN_SCREEN_PX);
});

test("outcomeStampScale caps growth against the card on a far phone zoom", () => {
  const scale = outcomeStampScale(0.15, NODE_DIMS.m);
  const diameter = OUTCOME_STAMP_RADIUS * 2 * scale;
  const maxDiameter =
    Math.min(NODE_DIMS.m.w, NODE_DIMS.m.h) * OUTCOME_STAMP_MAX_CARD_FRACTION;
  assert.ok(diameter <= maxDiameter + 1e-9);
  assert.ok(scale < outcomeStampScale(0.15, NODE_DIMS.l));
});
