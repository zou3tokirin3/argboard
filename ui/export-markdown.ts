import { t } from "../src/i18n/index.ts";
import { dimsForCardId } from "./node-size.ts";
import { cardCenterInFrame, frameContainsFrame } from "./project.ts";
import { formatStoryWhenLabel, hasStoryWhen } from "./story-when.ts";
import { thoughtOutcomeLabel } from "./thought-outcome.ts";
import type { Board, Card, Frame, Link, Project } from "./types.ts";

function oneLine(text: string): string {
  return text.replace(/\r\n|\r|\n/g, " ").replaceAll("```", "'''");
}

function escapeMermaid(text: string): string {
  return oneLine(text)
    .replaceAll("#", "#35;")
    .replaceAll('"', "#quot;")
    .replaceAll("[", "#91;")
    .replaceAll("]", "#93;")
    .replaceAll("|", "#124;")
    .replaceAll("`", "#96;");
}

function cardRoleLabel(card: Card): string {
  return card.role === "thought"
    ? t("stream.role.thought")
    : t("stream.role.finding");
}

function thoughtSuffix(card: Card): string {
  if (card.role !== "thought" || !card.outcome) return "";
  return `（${thoughtOutcomeLabel(card.outcome)}）`;
}

function isPlaced(cardId: string, boards: readonly Board[]): boolean {
  return boards.some((board) => board.cardIds.includes(cardId));
}

function nodeCaption(card: Card, placed: boolean): string {
  const title = `${card.title}${thoughtSuffix(card)}`;
  if (!placed) return `${t("stream.status.unplaced")}: ${title}`;
  return `${cardRoleLabel(card)}: ${title}`;
}

function frameCaption(frame: Frame): string {
  const title = frame.title.trim() || t("board.frame.untitled");
  return `${t("export.markdown.frame")}: ${title}`;
}

function mermaidFence(source: string): string {
  let ticks = 3;
  while (source.includes("`".repeat(ticks))) ticks += 1;
  const fence = "`".repeat(ticks);
  return `${fence}mermaid\n${source}\n${fence}`;
}

function markdownBody(body: string): string {
  const text = body.replaceAll("```", "'''");
  if (!text.includes("`")) return text;
  let ticks = 3;
  while (text.includes("`".repeat(ticks))) ticks += 1;
  const fence = "`".repeat(ticks);
  return `${fence}\n${text}\n${fence}`;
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

function emitNode(id: string, card: Card, placed: boolean): string {
  const caption = escapeMermaid(nodeCaption(card, placed));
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
): string[] {
  const children = frames.filter(
    (frame) => parentFrame(frame, frames)?.id === parentId,
  );
  const lines: string[] = [];
  for (const frame of children) {
    const sid = frameIds.get(frame.id)!;
    lines.push(
      `${indent}subgraph ${sid}["${escapeMermaid(frameCaption(frame))}"]`,
    );
    for (const card of cardsByFrame.get(frame.id) ?? []) {
      lines.push(
        `${indent}  ${emitNode(nodeIds.get(card.id)!, card, placedIds.has(card.id))}`,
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
      ),
    );
    lines.push(`${indent}end`);
  }
  return lines;
}

function emitEdge(link: Link, fromId: string, toId: string): string {
  const label = link.label?.trim() ?? "";
  if (link.kind === "contradicts") {
    const text = label
      ? `${t("inspector.link.kind.contradicts")}: ${label}`
      : t("inspector.link.kind.contradicts");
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
    ),
  );
  for (const card of diagramCards) {
    if (framed.has(card.id)) continue;
    lines.push(
      `  ${emitNode(nodeIds.get(card.id)!, card, placedIds.has(card.id))}`,
    );
  }
  for (const link of project.links) {
    const fromId = nodeIds.get(link.from);
    const toId = nodeIds.get(link.to);
    if (!fromId || !toId) continue;
    lines.push(emitEdge(link, fromId, toId));
  }
  return lines.join("\n");
}

function cardSection(
  card: Card,
  placed: boolean,
  byId: Map<string, Card>,
): string {
  const lines = [`### ${oneLine(nodeCaption(card, placed))}`];
  if (hasStoryWhen(card)) {
    lines.push(
      `- ${t("export.markdown.storyWhen")}: ${oneLine(formatStoryWhenLabel(card))}`,
    );
  }
  if (card.tags?.length) {
    lines.push(
      `- ${t("export.markdown.tags")}: ${card.tags.map(oneLine).join("、")}`,
    );
  }
  if (card.url?.trim()) {
    lines.push(`- ${t("export.markdown.url")}: ${oneLine(card.url.trim())}`);
  }
  const viaTitle = card.foundVia ? byId.get(card.foundVia)?.title : undefined;
  if (viaTitle) {
    lines.push(`- ${t("export.markdown.foundVia")}: ${oneLine(viaTitle)}`);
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
export function projectToMarkdown(project: Project): string {
  const boards = project.boards ?? [];
  const placedIds = new Set(
    project.cards
      .filter((card) => isPlaced(card.id, boards))
      .map((card) => card.id),
  );
  const unplaced = project.cards.filter((card) => !placedIds.has(card.id));
  const byId = new Map(project.cards.map((card) => [card.id, card]));
  const parts = [
    `# ${oneLine(project.name)}`,
    "",
    `## ${t("export.markdown.connections")}`,
    "",
  ];

  if (boards.length === 0) {
    parts.push(
      mermaidFence(
        boardFlowchart(project, undefined, project.cards, placedIds),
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
        ),
      ),
    );
  } else {
    boards.forEach((board, index) => {
      parts.push(`### ${oneLine(board.name)}`, "");
      parts.push(
        mermaidFence(
          boardFlowchart(
            project,
            board,
            cardsForBoard(project, board, unplaced, index === 0),
            placedIds,
          ),
        ),
        "",
      );
    });
  }

  parts.push("", `## ${t("export.markdown.cards")}`, "");
  const placedFindings = project.cards.filter(
    (card) => placedIds.has(card.id) && card.role !== "thought",
  );
  const placedThoughts = project.cards.filter(
    (card) => placedIds.has(card.id) && card.role === "thought",
  );
  for (const card of [...placedFindings, ...placedThoughts, ...unplaced]) {
    parts.push(cardSection(card, placedIds.has(card.id), byId), "");
  }
  parts.push(t("export.markdown.noImages"), "");
  return parts.join("\n");
}
