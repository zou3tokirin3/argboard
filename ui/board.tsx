import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../src/i18n/index.ts";
import { boardContentBounds, fitViewportToRect } from "./board-fit.ts";
import {
  type Corner,
  editingFrameId,
  FRAME_BAND,
  FrameDeleteBar,
  FrameHandles,
  FrameLabels,
  FrameLayer,
  FrameNameField,
} from "./board-frames.tsx";
import {
  BoardSourceMark,
  ChevronLeftIcon,
  ChevronRightIcon,
  ListIcon,
  MinusIcon,
  PlusIcon,
  ScanIcon,
  SkipForwardIcon,
  SunIcon,
  XIcon,
} from "./icons.tsx";
import {
  type Box,
  cardBox,
  LABEL_HEIGHT,
  type LinkGeometry,
  labelWidth,
  layoutLinks,
  linkTag,
} from "./link-geometry.ts";
import { useLinkLabelDraft } from "./link-label-draft.ts";
import { isLocalMediaRef } from "./media.ts";
import { MediaThumb } from "./media-thumb.tsx";
import { isNarrowScreen, useNarrowScreen } from "./narrow-screen.ts";
import {
  ADHESIVE_HEIGHT,
  dimsForCardId,
  NODE_DIMS,
  type NodeDims,
  nodeDims,
} from "./node-size.ts";
import { BOARD_HEADER_TEXT_X } from "./outcome-stamp.ts";
import { OutcomeStampLayer } from "./outcome-stamp.tsx";
import {
  captureFrameMove,
  type FrameMove,
  focusReachableIds,
} from "./project.ts";
import {
  boardFilterSync,
  boardLitIds,
  clearCardSelection,
  clearFocusView,
  clearReplay,
  commitCardPlacements,
  commitFrameMove,
  commitFrameResize,
  connectCards,
  createFrame,
  expandFocusHops,
  flushSave,
  focusHops,
  focusOrigin,
  isReplaying,
  laneView,
  moveCardsOnBoardLocal,
  moveFrameLocal,
  openStoryChrono,
  panelPhase,
  phoneInspectorVisible,
  placeCardOnBoard,
  project,
  projectMenuVisible,
  replayIndex,
  replayStepList,
  revealCardId,
  revealCardInStream,
  selectCardFromBoard,
  selectedCardId,
  selectedCardIds,
  selectedLinkId,
  selectFrame,
  setBoardViewportLocal,
  setFocusView,
  setReplayIndex,
  setSelectedCards,
  shrinkFocusHops,
  spawnThoughtFromLink,
  stepReplay,
  toggleCardInSelection,
  updateFrameLocal,
  viewProject,
} from "./state.ts";
import { collectTagUsage, fitTagsOneLine, normalizeTag } from "./tags.ts";
import type { Board, Card, Link } from "./types.ts";
import { CARD_MIME } from "./types.ts";

const MIN_ZOOM = 0.4;
const MAX_ZOOM = 2.5;
const DEFAULT_DIMS = NODE_DIMS.m;
/** 「枠で囲む」の余白と、つまみで縮められる下限。 */
const FRAME_PADDING = 24;
/** 最小倍率 0.4 でも題名の帯（30px）の下にカードが来る余白。 */
const FRAME_TOP_PADDING = 76;
const FRAME_MIN = { w: 120, h: 80 };
/** これより小さい動きは、押しただけとみなす（画面の px）。 */
const DRAG_SLOP = 3;
/** 指のタップは少しずれるので、枠の拡大判定は広めにする。 */
const FRAME_VIEW_SLOP = 12;

function sourceHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || url;
  } catch {
    return url;
  }
}

type Viewport = { x: number; y: number; zoom: number };
type Point = { x: number; y: number };
type Rubber = {
  fromId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  targetId: string | null;
};
type Marquee = { x1: number; y1: number; x2: number; y2: number };
/** 押した場所。`started` までは pointer を掴まず、ダブルクリックを通す。 */
type Press = {
  clientX: number;
  clientY: number;
  started: boolean;
};
type Drag =
  | (Press & { type: "frame-move"; move: FrameMove })
  | (Press & {
      type: "frame-resize";
      frameId: string;
      corner: Corner;
      origin: { x: number; y: number; w: number; h: number };
    })
  | (Press & { type: "frame-view"; frameId: string; origin: Viewport })
  | { type: "pan"; startX: number; startY: number; origin: Viewport }
  | {
      type: "node";
      cardId: string;
      cardIds: string[];
      offsetX: number;
      offsetY: number;
      originPositions: Record<string, { x: number; y: number }>;
    }
  | { type: "link"; fromId: string; targetId: string | null }
  | {
      type: "marquee";
      startX: number;
      startY: number;
      currentX: number;
      currentY: number;
    };
/** カーソルを乗せている糸かカード。`FrontLinks` だけが読み、盤面は描き直さない。 */
const hovered = signal<{ kind: "link" | "card"; id: string } | null>(null);
/** ドラッグ中は乗せた反応を止める。 */
const dragging = signal(false);
/** ボードの上でラベルを書く糸。`field` が false なら「＋ひとこと」の札だけ出す。保存も同期もしない。 */
const labelEditor = signal<{ linkId: string; field: boolean } | null>(null);

function editLabel(event: PointerEvent, linkId: string): void {
  event.stopPropagation();
  event.preventDefault();
  selectLink(linkId);
  labelEditor.value = { linkId, field: true };
}

function hoverProps(kind: "link" | "card", id: string) {
  return {
    onPointerEnter: (event: PointerEvent) => {
      // タッチには「乗せる」がない。選択の見え方に任せる。
      if (event.pointerType !== "touch") hovered.value = { kind, id };
    },
    onPointerLeave: () => {
      const current = hovered.peek();
      if (current?.kind === kind && current.id === id) hovered.value = null;
    },
  };
}

function defaultViewport(boardViewport?: Viewport): Viewport {
  return boardViewport ?? { x: 0, y: 0, zoom: 1 };
}

function prefersReducedMotion(): boolean {
  return (
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ===
    true
  );
}

/** Ease-out pan from current viewport toward a target (stream reveal). */
function animateBoardPan(
  from: Viewport,
  to: Viewport,
  onFrame: (vp: Viewport) => void,
  onDone: () => void,
): () => void {
  if (prefersReducedMotion()) {
    onFrame(to);
    onDone();
    return () => {};
  }
  const durationMs = 280;
  const start = performance.now();
  let frame = 0;
  let cancelled = false;
  const tick = (now: number) => {
    if (cancelled) return;
    const t = Math.min(1, (now - start) / durationMs);
    const e = 1 - (1 - t) ** 3;
    onFrame({
      x: from.x + (to.x - from.x) * e,
      y: from.y + (to.y - from.y) * e,
      zoom: from.zoom,
    });
    if (t < 1) frame = requestAnimationFrame(tick);
    else onDone();
  };
  frame = requestAnimationFrame(tick);
  return () => {
    cancelled = true;
    cancelAnimationFrame(frame);
  };
}

function primaryBoard(
  p: { boards: Board[] } | null | undefined,
): Board | undefined {
  return p?.boards[0];
}

type Shift = { x: number; y: number };
const NO_SHIFT: Shift = { x: 0, y: 0 };
const SHIFT_SAME_PX = 0.05;
const LABEL_CLEAR = 4;

/** Subpixel rounding must not turn a settled position into another state update. */
function shiftMoved(current: Shift, next: Shift): boolean {
  return (
    Math.abs(current.x - next.x) >= SHIFT_SAME_PX ||
    Math.abs(current.y - next.y) >= SHIFT_SAME_PX
  );
}

function overlapsRect(
  a: { left: number; right: number; top: number; bottom: number },
  b: { left: number; right: number; top: number; bottom: number },
) {
  return (
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
  );
}

function movedRect(
  base: { left: number; right: number; top: number; bottom: number },
  dy: number,
) {
  return {
    left: base.left,
    right: base.right,
    top: base.top + dy,
    bottom: base.bottom + dy,
  };
}

function insideCanvas(
  rect: { top: number; bottom: number },
  canvasRect: DOMRect,
) {
  return (
    rect.top >= canvasRect.top + LABEL_CLEAR &&
    rect.bottom <= canvasRect.bottom - LABEL_CLEAR
  );
}

/** 名前と重なるバーは、ずらしたあともどの名前とも重ならず画面内に残る位置へ動かす。 */
function shiftClearOfFrameLabels(
  canvas: HTMLElement,
  el: HTMLElement,
  current: Shift,
): Shift {
  const canvasRect = canvas.getBoundingClientRect();
  const rect = el.getBoundingClientRect();
  const base = {
    left: rect.left - current.x,
    right: rect.right - current.x,
    top: rect.top - current.y,
    bottom: rect.bottom - current.y,
  };
  const labels = [
    ...canvas.querySelectorAll(
      ".frame-label, .frame-color-pick, .board__frame-delete",
    ),
  ].map((node) => node.getBoundingClientRect());
  if (labels.every((label) => !overlapsRect(base, label))) return NO_SHIFT;
  const candidates = labels.flatMap((label) => [
    label.top - LABEL_CLEAR - base.bottom,
    label.bottom + LABEL_CLEAR - base.top,
  ]);
  const clear = candidates
    .map((y) => ({ y, rect: movedRect(base, y) }))
    .filter(
      ({ rect: next }) =>
        insideCanvas(next, canvasRect) &&
        labels.every((label) => !overlapsRect(next, label)),
    )
    .sort((a, b) => Math.abs(a.y) - Math.abs(b.y) || a.y - b.y);
  if (clear[0]) return { x: 0, y: clear[0].y };
  const dy = Math.min(
    Math.max(0, canvasRect.top + LABEL_CLEAR - base.top),
    canvasRect.bottom - LABEL_CLEAR - base.bottom,
  );
  return { x: 0, y: dy };
}

function movedRectXY(
  base: { left: number; right: number; top: number; bottom: number },
  shift: Shift,
) {
  return {
    left: base.left + shift.x,
    right: base.right + shift.x,
    top: base.top + shift.y,
    bottom: base.bottom + shift.y,
  };
}

function coversCardCenter(
  bar: { left: number; right: number; top: number; bottom: number },
  card: DOMRect,
) {
  const cx = (card.left + card.right) / 2;
  const cy = (card.top + card.bottom) / 2;
  return cx >= bar.left && cx <= bar.right && cy >= bar.top && cy <= bar.bottom;
}

function clampShiftToCanvas(
  base: { left: number; right: number; top: number; bottom: number },
  canvasRect: DOMRect,
  shift: Shift,
  pad: number,
): Shift {
  let x = shift.x;
  let y = shift.y;
  const box = () => movedRectXY(base, { x, y });
  let next = box();
  if (next.top < canvasRect.top + pad) y += canvasRect.top + pad - next.top;
  next = box();
  if (next.bottom > canvasRect.bottom - pad) {
    y += canvasRect.bottom - pad - next.bottom;
  }
  next = box();
  if (next.left < canvasRect.left + pad) x += canvasRect.left + pad - next.left;
  next = box();
  if (next.right > canvasRect.right - pad) {
    x += canvasRect.right - pad - next.right;
  }
  return { x, y };
}

/** 選択バーを盤面の内側に置き、選んだカードの中心を覆わない。 */
function placeFocusBar(
  canvas: HTMLElement,
  el: HTMLElement,
  current: Shift,
): Shift {
  const canvasRect = canvas.getBoundingClientRect();
  const rect = el.getBoundingClientRect();
  const base = {
    left: rect.left - current.x,
    right: rect.right - current.x,
    top: rect.top - current.y,
    bottom: rect.bottom - current.y,
  };
  const pad = 4;
  const selected = [
    ...canvas.querySelectorAll<HTMLElement>(
      '[data-testid="board-node"].is-selected',
    ),
  ].map((node) => node.getBoundingClientRect());
  const labels = [
    ...canvas.querySelectorAll(
      ".frame-label, .frame-color-pick, .board__frame-delete",
    ),
  ].map((node) => node.getBoundingClientRect());
  const fits = (shift: Shift, avoidLabels: boolean) => {
    const bar = movedRectXY(base, shift);
    if (bar.top < canvasRect.top + pad - 0.5) return false;
    if (bar.bottom > canvasRect.bottom - pad + 0.5) return false;
    if (bar.left < canvasRect.left + pad - 0.5) return false;
    if (bar.right > canvasRect.right - pad + 0.5) return false;
    if (selected.some((card) => overlapsRect(bar, card))) return false;
    if (avoidLabels && labels.some((label) => overlapsRect(bar, label))) {
      return false;
    }
    return true;
  };
  const candidates: Shift[] = [{ x: 0, y: 0 }];
  for (const label of labels) {
    candidates.push({ x: 0, y: label.top - LABEL_CLEAR - base.bottom });
    candidates.push({ x: 0, y: label.bottom + LABEL_CLEAR - base.top });
  }
  if (selected.length > 0) {
    const highest = Math.min(...selected.map((card) => card.top));
    const lowest = Math.max(...selected.map((card) => card.bottom));
    const leftmost = Math.min(...selected.map((card) => card.left));
    const rightmost = Math.max(...selected.map((card) => card.right));
    candidates.push({ x: 0, y: lowest + pad - base.top });
    candidates.push({ x: 0, y: highest - pad - base.bottom });
    candidates.push({ x: rightmost + pad - base.left, y: 0 });
    candidates.push({ x: leftmost - pad - base.right, y: 0 });
    candidates.push({
      x: rightmost + pad - base.left,
      y: highest - base.top,
    });
    candidates.push({
      x: leftmost - pad - base.right,
      y: highest - base.top,
    });
    candidates.push({
      x: rightmost + pad - base.left,
      y: lowest + pad - base.top,
    });
    candidates.push({
      x: leftmost - pad - base.right,
      y: lowest + pad - base.top,
    });
  }
  const ranked = candidates
    .map((shift) => clampShiftToCanvas(base, canvasRect, shift, pad))
    .filter(
      (shift, index, list) =>
        list.findIndex((item) => item.x === shift.x && item.y === shift.y) ===
        index,
    )
    .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y) || a.y - b.y);
  const clear = ranked.find((shift) => fits(shift, true));
  if (clear) return clear;
  const inside = ranked.find((shift) => fits(shift, false));
  if (inside) return inside;
  const loose = ranked.find((shift) => {
    const bar = movedRectXY(base, shift);
    if (bar.top < canvasRect.top + pad - 0.5) return false;
    if (bar.bottom > canvasRect.bottom - pad + 0.5) return false;
    if (bar.left < canvasRect.left + pad - 0.5) return false;
    if (bar.right > canvasRect.right - pad + 0.5) return false;
    return !selected.some((card) => coversCardCenter(bar, card));
  });
  if (loose) return loose;
  return clampShiftToCanvas(base, canvasRect, { x: 0, y: 0 }, pad);
}

function usePlaceFocusBar(
  canvasRef: { current: HTMLDivElement | null },
  active: boolean,
  stamp: string,
): Shift {
  const [shift, setShift] = useState<Shift>(NO_SHIFT);
  const placedRef = useRef<Shift>(NO_SHIFT);
  useLayoutEffect(() => {
    if (!active) {
      if (!shiftMoved(placedRef.current, NO_SHIFT)) return;
      placedRef.current = NO_SHIFT;
      setShift(NO_SHIFT);
      return;
    }
    const canvas = canvasRef.current;
    const el = canvas?.querySelector<HTMLElement>(
      '[data-testid="board-focus"]',
    );
    if (!canvas || !el) return;
    // Reading the shifted rect back must not re-trigger this layout effect.
    const next = placeFocusBar(canvas, el, placedRef.current);
    if (!shiftMoved(placedRef.current, next)) return;
    placedRef.current = next;
    setShift(next);
  }, [active, stamp, canvasRef]);
  return shift;
}

function useShiftClearOfLabels(
  canvasRef: { current: HTMLDivElement | null },
  selector: string,
  active: boolean,
  stamp: string,
): Shift {
  const [shift, setShift] = useState<Shift>(NO_SHIFT);
  const placedRef = useRef<Shift>(NO_SHIFT);
  useLayoutEffect(() => {
    if (!active) {
      if (!shiftMoved(placedRef.current, NO_SHIFT)) return;
      placedRef.current = NO_SHIFT;
      setShift(NO_SHIFT);
      return;
    }
    const canvas = canvasRef.current;
    const el = canvas?.querySelector<HTMLElement>(selector);
    if (!canvas || !el) return;
    const next = shiftClearOfFrameLabels(canvas, el, placedRef.current);
    if (!shiftMoved(placedRef.current, next)) return;
    placedRef.current = next;
    setShift(next);
  }, [active, stamp, canvasRef, selector]);
  return shift;
}

type IconButtonProps = {
  class: string;
  testId: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  children: ComponentChildren;
};

function IconButton(props: IconButtonProps) {
  return (
    <button
      type="button"
      class={props.class}
      data-testid={props.testId}
      disabled={props.disabled}
      onClick={props.onClick}
      aria-label={props.label}
      title={props.title ?? props.label}
    >
      {props.children}
    </button>
  );
}

function nodeCenter(
  cardId: string,
  positions: Record<string, { x: number; y: number }>,
  dims: NodeDims,
): Point {
  const position = positions[cardId] ?? { x: 0, y: 0 };
  return { x: position.x + dims.w / 2, y: position.y + dims.h / 2 };
}

function threadAnchor(
  cardId: string,
  positions: Record<string, { x: number; y: number }>,
  dims: NodeDims,
): Point {
  const position = positions[cardId] ?? { x: 0, y: 0 };
  return { x: position.x + dims.w, y: position.y + dims.h / 2 };
}

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

function clearTextSelection(): void {
  const selection = globalThis.getSelection?.();
  selection?.removeAllRanges();
}

/** 角を引いた分だけ伸び縮みさせる。反対の角は動かさない。 */
function resizedRect(
  origin: { x: number; y: number; w: number; h: number },
  corner: Corner,
  dx: number,
  dy: number,
) {
  // 下限より小さい枠が届いても、掴んだだけで広がらないようにする。
  const w = Math.max(
    Math.min(FRAME_MIN.w, origin.w),
    origin.w + (corner.left ? -dx : dx),
  );
  const h = Math.max(
    Math.min(FRAME_MIN.h, origin.h),
    origin.h + (corner.top ? -dy : dy),
  );
  return {
    x: corner.left ? origin.x + origin.w - w : origin.x,
    y: corner.top ? origin.y + origin.h - h : origin.y,
    w,
    h,
  };
}

/** 選んだカードがちょうど入る枠を作り、名前の欄を開く。 */
function frameCards(cardIds: readonly string[]): void {
  const board = primaryBoard(viewProject.value);
  if (!board) return;
  const cards = viewProject.value?.cards ?? [];
  const boxes = cardIds
    .filter((id) => board.positions[id])
    .map((id) => cardBox(id, board.positions, cards));
  if (boxes.length < 2) return;
  const x = Math.min(...boxes.map((box) => box.x)) - FRAME_PADDING;
  const y = Math.min(...boxes.map((box) => box.y)) - FRAME_TOP_PADDING;
  const right = Math.max(...boxes.map((box) => box.x + box.w)) + FRAME_PADDING;
  const bottom = Math.max(...boxes.map((box) => box.y + box.h)) + FRAME_PADDING;
  const frame = createFrame(x, y, right - x, bottom - y, "");
  if (!frame) return;
  selectFrame(frame.id);
  editingFrameId.value = frame.id;
}

function selectLink(linkId: string): void {
  selectedLinkId.value = linkId;
  clearCardSelection();
}

function LinkVisual({
  link,
  geometry,
  full,
  faded,
}: {
  link: Link;
  geometry: LinkGeometry;
  /** 前に出ている間は、ラベルを省略せず、押せばその場で直せる。 */
  full?: boolean;
  faded?: boolean;
}) {
  const selected = selectedLinkId.value === link.id;
  const marker = geometry.directed
    ? link.kind === "contradicts"
      ? "url(#arrow-contradicts)"
      : "url(#arrow-connects)"
    : undefined;
  const tag = linkTag(link, !!full);
  const width = tag ? labelWidth(tag) : 0;
  return (
    <g
      class={`link link--visual ${
        link.kind === "contradicts" ? "is-contradiction" : ""
      } ${selected ? "is-selected" : ""} ${faded ? "is-faded" : ""}`}
    >
      <line
        data-testid="link-line"
        data-link-id={link.id}
        class="link__stroke"
        x1={geometry.x1}
        y1={geometry.y1}
        x2={geometry.x2}
        y2={geometry.y2}
        marker-end={marker}
      />
      <circle class="link__end" cx={geometry.x1} cy={geometry.y1} />
      {geometry.directed ? null : (
        <circle class="link__end" cx={geometry.x2} cy={geometry.y2} />
      )}
      {tag ? (
        <g
          class="link__label"
          transform={`translate(${geometry.labelX} ${geometry.labelY})`}
          {...(full
            ? {
                onPointerDown: (event: PointerEvent) =>
                  editLabel(event, link.id),
                ...hoverProps("link", link.id),
              }
            : {})}
        >
          <rect
            x={-width / 2}
            y={-LABEL_HEIGHT / 2}
            width={width}
            height={LABEL_HEIGHT}
            rx="4"
          />
          <text text-anchor="middle" y="4">
            {tag}
          </text>
        </g>
      ) : null}
    </g>
  );
}

/** 選んでいる、または乗せている糸を、カードより前に重ねる。 */
function FrontLinks({
  links,
  geometries,
  positions,
  cards,
  selectedIds,
}: {
  links: Link[];
  geometries: ReadonlyMap<string, LinkGeometry>;
  positions: Board["positions"];
  cards: Card[];
  selectedIds: readonly string[];
}) {
  const hover = dragging.value ? null : hovered.value;
  const linkIds = [
    selectedLinkId.value,
    hover?.kind === "link" ? hover.id : null,
  ];
  const cardIds = new Set(selectedIds);
  if (hover?.kind === "card") cardIds.add(hover.id);
  const front: Link[] = [];
  const rings = new Set<string>();
  for (const link of links) {
    const whole = linkIds.includes(link.id);
    const from = cardIds.has(link.from);
    const to = cardIds.has(link.to);
    if (!whole && !from && !to) continue;
    front.push(link);
    if (whole || to) rings.add(link.from);
    if (whole || from) rings.add(link.to);
  }
  // 指している糸は最後に描き、そのラベルを一番上にする。
  front.sort(
    (a, b) => Number(linkIds.includes(a.id)) - Number(linkIds.includes(b.id)),
  );
  // カードから辿ったときは、相手の枠だけを光らせる。
  for (const id of cardIds) rings.delete(id);
  return (
    <>
      {[...rings].map((id) => {
        const box = cardBox(id, positions, cards);
        return (
          <rect
            key={id}
            class="link__ring"
            data-testid="link-ring"
            data-card-id={id}
            x={box.x}
            y={box.y}
            width={box.w}
            height={box.h}
            rx="3"
          />
        );
      })}
      {front.map((link) => (
        <LinkVisual
          key={link.id}
          link={link}
          geometry={geometries.get(link.id)!}
          full
        />
      ))}
    </>
  );
}

function LinkHit({ link, geometry }: { link: Link; geometry: LinkGeometry }) {
  const selected = selectedLinkId.value === link.id;
  const tag = linkTag(link, false);
  const width = tag ? labelWidth(tag) : 0;
  return (
    <g
      class={`link link--hit ${
        link.kind === "contradicts" ? "is-contradiction" : ""
      } ${selected ? "is-selected" : ""}`}
      onPointerDown={(event) => {
        clearTextSelection();
        if ((event.target as Element).classList.contains("link__label-hit")) {
          editLabel(event, link.id);
          return;
        }
        event.stopPropagation();
        event.preventDefault();
        selectLink(link.id);
      }}
      {...hoverProps("link", link.id)}
      role="button"
      tabIndex={0}
      aria-label={
        link.label
          ? t("board.link.named.label", { label: link.label })
          : t("board.link.endpoints.label", { from: link.from, to: link.to })
      }
    >
      <line
        class="link__hit"
        x1={geometry.x1}
        y1={geometry.y1}
        x2={geometry.x2}
        y2={geometry.y2}
      />
      <g
        class="link__knob"
        transform={`translate(${geometry.mx} ${geometry.my})`}
      >
        <circle class="link__knob-hit" r="14" />
        <circle class="link__knob-face" r="7" />
      </g>
      {tag ? (
        <rect
          class="link__label-hit"
          x={geometry.labelX - width / 2}
          y={geometry.labelY - LABEL_HEIGHT / 2}
          width={width}
          height={LABEL_HEIGHT}
        />
      ) : null}
    </g>
  );
}

function LinkLabelField({
  link,
  style,
}: {
  link: Link;
  style: { left: string; top: string; transform: string };
}) {
  const close = () => {
    labelEditor.value = null;
  };
  const inputProps = useLinkLabelDraft(link, false, close);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <input
      ref={ref}
      type="text"
      class="board__link-float board__link-field"
      data-testid="link-label-field"
      style={style}
      placeholder={t("inspector.link.placeholder")}
      aria-label={t("inspector.link.text.label")}
      autocomplete="off"
      {...inputProps}
      onPointerDown={(event) => event.stopPropagation()}
      onBlur={() => {
        inputProps.onBlur();
        close();
      }}
    />
  );
}

/** ボードの上のラベル欄と「＋ひとこと」の札。書いている間は、ここだけを描き直す。 */
function LinkLabelFloat({
  links,
  geometries,
  viewport,
  canvasRef,
  stamp,
}: {
  links: Link[];
  geometries: ReadonlyMap<string, LinkGeometry>;
  viewport: Viewport;
  canvasRef: { current: HTMLDivElement | null };
  stamp: string;
}) {
  const editor = labelEditor.value;
  const replaying = isReplaying.value;
  const selected = links.find((item) => item.id === selectedLinkId.value);
  const link = editor
    ? links.find((item) => item.id === editor.linkId)
    : selected && !selected.label
      ? selected
      : undefined;
  // 相手が消した、絞り込みで見えなくなった、再生に入ったときは閉じる。
  const lost = !!editor && (replaying || !link);
  useEffect(() => {
    if (lost) labelEditor.value = null;
  }, [lost]);
  const geometry = link && geometries.get(link.id);
  const visible = !replaying && !!link && !!geometry;
  const x = link && geometry ? (link.label ? geometry.labelX : geometry.mx) : 0;
  const y = link && geometry ? (link.label ? geometry.labelY : geometry.my) : 0;
  const style = {
    left: `${viewport.x + x * viewport.zoom}px`,
    top: `${viewport.y + y * viewport.zoom}px`,
  };
  const shift = useShiftClearOfLabels(
    canvasRef,
    ".board__link-float",
    visible && !(link?.label && !editor?.field),
    `${stamp}:${style.left}:${style.top}:${editor?.field ? "field" : "add"}:${link?.id ?? ""}`,
  );
  if (!visible || !link) return null;
  const shifted = {
    ...style,
    transform: `translate(-50%, -50%) translate(${shift.x}px, ${shift.y}px)`,
  };
  if (editor?.field) {
    return <LinkLabelField key={link.id} link={link} style={shifted} />;
  }
  if (link.label) return null;
  return (
    <button
      type="button"
      class="board__link-float board__link-add"
      data-testid="link-label-add"
      style={shifted}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={() => {
        labelEditor.value = { linkId: link.id, field: true };
      }}
    >
      <PlusIcon />
      {t("board.link.add")}
    </button>
  );
}

function BoardNode({
  card,
  x,
  y,
  isDropTarget,
  isDimmed,
  tagCounts,
  onAdhesivePointerDown,
  onPaperPointerDown,
  onThreadPointerDown,
}: {
  card: Card;
  x: number;
  y: number;
  isDropTarget: boolean;
  isDimmed: boolean;
  tagCounts: ReadonlyMap<string, number>;
  onAdhesivePointerDown: (event: PointerEvent, cardId: string) => void;
  onPaperPointerDown: (event: PointerEvent, cardId: string) => void;
  onThreadPointerDown: (event: PointerEvent, cardId: string) => void;
}) {
  const selected =
    selectedCardIds.value.includes(card.id) || selectedCardId.value === card.id;
  const dims = nodeDims(card);
  const threadY = dims.h / 2;
  const thought = card.role === "thought";
  const tags = (card.tags ?? []).map(normalizeTag).filter(Boolean);
  const hasTags = tags.length > 0;
  const hasImage = isLocalMediaRef(card.image);
  const hasOgpImage = !hasImage && !!card.ogpImage;
  const headerWidth = dims.w - BOARD_HEADER_TEXT_X - 34;
  const adhesiveTagWidth = headerWidth - 40;
  const { shown: visibleTags, hidden: hiddenTagCount } = fitTagsOneLine(
    tags,
    adhesiveTagWidth,
  );
  const sizeClass = card.size === "l" ? "board-node--l" : "board-node--m";
  return (
    <g
      class={`board-node ${sizeClass} ${selected ? "is-selected" : ""} ${
        isDropTarget ? "is-drop-target" : ""
      } ${thought ? "is-thought" : ""} ${isDimmed ? "is-dimmed" : ""}`}
      data-testid="board-node"
      data-card-id={card.id}
      data-role={thought ? "thought" : "finding"}
      data-size={card.size === "l" ? "l" : "m"}
      data-dimmed={isDimmed ? "true" : undefined}
      transform={`translate(${x} ${y})`}
      {...hoverProps("card", card.id)}
    >
      <rect
        class="board-node__shadow"
        x="5"
        y="7"
        width={dims.w}
        height={dims.h}
        rx="3"
      />
      <rect
        class="board-node__paper"
        width={dims.w}
        height={dims.h}
        rx="3"
        onPointerDown={(event) => onPaperPointerDown(event, card.id)}
      />
      <rect
        class="board-node__adhesive"
        data-testid="board-adhesive"
        x="0"
        y="0"
        width={dims.w}
        height={ADHESIVE_HEIGHT}
        rx="3"
        onPointerDown={(event) => onAdhesivePointerDown(event, card.id)}
        role="button"
        aria-label={t("board.node.move.label")}
      />
      <foreignObject
        x={BOARD_HEADER_TEXT_X}
        y="7"
        width={headerWidth}
        height="26"
        style={{ pointerEvents: "none" }}
      >
        <div class="board-node__adhesive-meta">
          <span class="board-node__index">
            {thought ? t("stream.role.thought") : t("stream.role.finding")}
          </span>
          {hasTags ? (
            <div class="board-node__tags" aria-hidden="true">
              {visibleTags.map((tag) => {
                const unsettled = (tagCounts.get(tag) ?? 1) === 1;
                return (
                  <span
                    key={tag}
                    class={`board-node__tag${unsettled ? " is-unsettled" : ""}`}
                  >
                    #{tag}
                  </span>
                );
              })}
              {hiddenTagCount > 0 ? (
                <span class="board-node__tag-more">+{hiddenTagCount}</span>
              ) : null}
            </div>
          ) : null}
        </div>
      </foreignObject>
      {card.url ? (
        <a
          class="board-node__source"
          href={card.url}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="board-node-source"
          aria-label={t("board.source.open")}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <title>{sourceHost(card.url)}</title>
          <rect
            class="board-node__source-hit"
            x={dims.w - 36}
            y="4"
            width="32"
            height="32"
            rx="4"
          />
          <BoardSourceMark x={dims.w - 28} y={12} />
        </a>
      ) : null}
      <foreignObject
        x="18"
        y="40"
        width={dims.w - 36}
        height={dims.contentH}
        style={{ pointerEvents: "none" }}
      >
        <div
          class={`board-node__content${hasImage || hasOgpImage ? " has-image" : ""}`}
        >
          <div class="board-node__title">{card.title}</div>
          {hasImage || hasOgpImage || card.body?.trim() ? (
            <div
              class={`board-node__below${
                (hasImage || hasOgpImage) && card.body?.trim()
                  ? " has-both"
                  : ""
              }`}
            >
              {hasImage ? (
                <MediaThumb
                  image={card.image}
                  className="board-node__thumb"
                  preferContain={card.size === "l"}
                  width={88}
                  height={56}
                />
              ) : hasOgpImage ? (
                <img
                  src={card.ogpImage}
                  class="board-node__thumb board-node__ogp-thumb"
                  alt=""
                  width={88}
                  height={56}
                />
              ) : null}
              {card.body?.trim() ? (
                <div class="board-node__preview-wrap">
                  <div
                    class="board-node__preview"
                    data-testid="board-node-preview"
                  >
                    {card.body.trim()}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </foreignObject>
      <g
        class="board-node__thread"
        data-testid="link-handle"
        transform={`translate(${dims.w} ${threadY})`}
        onPointerDown={(event) => onThreadPointerDown(event, card.id)}
        role="button"
        aria-label={t("board.link.connect.label")}
      >
        <rect
          class="board-node__thread-hit"
          x="-4"
          y="-16"
          width="36"
          height="32"
        />
        <line class="board-node__thread-cord" x1="0" y1="0" x2="18" y2="0" />
        <path
          class="board-node__thread-end"
          d="M18 -5 Q28 -8 26 0 Q28 8 18 5 Z"
        />
      </g>
    </g>
  );
}

function ReplayBar(props: {
  stepIndex: number;
  stepsLength: number;
  label: string;
}) {
  const { stepIndex, stepsLength, label } = props;
  return (
    <div class="board__replay-bar" data-testid="replay-bar">
      <div class="board__replay-bar-main">
        <IconButton
          class="board__replay-icon"
          testId="replay-prev"
          disabled={stepIndex <= 0}
          onClick={() => stepReplay(-1)}
          label={t("board.replay.previous")}
        >
          <ChevronLeftIcon />
        </IconButton>
        <IconButton
          class="board__replay-icon"
          testId="replay-next"
          disabled={stepIndex >= stepsLength - 1}
          onClick={() => stepReplay(1)}
          label={t("board.replay.next")}
        >
          <ChevronRightIcon />
        </IconButton>
        <IconButton
          class="board__replay-icon"
          testId="replay-end"
          disabled={stepIndex >= stepsLength - 1}
          onClick={() => setReplayIndex(stepsLength - 1)}
          label={t("board.replay.end")}
        >
          <SkipForwardIcon />
        </IconButton>
        <input
          type="range"
          class="board__replay-slider"
          data-testid="replay-slider"
          min={0}
          max={Math.max(0, stepsLength - 1)}
          step={1}
          value={stepIndex}
          aria-label={t("board.replay.step.label")}
          onInput={(event) => setReplayIndex(Number(event.currentTarget.value))}
        />
        <span class="board__replay-count">
          {stepIndex + 1}/{stepsLength}
        </span>
        <IconButton
          class="board__replay-icon"
          testId="replay-now"
          onClick={() => clearReplay()}
          label={t("inspector.history.exit")}
        >
          <XIcon />
        </IconButton>
      </div>
      <div class="board__replay-label" title={label}>
        {label}
      </div>
    </div>
  );
}

function FocusFloat(props: {
  style: { left: string; top: string };
  canvasRef: { current: HTMLDivElement | null };
  stamp: string;
  cardFocusActive: boolean;
  hops: number;
  barAnchorId: string;
  /** 2枚以上選んでいるときだけ渡す。 */
  onFrame?: () => void;
  tapPending?: boolean;
}) {
  const {
    style,
    canvasRef,
    stamp,
    cardFocusActive,
    hops,
    barAnchorId,
    onFrame,
    tapPending,
  } = props;
  const shift = usePlaceFocusBar(
    canvasRef,
    true,
    `${stamp}:${style.left}:${style.top}:${cardFocusActive}:${onFrame ? "frame" : "plain"}`,
  );
  return (
    <div
      class={`board__focus-float${tapPending ? " is-tap-pending" : ""}`}
      data-testid="board-focus"
      title={
        cardFocusActive ? t("board.focus.active.tip") : t("board.focus.tip")
      }
      style={{
        ...style,
        transform: `translate(-50%, -100%) translate(${shift.x}px, ${shift.y}px)`,
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {cardFocusActive ? (
        <>
          <span class="board__focus-meta" aria-live="polite">
            {t("stream.focus.hops", { hops })}
          </span>
          <IconButton
            class="board__focus-icon"
            testId="focus-shrink"
            disabled={hops <= 1}
            label={t("stream.focus.shrink.label")}
            onClick={() => shrinkFocusHops()}
          >
            <MinusIcon />
          </IconButton>
          <IconButton
            class="board__focus-icon"
            testId="focus-expand"
            label={t("stream.focus.expand.label")}
            onClick={() => expandFocusHops()}
          >
            <PlusIcon />
          </IconButton>
          <IconButton
            class="board__focus-icon"
            testId="focus-clear"
            label={t("stream.focus.clear.label")}
            onClick={() => clearFocusView()}
          >
            <XIcon />
          </IconButton>
        </>
      ) : (
        <IconButton
          class="board__focus-icon"
          testId="focus-set"
          label={t("board.focus.enter")}
          title={t("board.focus.enter.tip")}
          onClick={() => setFocusView(barAnchorId)}
        >
          <SunIcon />
        </IconButton>
      )}
      {onFrame ? (
        <IconButton
          class="board__focus-icon"
          testId="frame-create"
          label={t("board.frame.create")}
          onClick={onFrame}
        >
          <ScanIcon />
        </IconButton>
      ) : null}
      <IconButton
        class="board__focus-icon"
        testId="story-chrono-set"
        label={t("lane.label")}
        title={t("board.chrono.tip")}
        onClick={() => void openStoryChrono(barAnchorId)}
      >
        <ListIcon />
      </IconButton>
    </div>
  );
}

/** pan / node / link / marquee のドラッグ状態機械。 */
function useBoardDrag(canvasRef: { current: HTMLDivElement | null }) {
  const [rubber, setRubber] = useState<Rubber | null>(null);
  const [marquee, setMarquee] = useState<Marquee | null>(null);
  const dragRef = useRef<Drag | null>(null);

  function clientToWorld(clientX: number, clientY: number) {
    const rect = canvasRef.current!.getBoundingClientRect();
    const vp = defaultViewport(primaryBoard(viewProject.value)?.viewport);
    return {
      x: (clientX - rect.left - vp.x) / vp.zoom,
      y: (clientY - rect.top - vp.y) / vp.zoom,
    };
  }

  function hitNode(
    worldX: number,
    worldY: number,
    exceptId?: string,
  ): string | null {
    const viewBoard = primaryBoard(viewProject.value);
    const positions = viewBoard?.positions ?? {};
    const ids = viewBoard?.cardIds ?? [];
    const cards = viewProject.value?.cards ?? [];
    const pad = 12;
    const lit = boardLitIds.value;
    for (let index = ids.length - 1; index >= 0; index -= 1) {
      const cardId = ids[index]!;
      if (cardId === exceptId) continue;
      if (lit && !lit.has(cardId)) continue;
      const position = positions[cardId];
      if (!position) continue;
      const dims = dimsForCardId(cardId, cards);
      if (
        worldX >= position.x - pad &&
        worldX <= position.x + dims.w + pad &&
        worldY >= position.y - pad &&
        worldY <= position.y + dims.h + pad
      ) {
        return cardId;
      }
    }
    return null;
  }

  function cardsInMarquee(box: Marquee): string[] {
    const viewBoard = primaryBoard(viewProject.value);
    const positions = viewBoard?.positions ?? {};
    const ids = viewBoard?.cardIds ?? [];
    const cards = viewProject.value?.cards ?? [];
    const minX = Math.min(box.x1, box.x2);
    const maxX = Math.max(box.x1, box.x2);
    const minY = Math.min(box.y1, box.y2);
    const maxY = Math.max(box.y1, box.y2);
    const lit = boardLitIds.value;
    const hit: string[] = [];
    for (const cardId of ids) {
      if (lit && !lit.has(cardId)) continue;
      const position = positions[cardId];
      if (!position) continue;
      const dims = dimsForCardId(cardId, cards);
      if (
        position.x < maxX &&
        position.x + dims.w > minX &&
        position.y < maxY &&
        position.y + dims.h > minY
      ) {
        hit.push(cardId);
      }
    }
    return hit;
  }

  function onCanvasPointerDown(event: PointerEvent) {
    if (event.button !== 0) return;
    const target = event.target as Element;
    if (
      target.closest(".board-node") ||
      target.closest(".link") ||
      target.closest(".board__show-all")
    )
      return;
    event.preventDefault();
    clearTextSelection();
    selectedLinkId.value = null;
    if (event.shiftKey) {
      const world = clientToWorld(event.clientX, event.clientY);
      dragRef.current = {
        type: "marquee",
        startX: world.x,
        startY: world.y,
        currentX: world.x,
        currentY: world.y,
      };
      setMarquee({
        x1: world.x,
        y1: world.y,
        x2: world.x,
        y2: world.y,
      });
      canvasRef.current?.setPointerCapture(event.pointerId);
      return;
    }
    clearCardSelection();
    const vp = defaultViewport(primaryBoard(viewProject.value)?.viewport);
    dragRef.current = {
      type: "pan",
      startX: event.clientX,
      startY: event.clientY,
      origin: { ...vp },
    };
    canvasRef.current?.setPointerCapture(event.pointerId);
  }

  function onPaperPointerDown(event: PointerEvent, cardId: string) {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    clearTextSelection();
    selectedLinkId.value = null;
    if (selectedCardIds.value.length > 0) {
      toggleCardInSelection(cardId);
      if (selectedCardIds.value.includes(cardId)) {
        revealCardInStream(cardId);
      }
    } else {
      selectCardFromBoard(cardId);
    }
  }

  function onAdhesivePointerDown(event: PointerEvent, cardId: string) {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    clearTextSelection();
    selectedLinkId.value = null;
    const multi = selectedCardIds.value;
    const bulk = multi.length >= 2 && multi.includes(cardId);
    if (!bulk) selectCardFromBoard(cardId);
    if (isReplaying.value) return;
    const world = clientToWorld(event.clientX, event.clientY);
    const positions = primaryBoard(viewProject.value)?.positions ?? {};
    const position = positions[cardId] ?? { x: 0, y: 0 };
    const cardIds = bulk ? multi : [cardId];
    const originPositions: Record<string, { x: number; y: number }> = {};
    for (const id of cardIds) {
      originPositions[id] = positions[id] ?? { x: 0, y: 0 };
    }
    dragRef.current = {
      type: "node",
      cardId,
      cardIds,
      offsetX: world.x - position.x,
      offsetY: world.y - position.y,
      originPositions,
    };
    canvasRef.current?.setPointerCapture(event.pointerId);
  }

  function pressFrame(event: PointerEvent, frameId: string) {
    event.stopPropagation();
    event.preventDefault();
    clearTextSelection();
    selectFrame(frameId);
    return {
      clientX: event.clientX,
      clientY: event.clientY,
      started: false,
    };
  }

  function startFrameView(event: PointerEvent, frameId: string) {
    const press = pressFrame(event, frameId);
    const vp = defaultViewport(primaryBoard(viewProject.value)?.viewport);
    dragRef.current = {
      type: "frame-view",
      frameId,
      origin: { ...vp },
      ...press,
    };
  }

  function cardUnderPointer(event: PointerEvent) {
    const stack = document.elementsFromPoint(event.clientX, event.clientY);
    for (const el of stack) {
      const node = el.closest("[data-testid='board-node']");
      if (!node) continue;
      const cardId = (node as HTMLElement).dataset.cardId;
      if (!cardId) continue;
      return {
        cardId,
        adhesive: !!el.closest(".board-node__adhesive"),
      };
    }
    return null;
  }

  /** 枠の上端より下から始まるカードだけ、題名の下でもカード操作を優先する。 */
  function cardStartsInsideFrame(cardId: string, frameId: string) {
    const current = viewProject.value;
    const board = primaryBoard(current);
    const frame = board?.frames?.find((item) => item.id === frameId);
    const position = board?.positions[cardId];
    if (!frame || !position) return false;
    return position.y >= frame.y - 0.5;
  }

  function onFrameLabelPointerDown(event: PointerEvent, frameId: string) {
    const current = project.value;
    if (event.button !== 0 || isReplaying.value || !current) return;
    const card = cardUnderPointer(event);
    if (card && cardStartsInsideFrame(card.cardId, frameId)) {
      if (card.adhesive) onAdhesivePointerDown(event, card.cardId);
      else onPaperPointerDown(event, card.cardId);
      return;
    }
    if (isNarrowScreen()) {
      startFrameView(event, frameId);
      return;
    }
    const press = pressFrame(event, frameId);
    const move = captureFrameMove(current, frameId);
    if (move) dragRef.current = { type: "frame-move", move, ...press };
  }

  function onFrameFacePointerDown(event: PointerEvent, frameId: string) {
    if (event.button !== 0 || isReplaying.value || !isNarrowScreen()) return;
    startFrameView(event, frameId);
  }

  function onFrameHandlePointerDown(
    event: PointerEvent,
    frameId: string,
    corner: Corner,
  ) {
    if (event.button !== 0 || isReplaying.value) return;
    const origin = primaryBoard(viewProject.value)?.frames?.find(
      (frame) => frame.id === frameId,
    );
    if (!origin) return;
    dragRef.current = {
      type: "frame-resize",
      frameId,
      corner,
      origin,
      ...pressFrame(event, frameId),
    };
  }

  function onThreadPointerDown(event: PointerEvent, cardId: string) {
    if (event.button !== 0 || isReplaying.value) return;
    event.stopPropagation();
    event.preventDefault();
    clearTextSelection();
    selectedLinkId.value = null;
    clearCardSelection();
    const cards = viewProject.value?.cards ?? [];
    const start = threadAnchor(
      cardId,
      primaryBoard(viewProject.value)?.positions ?? {},
      dimsForCardId(cardId, cards),
    );
    dragRef.current = { type: "link", fromId: cardId, targetId: null };
    setRubber({
      fromId: cardId,
      x1: start.x,
      y1: start.y,
      x2: start.x,
      y2: start.y,
      targetId: null,
    });
    canvasRef.current?.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    dragging.value = true;
    event.preventDefault();
    clearTextSelection();
    if (drag.type === "pan") {
      setBoardViewportLocal({
        x: drag.origin.x + (event.clientX - drag.startX),
        y: drag.origin.y + (event.clientY - drag.startY),
        zoom: drag.origin.zoom,
      });
      return;
    }
    if (drag.type === "frame-view") {
      const sx = event.clientX - drag.clientX;
      const sy = event.clientY - drag.clientY;
      if (!drag.started) {
        if (Math.hypot(sx, sy) < FRAME_VIEW_SLOP) return;
        drag.started = true;
        canvasRef.current?.setPointerCapture(event.pointerId);
      }
      setBoardViewportLocal({
        x: drag.origin.x + sx,
        y: drag.origin.y + sy,
        zoom: drag.origin.zoom,
      });
      return;
    }
    if (drag.type === "frame-move" || drag.type === "frame-resize") {
      const sx = event.clientX - drag.clientX;
      const sy = event.clientY - drag.clientY;
      if (!drag.started) {
        if (Math.hypot(sx, sy) < DRAG_SLOP) return;
        drag.started = true;
        canvasRef.current?.setPointerCapture(event.pointerId);
      }
      const { zoom } = defaultViewport(
        primaryBoard(viewProject.value)?.viewport,
      );
      if (drag.type === "frame-move") {
        moveFrameLocal(drag.move, sx / zoom, sy / zoom);
      } else {
        updateFrameLocal(
          drag.frameId,
          resizedRect(drag.origin, drag.corner, sx / zoom, sy / zoom),
        );
      }
      return;
    }
    if (drag.type === "node") {
      const world = clientToWorld(event.clientX, event.clientY);
      const anchorX = world.x - drag.offsetX;
      const anchorY = world.y - drag.offsetY;
      const origin = drag.originPositions[drag.cardId] ?? { x: 0, y: 0 };
      moveCardsOnBoardLocal(
        drag.cardIds,
        drag.originPositions,
        anchorX - origin.x,
        anchorY - origin.y,
      );
      return;
    }
    if (drag.type === "marquee") {
      const world = clientToWorld(event.clientX, event.clientY);
      drag.currentX = world.x;
      drag.currentY = world.y;
      setMarquee({
        x1: drag.startX,
        y1: drag.startY,
        x2: world.x,
        y2: world.y,
      });
      return;
    }
    const world = clientToWorld(event.clientX, event.clientY);
    const positions = primaryBoard(viewProject.value)?.positions ?? {};
    const cards = viewProject.value?.cards ?? [];
    const start = threadAnchor(
      drag.fromId,
      positions,
      dimsForCardId(drag.fromId, cards),
    );
    const targetId = hitNode(world.x, world.y, drag.fromId);
    drag.targetId = targetId;
    const tip = targetId
      ? nodeCenter(targetId, positions, dimsForCardId(targetId, cards))
      : world;
    setRubber({
      fromId: drag.fromId,
      x1: start.x,
      y1: start.y,
      x2: tip.x,
      y2: tip.y,
      targetId,
    });
  }

  function onPointerCancel(event: PointerEvent) {
    const drag = dragRef.current;
    if (drag?.type === "frame-view" && !drag.started) {
      dragRef.current = null;
      dragging.value = false;
      setRubber(null);
      setMarquee(null);
      return;
    }
    void onPointerUp(event);
  }

  async function onPointerUp(event: PointerEvent) {
    const drag = dragRef.current;
    dragRef.current = null;
    dragging.value = false;
    setRubber(null);
    setMarquee(null);
    if (!drag) return;
    if (drag.type === "pan") {
      await flushSave();
      return;
    }
    if (drag.type === "frame-move") {
      if (drag.started) await commitFrameMove(drag.move);
      return;
    }
    if (drag.type === "frame-view") {
      if (drag.started) {
        await flushSave();
        return;
      }
      const canvas = canvasRef.current;
      const frame = primaryBoard(viewProject.value)?.frames?.find(
        (item) => item.id === drag.frameId,
      );
      if (!canvas || !frame) return;
      const box = canvas.getBoundingClientRect();
      setBoardViewportLocal(
        fitViewportToRect(frame, { width: box.width, height: box.height }),
      );
      await flushSave();
      return;
    }
    if (drag.type === "frame-resize") {
      if (drag.started) await commitFrameResize();
      return;
    }
    if (drag.type === "node") {
      const positions = primaryBoard(project.value)?.positions ?? {};
      const moved = drag.cardIds.filter((id) => {
        const pos = positions[id];
        const origin = drag.originPositions[id];
        return pos && origin && (pos.x !== origin.x || pos.y !== origin.y);
      });
      if (moved.length > 0) await commitCardPlacements(moved);
      else await flushSave();
      return;
    }
    if (drag.type === "marquee") {
      setSelectedCards(
        cardsInMarquee({
          x1: drag.startX,
          y1: drag.startY,
          x2: drag.currentX,
          y2: drag.currentY,
        }),
      );
      return;
    }
    if (isReplaying.value) return;
    const world = clientToWorld(event.clientX, event.clientY);
    const dropId = drag.targetId ?? hitNode(world.x, world.y, drag.fromId);
    if (dropId) {
      const linkId = await connectCards(drag.fromId, dropId);
      // タッチで欄を開くと、キーボードが画面の半分を隠す。札だけ出す。
      if (linkId) {
        labelEditor.value = { linkId, field: event.pointerType !== "touch" };
      }
      return;
    }
    if (hitNode(world.x, world.y) === drag.fromId) return;
    await spawnThoughtFromLink(
      drag.fromId,
      world.x - DEFAULT_DIMS.w / 2,
      world.y - DEFAULT_DIMS.h / 2,
    );
  }

  function onWheel(event: WheelEvent) {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const rect = canvasRef.current!.getBoundingClientRect();
    const vp = defaultViewport(primaryBoard(viewProject.value)?.viewport);
    const nextZoom = clampZoom(vp.zoom * (event.deltaY < 0 ? 1.08 : 0.92));
    const cursorX = event.clientX - rect.left;
    const cursorY = event.clientY - rect.top;
    const worldX = (cursorX - vp.x) / vp.zoom;
    const worldY = (cursorY - vp.y) / vp.zoom;
    setBoardViewportLocal({
      x: cursorX - worldX * nextZoom,
      y: cursorY - worldY * nextZoom,
      zoom: nextZoom,
    });
    void flushSave();
  }

  function onDragOver(event: DragEvent) {
    if (isReplaying.value) return;
    if (!event.dataTransfer?.types.includes(CARD_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  async function onDrop(event: DragEvent) {
    if (isReplaying.value) return;
    const cardId = event.dataTransfer?.getData(CARD_MIME);
    if (!cardId) return;
    event.preventDefault();
    clearTextSelection();
    const world = clientToWorld(event.clientX, event.clientY);
    await placeCardOnBoard(
      cardId,
      world.x - DEFAULT_DIMS.w / 2,
      world.y - DEFAULT_DIMS.h / 2,
    );
  }

  return {
    rubber,
    marquee,
    onCanvasPointerDown,
    onPaperPointerDown,
    onAdhesivePointerDown,
    onThreadPointerDown,
    onFrameLabelPointerDown,
    onFrameFacePointerDown,
    onFrameHandlePointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onWheel,
    onDragOver,
    onDrop,
  };
}

export function BoardView() {
  const narrow = useNarrowScreen();
  const live = project.value;
  const current = viewProject.value;
  const replaying = isReplaying.value;
  const steps = replayStepList.value;
  const stepIndex = replayIndex.value;
  const sel = selectedCardId.value;
  const origin = focusOrigin.value;
  const hops = focusHops.value;
  const cardFocusActive = origin?.kind === "card";
  const board = primaryBoard(current);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [barTapPending, setBarTapPending] = useState(false);
  const {
    rubber,
    marquee,
    onCanvasPointerDown,
    onPaperPointerDown,
    onAdhesivePointerDown,
    onThreadPointerDown,
    onFrameLabelPointerDown,
    onFrameFacePointerDown,
    onFrameHandlePointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onWheel,
    onDragOver,
    onDrop,
  } = useBoardDrag(canvasRef);

  const panCancelRef = useRef<(() => void) | null>(null);
  const revealId = revealCardId.value;
  useEffect(() => {
    if (!revealId) return;
    const canvas = canvasRef.current;
    const viewBoard = primaryBoard(viewProject.value);
    const pos = viewBoard?.positions[revealId];
    // Clear immediately so the same card can be revealed again; do NOT cancel
    // the pan in this effect's cleanup when revealId becomes null (that was
    // aborting the animation on the first frame).
    revealCardId.value = null;
    if (!canvas || !pos) return;
    const rect = canvas.getBoundingClientRect();
    const from = defaultViewport(viewBoard?.viewport);
    const dims = dimsForCardId(revealId, viewProject.value?.cards ?? []);
    const cx = pos.x + dims.w / 2;
    const cy = pos.y + dims.h / 2;
    const to = {
      x: rect.width / 2 - cx * from.zoom,
      y: rect.height / 2 - cy * from.zoom,
      zoom: from.zoom,
    };
    panCancelRef.current?.();
    panCancelRef.current = animateBoardPan(
      from,
      to,
      (vp) => setBoardViewportLocal(vp),
      () => {
        setBoardViewportLocal(to);
        panCancelRef.current = null;
      },
    );
  }, [revealId]);

  useEffect(() => {
    if (!narrow) {
      setBarTapPending(false);
      return;
    }
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(".board-node") || target?.closest(".link")) {
        setBarTapPending(true);
      }
    };
    const onUp = () => {
      window.setTimeout(() => setBarTapPending(false), 0);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
    };
  }, [narrow]);

  useEffect(() => {
    return () => {
      panCancelRef.current?.();
      panCancelRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!narrow || selectedCardIds.value.length === 0) return;
    if (panelPhase.value !== "closed") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const fit = () => {
      const canvasBox = canvas.getBoundingClientRect();
      let top = Number.POSITIVE_INFINITY;
      let bottom = Number.NEGATIVE_INFINITY;
      let lastBox: DOMRect | null = null;
      const ids = selectedCardIds.value;
      for (const id of ids) {
        const node = canvas.querySelector(
          `[data-testid="board-node"][data-card-id="${id}"]`,
        );
        if (!node) continue;
        const box = node.getBoundingClientRect();
        top = Math.min(top, box.top);
        bottom = Math.max(bottom, box.bottom);
        lastBox = box;
      }
      if (!Number.isFinite(top) || !lastBox) return;
      let dy = 0;
      if (bottom > canvasBox.bottom - 8) dy = canvasBox.bottom - 8 - bottom;
      if (top + dy < canvasBox.top + 4) dy = canvasBox.top + 4 - top;
      let dx = 0;
      if (lastBox.width <= canvasBox.width - 8) {
        if (lastBox.right > canvasBox.right - 8) {
          dx = canvasBox.right - 8 - lastBox.right;
        }
        if (lastBox.left + dx < canvasBox.left + 4) {
          dx = canvasBox.left + 4 - lastBox.left;
        }
      } else {
        dx =
          (canvasBox.left + canvasBox.right) / 2 -
          (lastBox.left + lastBox.right) / 2;
      }
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      const vp = defaultViewport(primaryBoard(viewProject.value)?.viewport);
      setBoardViewportLocal({ ...vp, x: vp.x + dx, y: vp.y + dy });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [
    narrow,
    selectedCardIds.value.join(","),
    panelPhase.value,
    phoneInspectorVisible.value,
  ]);

  if (!live || !current || !board) return null;

  const currentStep = stepIndex == null ? null : (steps[stepIndex] ?? null);
  const viewport = defaultViewport(board.viewport);
  const cardMap = new Map(current.cards.map((card) => [card.id, card]));
  // 枠の履歴は残さないので、再生中は出さない。
  const frames = replaying ? [] : (board.frames ?? []);
  const logOpen = panelPhase.value !== "closed";
  const hidePhoneChrome = narrow && (logOpen || projectMenuVisible.value);
  const hideFocusBar = hidePhoneChrome || (narrow && laneView.value.open);
  const editingFrame = narrow
    ? undefined
    : frames.find((frame) => frame.id === editingFrameId.value);
  const tagCounts = new Map(
    collectTagUsage(current.cards).map((entry) => [entry.name, entry.count]),
  );
  const litSet = boardLitIds.value;
  // The focus bar follows the focus view only, not the log filter.
  const focusSet = origin
    ? focusReachableIds(current.links, current.cards, origin, hops)
    : null;
  const placedLinks = current.links.filter(
    (link) => board.positions[link.from] && board.positions[link.to],
  );
  const visibleLinks = litSet
    ? placedLinks.filter((link) => litSet.has(link.from) && litSet.has(link.to))
    : placedLinks;
  const selectedIds = [
    ...new Set([...selectedCardIds.value, ...(sel ? [sel] : [])]),
  ];
  const boxes: Box[] = board.cardIds
    .filter((id) => board.positions[id])
    .map((id) => cardBox(id, board.positions, current.cards));
  const geometries = layoutLinks(
    visibleLinks,
    board.positions,
    current.cards,
    boxes,
  );
  // 選んだときだけ、ほかの糸を薄くする（乗せただけでは薄くしない）。
  const isChosen = (link: Link) =>
    link.id === selectedLinkId.value ||
    selectedIds.includes(link.from) ||
    selectedIds.includes(link.to);
  const hasChosen = visibleLinks.some(isChosen);

  const barAnchorId =
    cardFocusActive && origin?.kind === "card"
      ? sel && focusSet?.has(sel)
        ? sel
        : origin.cardId
      : sel && board.positions[sel]
        ? sel
        : null;
  // 枠は配置済みのカードだけを囲む。2枚に満たなければボタンを出さない。
  const framable = selectedCardIds.value.filter((id) => board.positions[id]);
  const barAnchorPos = barAnchorId ? board.positions[barAnchorId] : undefined;
  const barDims = barAnchorId
    ? dimsForCardId(barAnchorId, current.cards)
    : DEFAULT_DIMS;
  const focusBarStyle = barAnchorPos
    ? {
        left: `${
          viewport.x + (barAnchorPos.x + barDims.w / 2) * viewport.zoom
        }px`,
        top: `${viewport.y + barAnchorPos.y * viewport.zoom - 10}px`,
      }
    : undefined;

  return (
    <section
      class={`board ${replaying ? "is-replaying" : ""}`}
      aria-label={t("board.label")}
    >
      {replaying && (
        <div class="board__replay-overlay" data-testid="replay-badge">
          {t("board.replay.readOnly")}
        </div>
      )}
      {replaying && currentStep && stepIndex != null ? (
        <ReplayBar
          stepIndex={stepIndex}
          stepsLength={steps.length}
          label={currentStep.label}
        />
      ) : null}
      <div
        class={`board__canvas ${rubber ? "is-linking" : ""}`}
        ref={canvasRef}
        data-testid="board-canvas"
        onPointerDownCapture={(event) => {
          // ボードは pointerdown の標準動作を止めるので、欄は自然には閉じない。
          const target = event.target as Element;
          if (!target.closest(".board__link-float")) {
            labelEditor.value = null;
          }
          if (
            !target.closest(".board__frame-field") &&
            !target.closest(".board__frame-delete")
          ) {
            editingFrameId.value = null;
          }
          if (target.closest(".board__show-all")) return;
        }}
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onWheel={onWheel}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        {focusBarStyle && barAnchorId && !hideFocusBar ? (
          <FocusFloat
            style={focusBarStyle}
            canvasRef={canvasRef}
            stamp={`${viewport.x}:${viewport.y}:${viewport.zoom}:${frames
              .map(
                (frame) =>
                  `${frame.id}:${frame.title}:${frame.x}:${frame.y}:${frame.w}`,
              )
              .join(",")}`}
            cardFocusActive={cardFocusActive}
            hops={hops}
            barAnchorId={barAnchorId}
            onFrame={
              !narrow && !replaying && framable.length >= 2
                ? () => frameCards(framable)
                : undefined
            }
            tapPending={narrow && barTapPending}
          />
        ) : null}
        {editingFrame ? (
          <FrameNameField
            key={editingFrame.id}
            frame={editingFrame}
            style={{
              left: `${viewport.x + editingFrame.x * viewport.zoom}px`,
              top: `${Math.max(0, viewport.y + editingFrame.y * viewport.zoom - FRAME_BAND)}px`,
            }}
          />
        ) : null}
        <FrameDeleteBar frames={frames} />
        {hidePhoneChrome ? null : (
          <LinkLabelFloat
            links={visibleLinks}
            geometries={geometries}
            viewport={viewport}
            canvasRef={canvasRef}
            stamp={`${viewport.x}:${viewport.y}:${viewport.zoom}:${frames
              .map(
                (frame) =>
                  `${frame.id}:${frame.title}:${frame.x}:${frame.y}:${frame.w}`,
              )
              .join(",")}`}
          />
        )}
        {boardFilterSync.value ? (
          <div
            class="board__filter-badge"
            data-testid="board-filter-badge"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <span>{t("board.filter.active")}</span>
            <IconButton
              class="board__focus-icon"
              testId="board-filter-clear"
              label={t("board.filter.clear.label")}
              onClick={() => {
                boardFilterSync.value = false;
              }}
            >
              <XIcon />
            </IconButton>
          </div>
        ) : null}
        <svg aria-label={t("board.graph.label")}>
          <defs>
            {(
              [
                ["arrow-connects", "var(--link)"],
                ["arrow-contradicts", "var(--danger)"],
              ] as const
            ).map(([id, fill]) => (
              <marker
                id={id}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill={fill} />
              </marker>
            ))}
          </defs>
          <g
            transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.zoom})`}
          >
            <FrameLayer
              frames={frames}
              onFacePointerDown={narrow ? onFrameFacePointerDown : undefined}
            />
            <g class="links links--visual">
              {visibleLinks.map((link) => (
                <LinkVisual
                  key={link.id}
                  link={link}
                  geometry={geometries.get(link.id)!}
                  faded={hasChosen && !isChosen(link)}
                />
              ))}
            </g>
            <g class="links links--hit">
              {visibleLinks.map((link) => (
                <LinkHit
                  key={`h-${link.id}`}
                  link={link}
                  geometry={geometries.get(link.id)!}
                />
              ))}
            </g>
            <g class="nodes">
              {board.cardIds.map((cardId) => {
                const card = cardMap.get(cardId);
                const position = board.positions[cardId];
                const dimmed = litSet ? !litSet.has(cardId) : false;
                return card && position ? (
                  <BoardNode
                    key={card.id}
                    card={card}
                    x={position.x}
                    y={position.y}
                    isDropTarget={!dimmed && rubber?.targetId === card.id}
                    isDimmed={dimmed}
                    tagCounts={tagCounts}
                    onAdhesivePointerDown={onAdhesivePointerDown}
                    onPaperPointerDown={onPaperPointerDown}
                    onThreadPointerDown={onThreadPointerDown}
                  />
                ) : null;
              })}
            </g>
            {rubber ? (
              <line
                class={`link__rubber ${rubber.targetId ? "is-snapped" : ""}`}
                data-testid="link-rubber"
                x1={rubber.x1}
                y1={rubber.y1}
                x2={rubber.x2}
                y2={rubber.y2}
              />
            ) : null}
            {marquee ? (
              <rect
                class="board-marquee"
                data-testid="board-marquee"
                x={Math.min(marquee.x1, marquee.x2)}
                y={Math.min(marquee.y1, marquee.y2)}
                width={Math.abs(marquee.x2 - marquee.x1)}
                height={Math.abs(marquee.y2 - marquee.y1)}
              />
            ) : null}
          </g>
        </svg>
        <svg
          class="board__link-front"
          style="position:absolute;inset:0;pointer-events:none"
        >
          <g
            transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.zoom})`}
          >
            <FrontLinks
              links={visibleLinks}
              geometries={geometries}
              positions={board.positions}
              cards={current.cards}
              selectedIds={selectedIds}
            />
          </g>
        </svg>
        <svg
          class="board__outcome-stamps"
          style="position:absolute;inset:0;pointer-events:none"
        >
          <g
            transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.zoom})`}
          >
            <OutcomeStampLayer
              cards={cardMap}
              cardIds={board.cardIds}
              positions={board.positions}
              zoom={viewport.zoom}
              litSet={litSet}
            />
          </g>
        </svg>
        {hidePhoneChrome ? null : (
          <svg
            class="board__frame-labels"
            style="position:absolute;inset:0;pointer-events:none"
          >
            <g
              transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.zoom})`}
            >
              <FrameLabels
                frames={frames}
                zoom={viewport.zoom}
                viewport={viewport}
                canvasRef={canvasRef}
                onLabelPointerDown={onFrameLabelPointerDown}
              />
              {narrow ? null : (
                <FrameHandles
                  frames={frames}
                  zoom={viewport.zoom}
                  onPointerDown={onFrameHandlePointerDown}
                />
              )}
            </g>
          </svg>
        )}
        {narrow && !hidePhoneChrome ? (
          <button
            type="button"
            class="board__show-all"
            data-testid="board-show-all"
            onClick={() => {
              const canvas = canvasRef.current;
              if (!canvas || !board) return;
              const bounds = boardContentBounds(board, current.cards);
              const box = canvas.getBoundingClientRect();
              setBoardViewportLocal(
                bounds
                  ? fitViewportToRect(bounds, {
                      width: box.width,
                      height: box.height,
                    })
                  : { x: 0, y: 0, zoom: 1 },
              );
              void flushSave();
            }}
          >
            {t("board.frame.showAll")}
          </button>
        ) : null}
        <div class="board__legend">
          <span>
            <i class="thread"></i> {t("inspector.link.kind.connects")}
          </span>
          <span>
            <i class="thread is-dashed"></i>{" "}
            {t("inspector.link.kind.contradicts")}
          </span>
        </div>
      </div>
    </section>
  );
}
