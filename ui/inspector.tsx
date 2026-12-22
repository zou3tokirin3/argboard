import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "preact/hooks";
import { t } from "../src/i18n/index.ts";
import { CardImageField } from "./card-image-field.tsx";
import { CardRoleToggle } from "./card-role-toggle.tsx";
import { IconTip } from "./icon-tip.tsx";
import { ImageOverlay } from "./image-overlay.tsx";
import { isCommitEnter, useLinkLabelDraft } from "./link-label-draft.ts";
import { isLocalMediaRef } from "./media.ts";
import {
  attachTagToCards,
  clearCardSelection,
  clearReplay,
  closeImageOverlay,
  consumeInspectorTitleFocus,
  detachTagFromCards,
  diggingCardId,
  enterReplay,
  imageOverlayCardId,
  isReplaying,
  mergeProjectTags,
  openExploreCompose,
  openImageOverlay,
  pendingCardDeleteIds,
  registerPendingEditFlusher,
  removeCard,
  removeLink,
  renameProjectTag,
  replayStepList,
  selectedCard,
  selectedCardIds,
  selectedLink,
  selectedLinkId,
  startDigging,
  updateCard,
  updateCardSize,
  updateCardTags,
  updateLink,
  viewProject,
} from "./state.ts";
import {
  attachTag,
  buildTagSuggestions,
  collectTagUsage,
  commonTagsAmong,
  detachTag,
  normalizeTag,
  type TagSuggestItem,
  type TagUsage,
} from "./tags.ts";
import { ThoughtOutcomeField } from "./thought-outcome-field.tsx";

async function organizeTag(tag: string, usage: TagUsage[]): Promise<void> {
  const others = usage.filter((e) => e.name !== tag).map((e) => e.name);
  const next = globalThis.prompt(
    others.length
      ? t("inspector.tag.merge.prompt", { tag, others: others.join(" / ") })
      : t("inspector.tag.rename.prompt", { tag }),
    tag,
  );
  if (next == null) return;
  const name = normalizeTag(next);
  if (!name || name === tag) return;
  if (others.includes(name)) await mergeProjectTags(tag, name);
  else await renameProjectTag(tag, name);
}

function cardDeleteTitle(cardId: string): string {
  const title = viewProject.value?.cards
    .find((card) => card.id === cardId)
    ?.title?.trim();
  return title || t("inspector.card.untitled");
}

function sameCardIds(left: readonly string[], right: readonly string[]) {
  return (
    left.length === right.length &&
    left.every((id, index) => id === right[index])
  );
}

function CardDeleteControl({ cardIds }: { cardIds: string[] }) {
  const pending = pendingCardDeleteIds.value;
  const asking = pending.length > 0 && sameCardIds(pending, cardIds);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const titles = cardIds.map((id) => cardDeleteTitle(id));
  const many = cardIds.length > 1;
  const confirmText = many
    ? t("inspector.card.delete.many.confirm", { count: cardIds.length })
    : t("inspector.card.delete.confirm", { title: titles[0] ?? "" });
  useLayoutEffect(() => {
    if (!asking) return;
    cancelRef.current?.focus({ preventScroll: true });
    confirmRef.current?.scrollIntoView({ block: "nearest" });
  }, [asking]);
  useEffect(() => {
    if (!asking) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      pendingCardDeleteIds.value = [];
    };
    globalThis.addEventListener("keydown", onKeyDown, true);
    return () => globalThis.removeEventListener("keydown", onKeyDown, true);
  }, [asking]);
  if (asking) {
    return (
      <div
        ref={confirmRef}
        class="inspector__delete-confirm"
        data-testid="card-delete-confirm"
        role="group"
        aria-label={confirmText}
      >
        <span>{confirmText}</span>
        {many ? (
          <ul
            class="inspector__delete-targets"
            data-testid="card-delete-targets"
          >
            {titles.map((title, index) => (
              <li key={cardIds[index]}>{title}</li>
            ))}
          </ul>
        ) : null}
        <div class="inspector__delete-actions">
          <button
            ref={cancelRef}
            type="button"
            class="inspector__delete-cancel"
            data-testid="card-delete-no"
            onClick={() => {
              pendingCardDeleteIds.value = [];
            }}
          >
            {t("board.frame.delete.no")}
          </button>
          <button
            type="button"
            class="inspector__delete-yes"
            data-testid="card-delete-yes"
            onClick={() => {
              const ids = [...cardIds];
              pendingCardDeleteIds.value = [];
              void (async () => {
                for (const id of ids) await removeCard(id);
              })();
            }}
          >
            {t("board.frame.delete.yes")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <button
      type="button"
      class="inspector__delete"
      data-testid="card-delete"
      onClick={() => {
        pendingCardDeleteIds.value = [...cardIds];
      }}
    >
      {many
        ? t("inspector.card.delete.many", { count: cardIds.length })
        : t("inspector.card.delete")}
    </button>
  );
}

function HistoryEntry() {
  const replaying = isReplaying.value;
  const steps = replayStepList.value;
  if (replaying) {
    return (
      <div class="inspector__history">
        <button
          type="button"
          data-testid="replay-exit"
          class="inspector__history-btn"
          title={t("inspector.history.exit")}
          onClick={() => clearReplay()}
        >
          {t("inspector.history.exit")}
        </button>
      </div>
    );
  }
  return (
    <div class="inspector__history">
      <button
        type="button"
        data-testid="replay-enter"
        class="inspector__history-btn"
        disabled={steps.length === 0}
        title={t("inspector.history.title")}
        onClick={() => enterReplay()}
      >
        {t("stream.eyebrow")}
      </button>
    </div>
  );
}

function TagField(props: {
  cardId: string;
  /** When longer than 1, attach to all and hide per-card chips. */
  cardIds?: string[];
  tags: string[] | undefined;
  disabled: boolean;
}) {
  const ids = props.cardIds ?? [props.cardId];
  const bulk = ids.length > 1;
  const usage = collectTagUsage(viewProject.value?.cards ?? []);
  const attached = props.tags ?? [];
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [organizeOpen, setOrganizeOpen] = useState(false);
  const { items, atLimit } = buildTagSuggestions(draft, usage, attached);
  const q = normalizeTag(draft);
  const blocked =
    atLimit &&
    !!q &&
    !usage.some((e) => e.name === q) &&
    !attached.some((t) => normalizeTag(t) === q);
  const counts = new Map(usage.map((e) => [e.name, e.count]));
  const resetKey = bulk ? ids.join(",") : props.cardId;

  useEffect(() => {
    setDraft("");
    setOpen(false);
    setActive(0);
    setOrganizeOpen(false);
  }, [resetKey]);
  useEffect(() => setActive(0), [draft]);

  async function apply(item: TagSuggestItem) {
    if (props.disabled) return;
    if (bulk) await attachTagToCards(ids, item.name);
    else await updateCardTags(props.cardId, attachTag(attached, item.name));
    setDraft("");
    setOpen(false);
    setActive(0);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      setOpen(true);
      return;
    }
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }
    if (!open || !items.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => (i + 1) % items.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => (i - 1 + items.length) % items.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const item = items[active];
      if (item) void apply(item);
    }
  }

  return (
    <div class="inspector__field inspector__tags">
      <div class="inspector__tag-head">
        <span>
          {bulk
            ? t("inspector.tag.bulk.label", { count: ids.length })
            : t("inspector.tag.label")}
        </span>
        {attached.length > 0 ? (
          <button
            type="button"
            class="inspector__tag-organize"
            data-testid="inspector-tag-organize"
            disabled={props.disabled}
            title={t("inspector.tag.organize.title")}
            onClick={() => {
              if (props.disabled) return;
              if (attached.length === 1) {
                void organizeTag(attached[0]!, usage);
                return;
              }
              setOrganizeOpen((value) => !value);
            }}
          >
            {t("inspector.tag.organize.label")}
          </button>
        ) : null}
      </div>
      {organizeOpen && attached.length > 1 ? (
        <div
          class="inspector__tag-organize-pick"
          role="group"
          aria-label={t("inspector.tag.organize.pick")}
        >
          {attached.map((tag) => (
            <button
              key={tag}
              type="button"
              class="inspector__tag-organize-choice"
              disabled={props.disabled}
              onClick={() => {
                setOrganizeOpen(false);
                if (!props.disabled) void organizeTag(tag, usage);
              }}
            >
              #{tag}
            </button>
          ))}
        </div>
      ) : null}
      {attached.length > 0 ? (
        <div class="inspector__tag-chips">
          {attached.map((tag) => {
            const unsettled = !bulk && (counts.get(tag) ?? 1) === 1;
            return (
              <span
                key={tag}
                class={`inspector__tag-chip${unsettled ? " is-unsettled" : ""}`}
                title={unsettled ? t("inspector.tag.unsettled.title") : tag}
              >
                <span class="inspector__tag-chip-label">#{tag}</span>
                <button
                  type="button"
                  class="inspector__tag-chip-remove"
                  disabled={props.disabled}
                  aria-label={
                    bulk
                      ? t("inspector.tag.bulk.remove", { tag })
                      : t("inspector.tag.remove", { tag })
                  }
                  title={
                    bulk
                      ? t("inspector.tag.bulk.remove", { tag })
                      : t("inspector.tag.remove", { tag })
                  }
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (props.disabled) return;
                    if (bulk) void detachTagFromCards(ids, tag);
                    else {
                      void updateCardTags(
                        props.cardId,
                        detachTag(attached, tag) ?? [],
                      );
                    }
                  }}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      ) : null}
      <div class="inspector__tag-input-wrap">
        <input
          type="text"
          data-testid="inspector-tag-input"
          value={draft}
          disabled={props.disabled}
          placeholder={
            bulk
              ? t("inspector.tag.bulk.placeholder")
              : t("inspector.tag.placeholder")
          }
          autocomplete="off"
          onInput={(event) => {
            setDraft(event.currentTarget.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={onKeyDown}
        />
        {open && (items.length || blocked) ? (
          <ul
            class="inspector__tag-suggest"
            data-testid="inspector-tag-suggest"
          >
            {items.map((item, index) => (
              <li key={`${item.kind}:${item.name}`}>
                <button
                  type="button"
                  role="option"
                  aria-selected={index === active}
                  class={`inspector__tag-suggest-item${
                    index === active ? " is-active" : ""
                  }`}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    void apply(item);
                  }}
                >
                  {item.kind === "create" ? (
                    t("inspector.tag.create", { name: item.name })
                  ) : (
                    <>
                      #{item.name}
                      {item.unsettled ? (
                        <small>{t("inspector.tag.unsettled")}</small>
                      ) : null}
                    </>
                  )}
                </button>
              </li>
            ))}
            {blocked ? (
              <li class="inspector__tag-suggest-hint">
                {t("inspector.tag.limit.hint")}
              </li>
            ) : null}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

export function Inspector() {
  // A separate editor owns each selection's refs, including its unmount flush.
  const key = `${selectedCardIds.value.join(",")}:${selectedLink.value?.id ?? ""}`;
  return <InspectorEditor key={key} />;
}

function InspectorEditor() {
  const multiIds = selectedCardIds.value;
  const card = selectedCard.value;
  const link = selectedLink.value;
  const replaying = isReplaying.value;
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [ogpFetching, setOgpFetching] = useState(false);
  const [ogpImage, setOgpImage] = useState<string | null>(null);
  const pendingOgpImageRef = useRef<string | null | undefined>(undefined);
  const [storyWhen, setStoryWhen] = useState("");
  const [storyUntil, setStoryUntil] = useState("");
  const [storyOpen, setStoryOpen] = useState(false);
  const [imageOpen, setImageOpen] = useState(false);
  const labelProps = useLinkLabelDraft(link, replaying);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const prevCardIdRef = useRef<string | undefined>();
  const fieldsRef = useRef({
    title: "",
    body: "",
    url: "",
    storyWhen: "",
    storyUntil: "",
  });
  const composingRef = useRef(false);
  type Field = keyof typeof fieldsRef.current;
  const startsRef = useRef<Partial<Record<Field, string>>>({});
  const setters = {
    title: setTitle,
    body: setBody,
    url: setUrl,
    storyWhen: setStoryWhen,
    storyUntil: setStoryUntil,
  };

  const singleCardEditId = !link && multiIds.length <= 1 ? card?.id : undefined;

  // Tracks which fields the inspector itself has modified since the last card load.
  // Only dirty fields are written back, so external edits (e.g. from the log) are never overwritten.
  const dirtyFieldsRef = useRef(
    new Set<"title" | "body" | "url" | "storyWhen" | "storyUntil">(),
  );

  const saveCardFields = useCallback(async (id: string, field?: Field) => {
    if (isReplaying.value) return;
    const patch: Parameters<typeof updateCard>[1] = {};
    const current = viewProject.value?.cards.find((item) => item.id === id);
    if (!current) return;
    for (const key of [...dirtyFieldsRef.current]) {
      if (field && key !== field) continue;
      dirtyFieldsRef.current.delete(key);
      const value = fieldsRef.current[key];
      const changed = value !== startsRef.current[key];
      delete startsRef.current[key];
      if (changed && value !== (current[key] ?? "")) patch[key] = value;
      const next = changed ? value : (current[key] ?? "");
      fieldsRef.current[key] = next;
      setters[key](next);
    }
    if (!field && pendingOgpImageRef.current !== undefined) {
      patch.ogpImage = pendingOgpImageRef.current;
      pendingOgpImageRef.current = undefined;
    }
    if (Object.keys(patch).length) await updateCard(id, patch);
  }, []);

  useEffect(
    () =>
      registerPendingEditFlusher(async () => {
        if (singleCardEditId) await saveCardFields(singleCardEditId);
      }),
    [singleCardEditId, saveCardFields],
  );

  function confirmEnter(event: KeyboardEvent & { currentTarget: HTMLElement }) {
    if (isCommitEnter(event, composingRef.current)) {
      event.preventDefault();
      event.currentTarget.blur();
    }
  }

  const compositionHandlers = {
    onCompositionStart: () => {
      composingRef.current = true;
    },
    onCompositionEnd: () => {
      composingRef.current = false;
    },
    onKeyDown: confirmEnter,
  };

  function fieldHandlers(field: Field) {
    return {
      ...compositionHandlers,
      onCompositionEnd: (event: Event & { currentTarget: HTMLElement }) => {
        composingRef.current = false;
        if (
          document.activeElement !== event.currentTarget &&
          singleCardEditId
        ) {
          void saveCardFields(singleCardEditId, field);
        }
      },
      onInput: (
        event: Event & {
          currentTarget: HTMLInputElement | HTMLTextAreaElement;
        },
      ) => {
        const value = event.currentTarget.value;
        if (!dirtyFieldsRef.current.has(field))
          startsRef.current[field] = fieldsRef.current[field];
        fieldsRef.current[field] = value;
        dirtyFieldsRef.current.add(field);
        setters[field](value);
      },
      onBlur: () => {
        if (!composingRef.current && singleCardEditId) {
          void saveCardFields(singleCardEditId, field);
        }
      },
    };
  }

  useEffect(() => {
    const id = card?.id;
    const idChanged = id !== prevCardIdRef.current;
    prevCardIdRef.current = id;
    if (replaying || idChanged) {
      dirtyFieldsRef.current.clear();
      pendingOgpImageRef.current = undefined;
      fieldsRef.current = {
        title: card?.title ?? "",
        body: card?.body ?? "",
        url: card?.url ?? "",
        storyWhen: card?.storyWhen ?? "",
        storyUntil: card?.storyUntil ?? "",
      };
      setTitle(card?.title ?? "");
      setBody(card?.body ?? "");
      setUrl(card?.url ?? "");
      setOgpImage(card?.ogpImage ?? null);
      setStoryWhen(card?.storyWhen ?? "");
      setStoryUntil(card?.storyUntil ?? "");
    } else {
      // Card data changed externally (e.g. from the log) — sync only non-dirty fields.
      for (const key of Object.keys(setters) as Field[]) {
        if (dirtyFieldsRef.current.has(key)) continue;
        fieldsRef.current[key] = card?.[key] ?? "";
        setters[key](fieldsRef.current[key]);
      }
    }
  }, [
    card?.id,
    card?.title,
    card?.body,
    card?.url,
    card?.storyWhen,
    card?.storyUntil,
    replaying,
  ]);

  useEffect(() => {
    if (!singleCardEditId) return;
    const id = singleCardEditId;
    return () => {
      void saveCardFields(id);
    };
  }, [singleCardEditId, saveCardFields]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const target = el.closest(".inspector") ?? el.parentElement;
    let lastWidth = target instanceof HTMLElement ? target.clientWidth : 0;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width === lastWidth) return;
      lastWidth = width;
      fit();
    });
    if (target) observer.observe(target);
    return () => observer.disconnect();
  }, [body, card?.id]);

  useEffect(() => {
    if (!card?.id) return;
    const inspector = titleRef.current?.closest(".inspector");
    const panel = inspector?.closest(
      ".right-panel-b__content, .phone-inspector",
    );
    if (panel instanceof HTMLElement) panel.scrollTop = 0;
    if (inspector instanceof HTMLElement) inspector.scrollTop = 0;
  }, [card?.id]);

  useEffect(() => {
    if (!card?.id) return;
    if (!consumeInspectorTitleFocus()) return;
    const focusTitle = () => {
      const input = titleRef.current;
      if (!input || isReplaying.value) return;
      input.focus();
      input.select();
    };
    focusTitle();
    const frame = requestAnimationFrame(focusTitle);
    return () => cancelAnimationFrame(frame);
  }, [card?.id]);

  if (link) {
    return (
      <aside class="inspector" aria-label={t("inspector.link.label")}>
        <div class="section-heading">
          <div>
            <span class="eyebrow">{t("inspector.link.eyebrow")}</span>
            <h2>
              {replaying
                ? t("inspector.link.view")
                : t("inspector.link.heading")}
            </h2>
          </div>
        </div>
        <label class="inspector__field">
          <span>{t("inspector.link.text.label")}</span>
          <input
            type="text"
            data-testid="link-label-input"
            placeholder={t("inspector.link.placeholder")}
            {...labelProps}
          />
        </label>
        <label class="inspector__field">
          <span>{t("inspector.link.kind.label")}</span>
          <select
            data-testid="link-kind-toggle"
            value={link.kind}
            disabled={replaying}
            onChange={(event) =>
              updateLink(link.id, {
                kind: event.currentTarget.value as "connects" | "contradicts",
              })
            }
          >
            <option value="connects">
              {t("inspector.link.kind.connects")}
            </option>
            <option value="contradicts">
              {t("inspector.link.kind.contradicts")}
            </option>
          </select>
        </label>
        {replaying ? (
          <p class="inspector__hint">{t("inspector.replay.hint")}</p>
        ) : (
          <>
            <button
              type="button"
              class="inspector__danger"
              data-testid="link-delete"
              onClick={() => removeLink(link.id)}
            >
              {t("inspector.link.delete")}
            </button>
            <p class="inspector__hint">{t("inspector.delete.hint")}</p>
          </>
        )}
        <HistoryEntry />
      </aside>
    );
  }

  if (multiIds.length > 1) {
    const commonTags = commonTagsAmong(
      viewProject.value?.cards ?? [],
      multiIds,
    );
    return (
      <aside class="inspector" aria-label={t("inspector.multi.label")}>
        <div class="section-heading">
          <div>
            <span class="eyebrow">{t("inspector.multi.eyebrow")}</span>
            <h2>{t("inspector.multi.heading", { count: multiIds.length })}</h2>
          </div>
        </div>
        <p class="inspector__hint">{t("inspector.multi.hint")}</p>
        <TagField
          cardId={multiIds[0]!}
          cardIds={multiIds}
          tags={commonTags}
          disabled={replaying}
        />
        <HistoryEntry />
        {replaying ? null : <CardDeleteControl cardIds={[...multiIds]} />}
      </aside>
    );
  }

  if (!card) {
    return (
      <aside class="inspector" aria-label={t("inspector.label")}>
        <p class="inspector__empty">{t("inspector.empty")}</p>
        <HistoryEntry />
      </aside>
    );
  }

  function flushCardFields() {
    if (singleCardEditId) void saveCardFields(singleCardEditId);
  }

  const cards = viewProject.value?.cards ?? [];
  const cardLinks =
    viewProject.value?.links.filter(
      (item) => item.from === card.id || item.to === card.id,
    ) ?? [];

  return (
    <aside class="inspector" aria-label={t("inspector.label")}>
      <div class="section-heading inspector__heading">
        <h2 class="inspector__sr-only">
          {card.role === "thought"
            ? t("inspector.card.thought")
            : t("inspector.card.finding")}
        </h2>
        <div class="inspector__heading-tools">
          <CardRoleToggle
            cardId={card.id}
            role={card.role}
            disabled={replaying}
            testIdPrefix="inspector"
          />
          <div
            class="inspector__size-toggle"
            role="group"
            aria-label={t("inspector.size.label")}
          >
            <IconTip label={t("inspector.size.medium.tip")}>
              <button
                type="button"
                class={card.size === "l" ? undefined : "is-active"}
                data-testid="inspector-card-size-m"
                aria-pressed={card.size !== "l"}
                aria-label={t("inspector.size.medium")}
                title={t("inspector.size.medium.tip")}
                disabled={replaying}
                onClick={() => void updateCardSize(card.id, "m")}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <rect
                    x="4"
                    y="5"
                    width="8"
                    height="6"
                    rx="1"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                  />
                </svg>
              </button>
            </IconTip>
            <IconTip label={t("inspector.size.large.tip")}>
              <button
                type="button"
                class={card.size === "l" ? "is-active" : undefined}
                data-testid="inspector-card-size-l"
                aria-pressed={card.size === "l"}
                aria-label={t("inspector.size.large")}
                title={t("inspector.size.large.tip")}
                disabled={replaying}
                onClick={() => void updateCardSize(card.id, "l")}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <rect
                    x="2"
                    y="3"
                    width="12"
                    height="10"
                    rx="1.5"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                  />
                </svg>
              </button>
            </IconTip>
          </div>
        </div>
      </div>
      <label class="inspector__field inspector__field--title">
        <span class="inspector__sr-only">{t("capture.title.label")}</span>
        <input
          ref={titleRef}
          type="text"
          data-testid="inspector-title"
          value={title}
          placeholder={t("inspector.title.placeholder")}
          disabled={replaying}
          {...fieldHandlers("title")}
        />
      </label>
      <label
        class={`inspector__field inspector__field--body${
          body.trim() ? "" : " is-empty"
        }`}
      >
        <span class="inspector__sr-only">{t("capture.body.label")}</span>
        <textarea
          ref={bodyRef}
          data-testid="inspector-body"
          rows={1}
          value={body}
          placeholder={t("inspector.body.placeholder")}
          disabled={replaying}
          {...fieldHandlers("body")}
        />
      </label>
      {card.role === "thought" ? (
        <ThoughtOutcomeField
          cardId={card.id}
          outcome={card.outcome}
          disabled={replaying}
        />
      ) : null}
      <TagField cardId={card.id} tags={card.tags} disabled={replaying} />
      <div
        class={`inspector__field${
          storyWhen.trim() || storyUntil.trim() || storyOpen ? "" : " is-empty"
        }`}
      >
        <span
          class={
            storyWhen.trim() || storyUntil.trim() || storyOpen
              ? undefined
              : "inspector__sr-only"
          }
        >
          {t("stream.storyWhen.label")}
        </span>
        <div class="inspector__story-when-row">
          <input
            type="text"
            data-testid="inspector-story-when"
            value={storyWhen}
            placeholder={
              storyWhen.trim() || storyUntil.trim() || storyOpen
                ? t("inspector.storyWhen.placeholder")
                : t("inspector.storyWhen.empty")
            }
            disabled={replaying}
            aria-label={t("capture.storyWhen.label")}
            {...fieldHandlers("storyWhen")}
            onFocus={() => setStoryOpen(true)}
          />
          {storyWhen.trim() || storyUntil.trim() || storyOpen ? (
            <>
              <span class="inspector__story-when-sep" aria-hidden="true">
                〜
              </span>
              <input
                type="text"
                data-testid="inspector-story-until"
                value={storyUntil}
                placeholder={t("inspector.storyUntil.placeholder")}
                disabled={replaying}
                aria-label={t("capture.storyUntil.label")}
                {...fieldHandlers("storyUntil")}
              />
            </>
          ) : null}
        </div>
      </div>
      <label class={`inspector__field${url.trim() ? "" : " is-empty"}`}>
        <span class={url.trim() ? undefined : "inspector__sr-only"}>
          {t("capture.source.label")}
        </span>
        <div class="inspector__url-row">
          <input
            type="url"
            data-testid="inspector-url"
            value={url}
            placeholder={t("inspector.url.placeholder")}
            disabled={replaying}
            {...fieldHandlers("url")}
          />
          {url?.startsWith("http") ? (
            <button
              type="button"
              class="inspector__ogp-btn"
              data-testid="inspector-ogp-fetch"
              disabled={ogpFetching || replaying}
              title={t("inspector.ogp.title")}
              onClick={async () => {
                setOgpFetching(true);
                try {
                  const res = await fetch(
                    `/api/ogp?url=${encodeURIComponent(url)}`,
                  );
                  const json = (await res.json()) as {
                    title: string | null;
                    image: string | null;
                  };
                  if (singleCardEditId) {
                    if (json.title) {
                      dirtyFieldsRef.current.add("title");
                      fieldsRef.current.title = json.title;
                      setTitle(json.title);
                    }
                    pendingOgpImageRef.current = json.image ?? null;
                    void saveCardFields(singleCardEditId);
                  }
                  setOgpImage(json.image ?? null);
                } catch {
                  // 失敗時は何もしない
                } finally {
                  setOgpFetching(false);
                }
              }}
            >
              {ogpFetching ? "…" : t("inspector.ogp.label")}
            </button>
          ) : null}
        </div>
      </label>
      {ogpImage ? (
        <div class="inspector__ogp-preview">
          <img src={ogpImage} alt="OGP preview" loading="lazy" />
        </div>
      ) : null}
      {isLocalMediaRef(card.image) || imageOpen ? (
        <div class="inspector__field">
          <CardImageField
            cardId={card.id}
            image={card.image}
            disabled={replaying}
            variant="compact"
            testId="inspector-image"
            onEnlarge={() => openImageOverlay(card.id)}
          />
          {isLocalMediaRef(card.image) ? (
            <button
              type="button"
              class="inspector__image-reference"
              data-testid="inspector-image-reference"
              disabled={replaying}
              onClick={() => openExploreCompose(card.id)}
            >
              {t("stream.image.edit.label")}
            </button>
          ) : null}
        </div>
      ) : (
        <div class="inspector__field is-empty">
          <button
            type="button"
            class="inspector__empty-add"
            data-testid="inspector-image"
            disabled={replaying}
            onClick={() => setImageOpen(true)}
          >
            {t("inspector.image.empty")}
          </button>
        </div>
      )}
      {imageOverlayCardId.value === card.id && isLocalMediaRef(card.image) ? (
        <ImageOverlay
          title={card.title}
          image={card.image}
          onClose={() => {
            flushCardFields();
            closeImageOverlay();
          }}
        />
      ) : null}
      {cardLinks.length ? (
        <label class="inspector__field">
          <span>{t("inspector.links.label")}</span>
          <select
            data-testid="card-links"
            value=""
            onChange={(event) => {
              const id = event.currentTarget.value;
              if (!id) return;
              selectedLinkId.value = id;
              clearCardSelection();
            }}
          >
            <option value="">{t("inspector.links.placeholder")}</option>
            {cardLinks.map((item) => {
              const other = cards.find(
                (c) => c.id === (item.from === card.id ? item.to : item.from),
              );
              return (
                <option key={item.id} value={item.id}>
                  {other?.title ?? "？"} ·{" "}
                  {item.label || t("inspector.link.unlabeled")} ·{" "}
                  {item.kind === "contradicts"
                    ? t("inspector.link.kind.contradicts")
                    : t("inspector.link.kind.connects")}
                </option>
              );
            })}
          </select>
        </label>
      ) : null}
      {replaying ? (
        <p class="inspector__hint">{t("inspector.replay.hint")}</p>
      ) : (
        <>
          <HistoryEntry />
          {diggingCardId.value === card.id ? (
            <span
              class="inspector__dig is-active"
              data-testid="inspector-dig-active"
            >
              {t("inspector.dig.active")}
            </span>
          ) : (
            <button
              type="button"
              class="inspector__dig"
              data-testid="inspector-dig-start"
              onClick={() => startDigging(card.id)}
            >
              {t("inspector.dig.start")}
            </button>
          )}
          <CardDeleteControl cardIds={[card.id]} />
        </>
      )}
      {replaying ? <HistoryEntry /> : null}
    </aside>
  );
}
