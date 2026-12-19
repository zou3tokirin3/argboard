import { test } from "node:test";
import {
  appendEvent,
  applyConnectCards,
  applyPlaceCardOnBoard,
  applyRemoveCard,
  applyUpdateLink,
  createDemoProject,
  createEmptyProject,
  replaySteps,
  viewAt,
  viewThrough,
  withBirthEvents,
} from "../../ui/project.ts";

test("viewAt stage1 filters by foundAt/createdAt with current positions", () => {
  const a = "a";
  const b = "b";
  let project = createEmptyProject("再生", 1);
  project = {
    ...project,
    cards: [
      { id: a, title: "早い", foundAt: 10 },
      { id: b, title: "遅い", foundAt: 50 },
    ],
  };
  project = applyPlaceCardOnBoard(project, a, 1, 2)!;
  project = applyPlaceCardOnBoard(project, b, 3, 4)!;
  project = applyConnectCards(project, a, b)!;
  project = {
    ...project,
    links: project.links.map((link) => ({ ...link, createdAt: 40 })),
  };

  const early = viewAt(project, 30);
  if (early.cards.length !== 1 || early.cards[0]?.id !== a) {
    throw new Error("only early card should remain");
  }
  if (early.links.length !== 0) {
    throw new Error("link created later must be hidden");
  }
  if (early.positions[a]?.x !== 1 || early.cardIds.includes(b)) {
    throw new Error("positions/cardIds must match stage1 filter");
  }

  const mid = viewAt(project, 45);
  if (mid.cards.length !== 1 || mid.links.length !== 0) {
    throw new Error("link without both card ends must drop");
  }
  const late = viewAt(project, 60);
  if (late.cards.length !== 2 || late.links.length !== 1) {
    throw new Error("both cards and link should appear at the end");
  }
});

test("viewAt stage2 replays place, kind, and removal snapshots", () => {
  const a = "a";
  const b = "b";
  let project = createEmptyProject("忠実", 1);
  const cardA = { id: a, title: "A", foundAt: 10 };
  const cardB = { id: b, title: "B", foundAt: 20 };
  project = { ...project, cards: [cardA, cardB] };
  project = appendEvent(project, { type: "card_added", at: 10, card: cardA });
  project = appendEvent(project, { type: "card_added", at: 20, card: cardB });
  project = applyPlaceCardOnBoard(project, a, 0, 0)!;
  project = appendEvent(project, {
    type: "card_placed",
    at: 11,
    cardId: a,
    x: 0,
    y: 0,
  });
  project = applyPlaceCardOnBoard(project, b, 100, 0)!;
  project = appendEvent(project, {
    type: "card_placed",
    at: 21,
    cardId: b,
    x: 100,
    y: 0,
  });
  project = applyConnectCards(project, a, b)!;
  const link = project.links[0]!;
  project = appendEvent(project, {
    type: "link_added",
    at: 22,
    link: { ...link, createdAt: 22 },
  });
  project = {
    ...project,
    links: project.links.map((item) =>
      item.id === link.id ? { ...item, createdAt: 22 } : item,
    ),
  };
  project = applyUpdateLink(project, link.id, { kind: "contradicts" })!;
  project = appendEvent(project, {
    type: "link_updated",
    at: 30,
    linkId: link.id,
    kind: "contradicts",
  });
  project = applyPlaceCardOnBoard(project, a, 50, 50)!;
  project = appendEvent(project, {
    type: "card_placed",
    at: 40,
    cardId: a,
    x: 50,
    y: 50,
  });

  const beforeMove = viewAt(project, 25);
  if (beforeMove.positions[a]?.x !== 0) {
    throw new Error("placement before later move must win at earlier at");
  }
  if (beforeMove.links[0]?.kind !== "connects") {
    throw new Error("kind update after at must not apply");
  }

  const afterKind = viewAt(project, 35);
  if (afterKind.links[0]?.kind !== "contradicts") {
    throw new Error("kind update must apply");
  }

  const removedLinks = project.links.filter(
    (item) => item.from === b || item.to === b,
  );
  const removedPos = project.boards[0]!.positions[b]!;
  project = applyRemoveCard(project, b)!;
  project = appendEvent(project, {
    type: "card_removed",
    at: 50,
    card: cardB,
    links: removedLinks,
    position: removedPos,
  });

  const beforeRemove = viewAt(project, 45);
  if (beforeRemove.cards.length !== 2 || beforeRemove.links.length !== 1) {
    throw new Error("removed-later card must resurrect for earlier at");
  }
  const afterRemove = viewAt(project, 60);
  if (
    afterRemove.cards.length !== 1 ||
    afterRemove.cards[0]?.id !== a ||
    afterRemove.links.length !== 0
  ) {
    throw new Error("removal at must hide card and cascaded links");
  }
});

test("replaySteps are discrete execution units, not a time continuum", () => {
  const a = "a";
  const b = "b";
  let project = createEmptyProject("ステップ", 1);
  const cardA = { id: a, title: "A", foundAt: 10 };
  const cardB = { id: b, title: "B", foundAt: 20 };
  project = { ...project, cards: [cardA, cardB] };
  project = appendEvent(project, { type: "card_added", at: 10, card: cardA });
  project = appendEvent(project, { type: "card_added", at: 20, card: cardB });
  project = applyPlaceCardOnBoard(project, a, 0, 0)!;
  project = appendEvent(project, {
    type: "card_placed",
    at: 11,
    cardId: a,
    x: 0,
    y: 0,
  });
  project = appendEvent(project, {
    type: "project_opened",
    at: 5,
  });
  project = appendEvent(project, {
    type: "card_updated",
    at: 15,
    cardId: a,
    title: "A'",
  });

  const steps = replaySteps(project);
  if (steps.length !== 4) {
    throw new Error(`expected 4 growth steps, got ${steps.length}`);
  }
  if (
    steps[0]?.label !== "追加 · A" ||
    steps[1]?.label !== "配置 · A" ||
    steps[2]?.label !== "編集 · A'" ||
    steps[3]?.label !== "追加 · B"
  ) {
    throw new Error(`unexpected step labels: ${steps.map((s) => s.label)}`);
  }
});

test("replaySteps include link connect and label edits", () => {
  const a = "a";
  const b = "b";
  let project = createEmptyProject("糸", 1);
  const cardA = { id: a, title: "A", foundAt: 1 };
  const cardB = { id: b, title: "B", foundAt: 2 };
  project = { ...project, cards: [cardA, cardB] };
  project = appendEvent(project, { type: "card_added", at: 1, card: cardA });
  project = appendEvent(project, { type: "card_added", at: 2, card: cardB });
  project = applyPlaceCardOnBoard(project, a, 0, 0)!;
  project = applyPlaceCardOnBoard(project, b, 40, 0)!;
  project = applyConnectCards(project, a, b)!;
  const link = project.links[0]!;
  project = appendEvent(project, {
    type: "link_added",
    at: 3,
    link: { ...link, createdAt: 3 },
  });
  project = appendEvent(project, {
    type: "link_updated",
    at: 4,
    linkId: link.id,
    label: "同一人物？",
    kind: "connects",
  });

  const steps = replaySteps(project);
  const labels = steps.map((step) => step.label);
  if (!labels.includes("糸 · 接続")) {
    throw new Error(`missing link connect step: ${labels}`);
  }
  if (!labels.includes("ラベル · 同一人物？")) {
    throw new Error(`missing link label step: ${labels}`);
  }
});

test("viewAt rewinds card body and link label via birth+update events", () => {
  const a = "a";
  const b = "b";
  let project = createEmptyProject("本文", 1);
  // Pre-log style (no events yet) — births are synthesized from current snapshots.
  project = {
    ...project,
    cards: [
      { id: a, title: "旧題", body: "旧メモ", foundAt: 10 },
      { id: b, title: "B", foundAt: 11 },
    ],
  };
  project = applyPlaceCardOnBoard(project, a, 0, 0)!;
  project = applyPlaceCardOnBoard(project, b, 40, 0)!;
  project = applyConnectCards(project, a, b)!;
  project = {
    ...project,
    links: project.links.map((link) => ({
      ...link,
      createdAt: 12,
      label: "旧ラベル",
    })),
  };
  const linkId = project.links[0]!.id;

  // After births would be taken, user edits (events only — as T024 records).
  project = {
    ...project,
    cards: project.cards.map((card) =>
      card.id === a ? { ...card, title: "新題", body: "新メモ" } : card,
    ),
    links: project.links.map((link) =>
      link.id === linkId ? { ...link, label: "新ラベル" } : link,
    ),
  };
  project = appendEvent(project, {
    type: "card_updated",
    at: 20,
    cardId: a,
    title: "新題",
    body: "新メモ",
  });
  project = appendEvent(project, {
    type: "link_updated",
    at: 21,
    linkId,
    label: "新ラベル",
    kind: "connects",
  });

  // Birth snapshots must reflect pre-edit content (as activateProject would persist).
  project = {
    ...project,
    events: [
      {
        type: "card_added" as const,
        at: 10,
        card: { id: a, title: "旧題", body: "旧メモ", foundAt: 10 },
      },
      {
        type: "card_added" as const,
        at: 11,
        card: { id: b, title: "B", foundAt: 11 },
      },
      {
        type: "link_added" as const,
        at: 12,
        link: {
          id: linkId,
          from: a,
          to: b,
          createdAt: 12,
          kind: "connects" as const,
          label: "旧ラベル",
        },
      },
      ...(project.events ?? []),
    ],
  };

  const before = viewAt(project, 15);
  const card = before.cards.find((item) => item.id === a);
  const link = before.links.find((item) => item.id === linkId);
  if (card?.title !== "旧題" || card?.body !== "旧メモ") {
    throw new Error(`card text not rewound: ${JSON.stringify(card)}`);
  }
  if (link?.label !== "旧ラベル") {
    throw new Error(`link label not rewound: ${JSON.stringify(link)}`);
  }

  const after = viewAt(project, 25);
  const cardAfter = after.cards.find((item) => item.id === a);
  const linkAfter = after.links.find((item) => item.id === linkId);
  if (cardAfter?.title !== "新題" || cardAfter?.body !== "新メモ") {
    throw new Error(`card text not advanced: ${JSON.stringify(cardAfter)}`);
  }
  if (linkAfter?.label !== "新ラベル") {
    throw new Error(`link label not advanced: ${JSON.stringify(linkAfter)}`);
  }
});

test("demo births separate connect from label, and keep card add+place", () => {
  const demo = withBirthEvents(createDemoProject(1_000_000));
  const steps = replaySteps(demo);
  const labels = steps.map((step) => step.label);
  const adds = labels.filter((label) => label.startsWith("追加 ·"));
  const places = labels.filter((label) => label.startsWith("配置 ·"));
  const connects = labels.filter(
    (label) => label === "糸 · 接続" || label === "糸 · 要検討",
  );
  const linkLabels = labels.filter((label) => label.startsWith("ラベル ·"));
  if (adds.length !== 5) {
    throw new Error(`expected 5 card adds, got ${adds.length}: ${labels}`);
  }
  if (places.length !== 5) {
    throw new Error(`expected 5 placements, got ${places.length}: ${labels}`);
  }
  if (connects.length !== 4) {
    throw new Error(`expected 4 connects, got ${connects.length}: ${labels}`);
  }
  if (linkLabels.length !== 4) {
    throw new Error(
      `expected 4 label steps separate from connect, got ${linkLabels.length}: ${labels}`,
    );
  }

  const firstConnect = steps.find(
    (step) => step.label === "糸 · 接続" || step.label === "糸 · 要検討",
  )!;
  const afterConnect = viewThrough(demo, firstConnect.through);
  if (afterConnect.links.some((link) => link.label)) {
    throw new Error("link must have no label right after connect step");
  }
  const firstLabel = steps.find((step) => step.label.startsWith("ラベル ·"))!;
  const afterLabel = viewThrough(demo, firstLabel.through);
  if (!afterLabel.links.some((link) => link.label)) {
    throw new Error("label step must attach a link label");
  }
});

test("same-ms connect steps appear one at a time via through index", () => {
  const demo = withBirthEvents(createDemoProject(1_000_000));
  const steps = replaySteps(demo);
  const connectSteps = steps.filter(
    (step) => step.label === "糸 · 接続" || step.label === "糸 · 要検討",
  );
  if (connectSteps.length !== 4) {
    throw new Error(`expected 4 connect steps, got ${connectSteps.length}`);
  }
  const counts = connectSteps.map(
    (step) => viewThrough(demo, step.through).links.length,
  );
  if (
    counts[0] !== 1 ||
    counts[1] !== 2 ||
    counts[2] !== 3 ||
    counts[3] !== 4
  ) {
    throw new Error(`links should accumulate 1,2,3,4 got ${counts}`);
  }
});

test("edited pre-log cards still get an add step", () => {
  const a = "a";
  let project = createEmptyProject("欠落", 1);
  project = {
    ...project,
    cards: [{ id: a, title: "新", body: "新本文", foundAt: 10 }],
  };
  project = appendEvent(project, {
    type: "card_updated",
    at: 20,
    cardId: a,
    title: "新",
    body: "新本文",
  });
  const steps = replaySteps(project);
  if (!steps.some((step) => step.label === "追加 · 新")) {
    throw new Error(`missing add step: ${steps.map((s) => s.label)}`);
  }
});

test("viewAt applies and rewinds card tags when event carries them", () => {
  const a = "a";
  let project = createEmptyProject("タグ", 1);
  project = {
    ...project,
    cards: [{ id: a, title: "カード", foundAt: 10 }],
    events: [
      {
        type: "card_added",
        at: 10,
        card: { id: a, title: "カード", foundAt: 10 },
      },
      {
        type: "card_updated",
        at: 20,
        cardId: a,
        title: "カード",
        tags: ["十七"],
      },
      {
        type: "card_updated",
        at: 30,
        cardId: a,
        title: "カード",
        body: "メモ",
      },
    ],
  };
  project = {
    ...project,
    cards: [
      {
        id: a,
        title: "カード",
        body: "メモ",
        tags: ["十七"],
        foundAt: 10,
      },
    ],
  };

  const mid = viewAt(project, 25);
  if (mid.cards[0]?.tags?.[0] !== "十七" || mid.cards[0]?.body) {
    throw new Error(
      `tags should apply before body edit: ${JSON.stringify(mid.cards[0])}`,
    );
  }
  const early = viewAt(project, 15);
  if (early.cards[0]?.tags) {
    throw new Error("tags must rewind when event is later");
  }
  const late = viewAt(project, 35);
  if (late.cards[0]?.tags?.[0] !== "十七" || late.cards[0]?.body !== "メモ") {
    throw new Error("title-only update must keep prior tags");
  }
});
