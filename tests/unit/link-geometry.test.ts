import * as assert from "node:assert/strict";
import { test } from "node:test";
import {
  cardBox,
  layoutLinks,
  linkGeometry,
  linkTag,
  truncateLabel,
} from "../../ui/link-geometry.ts";
import type { Link } from "../../ui/types.ts";

const cards = [{ id: "a" }, { id: "b" }, { id: "c" }];
const link: Link = { id: "l", from: "a", to: "b", kind: "connects" };

function geometry(
  positions: Record<string, { x: number; y: number }>,
  target: Link,
  links: Link[] = [target],
) {
  const boxes = Object.keys(positions).map((id) =>
    cardBox(id, positions, cards),
  );
  return linkGeometry(target, links, positions, cards, boxes);
}

test("long labels are cut at 12 full-width characters", () => {
  assert.equal(truncateLabel("あ".repeat(12)), "あ".repeat(12));
  assert.equal(truncateLabel("あ".repeat(13)), `${"あ".repeat(12)}…`);
  assert.equal(truncateLabel("a".repeat(24)), "a".repeat(24));
});

test("contradictions are marked even without a label", () => {
  assert.equal(linkTag(link, false), "");
  assert.equal(linkTag({ ...link, kind: "contradicts" }, false), "?");
  assert.equal(
    linkTag({ ...link, kind: "contradicts", label: "時刻" }, false),
    "? 時刻",
  );
});

test("line ends stop just outside both cards", () => {
  const g = geometry({ a: { x: 0, y: 0 }, b: { x: 600, y: 0 } }, link);
  assert.deepEqual([g.x1, g.x2, g.y1], [240, 595, 64]);
});

test("label moves off a card that covers the middle of the line", () => {
  const positions = {
    a: { x: 0, y: 0 },
    b: { x: 1000, y: 0 },
    c: { x: 400, y: 0 },
  };
  const g = geometry(positions, { ...link, label: "同じ人？" });
  assert.ok(g.labelX < 400 || g.labelX > 635, `covered: ${g.labelX}`);
  assert.equal(g.labelY, 64);
});

test("label keeps its old place when nothing of the line is visible", () => {
  const positions = { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } };
  const g = geometry(positions, { ...link, label: "重なり" });
  // 水平の線では、線の 12px 下から 14px 上げた位置。
  assert.equal(g.labelY, g.my - 2);
});

test("reciprocal labels do not sit on the same spot", () => {
  const back: Link = { id: "m", from: "b", to: "a", kind: "connects" };
  const positions = { a: { x: 0, y: 0 }, b: { x: 0, y: 600 } };
  const links = [
    { ...link, label: "行き" },
    { ...back, label: "帰り" },
  ];
  const [go, ret] = links.map((item) => geometry(positions, item, links));
  assert.ok(Math.abs(go!.labelY - ret!.labelY) > 22);
});

test("a longer thread leaves the label spot of a shorter one", () => {
  const positions = {
    a: { x: 0, y: 0 },
    b: { x: 290, y: 0 },
    c: { x: 580, y: 0 },
  };
  const links: Link[] = [
    { id: "far", from: "a", to: "c", kind: "connects", label: "遠い糸" },
    { id: "near", from: "a", to: "b", kind: "connects", label: "近い糸" },
  ];
  const boxes = Object.keys(positions).map((id) =>
    cardBox(id, positions, cards),
  );
  const placed = layoutLinks(links, positions, cards, boxes);
  assert.ok(placed.get("near")!.labelX < 290);
  assert.ok(placed.get("far")!.labelX > 525);
});
