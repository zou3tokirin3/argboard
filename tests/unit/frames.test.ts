import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMessage } from "../../src/room-protocol.ts";
import {
  applyAddFrame,
  applyDeleteFrame,
  applyFrameMove,
  applyUpdateFrame,
  captureFrameMove,
  createDemoProject,
  createFrame,
  parseProjectJson,
} from "../../ui/project.ts";
import { placeFrameColorPick } from "../../ui/frame-color.ts";
import {
  applyOp,
  diffOps,
  isEntityId,
  keepFrameColor,
  receiveOps,
  stripForShare,
} from "../../ui/sync.ts";

const frame = (id, x, y, w, h) => ({ id, x, y, w, h, title: id });

test("diff/apply carry frame add, change and removal", () => {
  const empty = createDemoProject(1);
  const added = applyAddFrame(empty, frame("f", 0, 0, 10, 10));
  const renamed = applyUpdateFrame(added, "f", { title: "new" });
  const removed = applyDeleteFrame(renamed, "f");
  let remote = empty;
  for (const [a, b] of [
    [empty, added],
    [added, renamed],
    [renamed, removed],
  ]) {
    const ops = diffOps(a, b);
    assert.equal(ops.length, 1);
    assert.equal(ops[0].k, "frame");
    remote = ops.reduce(applyOp, remote);
    assert.deepEqual(stripForShare(remote).frames, stripForShare(b).frames);
  }
  assert.equal(removed.cards, empty.cards);
  assert.equal(removed.links, empty.links);
});

test("received frames reach the local board", () => {
  const local = {
    ...createDemoProject(1),
    share: { room: "a".repeat(22), seq: 0, pending: [] },
  };
  const v = frame("f", 1, 2, 3, 4);
  const [, next] = receiveOps(local, local, [
    { seq: 1, oid: "o:1", op: { k: "frame", id: "f", v } },
  ]);
  assert.deepEqual(next.boards[0].frames, [v]);
});

test("server accepts valid frame ops and rejects broken ones", () => {
  const push = (v, id = "f") =>
    parseMessage(
      JSON.stringify({
        t: "push",
        ops: [{ oid: "o:1", op: { k: "frame", id, v } }],
      }),
    );
  const ok = frame("f", -5, 0, 10, 10);
  assert.deepEqual(push({ ...ok, extra: 1 }).ops[0].op.v, ok);
  assert.deepEqual(push({ ...ok, color: "sand" }).ops[0].op.v, {
    ...ok,
    color: "sand",
  });
  assert.deepEqual(push({ ...ok, color: "blue" }).ops[0].op.v, ok);
  assert.deepEqual(push(ok).ops[0].op.v, ok);
  assert.equal(push(null).ops[0].op.v, null);
  push({ ...ok, title: "x".repeat(200) });
  for (const bad of [
    { ...ok, w: 0 },
    { ...ok, h: -1 },
    { ...ok, x: "0" },
    { ...ok, title: "x".repeat(201) },
    { ...ok, title: undefined },
    { ...ok, id: "other" },
  ])
    assert.throws(() => push(bad));
  assert.throws(() => push(null, ""));
  assert.throws(() => push({ ...ok, id: "__proto__" }, "__proto__"));
});

test("local edits never produce a frame the server would refuse", () => {
  const made = createFrame(0, 0, -5, 0, "x".repeat(300));
  assert.deepEqual([made.w, made.h, made.title.length], [1, 1, 200]);
  const p = applyAddFrame(createDemoProject(1), made);
  assert.equal(applyUpdateFrame(p, made.id, { w: 0 }), null);
  assert.equal(applyUpdateFrame(p, made.id, { x: Number.NaN }), null);
  assert.equal(applyUpdateFrame(p, made.id, {}), null);
});

test("a move takes the cards and inner frames that were inside at the start", () => {
  let p = createDemoProject(1);
  // radio-signal sits at (90, 90); late-train at (280, 200) is outside.
  p = applyAddFrame(p, frame("outer", 80, 80, 260, 160));
  p = applyAddFrame(p, frame("inner", 90, 90, 50, 50));
  p = applyAddFrame(p, frame("overlap", 300, 80, 200, 200));
  const move = captureFrameMove(p, "outer");
  assert.deepEqual(Object.keys(move.cards), ["radio-signal"]);
  assert.deepEqual(Object.keys(move.frames), ["outer", "inner"]);
  const moved = applyFrameMove(p, move, 1000, 0);
  assert.equal(moved.boards[0].positions["radio-signal"].x, 1090);
  assert.equal(moved.boards[0].positions["late-train"].x, 280);
  assert.deepEqual(
    moved.boards[0].frames.map((f) => f.x),
    [1080, 1090, 300],
  );
});

test("import keeps valid frames and drops broken ones", () => {
  const p = createDemoProject(1);
  const ok = frame("f", 0, 0, 1, 1);
  const read = (frames) =>
    parseProjectJson(
      JSON.stringify({ ...p, boards: [{ ...p.boards[0], frames }] }),
    ).boards[0].frames;
  assert.deepEqual(read([ok, null, { ...ok, w: -1 }]), [ok]);
  assert.deepEqual(read([ok, { ...ok, x: 9 }]), [ok]);
  assert.deepEqual(read([{ ...ok, color: "clay" }]), [{ ...ok, color: "clay" }]);
  assert.deepEqual(read([{ ...ok, color: "neon" }]), [ok]);
  for (const id of ["__proto__", "constructor", "prototype", "x".repeat(101)])
    assert.deepEqual(read([{ ...ok, id }]), []);
  assert.deepEqual(read("broken"), []);
  assert.equal(read(undefined), undefined);
});

test("older screens still accept frames that carry a color", () => {
  const ok = { ...frame("f", 0, 0, 1, 1), color: "sand" };
  const oldIsFrame = (v) => {
    if (!v || typeof v !== "object") return false;
    return (
      isEntityId(v.id) &&
      [v.x, v.y, v.w, v.h].every(Number.isFinite) &&
      v.w > 0 &&
      v.h > 0 &&
      typeof v.title === "string" &&
      v.title.length <= 200
    );
  };
  assert.equal(oldIsFrame(ok), true);
  assert.equal(oldIsFrame(frame("f", 0, 0, 1, 1)), true);
});

test("renaming a colored frame keeps the color for later sync", () => {
  const colored = { ...frame("f", 0, 0, 10, 10), color: "clay" };
  const added = applyAddFrame(createDemoProject(1), colored);
  const renamed = applyUpdateFrame(added, "f", { title: "new" });
  assert.equal(renamed.boards[0].frames[0].color, "clay");
  const ops = diffOps(added, renamed);
  assert.equal(ops[0].v.color, "clay");
});

test("server keeps the last color when an older screen omits it", () => {
  const previous = {
    k: "frame",
    id: "f",
    v: { ...frame("f", 0, 0, 10, 10), color: "moss" },
  };
  const omitted = {
    k: "frame",
    id: "f",
    v: { ...frame("f", 1, 2, 10, 10), title: "moved" },
  };
  assert.deepEqual(keepFrameColor(omitted, previous).v, {
    ...omitted.v,
    color: "moss",
  });
  assert.deepEqual(
    keepFrameColor({ ...omitted, v: { ...omitted.v, color: "sand" } }, previous)
      .v.color,
    "sand",
  );
  assert.equal(keepFrameColor(omitted, { ...previous, v: null }).v.color, undefined);
});

test("color picks stay off the label and inside the canvas", () => {
  const pick = { width: 188, height: 44 };
  const canvas = { width: 412, height: 700 };
  const right = placeFrameColorPick({
    label: { x: 280, y: 80, width: 48, height: 22 },
    pick,
    canvas,
  });
  assert.equal(right.x + pick.width <= canvas.width - 4, true);
  assert.equal(right.x >= 4, true);
  const top = placeFrameColorPick({
    label: { x: 40, y: 8, width: 48, height: 22 },
    pick,
    canvas,
  });
  assert.equal(top.y >= 4, true);
  assert.equal(top.y + pick.height <= canvas.height - 4, true);
  const tap = { x: 40, y: 8, width: 48, height: 22 };
  const overlap =
    top.x < tap.x + tap.width &&
    top.x + pick.width > tap.x &&
    top.y < tap.y + tap.height &&
    top.y + pick.height > tap.y;
  assert.equal(overlap, false);
});
