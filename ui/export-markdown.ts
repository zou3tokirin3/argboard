import { t } from "../src/i18n/index.ts";
import { dimsForCardId } from "./node-size.ts";
import { cardCenterInFrame, frameContainsFrame } from "./project.ts";
import { formatStoryWhenLabel, hasStoryWhen } from "./story-when.ts";
import type { ThoughtOutcome } from "./thought-outcome.ts";
import type { Board, Card, Frame, Link, Project } from "./types.ts";

type Translate = typeof t;

function oneLine(text: string): string {
  return text.replace(/\r\n|\r|\n/g, " ");
}

function escapeMermaid(text: string): string {
  return oneLine(text)
    .replaceAll("#", "#35;")
    .replaceAll("&", "#38;")
    .replaceAll('"', "#quot;")
    .replaceAll("<", "#60;")
    .replaceAll(">", "#62;")
    .replaceAll("[", "#91;")
    .replaceAll("]", "#93;")
    .replaceAll("|", "#124;")
    .replaceAll("`", "#96;");
}

function escapeMarkdownValue(text: string): string {
  return oneLine(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\\", "\\\\")
    .replace(/([`*_{}[\]()#+\-!|])/g, "\\$1");
}

function markdownCodeSpan(text: string): string {
  let ticks = 1;
  while (text.includes("`".repeat(ticks))) ticks += 1;
  const fence = "`".repeat(ticks);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** Keep the URL text unchanged. Safe http(s) values become autolinks. */
function markdownUrl(url: string): string {
  const value = oneLine(url.trim());
  if (/^https?:\/\/[^\s<>]+$/i.test(value)) return `<${value}>`;
  return markdownCodeSpan(value);
}

function cardRoleLabel(card: Card, translate: Translate): string {
  return card.role === "thought"
    ? translate("stream.role.thought")
    : translate("stream.role.finding");
}

function outcomeLabel(outcome: ThoughtOutcome, translate: Translate): string {
  switch (outcome) {
    case "open":
      return translate("thoughtOutcome.open.label");
    case "held":
      return translate("thoughtOutcome.held.label");
    case "failed":
      return translate("thoughtOutcome.failed.label");
  }
}

function thoughtSuffix(card: Card, translate: Translate): string {
  if (card.role !== "thought" || !card.outcome) return "";
  return translate("export.markdown.outcome", {
    outcome: outcomeLabel(card.outcome, translate),
  });
}

function isPlaced(cardId: string, boards: readonly Board[]): boolean {
  return boards.some((board) => board.cardIds.includes(cardId));
}

function nodeCaption(
  card: Card,
  placed: boolean,
  translate: Translate,
): string {
  const title = `${card.title}${thoughtSuffix(card, translate)}`;
  if (!placed) {
    return `${translate("export.markdown.unplacedRole", {
      placement: translate("stream.status.unplaced"),
      role: cardRoleLabel(card, translate),
    })}: ${title}`;
  }
  return `${cardRoleLabel(card, translate)}: ${title}`;
}

function frameCaption(frame: Frame, translate: Translate): string {
  const title = frame.title.trim() || translate("board.frame.untitled");
  return `${translate("export.markdown.frame")}: ${title}`;
}

function mermaidFence(source: string): string {
  let ticks = 3;
  while (source.includes("`".repeat(ticks))) ticks += 1;
  const fence = "`".repeat(ticks);
  return `${fence}mermaid\n${source}\n${fence}`;
}

function markdownBody(body: string): string {
  let ticks = 3;
  while (body.includes("`".repeat(ticks))) ticks += 1;
  const fence = "`".repeat(ticks);
  return `${fence}\n${body}\n${fence}`;
}

function containingFrames(
  cardId: string,
  board: Board,
  cards: readonly Card[],
): Frame[] {
  const pos = board.positions[cardId];
  if (!pos) return [];
  const dims = dimsForCardId(cardId, cards);
  return (board.frames ?? []).filter((frame) =>
    cardCenterInFrame(pos, dims, frame),
  );
}

function smallestFrame(frames: readonly Frame[]): Frame | undefined {
  return [...frames].sort(
    (a, b) => a.w * a.h - b.w * b.h || a.id.localeCompare(b.id),
  )[0];
}

function parentFrame(
  frame: Frame,
  frames: readonly Frame[],
): Frame | undefined {
  const parents = frames.filter(
    (other) =>
      other.id !== frame.id &&
      frameContainsFrame(other, frame) &&
      (other.w * other.h > frame.w * frame.h ||
        (other.w * other.h === frame.w * frame.h &&
          other.id.localeCompare(frame.id) < 0)),
  );
  return smallestFrame(parents);
}

function emitNode(
  id: string,
  card: Card,
  placed: boolean,
  translate: Translate,
): string {
  const caption = escapeMermaid(nodeCaption(card, placed, translate));
  if (card.role === "thought" && placed) return `${id}(["${caption}"])`;
  return `${id}["${caption}"]`;
}

function emitFrames(
  frames: readonly Frame[],
  frameIds: Map<string, string>,
  parentId: string | undefined,
  cardsByFrame: Map<string, Card[]>,
  nodeIds: Map<string, string>,
  placedIds: Set<string>,
  indent: string,
  translate: Translate,
): string[] {
  const children = frames.filter(
    (frame) => parentFrame(frame, frames)?.id === parentId,
  );
  const lines: string[] = [];
  for (const frame of children) {
    const sid = frameIds.get(frame.id)!;
    lines.push(
      `${indent}subgraph ${sid}["${escapeMermaid(frameCaption(frame, translate))}"]`,
    );
    for (const card of cardsByFrame.get(frame.id) ?? []) {
      lines.push(
        `${indent}  ${emitNode(nodeIds.get(card.id)!, card, placedIds.has(card.id), translate)}`,
      );
    }
    lines.push(
      ...emitFrames(
        frames,
        frameIds,
        frame.id,
        cardsByFrame,
        nodeIds,
        placedIds,
        `${indent}  `,
        translate,
      ),
    );
    lines.push(`${indent}end`);
  }
  return lines;
}

function emitEdge(
  link: Link,
  fromId: string,
  toId: string,
  translate: Translate,
): string {
  const label = link.label?.trim() ?? "";
  if (link.kind === "contradicts") {
    const text = label
      ? `${translate("inspector.link.kind.contradicts")}: ${label}`
      : translate("inspector.link.kind.contradicts");
    return `  ${fromId} -. "${escapeMermaid(text)}" .-> ${toId}`;
  }
  if (label) return `  ${fromId} -->|"${escapeMermaid(label)}"| ${toId}`;
  return `  ${fromId} --> ${toId}`;
}

function boardFlowchart(
  project: Project,
  board: Board | undefined,
  diagramCards: Card[],
  placedIds: Set<string>,
  translate: Translate,
): string {
  const nodeIds = new Map<string, string>();
  diagramCards.forEach((card, index) => {
    nodeIds.set(card.id, `n${index}`);
  });
  const frames = board?.frames ?? [];
  const frameIds = new Map(
    frames.map((frame, index) => [frame.id, `f${index}`]),
  );
  const cardsByFrame = new Map<string, Card[]>();
  const framed = new Set<string>();
  if (board) {
    for (const card of diagramCards) {
      if (!placedIds.has(card.id) || !board.cardIds.includes(card.id)) continue;
      const home = smallestFrame(
        containingFrames(card.id, board, project.cards),
      );
      if (!home) continue;
      framed.add(card.id);
      const list = cardsByFrame.get(home.id) ?? [];
      list.push(card);
      cardsByFrame.set(home.id, list);
    }
  }
  const lines = ["flowchart LR"];
  lines.push(
    ...emitFrames(
      frames,
      frameIds,
      undefined,
      cardsByFrame,
      nodeIds,
      placedIds,
      "  ",
      translate,
    ),
  );
  for (const card of diagramCards) {
    if (framed.has(card.id)) continue;
    lines.push(
      `  ${emitNode(nodeIds.get(card.id)!, card, placedIds.has(card.id), translate)}`,
    );
  }
  for (const link of project.links) {
    const fromId = nodeIds.get(link.from);
    const toId = nodeIds.get(link.to);
    if (!fromId || !toId) continue;
    lines.push(emitEdge(link, fromId, toId, translate));
  }
  return lines.join("\n");
}

function cardSection(
  card: Card,
  placed: boolean,
  byId: Map<string, Card>,
  translate: Translate,
): string {
  const lines = [
    `### ${escapeMarkdownValue(nodeCaption(card, placed, translate))}`,
  ];
  if (hasStoryWhen(card)) {
    lines.push(
      `- ${translate("stream.storyWhen.label")}: ${escapeMarkdownValue(formatStoryWhenLabel(card))}`,
    );
  }
  if (card.tags?.length) {
    lines.push(
      `- ${translate("export.markdown.tags")}: ${card.tags.map(escapeMarkdownValue).join(translate("export.markdown.tagSeparator"))}`,
    );
  }
  if (card.url?.trim()) {
    lines.push(
      `- ${translate("export.markdown.url")}: ${markdownUrl(card.url)}`,
    );
  }
  const viaTitle = card.foundVia ? byId.get(card.foundVia)?.title : undefined;
  if (viaTitle) {
    lines.push(
      `- ${translate("export.markdown.foundVia")}: ${escapeMarkdownValue(viaTitle)}`,
    );
  }
  const body = card.body?.trim();
  if (body) {
    lines.push("", markdownBody(body));
  }
  return lines.join("\n");
}

function expandLinked(project: Project, seed: Card[]): Card[] {
  const ids = new Set(seed.map((card) => card.id));
  let grew = true;
  while (grew) {
    grew = false;
    for (const link of project.links) {
      if (ids.has(link.from) && !ids.has(link.to) && byCard(project, link.to)) {
        ids.add(link.to);
        grew = true;
      }
      if (
        ids.has(link.to) &&
        !ids.has(link.from) &&
        byCard(project, link.from)
      ) {
        ids.add(link.from);
        grew = true;
      }
    }
  }
  return project.cards.filter((card) => ids.has(card.id));
}

function byCard(project: Project, id: string): Card | undefined {
  return project.cards.find((card) => card.id === id);
}

function cardsForBoard(
  project: Project,
  board: Board,
  unplaced: Card[],
  includeUnplaced: boolean,
): Card[] {
  const byId = new Map(project.cards.map((card) => [card.id, card]));
  const placed = board.cardIds
    .map((id) => byId.get(id))
    .filter((card): card is Card => Boolean(card));
  const seed = includeUnplaced ? [...placed, ...unplaced] : placed;
  return expandLinked(project, seed);
}

/** AI-oriented Markdown snapshot. Does not include images or board coordinates. */
export function projectToMarkdown(
  project: Project,
  translate: Translate = t,
): string {
  const boards = project.boards ?? [];
  const placedIds = new Set(
    project.cards
      .filter((card) => isPlaced(card.id, boards))
      .map((card) => card.id),
  );
  const unplaced = project.cards.filter((card) => !placedIds.has(card.id));
  const byId = new Map(project.cards.map((card) => [card.id, card]));
  const parts = [
    `# ${escapeMarkdownValue(project.name)}`,
    "",
    `## ${translate("export.markdown.connections")}`,
    "",
  ];

  if (boards.length === 0) {
    parts.push(
      mermaidFence(
        boardFlowchart(project, undefined, project.cards, placedIds, translate),
      ),
    );
  } else if (boards.length === 1) {
    parts.push(
      mermaidFence(
        boardFlowchart(
          project,
          boards[0],
          cardsForBoard(project, boards[0]!, unplaced, true),
          placedIds,
          translate,
        ),
      ),
    );
  } else {
    boards.forEach((board, index) => {
      parts.push(`### ${escapeMarkdownValue(board.name)}`, "");
      parts.push(
        mermaidFence(
          boardFlowchart(
            project,
            board,
            cardsForBoard(project, board, unplaced, index === 0),
            placedIds,
            translate,
          ),
        ),
        "",
      );
    });
  }

  parts.push("", `## ${translate("export.markdown.cards")}`, "");
  const placedFindings = project.cards.filter(
    (card) => placedIds.has(card.id) && card.role !== "thought",
  );
  const placedThoughts = project.cards.filter(
    (card) => placedIds.has(card.id) && card.role === "thought",
  );
  for (const card of [...placedFindings, ...placedThoughts, ...unplaced]) {
    parts.push(cardSection(card, placedIds.has(card.id), byId, translate), "");
  }
  parts.push(translate("export.markdown.noImages"), "");
  return parts.join("\n");
}
