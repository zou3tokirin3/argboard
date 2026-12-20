/** 糸とラベルの置き場所（docs/link-ux.md 段階1）。DOM に触れない計算だけを置く。 */
import { dimsForCardId } from "./node-size.ts";
import type { Card, Link } from "./types.ts";

const LINK_LANE_GAP = 22;
/** 線の端とカードの縁のすき間。端の丸がカードに届く長さにする。 */
const END_GAP = 5;
/** ラベルを省略せずに出せる長さ（全角換算）。 */
const LABEL_MAX_UNITS = 12;
export const LABEL_HEIGHT = 22;
const LABEL_PAD_X = 8;

type Point = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
type Positions = Record<string, Point>;

export type LinkGeometry = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  mx: number;
  my: number;
  labelX: number;
  labelY: number;
  directed: boolean;
};

/** 半角は 0.5 文字と数える。 */
function charUnits(char: string): number {
  return /[\u0020-\u007e\uff61-\uff9f]/.test(char) ? 0.5 : 1;
}

export function truncateLabel(label: string): string {
  let units = 0;
  let kept = "";
  for (const char of label) {
    units += charUnits(char);
    if (units > LABEL_MAX_UNITS) return `${kept}…`;
    kept += char;
  }
  return label;
}

/** 表示する文字列。「要検討」はラベルがなくても「?」の札になる。 */
export function linkTag(link: Link, full: boolean): string {
  const label = full ? (link.label ?? "") : truncateLabel(link.label ?? "");
  if (link.kind !== "contradicts") return label;
  return label ? `? ${label}` : "?";
}

let measureContext: CanvasRenderingContext2D | null | undefined;

export function labelWidth(text: string): number {
  if (measureContext === undefined) {
    measureContext =
      globalThis.document?.createElement("canvas").getContext("2d") ?? null;
    if (measureContext) {
      measureContext.font = '600 11px "IBM Plex Sans JP", sans-serif';
    }
  }
  const measured =
    measureContext?.measureText(text).width ??
    [...text].reduce((sum, char) => sum + charUnits(char) * 11, 0);
  return Math.max(LABEL_HEIGHT, Math.ceil(measured) + LABEL_PAD_X * 2);
}

/** 線分のうち、どの箱にも隠れない一番長い区間（0〜1）。なければ null。 */
function longestClearSpan(
  from: Point,
  to: Point,
  boxes: readonly Box[],
  padX: number,
  padY: number,
): [number, number] | null {
  const hidden: [number, number][] = [];
  for (const box of boxes) {
    let enter = 0;
    let leave = 1;
    for (const [start, delta, min, max] of [
      [from.x, to.x - from.x, box.x - padX, box.x + box.w + padX],
      [from.y, to.y - from.y, box.y - padY, box.y + box.h + padY],
    ] as const) {
      if (Math.abs(delta) < 0.001) {
        if (start <= min || start >= max) leave = -1;
        continue;
      }
      const a = (min - start) / delta;
      const b = (max - start) / delta;
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    if (enter < leave) hidden.push([enter, leave]);
  }
  hidden.sort((a, b) => a[0] - b[0]);
  let best: [number, number] | null = null;
  let cursor = 0;
  for (const [enter, leave] of [...hidden, [1, 1] as const]) {
    if (enter - cursor > (best ? best[1] - best[0] : 0.001)) {
      best = [cursor, enter];
    }
    cursor = Math.max(cursor, leave);
  }
  return best;
}

/** `inside`（箱の中の点）から `toward` へ向かう線が、箱の縁を出る点。 */
function boxExit(inside: Point, toward: Point, box: Box): Point {
  const dx = toward.x - inside.x;
  const dy = toward.y - inside.y;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return inside;
  const sx =
    Math.abs(dx) < 0.001
      ? Number.POSITIVE_INFINITY
      : ((dx > 0 ? box.x + box.w : box.x) - inside.x) / dx;
  const sy =
    Math.abs(dy) < 0.001
      ? Number.POSITIVE_INFINITY
      : ((dy > 0 ? box.y + box.h : box.y) - inside.y) / dy;
  const t = Math.max(0, Math.min(sx, sy));
  return { x: inside.x + dx * t, y: inside.y + dy * t };
}

export function cardBox(
  cardId: string,
  positions: Positions,
  cards: ReadonlyArray<Pick<Card, "id" | "size">>,
): Box {
  const position = positions[cardId] ?? { x: 0, y: 0 };
  const { w, h } = dimsForCardId(cardId, cards);
  return { x: position.x, y: position.y, w, h };
}

function center(box: Box): Point {
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

/**
 * `boxes` は盤面の全カード。ラベルはそれらに隠れない場所へ置き、
 * 見える場所がなければ線の中ほど（往復は終点寄り）に残す。
 */
export function linkGeometry(
  link: Link,
  links: readonly Link[],
  positions: Positions,
  cards: ReadonlyArray<Pick<Card, "id" | "size">>,
  boxes: readonly Box[],
  taken: readonly Box[] = [],
): LinkGeometry {
  const fromBox = cardBox(link.from, positions, cards);
  const toBox = cardBox(link.to, positions, cards);
  const siblings = links
    .filter(
      (item) =>
        (item.from === link.from && item.to === link.to) ||
        (item.from === link.to && item.to === link.from),
    )
    .toSorted((left, right) => left.id.localeCompare(right.id));
  const directed = siblings.length >= 2;
  const lane = directed
    ? siblings.findIndex((item) => item.id === link.id) -
      (siblings.length - 1) / 2
    : 0;
  // 向きによらない軸でずらし、往復の2本が重ならないようにする。
  const forward = link.from < link.to;
  const axisFrom = center(forward ? fromBox : toBox);
  const axisTo = center(forward ? toBox : fromBox);
  const axisLength =
    Math.hypot(axisTo.x - axisFrom.x, axisTo.y - axisFrom.y) || 1;
  const px = -(axisTo.y - axisFrom.y) / axisLength;
  const py = (axisTo.x - axisFrom.x) / axisLength;
  const offset = lane * LINK_LANE_GAP;
  const shift = (point: Point) => ({
    x: point.x + px * offset,
    y: point.y + py * offset,
  });
  const a = shift(center(fromBox));
  const b = shift(center(toBox));
  const start = boxExit(a, b, fromBox);
  const end = boxExit(b, a, toBox);
  const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  const gap = Math.min(END_GAP, length / 4);
  const ux = (end.x - start.x) / length;
  const uy = (end.y - start.y) / length;
  const x1 = start.x + ux * gap;
  const y1 = start.y + uy * gap;
  const x2 = end.x - ux * gap;
  const y2 = end.y - uy * gap;
  const from = { x: x1, y: y1 };
  const to = { x: x2, y: y2 };

  // 往復の2本は終点寄りに置き、ラベル同士が重ならないようにする。
  const along = directed ? 0.65 : 0.5;
  const tag = linkTag(link, false);
  // ラベル全体が入る区間、次に線が見える区間。置き済みのラベルもなるべくよける。
  let span: [number, number] | null = null;
  if (tag) {
    const all = [...boxes, ...taken];
    const padX = labelWidth(tag) / 2;
    const padY = LABEL_HEIGHT / 2;
    span =
      longestClearSpan(from, to, all, padX, padY) ??
      longestClearSpan(from, to, boxes, padX, padY) ??
      longestClearSpan(from, to, all, 0, 0) ??
      longestClearSpan(from, to, boxes, 0, 0);
  }
  let labelX: number;
  let labelY: number;
  if (span) {
    const t = span[0] + (span[1] - span[0]) * along;
    labelX = x1 + (x2 - x1) * t;
    labelY = y1 + (y2 - y1) * t;
  } else {
    const side = lane === 0 ? 1 : Math.sign(lane);
    const t = directed ? 0.78 : 0.5;
    labelX = x1 + (x2 - x1) * t + px * side * 12;
    labelY = y1 + (y2 - y1) * t + py * side * 12 - (directed ? 0 : 14);
  }
  return {
    x1,
    y1,
    x2,
    y2,
    mx: (x1 + x2) / 2,
    my: (y1 + y2) / 2,
    labelX,
    labelY,
    directed,
  };
}

/** 全部の糸を置く。逃げ場の少ない短い糸から順に、ラベルの場所を取る。 */
export function layoutLinks(
  links: readonly Link[],
  positions: Positions,
  cards: ReadonlyArray<Pick<Card, "id" | "size">>,
  boxes: readonly Box[],
): Map<string, LinkGeometry> {
  const span = (link: Link) => {
    const a = center(cardBox(link.from, positions, cards));
    const b = center(cardBox(link.to, positions, cards));
    return Math.hypot(b.x - a.x, b.y - a.y);
  };
  const taken: Box[] = [];
  const placed = new Map<string, LinkGeometry>();
  for (const link of links.toSorted((a, b) => span(a) - span(b))) {
    const geometry = linkGeometry(link, links, positions, cards, boxes, taken);
    placed.set(link.id, geometry);
    const tag = linkTag(link, false);
    if (!tag) continue;
    const width = labelWidth(tag);
    taken.push({
      x: geometry.labelX - width / 2,
      y: geometry.labelY - LABEL_HEIGHT / 2,
      w: width,
      h: LABEL_HEIGHT,
    });
  }
  return placed;
}
