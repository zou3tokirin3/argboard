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
import { useNarrowScreen } from "./narrow-screen.ts";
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
export const FRAME_BAND = 30;
const LABEL = { height: FRAME_BAND, gap: 0 };
const HANDLE = { hit: 22, face: 9 };

type Rect = { x: number; y: number; width: number; height: number };

function pickSize(): { width: number; height: number } {
  const coarse =
    typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const swatch = coarse ? 44 : 22;
  return { width: swatch * 4 + 12, height: swatch };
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

/** 大きい枠を先に描く。小さい枠と、その名前が隠れないようにする。 */
function orderFrames(frames: readonly Frame[]): Frame[] {
  return [...frames].sort(
    (a, b) => b.w * b.h - a.w * a.h || a.id.localeCompare(b.id),
  );
}

/** 題名の札を、枠の上端より上に置く画面上のずれ。盤面の外には出さない。 */
export function frameTagOffsetY(
  frameY: number,
  zoom: number,
  viewportY: number,
): number {
  const natural = viewportY + frameY * zoom - FRAME_BAND;
  return Math.max(0, -natural) - FRAME_BAND;
}

function tagWidth(title: string, maxWidth: number): number {
  const text = title.trim() || t("board.frame.untitled");
  let units = 0;
  for (const char of text) units += char <= "\u007f" ? 0.6 : 1;
  return Math.min(maxWidth, Math.max(36, Math.ceil(units * 14 + 16)));
}

/** 枠の面は最奥のまま。題名の札は枠の外に置く。 */
export function FrameLayer({
  frames,
  onFacePointerDown,
}: {
  frames: readonly Frame[];
  onFacePointerDown?: (event: PointerEvent, frameId: string) => void;
}) {
  const ordered = orderFrames(frames);
  const viewOnly = Boolean(onFacePointerDown);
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
            onPointerDown={
              viewOnly
                ? (event) => onFacePointerDown?.(event, frame.id)
                : undefined
            }
          />
        </g>
      ))}
    </g>
  );
}

/** 題名の札。枠の上の縁の外に出し、カードの上部を隠さない。 */
export function FrameLabels({
  frames,
  zoom,
  viewport,
  canvasRef,
  onLabelPointerDown,
  showLabels = true,
  showPick = true,
}: {
  frames: readonly Frame[];
  zoom: number;
  viewport: { x: number; y: number; zoom: number };
  canvasRef: { current: HTMLDivElement | null };
  onLabelPointerDown: (event: PointerEvent, frameId: string) => void;
  showLabels?: boolean;
  showPick?: boolean;
}) {
  const ordered = orderFrames(frames);
  const narrow = useNarrowScreen();
  const labelRefs = useRef(new Map<string, HTMLDivElement>());
  const [tagWidths, setTagWidths] = useState<Record<string, number>>({});
  const [layout, setLayout] = useState<{
    canvas: { width: number; height: number };
    labels: Record<string, Rect>;
  }>({ canvas: { width: 0, height: 0 }, labels: {} });
  const stamp = `${viewport.x}:${viewport.y}:${zoom}:${selectedFrameId.value}:${editingFrameId.value}:${frames
    .map(
      (frame) =>
        `${frame.id}:${frame.title}:${frame.x}:${frame.y}:${frame.w}:${frame.color ?? ""}`,
    )
    .join(",")}`;
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const canvasRect = canvas.getBoundingClientRect();
    const labels: Record<string, Rect> = {};
    const widths: Record<string, number> = {};
    for (const [id, el] of labelRefs.current) {
      const box = el.getBoundingClientRect();
      labels[id] = {
        x: box.left - canvasRect.left,
        y: box.top - canvasRect.top,
        width: box.width,
        height: box.height,
      };
      widths[id] = box.width;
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
    const next = {
      canvas: { width: canvas.clientWidth, height: canvas.clientHeight },
      labels,
    };
    setLayout((prev) =>
      JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
    );
    setTagWidths((prev) =>
      JSON.stringify(prev) === JSON.stringify(widths) ? prev : widths,
    );
  }, [canvasRef, stamp]);
  const selected = frames.find((frame) => frame.id === selectedFrameId.value);
  const pick = pickSize();
  const labelBox =
    (selected && layout.labels[selected.id]) ||
    (selected
      ? {
          x: viewport.x + selected.x * zoom,
          y:
            viewport.y +
            selected.y * zoom +
            frameTagOffsetY(selected.y, zoom, viewport.y),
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
  return (
    <g class="frame-labels">
      {showLabels
        ? ordered.map((frame) =>
            editingFrameId.value === frame.id ? null : (
              <g
                key={frame.id}
                class={`frame frame--${frameColorOf(frame)}`}
                transform={`translate(${frame.x} ${frame.y}) scale(${1 / zoom})`}
              >
                <rect
                  class="frame__band"
                  x="0"
                  y={frameTagOffsetY(frame.y, zoom, viewport.y)}
                  width={
                    tagWidths[frame.id] ??
                    tagWidth(frame.title, Math.max(frame.w * zoom, 24))
                  }
                  height={LABEL.height}
                  rx="4"
                />
                <foreignObject
                  class="frame__label-box"
                  x="0"
                  y={frameTagOffsetY(frame.y, zoom, viewport.y)}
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
                    onPointerDown={(event) =>
                      onLabelPointerDown(event, frame.id)
                    }
                    onDblClick={() => {
                      if (narrow) return;
                      editingFrameId.value = frame.id;
                    }}
                  >
                    {frame.title || t("board.frame.untitled")}
                  </div>
                </foreignObject>
              </g>
            ),
          )
        : null}
      {showPick &&
      !narrow &&
      selected &&
      pickAt &&
      editingFrameId.value !== selected.id ? (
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

/** 枠を選んでいる間だけ、ボード下の中央に削除を出す。狭い画面では出さない。 */
export function FrameDeleteBar({ frames }: { frames: readonly Frame[] }) {
  const narrow = useNarrowBoard();
  const frame = frames.find((item) => item.id === selectedFrameId.value);
  if (narrow || !frame) return null;
  return (
    <div
      class="board__frame-delete"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <FrameDeleteButton key={frame.id} frameId={frame.id} />
    </div>
  );
}

function FrameDeleteButton({ frameId }: { frameId: string }) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <>
        <div
          class="frame-delete-confirm"
          data-testid="frame-delete-confirm"
          role="group"
          aria-label={t("board.frame.delete.confirm")}
        >
          <span>{t("board.frame.delete.confirm")}</span>
          <button
            type="button"
            class="frame-delete"
            data-testid="frame-delete-yes"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              if (event.button !== 0) return;
              editingFrameId.value = null;
              void deleteFrame(frameId);
            }}
          >
            {t("board.frame.delete.yes")}
          </button>
        </div>
        <button
          type="button"
          class="frame-delete-cancel"
          data-testid="frame-delete-no"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            if (event.button !== 0) return;
            setAsking(false);
          }}
        >
          {t("board.frame.delete.no")}
        </button>
      </>
    );
  }
  return (
    <button
      type="button"
      class="frame-delete"
      data-testid="frame-delete"
      aria-label={t("board.frame.delete")}
      title={t("board.frame.delete")}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        if (event.button !== 0) return;
        setAsking(true);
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
  const narrow = useNarrowScreen();
  const frame = frames.find((item) => item.id === selectedFrameId.value);
  if (narrow || !frame) return null;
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
