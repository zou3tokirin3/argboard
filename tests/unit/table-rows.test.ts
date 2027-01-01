import assert from "node:assert/strict";
import { test } from "node:test";
import { sortCardsByFoundViaTree } from "../../ui/project.ts";
import { buildTableRecords, formatFoundAt } from "../../ui/table-rows.ts";
import type { Project } from "../../ui/types.ts";

function sample(): Project {
  return {
    version: 1,
    id: "p",
    name: "灯台ラジオ",
    createdAt: 1,
    cards: [
      {
        id: "old",
        title: "古い発見",
        body: "メモ\n2行目",
        tags: ["灯台"],
        foundAt: 100,
      },
      {
        id: "child",
        title: "枝の発見",
        foundVia: "old",
        foundAt: 150,
      },
      {
        id: "thought",
        title: "=危険な見出し",
        role: "thought",
        outcome: "open",
        foundAt: 200,
      },
      {
        id: "new",
        title: "新しい発見",
        url: "https://example.com",
        image: "media-1",
        storyWhen: "23:15",
        storyUntil: "0:30",
        foundAt: 300,
      },
    ],
    links: [
      {
        id: "l1",
        from: "old",
        to: "thought",
        label: "日から推測",
        kind: "contradicts",
        createdAt: 1,
      },
    ],
    boards: [
      {
        id: "main-board",
        name: "メインボード",
        cardIds: ["old", "child", "thought"],
        positions: {
          old: { x: 10, y: 10 },
          child: { x: 10, y: 180 },
          thought: { x: 300, y: 10 },
        },
        frames: [{ id: "f1", title: "灯台", x: 0, y: 0, w: 250, h: 400 }],
      },
    ],
  };
}

test("table rows follow discovery-log order: newest roots, branches together", () => {
  const project = sample();
  const records = buildTableRecords(project);
  assert.deepEqual(
    records.map((row) => row.id),
    sortCardsByFoundViaTree(project.cards).map((card) => card.id),
  );
  assert.deepEqual(
    records.map((row) => row.id),
    ["new", "thought", "old", "child"],
  );
});

test("table rows expose real fields and skip internal ids", () => {
  const records = buildTableRecords(sample());
  const newest = records[0]!;
  assert.equal(newest.values.title, "新しい発見");
  assert.equal(newest.values.when, "23:15〜0:30");
  assert.equal(newest.values.image, "あり");
  assert.equal(newest.values.placed, "未配置");
  assert.equal(newest.values.foundAt, formatFoundAt(300));
  const child = records[3]!;
  assert.equal(child.values.via, "古い発見");
  assert.equal(child.values.frame, "灯台");
  const thought = records[1]!;
  assert.equal(thought.values.role, "考察");
  assert.equal(thought.values.outcome, "未検証");
  assert.equal(thought.values.links.includes("古い発見"), true);
  assert.equal(thought.values.links.includes("要検討"), true);
  const old = records[2]!;
  assert.equal(old.values.body, "メモ\n2行目");
  assert.equal(old.values.tags, "#灯台");
  assert.equal(old.values.frame, "灯台");
  for (const row of records) {
    assert.equal("id" in row.values, false);
    assert.equal(JSON.stringify(row.values).includes("media-1"), false);
  }
});
