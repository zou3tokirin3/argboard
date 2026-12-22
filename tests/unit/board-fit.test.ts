import assert from "node:assert/strict";
import { test } from "node:test";
import { boardContentBounds, fitViewportToRect } from "../../ui/board-fit.ts";

test("fitViewportToRect centers a frame in the canvas", () => {
  const view = fitViewportToRect(
    { x: 10, y: 20, w: 200, h: 100 },
    { width: 400, height: 300 },
    20,
  );
  assert.equal(view.zoom, 1.8);
  assert.equal(view.x, 400 / 2 - 200 * 1.8 * 0.5 - 10 * 1.8);
  assert.equal(view.y, 300 / 2 - 100 * 1.8 * 0.5 - 20 * 1.8);
});

test("boardContentBounds unions frames and placed cards", () => {
  const bounds = boardContentBounds(
    {
      cardIds: ["a"],
      positions: { a: { x: 40, y: 50 } },
      frames: [{ id: "f", title: "枠", x: 10, y: 10, w: 80, h: 60 }],
    },
    [{ id: "a", title: "A", foundAt: 1 }],
  );
  assert.ok(bounds);
  assert.equal(bounds.x, 10);
  assert.equal(bounds.y, -20);
  assert.ok(bounds.w >= 80);
  assert.ok(bounds.h >= 60);
});
