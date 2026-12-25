import assert from "node:assert/strict";
import { test } from "node:test";
import { createDemoProject, createEmptyProject } from "../../ui/project.ts";
import { repairProject } from "../../ui/project-repair.ts";

test("repairProject leaves a well-formed project untouched", () => {
  const demo = createDemoProject(1_700_000_000_000);
  const { project, dropped } = repairProject(demo);
  assert.equal(project, demo);
  assert.equal(dropped, 0);
});

test("repairProject converts odd field types instead of dropping them", () => {
  const p = createEmptyProject("odd", 5);
  p.cards = [
    {
      id: "a",
      title: 42,
      tags: "abc",
      storyWhen: 5,
      body: { x: 1 },
      foundAt: "7",
      size: "xl",
    },
    { id: 9, title: "n", tags: ["ok", 3, null, ""], foundAt: 1 },
  ] as never;
  p.links = [
    { id: "l", from: "a", to: 9, kind: "odd", createdAt: "x" },
  ] as never;
  p.boards = [
    {
      id: "b",
      name: "m",
      cardIds: "a",
      positions: { a: { x: 1, y: 2 }, bad: null },
    },
  ] as never;
  const { project, dropped } = repairProject(p);
  assert.equal(dropped, 0);
  assert.deepEqual(project.cards[0], {
    id: "a",
    title: "42",
    tags: ["abc"],
    storyWhen: "5",
    body: '{"x":1}',
    foundAt: 7,
  });
  assert.deepEqual(project.cards[1], {
    id: "9",
    title: "n",
    tags: ["ok", "3"],
    foundAt: 1,
  });
  assert.deepEqual(project.links[0], {
    id: "l",
    from: "a",
    to: "9",
    kind: "connects",
    createdAt: 5,
  });
  assert.deepEqual(project.boards[0], {
    id: "b",
    name: "m",
    cardIds: ["a"],
    positions: { a: { x: 1, y: 2 } },
  });
});

test("repairProject counts entries that are not objects", () => {
  const p = createEmptyProject("nulls", 1);
  p.cards = [null, { id: "a", title: "a", foundAt: 1 }] as never;
  p.links = "nope" as never;
  const { project, dropped } = repairProject(p);
  assert.equal(dropped, 1);
  assert.deepEqual(
    project.cards.map((c) => c.id),
    ["a"],
  );
  assert.deepEqual(project.links, []);
});
