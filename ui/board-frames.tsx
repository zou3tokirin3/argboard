/** 枠の見た目と名前の欄。ドラッグの扱いは board.tsx が持つ。 */
import { signal } from "@preact/signals";
import { useCallback, useEffect, useRef } from "preact/hooks";
import { t } from "../src/i18n/index.ts";
import { FRAME_COLORS, type FrameColor, frameColorOf } from "./frame-color.ts";
import { isCommitEnter } from "./link-label-draft.ts";
import {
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
const LABEL = { height: 22, gap: 12, pick: 48 };
const HANDLE = { hit: 22, face: 9 };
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
  onLabelPointerDown,
}: {
  frames: readonly Frame[];
  zoom: number;
  onLabelPointerDown: (event: PointerEvent, frameId: string) => void;
}) {
  const ordered = orderFrames(frames);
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
              y={
                -(
                  LABEL.height +
                  LABEL.gap +
                  (selectedFrameId.value === frame.id ? LABEL.pick : 0)
                )
              }
              width={Math.max(
                frame.w * zoom,
                selectedFrameId.value === frame.id ? 200 : 0,
              )}
              height={
                LABEL.height +
                (selectedFrameId.value === frame.id ? LABEL.pick : 0)
              }
            >
              <div
                class={`frame-label-row${
                  selectedFrameId.value === frame.id ? " is-picking" : ""
                }`}
              >
                <div
                  class={`frame-label ${frame.title ? "" : "is-untitled"}`}
                  data-testid="frame-label"
                  data-frame-id={frame.id}
                  title={frame.title || undefined}
                  onPointerDown={(event) => onLabelPointerDown(event, frame.id)}
                  onDblClick={() => {
                    editingFrameId.value = frame.id;
                  }}
                >
                  {frame.title || t("board.frame.untitled")}
                </div>
                {selectedFrameId.value === frame.id ? (
                  <div
                    class="frame-color-pick"
                    data-testid="frame-color-pick"
                    role="group"
                    aria-label={t("board.frame.color.label")}
                  >
                    {FRAME_COLORS.map((color) => (
                      <FrameColorSwatch
                        key={color}
                        frameId={frame.id}
                        color={color}
                        current={frameColorOf(frame)}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            </foreignObject>
          </g>
        ),
      )}
    </g>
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
      onPointerDown={(event) => event.stopPropagation()}
      onClick={() => {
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
