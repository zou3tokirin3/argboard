/** 枠の見た目と名前の欄。ドラッグの扱いは board.tsx が持つ。 */
import { signal } from "@preact/signals";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "preact/hooks";
import { t } from "../src/i18n/index.ts";
import {
  FRAME_COLORS,
  type FrameColor,
  frameColorOf,
  placeFrameColorPick,
} from "./frame-color.ts";
import { isCommitEnter } from "./link-label-draft.ts";
import {
  deleteFrame,
  registerPendingEditFlusher,
  selectedFrameId,
  updateFrame,
  viewProject,
} from "./state.ts";
import { FRAME_TITLE_MAX } from "./sync.ts";
import type { Frame } from "./types.ts";

const COLOR_LABEL = {
  sage: "board.frame.color.sage",
  sand: "board.frame.color.sand",
  clay: "board.frame.color.clay",
  moss: "board.frame.color.moss",
} as const;

/** 名前を書いている枠。保存も同期もしない。 */
export const editingFrameId = signal<string | null>(null);

export type Corner = { left: boolean; top: boolean };
/** 画面の上の寸法。拡大率で割って使う。 */
const LABEL = { height: 22, gap: 12 };
const HANDLE = { hit: 22, face: 9 };

type Rect = { x: number; y: number; width: number; height: number };

function pickSize(): { width: number; height: number } {
  const coarse =
    typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const swatch = coarse ? 44 : 22;
  return { width: swatch * 4 + 12, height: swatch };
}
function deleteSize(): { width: number; height: number } {
  const coarse =
    typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  return coarse ? { width: 80, height: 44 } : { width: 56, height: 28 };
}
function overlapsRect(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(min, value), Math.max(min, max));
}
/** 削除は題名・色の丸・つまみ・カード・枠の内側と重ねず、ボードの中に収める。 */
function placeFrameDelete(opts: {
  anchor: Rect;
  frame: Rect;
  avoid: readonly Rect[];
  size: { width: number; height: number };
  canvas: { width: number; height: number };
  clear: number;
}): { x: number; y: number } | null {
  const { anchor, frame, avoid, size, canvas, clear } = opts;
  const pad = 4;
  const gap = 4;
  const maxX = canvas.width - size.width - pad;
  const maxY = canvas.height - size.height - pad;
  const clampX = (x: number) => clamp(x, pad, maxX);
  const clampY = (y: number) => clamp(y, pad, maxY);
  const candidates = [
    { x: anchor.x + anchor.width + gap, y: anchor.y },
    {
      x: frame.x + frame.width - size.width,
      y: frame.y - clear - size.height,
    },
    { x: frame.x + frame.width + clear, y: frame.y },
    { x: anchor.x, y: anchor.y - gap - size.height },
    { x: frame.x - clear - size.width, y: frame.y },
    { x: frame.x, y: frame.y + frame.height + clear },
    {
      x: frame.x + frame.width - size.width,
      y: frame.y + frame.height + clear,
    },
    { x: anchor.x - gap - size.width, y: anchor.y },
  ];
  const blocked = [anchor, frame, ...avoid];
  for (const raw of candidates) {
    const placed = {
      x: clampX(raw.x),
      y: clampY(raw.y),
      width: size.width,
      height: size.height,
    };
    const inside =
      placed.x >= pad - 0.5 &&
      placed.y >= pad - 0.5 &&
      placed.x + size.width <= canvas.width - pad + 0.5 &&
      placed.y + size.height <= canvas.height - pad + 0.5;
    if (inside && blocked.every((rect) => !overlapsRect(placed, rect))) {
      return { x: placed.x, y: placed.y };
    }
  }
  return null;
}
const NARROW_BOARD_QUERY = "(max-width: 800px)";
function useNarrowBoard(): boolean {
  const [narrow, setNarrow] = useState(
    () => globalThis.matchMedia?.(NARROW_BOARD_QUERY)?.matches ?? false,
  );
  useEffect(() => {
    const mq = globalThis.matchMedia?.(NARROW_BOARD_QUERY);
    if (!mq) return;
    const onChange = () => setNarrow(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return narrow;
}
const CORNERS = [
  { left: true, top: true, name: "nw" },
  { left: false, top: true, name: "ne" },
  { left: true, top: false, name: "sw" },
  { left: false, top: false, name: "se" },
];
function handleRects(
  frame: Frame,
  zoom: number,
  viewport: { x: number; y: number },
  hit: number,
): Rect[] {
  return CORNERS.map((corner) => {
    const cx = viewport.x + (frame.x + (corner.left ? 0 : frame.w)) * zoom;
    const cy = viewport.y + (frame.y + (corner.top ? 0 : frame.h)) * zoom;
    return {
      x: cx - hit / 2,
      y: cy - hit / 2,
      width: hit,
      height: hit,
    };
  });
}

/** 大きい枠を先に描く。小さい枠と、その名前が隠れないようにする。 */
function orderFrames(frames: readonly Frame[]): Frame[] {
  return [...frames].sort(
    (a, b) => b.w * b.h - a.w * a.h || a.id.localeCompare(b.id),
  );
}

/** 枠の面は最奥のまま。名前はカードの上に置く。 */
export function FrameLayer({ frames }: { frames: readonly Frame[] }) {
  const ordered = orderFrames(frames);
  return (
    <g class="frames">
      {ordered.map((frame) => (
        <g
          key={frame.id}
          class={`frame frame--${frameColorOf(frame)} ${selectedFrameId.value === frame.id ? "is-selected" : ""}`}
          data-testid="frame"
          data-frame-id={frame.id}
        >
          <rect
            class="frame__face"
            x={frame.x}
            y={frame.y}
            width={frame.w}
            height={frame.h}
          />
        </g>
      ))}
    </g>
  );
}

/** 名前はカードより前に置く。カードや糸が重なっても押せるようにする。 */
export function FrameLabels({
  frames,
  zoom,
  viewport,
  canvasRef,
  onLabelPointerDown,
}: {
  frames: readonly Frame[];
  zoom: number;
  viewport: { x: number; y: number; zoom: number };
  canvasRef: { current: HTMLDivElement | null };
  onLabelPointerDown: (event: PointerEvent, frameId: string) => void;
}) {
  const ordered = orderFrames(frames);
  const narrow = useNarrowBoard();
  const labelRefs = useRef(new Map<string, HTMLDivElement>());
  const [layout, setLayout] = useState<{
    canvas: { width: number; height: number };
    labels: Record<string, Rect>;
    cards: Rect[];
  }>({ canvas: { width: 0, height: 0 }, labels: {}, cards: [] });
  const cardStamp = Object.entries(
    viewProject.value?.boards[0]?.positions ?? {},
  )
    .map(([id, pos]) => `${id}:${pos.x}:${pos.y}`)
    .join(",");
  const stamp = `${viewport.x}:${viewport.y}:${zoom}:${selectedFrameId.value}:${editingFrameId.value}:${cardStamp}:${frames
    .map(
      (frame) =>
        `${frame.id}:${frame.title}:${frame.x}:${frame.y}:${frame.w}:${frame.h}:${frame.color ?? ""}`,
    )
    .join(",")}`;
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const canvasRect = canvas.getBoundingClientRect();
    const labels: Record<string, Rect> = {};
    for (const [id, el] of labelRefs.current) {
      const box = el.getBoundingClientRect();
      labels[id] = {
        x: box.left - canvasRect.left,
        y: box.top - canvasRect.top,
        width: box.width,
        height: box.height,
      };
    }
    const field = canvas.querySelector(".board__frame-field");
    if (field && editingFrameId.value) {
      const box = field.getBoundingClientRect();
      labels[editingFrameId.value] = {
        x: box.left - canvasRect.left,
        y: box.top - canvasRect.top,
        width: box.width,
        height: box.height,
      };
    }
    const cards = [
      ...canvas.querySelectorAll('[data-testid="board-node"]'),
    ].map((el) => {
      const box = el.getBoundingClientRect();
      return {
        x: box.left - canvasRect.left,
        y: box.top - canvasRect.top,
        width: box.width,
        height: box.height,
      };
    });
    const next = {
      canvas: { width: canvas.clientWidth, height: canvas.clientHeight },
      labels,
      cards,
    };
    setLayout((prev) =>
      JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
    );
  }, [canvasRef, stamp]);
  const selected = frames.find((frame) => frame.id === selectedFrameId.value);
  const pick = pickSize();
  const labelBox =
    (selected && layout.labels[selected.id]) ||
    (selected
      ? {
          x: viewport.x + selected.x * zoom,
          y: viewport.y + selected.y * zoom - (LABEL.height + LABEL.gap),
          width: Math.max(selected.w * zoom, 24),
          height: LABEL.height,
        }
      : null);
  const pickAt =
    selected &&
    labelBox &&
    layout.canvas.width > 0 &&
    editingFrameId.value !== selected.id
      ? placeFrameColorPick({
          label: labelBox,
          pick,
          canvas: layout.canvas,
        })
      : null;
  const deleteBtn = deleteSize();
  const coarse =
    typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const frameBox = selected
    ? {
        x: viewport.x + selected.x * zoom,
        y: viewport.y + selected.y * zoom,
        width: selected.w * zoom,
        height: selected.h * zoom,
      }
    : null;
  const otherLabels = selected
    ? Object.entries(layout.labels)
        .filter(([id]) => id !== selected.id)
        .map(([, rect]) => rect)
    : [];
  const otherFrames = selected
    ? frames
        .filter((frame) => frame.id !== selected.id)
        .map((frame) => ({
          x: viewport.x + frame.x * zoom,
          y: viewport.y + frame.y * zoom,
          width: frame.w * zoom,
          height: frame.h * zoom,
        }))
    : [];
  const deleteAt =
    !narrow && selected && labelBox && frameBox && layout.canvas.width > 0
      ? placeFrameDelete({
          anchor: labelBox,
          frame: frameBox,
          avoid: [
            ...layout.cards,
            ...otherLabels,
            ...otherFrames,
            ...handleRects(selected, zoom, viewport, coarse ? 44 : HANDLE.hit),
            ...(pickAt
              ? [
                  {
                    x: pickAt.x,
                    y: pickAt.y,
                    width: pick.width,
                    height: pick.height,
                  },
                ]
              : []),
          ],
          size: deleteBtn,
          canvas: layout.canvas,
          clear: (coarse ? 44 : HANDLE.hit) / 2 + 4,
        })
      : null;
  return (
    <g class="frame-labels">
      {ordered.map((frame) =>
        editingFrameId.value === frame.id ? null : (
          <g
            key={frame.id}
            class={`frame frame--${frameColorOf(frame)}`}
            transform={`translate(${frame.x} ${frame.y}) scale(${1 / zoom})`}
          >
            <foreignObject
              class="frame__label-box"
              x="0"
              y={-(LABEL.height + LABEL.gap)}
              width={Math.max(frame.w * zoom, 24)}
              height={LABEL.height}
            >
              <div
                class={`frame-label ${frame.title ? "" : "is-untitled"}`}
                data-testid="frame-label"
                data-frame-id={frame.id}
                title={frame.title || undefined}
                ref={(el) => {
                  if (el) labelRefs.current.set(frame.id, el);
                  else labelRefs.current.delete(frame.id);
                }}
                onPointerDown={(event) => onLabelPointerDown(event, frame.id)}
                onDblClick={() => {
                  editingFrameId.value = frame.id;
                }}
              >
                {frame.title || t("board.frame.untitled")}
              </div>
            </foreignObject>
          </g>
        ),
      )}
      {selected && deleteAt ? (
        <g
          class={`frame frame--${frameColorOf(selected)}`}
          transform={`translate(${selected.x} ${selected.y}) scale(${1 / zoom})`}
        >
          <foreignObject
            class="frame__label-box"
            x={deleteAt.x - viewport.x - selected.x * zoom}
            y={deleteAt.y - viewport.y - selected.y * zoom}
            width={deleteBtn.width}
            height={deleteBtn.height}
          >
            <FrameDeleteButton frameId={selected.id} />
          </foreignObject>
        </g>
      ) : null}
      {selected && pickAt && editingFrameId.value !== selected.id ? (
        <g
          class={`frame frame--${frameColorOf(selected)}`}
          transform={`translate(${selected.x} ${selected.y}) scale(${1 / zoom})`}
        >
          <foreignObject
            class="frame__label-box"
            x={pickAt.x - viewport.x - selected.x * zoom}
            y={pickAt.y - viewport.y - selected.y * zoom}
            width={pick.width}
            height={pick.height}
          >
            <div
              class="frame-color-pick"
              data-testid="frame-color-pick"
              role="group"
              aria-label={t("board.frame.color.label")}
            >
              {FRAME_COLORS.map((color) => (
                <FrameColorSwatch
                  key={color}
                  frameId={selected.id}
                  color={color}
                  current={frameColorOf(selected)}
                />
              ))}
            </div>
          </foreignObject>
        </g>
      ) : null}
    </g>
  );
}

function FrameDeleteButton({ frameId }: { frameId: string }) {
  const remove = () => {
    editingFrameId.value = null;
    void deleteFrame(frameId);
  };
  return (
    <button
      type="button"
      class="frame-delete"
      data-testid="frame-delete"
      aria-label={t("board.frame.delete")}
      title={t("board.frame.delete")}
      onPointerDown={(event) => {
        event.stopPropagation();
        remove();
      }}
      onClick={(event) => {
        if (event.detail === 0) remove();
      }}
    >
      {t("board.frame.delete")}
    </button>
  );
}

function FrameColorSwatch({
  frameId,
  color,
  current,
}: {
  frameId: string;
  color: FrameColor;
  current: FrameColor;
}) {
  const armed = useRef(false);
  return (
    <button
      type="button"
      class={`frame-color-pick__swatch frame-color-pick__swatch--${color}${
        current === color ? " is-current" : ""
      }`}
      data-testid={`frame-color-${color}`}
      aria-label={t(COLOR_LABEL[color])}
      title={t(COLOR_LABEL[color])}
      aria-pressed={current === color}
      onPointerDown={(event) => {
        event.stopPropagation();
        armed.current = true;
      }}
      onClick={(event) => {
        const fromKeyboard = event.detail === 0;
        if (!fromKeyboard && !armed.current) return;
        armed.current = false;
        void updateFrame(frameId, { color });
      }}
    />
  );
}

/** つまみは名前より前に置く。重なった枠の名前があっても掴めるようにする。 */
export function FrameHandles({
  frames,
  zoom,
  onPointerDown,
}: {
  frames: readonly Frame[];
  zoom: number;
  onPointerDown: (event: PointerEvent, frameId: string, corner: Corner) => void;
}) {
  const frame = frames.find((item) => item.id === selectedFrameId.value);
  if (!frame) return null;
  return (
    <>
      {CORNERS.map((corner) => (
        <g
          key={corner.name}
          class={`frame frame--${frameColorOf(frame)} frame-handle frame-handle--${corner.name}`}
          data-testid={`frame-handle-${corner.name}`}
          transform={`translate(${frame.x + (corner.left ? 0 : frame.w)} ${
            frame.y + (corner.top ? 0 : frame.h)
          }) scale(${1 / zoom})`}
          role="button"
          aria-label={t("board.frame.resize.label")}
          onPointerDown={(event) => onPointerDown(event, frame.id, corner)}
        >
          <rect
            class="frame-handle__hit"
            x={-HANDLE.hit / 2}
            y={-HANDLE.hit / 2}
            width={HANDLE.hit}
            height={HANDLE.hit}
          />
          <rect
            class="frame-handle__face"
            x={-HANDLE.face / 2}
            y={-HANDLE.face / 2}
            width={HANDLE.face}
            height={HANDLE.face}
          />
        </g>
      ))}
    </>
  );
}

/**
 * 名前の欄。Enter か欄の外で保存し、Esc で取り消す。
 * 自分が打っていなければ保存しないので、相手の値は守られる。
 */
export function FrameNameField({
  frame,
  style,
}: {
  frame: Frame;
  style: { left: string; top: string };
}) {
  const ref = useRef<HTMLInputElement>(null);
  const draft = useRef<string | null>(null);
  const composing = useRef(false);
  const save = useCallback(async () => {
    const value = draft.current;
    draft.current = null;
    const current = viewProject.value?.boards[0]?.frames?.find(
      (item) => item.id === frame.id,
    );
    if (value === null || !current || value === current.title) return;
    await updateFrame(frame.id, { title: value });
  }, [frame.id]);
  useEffect(() => {
    // 欄が画面の外でも、ボードをスクロールさせない。
    ref.current?.focus({ preventScroll: true });
    ref.current?.select();
    const unregister = registerPendingEditFlusher(save);
    return () => {
      unregister();
      void save();
    };
  }, [save]);
  const close = () => {
    editingFrameId.value = null;
  };
  return (
    <input
      ref={ref}
      type="text"
      class="board__frame-field"
      data-testid="frame-name-field"
      style={style}
      maxLength={FRAME_TITLE_MAX}
      defaultValue={frame.title}
      placeholder={t("board.frame.untitled")}
      aria-label={t("board.frame.name.label")}
      autocomplete="off"
      onPointerDown={(event) => event.stopPropagation()}
      onInput={(event) => {
        draft.current = event.currentTarget.value;
      }}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onKeyDown={(event) => {
        if (isCommitEnter(event, composing.current)) {
          event.preventDefault();
          close();
        } else if (
          event.key === "Escape" &&
          !event.isComposing &&
          !composing.current
        ) {
          event.preventDefault();
          draft.current = null;
          close();
        }
      }}
      onBlur={() => {
        if (composing.current) return;
        void save();
        close();
      }}
    />
  );
}
