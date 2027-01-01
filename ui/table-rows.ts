import { lang, t } from "../src/i18n/index.ts";
import { isLocalMediaRef } from "./media.ts";
import { dimsForCardId } from "./node-size.ts";
import { cardCenterInFrame, sortCardsByFoundViaTree } from "./project.ts";
import { formatStoryWhenLabel } from "./story-when.ts";
import type { TableColumnId } from "./table-columns.ts";
import { thoughtOutcomeLabel } from "./thought-outcome.ts";
import type { Board, Card, Link, Project } from "./types.ts";

export type TableRecord = {
  id: string;
  thought: boolean;
  outcome?: Card["outcome"];
  tags: string[];
  values: Record<TableColumnId, string>;
};

const foundAtFormat = new Intl.DateTimeFormat(
  lang === "en" ? "en-GB" : "ja-JP",
  {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  },
);

export function formatFoundAt(foundAt: number): string {
  return foundAtFormat.format(foundAt);
}

function mainBoard(project: Project): Board | undefined {
  return project.boards[0];
}

function isPlaced(cardId: string, board: Board | undefined): boolean {
  return Boolean(board?.cardIds.includes(cardId));
}

function frameTitles(card: Card, project: Project): string {
  const board = mainBoard(project);
  const pos = board?.positions[card.id];
  if (!board || !pos) return "";
  const dims = dimsForCardId(card.id, project.cards);
  return (board.frames ?? [])
    .filter((frame) => cardCenterInFrame(pos, dims, frame))
    .map((frame) => frame.title.trim() || t("board.frame.untitled"))
    .join(t("table.list.sep"));
}

function otherCardTitle(cardId: string, byId: Map<string, Card>): string {
  return byId.get(cardId)?.title ?? "";
}

function linkNote(link: Link): string {
  const review =
    link.kind === "contradicts" ? t("inspector.link.kind.contradicts") : "";
  const label = link.label?.trim() ?? "";
  if (review && label)
    return t("table.link.reviewNote", { kind: review, label });
  return review || label;
}

function linkText(
  card: Card,
  links: readonly Link[],
  byId: Map<string, Card>,
): string {
  const parts: string[] = [];
  for (const link of links) {
    const otherId =
      link.from === card.id ? link.to : link.to === card.id ? link.from : "";
    if (!otherId) continue;
    const title = otherCardTitle(otherId, byId);
    if (!title) continue;
    const note = linkNote(link);
    parts.push(note ? t("table.link.withNote", { title, note }) : title);
  }
  return parts.join(t("table.list.sep"));
}

function tagText(tags: readonly string[] | undefined): string {
  return (tags ?? []).map((tag) => `#${tag}`).join(" ");
}

export function tableColumnLabel(id: TableColumnId): string {
  switch (id) {
    case "title":
      return t("stream.title.label");
    case "role":
      return t("stream.role.label");
    case "outcome":
      return t("stream.outcome.label");
    case "tags":
      return t("inspector.tag.label");
    case "body":
      return t("capture.body.label");
    case "url":
      return t("capture.source.label");
    case "when":
      return t("capture.storyTime.label");
    case "image":
      return t("cardImage.label");
    case "foundAt":
      return t("table.col.foundAt");
    case "via":
      return t("export.markdown.foundVia");
    case "links":
      return t("inspector.links.label");
    case "frame":
      return t("export.markdown.frame");
    case "placed":
      return t("stream.placement.label");
  }
}

export function buildTableRecords(project: Project): TableRecord[] {
  const byId = new Map(project.cards.map((card) => [card.id, card]));
  const board = mainBoard(project);
  return sortCardsByFoundViaTree(project.cards).map((card) => {
    const thought = card.role === "thought";
    const tags = [...(card.tags ?? [])];
    const viaTitle = card.foundVia
      ? (byId.get(card.foundVia)?.title ?? "")
      : "";
    const values: Record<TableColumnId, string> = {
      title: card.title,
      role: thought ? t("stream.role.thought") : t("stream.role.finding"),
      outcome: thought && card.outcome ? thoughtOutcomeLabel(card.outcome) : "",
      tags: tagText(tags),
      body: card.body ?? "",
      url: card.url ?? "",
      when: formatStoryWhenLabel(card),
      image:
        isLocalMediaRef(card.image) || card.ogpImage
          ? t("table.image.yes")
          : "",
      foundAt: formatFoundAt(card.foundAt),
      via: viaTitle,
      links: linkText(card, project.links, byId),
      frame: frameTitles(card, project),
      placed: isPlaced(card.id, board)
        ? t("stream.placement.placed")
        : t("stream.placement.unplaced"),
    };
    return {
      id: card.id,
      thought,
      outcome: thought ? card.outcome : undefined,
      tags,
      values,
    };
  });
}
