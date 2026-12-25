import assert from "node:assert/strict";
import { test } from "node:test";
import { createEmptyProject } from "../../ui/project.ts";
import { rebaseProject } from "../../ui/tab-merge.ts";

const card = (id, extra = {}) => ({ id, title: id, foundAt: 1, ...extra });
const base = () => {
  const p = createEmptyProject("tabs", 1);
  p.cards = [card("base")];
  p.events = [{ type: "project_opened", at: 1 }];
  return p;
};

test("cards added in both tabs are both kept, with the screenshot", () => {
  const b = base();
  const mine = {
    ...b,
    cards: [...b.cards, card("mine", { image: "media-1" })],
    events: [...b.events, { type: "card_added", at: 2, card: card("mine") }],
  };
  const theirs = {
    ...b,
    cards: [...b.cards, card("theirs")],
    events: [...b.events, { type: "card_added", at: 3, card: card("theirs") }],
  };
  const next = rebaseProject(b, mine, theirs);
  assert.deepEqual(
    next.cards.map((c) => c.id),
    ["base", "theirs", "mine"],
  );
  assert.equal(next.cards.find((c) => c.id === "mine").image, "media-1");
  assert.deepEqual(
    next.events.map((e) => e.at),
    [1, 3, 2],
  );
});

test("a tab that changed nothing takes the saved copy as it is", () => {
  const b = base();
  const theirs = {
    ...b,
    name: "renamed",
    cards: [card("base", { title: "changed" })],
    ui: { panelPhase: "closed" },
  };
  assert.equal(rebaseProject(b, structuredClone(b), theirs), theirs);
});

test("edits to different fields of the same card are both kept; deletions stay deleted", () => {
  const b = base();
  b.cards.push(card("gone"));
  const mine = { ...b, cards: [card("base", { body: "mine" }), card("gone")] };
  const theirs = { ...b, cards: [card("base", { tags: ["t"] })] };
  const next = rebaseProject(b, mine, theirs);
  assert.deepEqual(next.cards, [card("base", { tags: ["t"], body: "mine" })]);
});

test("shared: both tabs' waiting changes are kept, and this tab keeps its place in the room", () => {
  const b = base();
  b.share = {
    room: "a".repeat(22),
    seq: 3,
    frameSeq: 3,
    pending: [{ oid: "m:1", op: { k: "name", v: "x" } }],
  };
  // This tab's room took m:1 and moved on to seq 5; it then added m:2.
  const mine = {
    ...b,
    share: {
      ...b.share,
      seq: 5,
      frameSeq: 5,
      pending: [{ oid: "m:2", op: { k: "card", id: "mine", v: card("mine") } }],
    },
    cards: [...b.cards, card("mine")],
  };
  const theirs = {
    ...b,
    share: {
      ...b.share,
      seq: 4,
      pending: [
        ...b.share.pending,
        { oid: "t:1", op: { k: "card", id: "theirs", v: card("theirs") } },
      ],
    },
    cards: [...b.cards, card("theirs")],
  };
  const next = rebaseProject(b, mine, theirs);
  assert.equal(next.share.seq, 5);
  assert.deepEqual(
    next.share.pending.map((o) => o.oid),
    ["t:1", "m:2"],
  );
  assert.deepEqual(
    next.cards.map((c) => c.id),
    ["base", "theirs", "mine"],
  );
});

test("turning sharing on in one tab is not undone by the other", () => {
  const b = base();
  const theirs = { ...b, share: { room: "a".repeat(22), seq: 0, pending: [] } };
  const mine = { ...b, cards: [...b.cards, card("mine")] };
  const next = rebaseProject(b, mine, theirs);
  assert.equal(next.share.room, "a".repeat(22));
  assert.deepEqual(
    next.cards.map((c) => c.id),
    ["base", "mine"],
  );
});
