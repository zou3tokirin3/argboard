import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../src/i18n/index.ts";
import { readCaptureDraft } from "./capture-draft.ts";
import { CaptureImageSlot, withStoryFields } from "./capture-image-slot.tsx";
import { parseCaptureLine } from "./capture-notation.ts";
import { imageBlobFromDataTransfer } from "./clipboard-image.ts";
import { useCompactChromeHints } from "./compact-chrome.ts";
import { DigShovelIcon, DigStopButton } from "./digging-controls.tsx";
import { IconTip } from "./icon-tip.tsx";
import {
  ClockIcon,
  CornerDownLeftIcon,
  KeyIcon,
  PlusIcon,
  SquareDashedIcon,
  XIcon,
} from "./icons.tsx";
import type { PreviewSurface } from "./image-preview-height.ts";
import {
  clampPreviewHeight,
  maxPreviewHeight,
  PREVIEW_MIN_PX,
  resolvePreviewHeight,
  writeStoredPreviewHeight,
} from "./image-preview-height.ts";
import { isLocalMediaRef } from "./media.ts";
import { useNarrowScreen } from "./narrow-screen.ts";
import {
  activeProjectId,
  addCard,
  clearExploreImageDraft,
  clearSearchKeyword,
  closeExploreCompose,
  commitExploreImageDraft,
  diggingCardId,
  exploreComposeCard,
  exploreImageDraft,
  type ImageReferenceCaptureMode,
  imageReferenceCaptureMode,
  isReplaying,
  keywordEditing,
  pasteExploreImage,
  patchExploreImageDraft,
  project,
  searchKeyword,
  setImageReferenceCaptureMode,
  setSearchKeyword,
  startDigging,
  stopDigging,
} from "./state.ts";
import {
  formatStoryWhenInput,
  formatStoryWhenLabel,
  parseStoryWhenInput,
} from "./story-when.ts";
import { collectTagUsage, normalizeTag } from "./tags.ts";
import { useMediaUrl } from "./use-media-url.ts";

function isImeEnter(event: KeyboardEvent, composing: boolean): boolean {
  return (
    event.key === "Enter" &&
    (event.isComposing || event.keyCode === 229 || composing)
  );
}

const HISTORY_KEY = "argboard.captureHistory";
const HISTORY_MAX = 50;

function readHistory(): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(-HISTORY_MAX);
  } catch {
    return [];
  }
}

function writeHistory(lines: string[]): void {
  try {
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify(lines.slice(-HISTORY_MAX)),
    );
  } catch {
    // Quota or privacy mode: history is best-effort only.
  }
}

function pushHistory(lines: string[], line: string): string[] {
  const clean = line.trim();
  if (!clean) return lines;
  if (lines[lines.length - 1] === clean) return lines;
  return [...lines, clean].slice(-HISTORY_MAX);
}

const DIG_PREFIX_MAX = 15;

function buildDigPrefix(title: string): string {
  const short =
    title.length > DIG_PREFIX_MAX
      ? `${title.slice(0, DIG_PREFIX_MAX)}…`
      : title;
  return `${short} › `;
}

function CaptureDiggingBar() {
  const diggingId = diggingCardId.value;
  if (!diggingId) return null;
  const cards = project.value?.cards ?? [];

  // foundVia チェーンを辿って祖先リストを構築（ループ防止つき）
  const chain: typeof cards = [];
  let cur = cards.find((c) => c.id === diggingId);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    cur = cur.foundVia ? cards.find((c) => c.id === cur!.foundVia) : undefined;
  }
  if (chain.length === 0) return null;

  return (
    <div
      class="capture__digging"
      data-testid="capture-digging-bar"
      aria-label={t("capture.digging.label", {
        title: chain.at(-1)?.title ?? "",
      })}
      aria-live="polite"
    >
      <span class="capture__digging-source">
        <span
          class="dig-act is-active capture__digging-badge"
          aria-hidden="true"
        >
          <DigShovelIcon />
        </span>
        {chain.length > 2 ? (
          <>
            <span class="capture__digging-crumb">
              <button
                type="button"
                class="capture__digging-back"
                onClick={() => startDigging(chain[0].id)}
              >
                {chain[0].title}
              </button>
            </span>
            <span class="capture__digging-crumb">
              <span class="capture__digging-sep" aria-hidden="true">
                ›
              </span>
              <span
                class="capture__digging-ellipsis"
                aria-label={t("capture.digging.depth.label", {
                  count: chain.length - 2,
                })}
              >
                …
              </span>
            </span>
            <span class="capture__digging-crumb">
              <span class="capture__digging-sep" aria-hidden="true">
                ›
              </span>
              <strong class="capture__digging-title">
                {chain.at(-1)!.title}
              </strong>
            </span>
          </>
        ) : (
          chain.map((card, i) => (
            <span key={card.id} class="capture__digging-crumb">
              {i > 0 && (
                <span class="capture__digging-sep" aria-hidden="true">
                  ›
                </span>
              )}
              {i < chain.length - 1 ? (
                <button
                  type="button"
                  class="capture__digging-back"
                  onClick={() => startDigging(card.id)}
                >
                  {card.title}
                </button>
              ) : (
                <strong class="capture__digging-title">{card.title}</strong>
              )}
            </span>
          ))
        )}
      </span>
      <DigStopButton onClick={() => stopDigging()} />
    </div>
  );
}

function CaptureKeywordButton(props: {
  active: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const label = t("capture.keyword.start");
  return (
    <IconTip align="end" label={label} class="capture__keyword-tip">
      <button
        type="button"
        class={`capture__keyword-btn${props.active ? " is-on" : ""}`}
        data-testid="capture-keyword-btn"
        aria-label={label}
        title={label}
        aria-pressed={props.active}
        disabled={props.disabled}
        onClick={props.onClick}
      >
        <KeyIcon />
      </button>
    </IconTip>
  );
}

function CaptureKeywordChrome(props: {
  editing: boolean;
  disabled: boolean;
  showIdleButton: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onCommit: (query: string) => void;
}) {
  const keyword = searchKeyword.value;
  const inputRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);

  useLayoutEffect(() => {
    if (!props.editing) return;
    composingRef.current = false;
    const el = inputRef.current;
    if (!el) return;
    el.value = keyword ?? "";
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [props.editing, keyword]);

  if (props.editing) {
    return (
      <form
        class="capture__keyword capture__keyword--edit"
        data-testid="capture-keyword-edit"
        onSubmit={(event) => {
          event.preventDefault();
          props.onCommit(inputRef.current?.value ?? "");
        }}
      >
        <span class="capture__keyword-badge" aria-hidden="true">
          <KeyIcon />
        </span>
        <input
          ref={inputRef}
          type="text"
          class="capture__keyword-input"
          data-testid="capture-keyword-input"
          aria-label={t("capture.keyword.input.label")}
          placeholder={t("capture.keyword.input.placeholder")}
          autocomplete="off"
          maxLength={200}
          disabled={props.disabled}
          onFocus={() => {
            composingRef.current = false;
          }}
          // Preact preserves casing when the DOM lacks an oncomposition* property.
          {...{
            oncompositionstart: () => {
              composingRef.current = true;
            },
            oncompositionend: () => {
              composingRef.current = false;
            },
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") {
              if (event.isComposing || composingRef.current) return;
              event.preventDefault();
              props.onCancelEdit();
              return;
            }
            if (
              event.key === "Enter" &&
              (event.isComposing ||
                event.keyCode === 229 ||
                composingRef.current)
            ) {
              event.preventDefault();
            }
          }}
        />
      </form>
    );
  }

  if (keyword) {
    const stop = t("capture.keyword.stop");
    return (
      <div
        class="capture__keyword"
        data-testid="capture-keyword-bar"
        aria-label={t("capture.keyword.label", { query: keyword })}
        aria-live="polite"
      >
        <span class="capture__keyword-source">
          <span class="capture__keyword-badge" aria-hidden="true">
            <KeyIcon />
          </span>
          <strong class="capture__keyword-title">{keyword}</strong>
        </span>
        <IconTip align="end" label={stop}>
          <button
            type="button"
            class="dig-act dig-act--stop"
            data-testid="capture-keyword-stop"
            aria-label={stop}
            title={stop}
            disabled={props.disabled}
            onClick={() => clearSearchKeyword()}
          >
            <XIcon />
          </button>
        </IconTip>
      </div>
    );
  }

  if (!props.showIdleButton) return null;
  return (
    <div class="capture__keyword capture__keyword--idle">
      <CaptureKeywordButton
        active={false}
        disabled={props.disabled}
        onClick={props.onStartEdit}
      />
    </div>
  );
}

function CaptureTagChips(props: {
  selected: string[];
  disabled: boolean;
  onToggle: (name: string) => void;
}) {
  const usage = collectTagUsage(project.value?.cards ?? []);
  if (usage.length === 0) return null;
  const selected = new Set(props.selected.map(normalizeTag).filter(Boolean));
  return (
    <div
      class="capture-tag-chips"
      data-testid="capture-tag-chips"
      role="group"
      aria-label={t("capture.tags.label")}
    >
      {usage.map((entry) => {
        const on = selected.has(entry.name);
        const unsettled = entry.count === 1;
        return (
          <button
            type="button"
            key={entry.name}
            class={`capture-tag-chip${on ? " is-on" : ""}${
              unsettled ? " is-unsettled" : ""
            }`}
            data-testid="capture-tag-chip"
            aria-pressed={on}
            disabled={props.disabled}
            title={
              unsettled
                ? t("capture.tags.unsettled.title", { name: entry.name })
                : entry.name
            }
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => props.onToggle(entry.name)}
          >
            #{entry.name}
          </button>
        );
      })}
    </div>
  );
}

function ExploreImageStaging(props: {
  selectedTags: string[];
  disabled: boolean;
  onToggleTag: (name: string) => void;
  onCommitted: () => void;
}) {
  const draft = exploreImageDraft.value;
  const replaying = isReplaying.value;
  const titleRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const [storyText, setStoryText] = useState(() =>
    formatStoryWhenInput({
      storyWhen: draft?.storyWhen,
      storyUntil: draft?.storyUntil,
    }),
  );

  useEffect(() => {
    titleRef.current?.focus();
  }, [draft?.previewUrl]);

  useEffect(() => {
    if (!draft) return;
    setStoryText(
      formatStoryWhenInput({
        storyWhen: draft.storyWhen,
        storyUntil: draft.storyUntil,
      }),
    );
  }, [draft?.previewUrl]);

  if (!draft) return null;

  async function commitStaging() {
    if (replaying) return;
    try {
      await commitExploreImageDraft(
        props.selectedTags.length ? { tags: props.selectedTags } : undefined,
      );
      props.onCommitted();
    } catch (error) {
      alert(error instanceof Error ? error.message : t("capture.add.error"));
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    await commitStaging();
  }

  function onStagingKeyDown(event: KeyboardEvent) {
    if (isImeEnter(event, composingRef.current)) {
      event.preventDefault();
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void commitStaging();
    }
  }

  return (
    <form
      class="capture-compose capture-image-staging"
      data-testid="capture-image-staging"
      onSubmit={submit}
      onKeyDown={onStagingKeyDown}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={() => {
        composingRef.current = true;
        window.setTimeout(() => {
          composingRef.current = false;
        }, 0);
      }}
    >
      <div class="capture-image-staging__preview">
        <img
          src={draft.previewUrl}
          alt={t("capture.staging.image.alt")}
          width={1600}
          height={1000}
          data-testid="capture-image-staging-preview"
        />
      </div>
      <div class="capture-compose__fields">
        <input
          ref={titleRef}
          type="text"
          class="capture-compose__title"
          data-testid="capture-image-staging-title"
          value={draft.title}
          placeholder={t("capture.title.label")}
          disabled={replaying}
          aria-label={t("capture.title.label")}
          onInput={(event) =>
            patchExploreImageDraft({ title: event.currentTarget.value })
          }
        />
        <CaptureTagChips
          selected={props.selectedTags}
          disabled={props.disabled}
          onToggle={props.onToggleTag}
        />
        <textarea
          class="capture-compose__body"
          data-testid="capture-image-staging-body"
          rows={3}
          value={draft.body}
          placeholder={t("capture.body.placeholder")}
          disabled={replaying}
          aria-label={t("capture.body.label")}
          onInput={(event) =>
            patchExploreImageDraft({ body: event.currentTarget.value })
          }
        />
      </div>
      <div class="capture-compose__meta">
        <label class="capture-compose__story">
          <ClockIcon />
          <input
            type="text"
            class="capture-compose__story-when"
            data-testid="capture-image-staging-story-when"
            value={storyText}
            placeholder={t("capture.storyTime.placeholder")}
            disabled={replaying}
            aria-label={t("capture.storyTime.label")}
            autocomplete="off"
            onInput={(event) => {
              const next = event.currentTarget.value;
              setStoryText(next);
              const parsed = parseStoryWhenInput(next);
              patchExploreImageDraft({
                storyWhen: parsed.storyWhen,
                storyUntil: parsed.storyUntil,
              });
            }}
          />
        </label>
        <input
          type="url"
          class="capture-compose__url"
          data-testid="capture-image-staging-url"
          value={draft.url}
          placeholder={t("capture.source.label")}
          disabled={replaying}
          aria-label={t("capture.source.label")}
          onInput={(event) =>
            patchExploreImageDraft({ url: event.currentTarget.value })
          }
        />
        <button
          type="submit"
          class="capture-compose__submit"
          data-testid="capture-image-staging-submit"
          disabled={replaying}
        >
          {t("capture.add.label")}
        </button>
        <button
          type="button"
          class="capture-compose__cancel"
          data-testid="capture-image-staging-cancel"
          disabled={replaying}
          onClick={() => clearExploreImageDraft()}
        >
          {t("capture.cancel.label")}
        </button>
      </div>
    </form>
  );
}

function CaptureIntentToggle(props: {
  mode: ImageReferenceCaptureMode;
  disabled?: boolean;
  onChange: (mode: ImageReferenceCaptureMode) => void;
}) {
  const disabled = props.disabled ?? false;
  return (
    <div
      class="inspector__size-toggle capture-intent-toggle"
      role="group"
      aria-label={t("capture.intent.label")}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        class={props.mode === "dig" ? "is-active" : undefined}
        data-testid="capture-intent-dig"
        aria-pressed={props.mode === "dig"}
        aria-label={t("capture.intent.dig.label")}
        title={t("capture.intent.dig.title")}
        disabled={disabled}
        onClick={() => props.onChange("dig")}
      >
        <DigShovelIcon />
      </button>
      <button
        type="button"
        class={props.mode === "thought" ? "is-active" : undefined}
        data-testid="capture-intent-thought"
        aria-pressed={props.mode === "thought"}
        aria-label={t("capture.intent.thought.label")}
        title={t("capture.intent.thought.title")}
        disabled={disabled}
        onClick={() => props.onChange("thought")}
      >
        <SquareDashedIcon />
      </button>
    </div>
  );
}

function ExploreImageReference(props: { wide?: boolean }) {
  const surface: PreviewSurface = props.wide ? "wide" : "rail";
  const card = exploreComposeCard.value;
  const replaying = isReplaying.value;
  const captureMode = imageReferenceCaptureMode.value;
  const diggingId = diggingCardId.value;
  const url = useMediaUrl(card?.image);
  const [previewHeight, setPreviewHeight] = useState(() =>
    resolvePreviewHeight(surface, globalThis.innerHeight),
  );
  const dragRef = useRef<{ startY: number; startH: number } | null>(null);

  function persistHeight(next: number) {
    setPreviewHeight(next);
    writeStoredPreviewHeight(surface, next);
  }

  function heightFromDrag(clientY: number): number | null {
    const drag = dragRef.current;
    if (!drag) return null;
    return clampPreviewHeight(
      drag.startH + (clientY - drag.startY),
      globalThis.innerHeight,
    );
  }

  function onResizePointerDown(event: PointerEvent) {
    if (event.button !== 0) return;
    const handle = event.currentTarget;
    if (!(handle instanceof HTMLElement)) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    dragRef.current = { startY: event.clientY, startH: previewHeight };
  }

  function onResizePointerMove(event: PointerEvent) {
    const next = heightFromDrag(event.clientY);
    if (next != null) setPreviewHeight(next);
  }

  function onResizePointerUp(event: PointerEvent) {
    const next = heightFromDrag(event.clientY);
    dragRef.current = null;
    if (next != null) persistHeight(next);
  }

  function onResizeKeyDown(event: KeyboardEvent) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const delta = event.key === "ArrowDown" ? 16 : -16;
    persistHeight(
      clampPreviewHeight(previewHeight + delta, globalThis.innerHeight),
    );
  }

  if (!card || !isLocalMediaRef(card.image)) return null;

  const digging = diggingId === card.id;

  return (
    <div
      class="capture-compose capture-image-staging capture-image-reference"
      data-testid="capture-compose"
    >
      <div
        class="capture-image-staging__preview capture-image-reference__preview"
        style={{ height: `${previewHeight}px` }}
      >
        {url ? (
          <img
            src={url}
            alt={card.title}
            width={1600}
            height={1000}
            data-testid="capture-compose-preview"
          />
        ) : null}
        <div
          class="capture-image-reference__resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label={t("capture.preview.resize.label")}
          title={t("capture.preview.resize.title")}
          aria-valuenow={previewHeight}
          aria-valuemin={PREVIEW_MIN_PX}
          aria-valuemax={maxPreviewHeight(globalThis.innerHeight)}
          tabIndex={0}
          data-testid="capture-compose-preview-resize"
          onPointerDown={onResizePointerDown}
          onPointerMove={onResizePointerMove}
          onPointerUp={onResizePointerUp}
          onPointerCancel={onResizePointerUp}
          onKeyDown={onResizeKeyDown}
        />
      </div>
      <div
        class="capture-image-reference__bar"
        data-testid="capture-image-reference-bar"
      >
        <span class="capture-image-reference__source">
          {digging ? (
            <span
              class="dig-act is-active capture__digging-badge"
              aria-hidden="true"
            >
              <DigShovelIcon />
            </span>
          ) : null}
          <strong>{card.title}</strong>
          {digging ? (
            <span class="capture-image-reference__digging-label">
              {captureMode === "thought"
                ? t("capture.reference.thought.label")
                : t("capture.reference.dig.label")}
            </span>
          ) : null}
        </span>
        <CaptureIntentToggle
          mode={captureMode}
          disabled={replaying}
          onChange={setImageReferenceCaptureMode}
        />
        {digging && captureMode === "dig" ? (
          <DigStopButton onClick={() => stopDigging()} />
        ) : null}
        <button
          type="button"
          class="capture-compose__cancel"
          data-testid="capture-compose-close"
          disabled={replaying}
          onClick={() => closeExploreCompose()}
        >
          {t("capture.close.label")}
        </button>
      </div>
    </div>
  );
}

export function Capture(props: { wide?: boolean }) {
  const wide = props.wide ?? false;
  const compactHints = useCompactChromeHints();
  const replaying = isReplaying.value;
  const staging = wide && exploreImageDraft.value;
  const composeCard = exploreComposeCard.value;
  const inCompose = composeCard && isLocalMediaRef(composeCard.image);
  const referenceCaptureMode = inCompose
    ? imageReferenceCaptureMode.value
    : null;
  const captureSourceCard =
    inCompose && referenceCaptureMode === "dig"
      ? composeCard
      : diggingCardId.value
        ? project.value?.cards.find((item) => item.id === diggingCardId.value)
        : undefined;
  const digging =
    Boolean(captureSourceCard) &&
    diggingCardId.value === captureSourceCard?.id &&
    !inCompose;
  const input = useRef<HTMLInputElement>(null);
  const storyInput = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const narrow = useNarrowScreen();
  const [history, setHistory] = useState(readHistory);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [storyText, setStoryText] = useState("");
  const [storyOpen, setStoryOpen] = useState(false);
  const draftRef = useRef("");
  const projectId = activeProjectId.value;

  // Do not carry a half-typed story time into another case.
  useEffect(() => {
    setStoryText("");
    setStoryOpen(false);
  }, [projectId]);

  // Pre-fill input with parent title prefix when digging starts or switches card.
  useEffect(() => {
    if (!captureSourceCard || !input.current) return;
    // Only pre-fill when the field is empty or already has a prefix (not mid-typing).
    const current = input.current.value;
    const oldPrefix = buildDigPrefix(captureSourceCard.title);
    if (current === "" || current === oldPrefix) {
      showLine(buildDigPrefix(captureSourceCard.title));
    }
  }, [captureSourceCard?.id]);

  function getDraftLine(): string {
    return input.current?.value ?? "";
  }

  function getStoryWhen(): string {
    return parseStoryWhenInput(storyText).storyWhen;
  }

  function getStoryUntil(): string {
    return parseStoryWhenInput(storyText).storyUntil;
  }

  function showLine(line: string): void {
    if (!input.current) return;
    input.current.value = line;
    const end = line.length;
    input.current.setSelectionRange(end, end);
  }

  function toggleCaptureTag(name: string): void {
    const tag = normalizeTag(name);
    if (!tag) return;
    setSelectedTags((current) =>
      current.some((item) => normalizeTag(item) === tag)
        ? current.filter((item) => normalizeTag(item) !== tag)
        : [...current, tag],
    );
  }

  function clearSelectedTags(): void {
    setSelectedTags([]);
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    const line = input.current?.value ?? "";
    const parsed = parseCaptureLine(line);
    if (!parsed) return;
    const parsedStory = parseStoryWhenInput(storyText);
    const storyWhen = parsedStory.storyWhen;
    const storyUntil = parsedStory.storyUntil;
    const tags = selectedTags;
    setStoryText("");
    setStoryOpen(false);
    draftRef.current = "";
    if (captureSourceCard) {
      showLine(buildDigPrefix(captureSourceCard.title));
    } else if (input.current) {
      input.current.value = "";
    }
    setHistoryIndex(-1);
    clearSelectedTags();
    const next = pushHistory(history, line);
    setHistory(next);
    writeHistory(next);
    await addCard(parsed.title, {
      body: parsed.body,
      url: parsed.url,
      ...(storyWhen ? { storyWhen } : {}),
      ...(storyUntil ? { storyUntil } : {}),
      ...(tags.length ? { tags } : {}),
      ...(inCompose && referenceCaptureMode === "thought"
        ? { role: "thought" as const }
        : {}),
    });
  }

  function onCaptureKeyDown(event: KeyboardEvent): void {
    if (isImeEnter(event, composingRef.current)) {
      event.preventDefault();
    }
  }

  function onHistoryKey(event: KeyboardEvent): void {
    if (isImeEnter(event, composingRef.current)) {
      event.preventDefault();
      return;
    }
    if (event.key === "Backspace" && captureSourceCard) {
      const prefix = buildDigPrefix(captureSourceCard.title);
      const current = (event.currentTarget as HTMLInputElement).value;
      if (current === prefix) {
        event.preventDefault();
        showLine("");
        return;
      }
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    if (history.length === 0) return;

    const value =
      event.currentTarget instanceof HTMLInputElement
        ? event.currentTarget.value
        : "";

    if (event.key === "ArrowUp") {
      if (historyIndex < 0 && value.trim()) return;
      event.preventDefault();
      if (historyIndex < 0) {
        draftRef.current = value;
        const next = history.length - 1;
        setHistoryIndex(next);
        showLine(history[next]!);
        return;
      }
      if (historyIndex <= 0) return;
      const next = historyIndex - 1;
      setHistoryIndex(next);
      showLine(history[next]!);
      return;
    }

    if (historyIndex < 0) return;
    event.preventDefault();
    if (historyIndex >= history.length - 1) {
      setHistoryIndex(-1);
      showLine(draftRef.current);
      return;
    }
    const next = historyIndex + 1;
    setHistoryIndex(next);
    showLine(history[next]!);
  }

  function onImageDragOver(event: DragEvent) {
    if (!wide || replaying) return;
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  async function onImageDrop(event: DragEvent) {
    if (!wide || replaying) return;
    const blob = imageBlobFromDataTransfer(event);
    if (!blob) return;
    event.preventDefault();
    try {
      const line = getDraftLine().trim();
      const draft = withStoryFields(
        line ? parseCaptureLine(line) : readCaptureDraft(),
        getStoryWhen(),
        getStoryUntil(),
      );
      await pasteExploreImage(blob, draft ?? undefined);
    } catch (error) {
      alert(
        error instanceof Error ? error.message : t("cardImage.attach.error"),
      );
    }
  }

  return (
    <div
      class={`capture-block${wide ? " capture-block--wide" : ""}${
        staging ? " capture-block--staging" : ""
      }${inCompose ? " capture-block--compose" : ""}${
        digging ? " capture-block--digging" : ""
      }${searchKeyword.value || keywordEditing.value ? " capture-block--keyword" : ""}`}
      onDragOver={wide ? onImageDragOver : undefined}
      onDrop={wide ? onImageDrop : undefined}
    >
      {inCompose ? <ExploreImageReference wide={wide} /> : null}
      {!staging && digging ? <CaptureDiggingBar /> : null}
      <CaptureKeywordChrome
        editing={keywordEditing.value}
        disabled={replaying}
        showIdleButton={Boolean(staging)}
        onStartEdit={() => {
          keywordEditing.value = true;
        }}
        onCancelEdit={() => {
          keywordEditing.value = false;
          input.current?.focus();
        }}
        onCommit={(query) => {
          if (!query.trim()) return;
          setSearchKeyword(query);
          input.current?.focus();
        }}
      />
      {staging ? (
        <ExploreImageStaging
          selectedTags={selectedTags}
          disabled={replaying}
          onToggleTag={toggleCaptureTag}
          onCommitted={clearSelectedTags}
        />
      ) : null}
      {!staging ? (
        <>
          <form
            class={`capture${narrow && storyOpen ? " is-story-open" : ""}${
              narrow && !storyOpen && storyText.trim() ? " is-story-chip" : ""
            }`}
            onSubmit={submit}
            onKeyDown={onCaptureKeyDown}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = true;
              window.setTimeout(() => {
                composingRef.current = false;
              }, 0);
            }}
          >
            <span class="capture__plus" aria-hidden="true">
              <PlusIcon />
            </span>
            <input
              ref={input}
              data-testid="capture-input"
              aria-label={
                inCompose
                  ? t("capture.input.reference.label")
                  : t("capture.input.label")
              }
              aria-describedby="capture-hint"
              autocomplete="off"
              placeholder={
                inCompose && referenceCaptureMode === "thought"
                  ? t("capture.input.thought.placeholder", {
                      title: composeCard!.title,
                    })
                  : captureSourceCard
                    ? t("capture.input.dig.placeholder", {
                        title: captureSourceCard.title,
                      })
                    : t("capture.input.placeholder")
              }
              onKeyDown={onHistoryKey}
              onInput={() => {
                if (historyIndex >= 0) setHistoryIndex(-1);
              }}
            />
            {narrow ? (
              <button
                type="button"
                class={`capture__story-toggle${storyOpen ? " is-on" : ""}`}
                data-testid="capture-story-toggle"
                aria-expanded={storyOpen}
                aria-controls="capture-story-when"
                aria-label={t("capture.storyTime.label")}
                title={t("capture.storyTime.label")}
                disabled={replaying}
                onClick={() => {
                  setStoryOpen((open) => {
                    const next = !open;
                    if (next) {
                      queueMicrotask(() => storyInput.current?.focus());
                    }
                    return next;
                  });
                }}
              >
                <ClockIcon />
              </button>
            ) : null}
            {wide ? (
              <CaptureImageSlot
                disabled={replaying}
                getDraftLine={getDraftLine}
                getStoryWhen={getStoryWhen}
                getStoryUntil={getStoryUntil}
              />
            ) : null}
            <CaptureKeywordButton
              active={Boolean(searchKeyword.value) || keywordEditing.value}
              disabled={replaying}
              onClick={() => {
                keywordEditing.value = true;
              }}
            />
            <div class="capture__story" hidden={narrow && !storyOpen}>
              <label class="capture__story-field">
                <ClockIcon />
                <input
                  ref={storyInput}
                  id="capture-story-when"
                  type="text"
                  class="capture__story-when"
                  data-testid="capture-story-when"
                  aria-label={t("capture.storyTime.label")}
                  autocomplete="off"
                  placeholder={t("capture.storyTime.placeholder")}
                  disabled={replaying}
                  value={storyText}
                  onInput={(event) => setStoryText(event.currentTarget.value)}
                />
              </label>
            </div>
            {narrow && !storyOpen && storyText.trim() ? (
              <button
                type="button"
                class="capture__story-chip"
                data-testid="capture-story-chip"
                onClick={() => {
                  setStoryOpen(true);
                  queueMicrotask(() => storyInput.current?.focus());
                }}
              >
                {t("capture.storyTime.chip", {
                  label: formatStoryWhenLabel(parseStoryWhenInput(storyText)),
                })}
              </button>
            ) : null}
            {/*
                Multiple text fields disable implicit Enter-submit unless a
                default submit button exists. Keep the 1-line Enter path.
              */}
            <button type="submit" class="capture__submit-sr">
              {t("capture.add.label")}
            </button>
          </form>
          <CaptureTagChips
            selected={selectedTags}
            disabled={replaying}
            onToggle={toggleCaptureTag}
          />
        </>
      ) : null}
      <p class="capture-hint" id="capture-hint">
        {staging ? (
          compactHints ? (
            // biome-ignore lint/complexity/noUselessFragments: Preserve the original capture hint tree.
            <>{t("capture.hint.staging.compact")}</>
          ) : (
            <>
              {t("capture.hint.staging.start")}
              <kbd>
                ⌘/Ctrl+
                <CornerDownLeftIcon />
              </kbd>
              {t("capture.hint.staging.title")}
              <kbd>
                <CornerDownLeftIcon />
              </kbd>
              {t("capture.hint.staging.submit")}
              <kbd>
                Shift+
                <CornerDownLeftIcon />
              </kbd>
              {t("capture.hint.staging.newline")}
              <kbd>Esc</kbd>
              {t("capture.hint.staging.cancel")}
            </>
          )
        ) : inCompose ? (
          compactHints ? (
            <>
              {t("capture.hint.reference.start")}
              <strong>{t("capture.intent.dig.label")}</strong>／
              <strong>{t("capture.intent.thought.label")}</strong>
              {t("capture.hint.reference.compactSwitch")}
              <CornerDownLeftIcon />
              {t("capture.hint.reference.compactCard")}
            </>
          ) : (
            <>
              {t("capture.hint.reference.start")}
              <strong>{t("capture.intent.dig.label")}</strong>／
              <strong>{t("capture.intent.thought.label")}</strong>
              {t("capture.hint.reference.switch")}
              <kbd>
                <CornerDownLeftIcon />
              </kbd>
              {t("capture.hint.reference.submit")}
              <kbd>Esc</kbd>
              {t("capture.hint.reference.close")}
            </>
          )
        ) : (
          <>
            <CornerDownLeftIcon />
            {t("capture.hint.default")}
          </>
        )}
      </p>
    </div>
  );
}
