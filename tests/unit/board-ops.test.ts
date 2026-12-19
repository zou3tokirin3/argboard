import { test } from "node:test";
import {
  applyConnectCards,
  applyMoveCardsOnBoard,
  applyPlaceCardOnBoard,
  applyRemoveCard,
  applySetBoardViewport,
  applySpawnThoughtFromLink,
  applyUpdateLink,
  createEmptyProject,
  EMPTY_THOUGHT_TITLE,
} from "../../ui/project.ts";

test("applyPlaceCardOnBoard adds a card and position", () => {
  let project = createEmptyProject("ボード", 1);
  const cardId = crypto.randomUUID();
  project = {
    ...project,
    cards: [{ id: cardId, title: "手がかり", foundAt: 1 }],
  };
  const next = applyPlaceCardOnBoard(project, cardId, 40, 80);
  if (!next) throw new Error("place should succeed");
  if (!next.boards[0]?.cardIds.includes(cardId)) {
    throw new Error("card was not placed on board");
  }
  if (next.boards[0]?.positions[cardId]?.x !== 40) {
    throw new Error("position x mismatch");
  }
});

test("applyPlaceCardOnBoard rejects unknown cards", () => {
  const project = createEmptyProject("ボード", 1);
  const next = applyPlaceCardOnBoard(project, "missing", 0, 0);
  if (next !== null) throw new Error("unknown card must be rejected");
});

test("applyMoveCardsOnBoard moves several cards preserving layout", () => {
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  let project = createEmptyProject("ボード", 1);
  project = {
    ...project,
    cards: [
      { id: a, title: "A", foundAt: 1 },
      { id: b, title: "B", foundAt: 2 },
    ],
  };
  project = applyPlaceCardOnBoard(project, a, 10, 20)!;
  project = applyPlaceCardOnBoard(project, b, 110, 220)!;
  const moved = applyMoveCardsOnBoard(project, [
    { cardId: a, x: 30, y: 40 },
    { cardId: b, x: 130, y: 240 },
  ]);
  if (!moved) throw new Error("bulk move should succeed");
  if (moved.boards[0]?.positions[a]?.x !== 30) {
    throw new Error("card A x mismatch");
  }
  if (moved.boards[0]?.positions[b]?.y !== 240) {
    throw new Error("card B y mismatch");
  }
});

test("applyConnectCards creates connects link once", () => {
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  let project = createEmptyProject("ボード", 1);
  project = {
    ...project,
    cards: [
      { id: a, title: "A", foundAt: 1 },
      { id: b, title: "B", foundAt: 2 },
    ],
  };
  project = applyPlaceCardOnBoard(project, a, 0, 0)!;
  project = applyPlaceCardOnBoard(project, b, 100, 0)!;
  const linked = applyConnectCards(project, a, b);
  if (!linked || linked.links.length !== 1) {
    throw new Error("expected one link");
  }
  if (linked.links[0]?.kind !== "connects") {
    throw new Error("default kind must be connects");
  }
  const dup = applyConnectCards(linked, a, b);
  if (dup !== null) throw new Error("duplicate link must be rejected");
});

test("applyUpdateLink sets label and kind", () => {
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  let project = createEmptyProject("ボード", 1);
  project = {
    ...project,
    cards: [
      { id: a, title: "A", foundAt: 1 },
      { id: b, title: "B", foundAt: 2 },
    ],
  };
  project = applyPlaceCardOnBoard(project, a, 0, 0)!;
  project = applyPlaceCardOnBoard(project, b, 100, 0)!;
  project = applyConnectCards(project, a, b)!;
  const linkId = project.links[0]!.id;
  const labeled = applyUpdateLink(project, linkId, {
    label: "同一人物?",
    kind: "contradicts",
  });
  if (!labeled) throw new Error("update failed");
  if (labeled.links[0]?.label !== "同一人物?") {
    throw new Error("label not applied");
  }
  if (labeled.links[0]?.kind !== "contradicts") {
    throw new Error("kind not applied");
  }
  const resolved = applyUpdateLink(labeled, linkId, { kind: "connects" });
  if (!resolved) throw new Error("resolve failed");
  if (resolved.links[0]?.kind !== "connects") {
    throw new Error("kind not restored to connects");
  }
  if (resolved.links[0]?.label !== "同一人物?") {
    throw new Error("label must remain after kind restore");
  }
});

test("applySetBoardViewport stores pan/zoom", () => {
  const project = createEmptyProject("ボード", 1);
  const next = applySetBoardViewport(project, { x: 12, y: -4, zoom: 1.25 });
  const viewport = next.boards[0]?.viewport;
  if (!viewport || viewport.zoom !== 1.25 || viewport.x !== 12) {
    throw new Error("viewport not stored");
  }
});

test("thought cards share board placement", () => {
  const cardId = crypto.randomUUID();
  let project = createEmptyProject("ボード", 1);
  project = {
    ...project,
    cards: [{ id: cardId, title: "仮説", role: "thought", foundAt: 1 }],
  };
  if (
    !applyPlaceCardOnBoard(
      project,
      cardId,
      10,
      20,
    )?.boards[0]?.cardIds.includes(cardId)
  ) {
    throw new Error("thought must place like finding");
  }
});

test("applySpawnThoughtFromLink creates thought and connects", () => {
  const fromId = crypto.randomUUID();
  const thoughtId = crypto.randomUUID();
  let project = createEmptyProject("ボード", 1);
  project = {
    ...project,
    cards: [{ id: fromId, title: "発見", foundAt: 1 }],
  };
  project = applyPlaceCardOnBoard(project, fromId, 0, 0)!;
  const next = applySpawnThoughtFromLink(
    project,
    fromId,
    thoughtId,
    180,
    40,
    99,
  );
  if (!next) throw new Error("spawn should succeed");
  const thought = next.cards.find((card) => card.id === thoughtId);
  if (!thought || thought.role !== "thought") {
    throw new Error("spawned card must be thought");
  }
  if (thought.title !== EMPTY_THOUGHT_TITLE) {
    throw new Error("spawned title must be placeholder");
  }
  if (thought.foundAt !== 99) throw new Error("foundAt must use given at");
  if (next.boards[0]?.positions[thoughtId]?.x !== 180) {
    throw new Error("thought must sit at drop x");
  }
  const link = next.links.find(
    (item) => item.from === fromId && item.to === thoughtId,
  );
  if (!link || link.kind !== "connects") {
    throw new Error("usual connects thread must be added");
  }
});

test("applySpawnThoughtFromLink rejects unknown origin", () => {
  const thoughtId = crypto.randomUUID();
  const project = createEmptyProject("ボード", 1);
  const next = applySpawnThoughtFromLink(
    project,
    "missing",
    thoughtId,
    0,
    0,
    1,
  );
  if (next !== null) throw new Error("unknown origin must be rejected");
});

test("applySpawnThoughtFromLink rejects existing thought id", () => {
  const fromId = crypto.randomUUID();
  let project = createEmptyProject("ボード", 1);
  project = {
    ...project,
    cards: [{ id: fromId, title: "発見", foundAt: 1 }],
  };
  project = applyPlaceCardOnBoard(project, fromId, 0, 0)!;
  const next = applySpawnThoughtFromLink(project, fromId, fromId, 10, 10, 1);
  if (next !== null) throw new Error("self spawn must be rejected");
});

test("applyRemoveCard cascades card links and placement", () => {
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  let project = createEmptyProject("ボード", 1);
  project = {
    ...project,
    cards: [
      { id: a, title: "A", foundAt: 1 },
      { id: b, title: "B", foundAt: 2 },
    ],
  };
  project = applyPlaceCardOnBoard(project, a, 0, 0)!;
  project = applyPlaceCardOnBoard(project, b, 100, 0)!;
  project = applyConnectCards(project, a, b)!;
  const next = applyRemoveCard(project, a);
  if (!next) throw new Error("remove should succeed");
  if (next.cards.some((card) => card.id === a)) {
    throw new Error("card must be removed");
  }
  if (next.links.length !== 0) throw new Error("links must cascade");
  if (next.boards[0]?.cardIds.includes(a)) {
    throw new Error("board cardIds must drop card");
  }
  if (next.boards[0]?.positions[a]) {
    throw new Error("board positions must drop card");
  }
  if (!next.cards.some((card) => card.id === b)) {
    throw new Error("other card must remain");
  }
});
