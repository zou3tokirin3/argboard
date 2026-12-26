import { computed, signal } from "@preact/signals";
import { t } from "../src/i18n/index.ts";
import type { ParsedCapture } from "./capture-notation.ts";
import { store as defaultStore, onSavedInOtherTab, type Store } from "./db.ts";
import { projectToMarkdown } from "./export-markdown.ts";
import { compressImage } from "./image-compress.ts";
import {
  buildZip,
  clearAllMediaObjectUrls,
  collectMediaIds,
  forgetMediaObjectUrl,
  isLocalMediaRef,
  mediaExtFromType,
  mediaFromZip,
  parseZip,
  peekMediaObjectUrl,
  projectJsonFromZip,
  rememberMediaObjectUrl,
} from "./media.ts";
import { isNarrowScreen } from "./narrow-screen.ts";
import type { CardSize } from "./node-size.ts";
import { normalizeCardSize } from "./node-size.ts";
import {
  normalizePanelPhase,
  type PanelPhase,
  withPanelPhase,
} from "./panel-phase.ts";
import { createPersistQueue } from "./persist-queue.ts";
import {
  appendEvent,
  applyAddFrame,
  applyConnectCards,
  applyDeleteFrame,
  applyFrameMove,
  applyMoveCardsOnBoard,
  applyPlaceCardOnBoard,
  applyRemoveCard,
  applyRemoveLink,
  applySetBoardViewport,
  applySpawnThoughtFromLink,
  applyUpdateFrame,
  applyUpdateLink,
  createFrame as buildFrame,
  captureFrameMove,
  createDemoProject,
  createEmptyProject,
  type FocusOrigin,
  type FrameMove,
  focusReachableIds,
  hasUserRecords,
  parseProjectJson,
  replaySteps,
  viewThrough,
  withBirthEvents,
} from "./project.ts";
import { repairProject } from "./project-repair.ts";
import { heldItems } from "./share-hold.ts";
import { hasStoryWhen } from "./story-when.ts";
import {
  diffOps,
  type Op,
  parseJoinHash,
  queueOps,
  randomRoom,
  SHARE_TEXT_MAX,
} from "./sync.ts";
import { connectRoom } from "./sync-client.ts";
import { rebaseProject } from "./tab-merge.ts";
import { attachTag, detachTag, normalizeTag, replaceTag } from "./tags.ts";
import type { ThoughtOutcome } from "./thought-outcome.ts";
import type {
  AppMode,
  Board,
  Card,
  Frame,
  Link,
  Project,
  ProjectEvent,
} from "./types.ts";

export type { PanelPhase } from "./panel-phase.ts";
export { normalizePanelPhase } from "./panel-phase.ts";
export {
  createDemoProject,
  createEmptyProject,
  replaySteps,
} from "./project.ts";

const ACTIVE_PROJECT_KEY = "argboard.activeProjectId";
let persistenceRequested = false;
let store: Store = defaultStore;

export function installStoreForTests(next: Store): void {
  store = next;
}

export type ProjectSummary = {
  id: string;
  name: string;
  cardCount: number;
  updatedAt: number;
};

function readActiveProjectId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

function writeActiveProjectId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_PROJECT_KEY, id);
  } catch {
    // Quota or privacy mode: active id is best-effort only.
  }
}

function pickProjectId(summaries: ProjectSummary[]): string {
  const preferred = readActiveProjectId();
  if (preferred && summaries.some((item) => item.id === preferred)) {
    return preferred;
  }
  return summaries.toSorted(
    (left, right) => right.updatedAt - left.updatedAt,
  )[0].id;
}

export const project = signal<Project | null>(null);
export const projectSummaries = signal<ProjectSummary[]>([]);
export const hasProject = computed(() => project.value != null);
export const projectName = computed(() => project.value?.name ?? "");
export const activeProjectId = computed(() => project.value?.id ?? "");
export const search = signal("");
/** Session-only: show unplaced stream cards only (T040). Not persisted. */
export const unplacedOnly = signal(false);
/** Session-only: show placed stream cards only (T047). Not persisted. */
export const placedOnly = signal(false);
/** Session-only: show finding stream cards only (T055). Not persisted. */
export const findingOnly = signal(false);
/** Session-only: show thought stream cards only (T055). Not persisted. */
export const thoughtOnly = signal(false);
/** Session-only: show thought cards marked outcome open (unverified hypothesis). */
export const openOutcomeOnly = signal(false);
/** Session-only: filter stream by in-story time presence (T069). Not persisted. */
export type StoryWhenFilter = "off" | "with" | "without";
export const storyWhenFilter = signal<StoryWhenFilter>("off");
/** Session-only: also dim board cards that miss the log filters. Not persisted. */
export const boardFilterSync = signal(false);
/** Session-only: collapsed parent card ids in tree view (T051). Not persisted. */
export const collapsedStreamBranches = signal<ReadonlySet<string>>(new Set());
/** Session-only: card id whose captures get foundVia (T050). Not persisted. */
export const diggingCardId = signal<string | null>(null);
/** Session-only search term written into new card bodies. Not persisted. */
export const searchKeyword = signal<string | null>(null);
/** Session-only: the keyword input is open. Not persisted. */
export const keywordEditing = signal(false);
const SEARCH_KEYWORD_MAX = 200;
/** The room server takes up to this many characters per field. */
const CARD_BODY_MAX = SHARE_TEXT_MAX;

/** While viewing a reference image: dig = finding, thought = 考察. Both keep foundVia. */
export type ImageReferenceCaptureMode = "dig" | "thought";
export const imageReferenceCaptureMode =
  signal<ImageReferenceCaptureMode>("dig");
export const selectedCardId = signal<string | null>(null);
/** Session-only multi-select (T032). Primary is selectedCardId (last id). */
export const selectedCardIds = signal<string[]>([]);
/** Card ids waiting for delete confirm. Session-only. */
export const pendingCardDeleteIds = signal<string[]>([]);
export const selectedLinkId = signal<string | null>(null);
/** Session-only. Exclusive with card and link selection. */
export const selectedFrameId = signal<string | null>(null);
/** 狭い画面でカード編集欄が出ている。選択カードが欄に隠れないよう盤面をずらす。 */
export const phoneInspectorVisible = signal(false);
/** プロジェクトメニューが開いている。狭い画面では他の操作を隠す。 */
export const projectMenuVisible = signal(false);

/** Replace card selection; primary = last id. Clears link selection. */
export function setSelectedCards(ids: readonly string[]): void {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  selectedCardIds.value = unique;
  selectedCardId.value = unique[unique.length - 1] ?? null;
  selectedLinkId.value = null;
  selectedFrameId.value = null;
  if (pendingCardDeleteIds.value.length) {
    pendingCardDeleteIds.value = [];
  }
}

export function clearCardSelection(): void {
  selectedCardIds.value = [];
  selectedCardId.value = null;
  selectedFrameId.value = null;
  pendingCardDeleteIds.value = [];
}

export function selectFrame(frameId: string): void {
  clearCardSelection();
  selectedLinkId.value = null;
  selectedFrameId.value = frameId;
}

/** Explore image reference (T054): large preview while capturing from that card. */
export const exploreComposeCardId = signal<string | null>(null);

export const exploreComposeCard = computed(() => {
  const id = exploreComposeCardId.value;
  if (!id) return null;
  return project.value?.cards.find((item) => item.id === id) ?? null;
});

/** Fixed-scale screenshot viewer (T064). Session only. */
export const imageOverlayCardId = signal<string | null>(null);

/** Select the card first so the inspector owns the only memo draft. */
export function openImageOverlay(cardId: string): void {
  selectSingleCard(cardId);
  imageOverlayCardId.value = cardId;
}

export function closeImageOverlay(): void {
  imageOverlayCardId.value = null;
}

export function stopDigging(): void {
  diggingCardId.value = null;
}

export function setSearchKeyword(raw: string): void {
  const clean = raw.trim().slice(0, SEARCH_KEYWORD_MAX);
  searchKeyword.value = clean || null;
  keywordEditing.value = false;
}

export function clearSearchKeyword(): void {
  searchKeyword.value = null;
  keywordEditing.value = false;
}

function appendSearchKeyword(body: string | undefined): string | undefined {
  const query = searchKeyword.value;
  if (!query) return body;
  const line = t("capture.keyword.bodyLine", { query });
  if (!body)
    return line.length <= CARD_BODY_MAX ? line : line.slice(0, CARD_BODY_MAX);
  const full = `${body}\n${line}`;
  if (full.length <= CARD_BODY_MAX) return full;
  // The shared room rejects card bodies over 20,000 chars; keep the keyword
  // line and trim only the old body tail when adding it would overflow.
  const suffix = `\n${line}`;
  const room = CARD_BODY_MAX - suffix.length;
  if (room <= 0) return line.slice(0, CARD_BODY_MAX);
  return `${body.slice(0, room).trimEnd()}${suffix}`;
}

const URL_DECODE_CACHE_MAX = 512;
const urlDecodeCache = new Map<string, string>();

function hexValue(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 70) return code - 55;
  if (code >= 97 && code <= 102) return code - 87;
  return -1;
}

function percentByte(text: string, at: number): number | null {
  if (text.charCodeAt(at) !== 37) return null;
  const hi = hexValue(text.charCodeAt(at + 1));
  const lo = hexValue(text.charCodeAt(at + 2));
  if (hi < 0 || lo < 0) return null;
  return hi * 16 + lo;
}

function decodeUrlLinear(url: string): string {
  const withSpaces = url.replace(/\+/g, " ");
  const out: string[] = [];
  let i = 0;
  while (i < withSpaces.length) {
    if (withSpaces[i] !== "%") {
      out.push(withSpaces[i]!);
      i += 1;
      continue;
    }
    const first = percentByte(withSpaces, i);
    if (first === null) {
      out.push("%");
      i += 1;
      continue;
    }
    let length = 0;
    if (first < 0x80) length = 1;
    else if (first >= 0xc2 && first <= 0xdf) length = 2;
    else if (first >= 0xe0 && first <= 0xef) length = 3;
    else if (first >= 0xf0 && first <= 0xf4) length = 4;
    let valid = length > 0;
    for (let k = 1; valid && k < length; k++) {
      const next = percentByte(withSpaces, i + k * 3);
      valid = next !== null && (next & 0xc0) === 0x80;
    }
    if (valid) {
      try {
        out.push(decodeURIComponent(withSpaces.slice(i, i + length * 3)));
        i += length * 3;
        continue;
      } catch {
        // Overlong, surrogate, or otherwise invalid UTF-8: keep the escape.
      }
    }
    // Keep the broken escape as-is and continue in linear time.
    out.push(withSpaces.slice(i, i + 3));
    i += 3;
  }
  return out.join("");
}

/** Decode a card URL for search. `+` becomes a space. Broken escapes stay as-is. */
export function decodeUrlForSearch(url: string): string {
  const cached = urlDecodeCache.get(url);
  if (cached !== undefined) return cached;
  const decoded = decodeUrlLinear(url);
  if (urlDecodeCache.size >= URL_DECODE_CACHE_MAX) {
    const oldest = urlDecodeCache.keys().next().value;
    if (oldest !== undefined) urlDecodeCache.delete(oldest);
  }
  urlDecodeCache.set(url, decoded);
  return decoded;
}

export function toggleStreamBranchCollapsed(cardId: string): void {
  const next = new Set(collapsedStreamBranches.value);
  if (next.has(cardId)) next.delete(cardId);
  else next.add(cardId);
  collapsedStreamBranches.value = next;
}

function expandStreamBranches(cardIds: readonly string[]): void {
  if (cardIds.length === 0) return;
  const next = new Set(collapsedStreamBranches.value);
  let changed = false;
  for (const id of cardIds) {
    if (next.delete(id)) changed = true;
  }
  if (changed) collapsedStreamBranches.value = next;
}

/** Open ancestor branches so a newly captured child stays visible (T051). */
function expandFoundViaAncestors(parentId: string | undefined): void {
  if (!parentId) return;
  const cards = project.value?.cards ?? [];
  const byId = new Map(cards.map((item) => [item.id, item]));
  const toExpand: string[] = [];
  let id: string | undefined = parentId;
  const seen = new Set<string>();
  while (id && byId.has(id) && !seen.has(id)) {
    seen.add(id);
    toExpand.push(id);
    id = byId.get(id)?.foundVia;
  }
  expandStreamBranches(toExpand);
}

/** Start or switch digging source (T050). Session-only. Clears card selection so the right panel shows Capture. */
export function startDigging(cardId: string): void {
  if (!project.value?.cards.some((item) => item.id === cardId)) return;
  if (diggingCardId.value !== cardId) clearSearchKeyword();
  diggingCardId.value = cardId;
  clearCardSelection();
}

function resolveDiggingFoundVia(): string | undefined {
  const id = diggingCardId.value;
  if (!id) return undefined;
  if (!project.value?.cards.some((item) => item.id === id)) return undefined;
  return id;
}

export async function clearCardFoundVia(cardId: string): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const card = current.cards.find((item) => item.id === cardId);
  if (!card?.foundVia) return;
  const next = {
    ...current,
    cards: current.cards.map((item) => {
      if (item.id !== cardId) return item;
      const { foundVia: _removed, ...rest } = item;
      return rest;
    }),
  };
  await persist(
    appendEvent(next, {
      type: "found_via_cleared",
      at: Date.now(),
      cardId,
    }),
  );
}

export function openExploreCompose(
  cardId: string,
  options?: { mode?: ImageReferenceCaptureMode },
): void {
  if (!project.value?.cards.some((item) => item.id === cardId)) return;
  clearExploreImageDraft();
  exploreComposeCardId.value = cardId;
  const phase = normalizePanelPhase(project.value?.ui);
  const mode = options?.mode ?? (phase === "wide" ? "dig" : "thought");
  imageReferenceCaptureMode.value = mode;
  startDigging(cardId);
  if (phase === "closed") {
    void setPanelPhase("rail");
  }
}

export function setImageReferenceCaptureMode(
  mode: ImageReferenceCaptureMode,
): void {
  imageReferenceCaptureMode.value = mode;
  const refId = exploreComposeCardId.value;
  if (!refId) return;
  if (mode === "dig") startDigging(refId);
}

export function closeExploreCompose(): void {
  const id = exploreComposeCardId.value;
  exploreComposeCardId.value = null;
  if (id && diggingCardId.value === id) stopDigging();
}

/** Staged screenshot at top capture — not a card until committed (T045). */
export type ExploreImageDraft = {
  blob: Blob;
  previewUrl: string;
  title: string;
  body: string;
  url: string;
  storyWhen: string;
  storyUntil: string;
};

export const exploreImageDraft = signal<ExploreImageDraft | null>(null);

export function clearExploreImageDraft(): void {
  const draft = exploreImageDraft.value;
  if (draft?.previewUrl) URL.revokeObjectURL(draft.previewUrl);
  exploreImageDraft.value = null;
}

export function patchExploreImageDraft(
  patch: Partial<
    Pick<
      ExploreImageDraft,
      "title" | "body" | "url" | "storyWhen" | "storyUntil"
    >
  >,
): void {
  const draft = exploreImageDraft.value;
  if (!draft) return;
  exploreImageDraft.value = { ...draft, ...patch };
}

export function selectSingleCard(id: string): void {
  setSelectedCards([id]);
}

/** Session-only: board asked the stream to scroll this card into view. */
export const revealStreamCardId = signal<string | null>(null);

/** Expand collapsed ancestors and ask the discovery log to show this card. */
export function revealCardInStream(cardId: string): void {
  const current = viewProject.value ?? project.value;
  const card = current?.cards.find((item) => item.id === cardId);
  if (!card) return;
  expandFoundViaAncestors(card.foundVia);
  revealStreamCardId.value = cardId;
}

/** Select from the board; scroll the discovery log to the same card. */
export function selectCardFromBoard(cardId: string): void {
  protectBoardFromWide();
  selectSingleCard(cardId);
  revealCardInStream(cardId);
}

let inspectorTitleFocusPending = false;

/** Ask the inspector to focus+select the title after the next card paint. */
export function requestInspectorTitleFocus(): void {
  inspectorTitleFocusPending = true;
}

export function consumeInspectorTitleFocus(): boolean {
  const pending = inspectorTitleFocusPending;
  inspectorTitleFocusPending = false;
  return pending;
}

/** Toggle membership when a multi-selection already exists. */
export function toggleCardInSelection(id: string): void {
  const cur = selectedCardIds.value;
  if (cur.includes(id)) setSelectedCards(cur.filter((item) => item !== id));
  else setSelectedCards([...cur, id]);
}
/** Session-only: stream asked the board to pan this card into view (T031 rework). */
export const revealCardId = signal<string | null>(null);
/** Session-only focus view (T018 card / T033 tag). Not persisted. */
export const focusOrigin = signal<FocusOrigin | null>(null);
export const focusHops = signal(1);
/** Session-only sort direction for story-chrono (T077). Default asc. */
export type StoryChronoOrder = "asc" | "desc";

/**
 * Session-only story-chrono list (T073/T077). Not persisted in Project.ui.mode.
 * Entered from the board focus bar; cleared on reload / mode tab switch.
 */
export const laneView = signal<{
  open: boolean;
  originId: string | null;
  hops: number;
  order: StoryChronoOrder;
}>({
  open: false,
  originId: null,
  hops: 1,
  order: "asc",
});

export function clearLaneView(): void {
  laneView.value = { open: false, originId: null, hops: 1, order: "asc" };
}

/** Open story-chrono from a selected board card. */
export async function openStoryChrono(cardId: string): Promise<void> {
  const current = project.value;
  if (!current) return;
  clearReplay();
  if (normalizePanelPhase(current.ui) === "wide") {
    closeExploreCompose();
    clearExploreImageDraft();
    await persist(withUi(current, withPanelPhase("rail")));
  }
  selectSingleCard(cardId);
  laneView.value = { open: true, originId: cardId, hops: 1, order: "asc" };
}

export function expandStoryHops(): void {
  const view = laneView.value;
  if (!view.open || !view.originId) return;
  laneView.value = { ...view, hops: view.hops + 1 };
}

export function shrinkStoryHops(): void {
  const view = laneView.value;
  if (!view.open || !view.originId || view.hops <= 1) return;
  laneView.value = { ...view, hops: view.hops - 1 };
}

/** Asc/desc for the story-chrono list only (session; T077). */
export function setStoryChronoOrder(order: StoryChronoOrder): void {
  const view = laneView.value;
  if (!view.open || !view.originId || view.order === order) return;
  laneView.value = { ...view, order };
}

/** Select from story-chrono; pan the board if the card is placed. */
export function selectCardFromStoryChrono(cardId: string): void {
  protectBoardFromWide();
  selectSingleCard(cardId);
  const board = project.value?.boards[0];
  if (board?.cardIds.includes(cardId) && board.positions[cardId]) {
    revealCardId.value = cardId;
  } else {
    revealCardId.value = null;
  }
}

/** Session-only growth replay index (T025). Not persisted. null = live. */
export const replayIndex = signal<number | null>(null);
export const saveStatus = signal<"loading" | "saved" | "saving" | "error">(
  "loading",
);

export const saveStatusProject = signal<{ id: string; name: string } | null>(
  null,
);
function confirmUnsaved(event: BeforeUnloadEvent): void {
  event.preventDefault();
  event.returnValue = "";
}
const persistQueue = createPersistQueue({
  async saveProject(snapshot) {
    const saved = await store.saveProject(snapshot);
    if (saved && saved !== snapshot) takeOtherTabChanges(snapshot, saved);
  },
  onStatus(status) {
    saveStatus.value = status.kind === "idle" ? "saved" : status.kind;
    saveStatusProject.value =
      status.kind === "idle"
        ? null
        : { id: status.projectId, name: status.projectName };
  },
  onPendingChange(hasUnsaved) {
    if (typeof window === "undefined") return;
    if (hasUnsaved) window.addEventListener("beforeunload", confirmUnsaved);
    else window.removeEventListener("beforeunload", confirmUnsaved);
  },
});

/**
 * Another tab of this browser saved this project after we read it, and the
 * save just kept both tabs' changes (`saved`). Show that here too, along with
 * anything edited here while the save was running.
 */
function takeOtherTabChanges(snapshot: Project, saved: Project): void {
  const current = project.value;
  if (current?.id !== saved.id) return;
  const next =
    current === snapshot ? saved : rebaseProject(snapshot, current, saved);
  project.value = next;
  syncBaseline = structuredClone(next);
  upsertSummary(next);
  if (next !== saved) void persistQueue.enqueue(next);
  // The other tab turned sharing on or off.
  if (next.share?.room !== current.share?.room) startSync();
  // Send what the other tab left waiting; the room ignores repeats.
  else connection?.flush();
}

let listeningToOtherTabs = false;
/** When another tab saves the open project, save ours too, which merges. */
function listenToOtherTabs(): void {
  if (listeningToOtherTabs) return;
  listeningToOtherTabs = true;
  onSavedInOtherTab((id) => {
    const current = project.value;
    if (current?.id === id) void persistQueue.enqueue(current);
    // The open project's line in the list is updated when the merge lands.
    else void refreshSummaries();
  });
}

export function retrySave(): Promise<void> {
  return persistQueue.retry();
}

export const isReplaying = computed(() => replayIndex.value != null);

export const replayStepList = computed(() => {
  const current = project.value;
  return current ? replaySteps(current) : [];
});

export const replayThrough = computed(() => {
  const index = replayIndex.value;
  if (index == null) return null;
  return replayStepList.value[index]?.through ?? null;
});

export function enterReplay(): void {
  const current = project.value;
  if (!current) return;
  const birthed = withBirthEvents(current);
  if (birthed.events !== current.events) {
    // Persist synthetic births once so this session's later edits can rewind.
    project.value = birthed;
    void persist(birthed);
  }
  clearFocusView();
  const steps = replaySteps(birthed);
  if (steps.length === 0) return;
  pendingCardDeleteIds.value = [];
  replayIndex.value = 0;
}

export function setReplayIndex(index: number): void {
  const steps = replayStepList.value;
  if (steps.length === 0) {
    replayIndex.value = null;
    return;
  }
  replayIndex.value = Math.min(Math.max(0, index), steps.length - 1);
}

export function stepReplay(delta: number): void {
  if (replayIndex.value == null) return;
  setReplayIndex(replayIndex.value + delta);
}

export function clearReplay(): void {
  replayIndex.value = null;
}

export function setFocusView(cardId: string): void {
  focusOrigin.value = { kind: "card", cardId };
  focusHops.value = 1;
}

export function setFocusViewByTag(tag: string): void {
  const name = normalizeTag(tag);
  if (!name) return;
  focusOrigin.value = { kind: "tag", tag: name };
  focusHops.value = 1;
}

export function expandFocusHops(): void {
  if (!focusOrigin.value) return;
  focusHops.value += 1;
}

export function shrinkFocusHops(): void {
  if (!focusOrigin.value || focusHops.value <= 1) return;
  focusHops.value -= 1;
}

export function clearFocusView(): void {
  focusOrigin.value = null;
  focusHops.value = 1;
}

function clearTagFocusIfEmpty(cards: readonly Card[]): void {
  const origin = focusOrigin.value;
  if (origin?.kind !== "tag") return;
  const still = cards.some((card) =>
    (card.tags ?? []).some((value) => normalizeTag(value) === origin.tag),
  );
  if (!still) clearFocusView();
}

export const panelPhase = computed<PanelPhase>(() =>
  normalizePanelPhase(project.value?.ui),
);

/** Drop wide → rail when the board/inspector becomes the focus (T078). */
function protectBoardFromWide(): void {
  if (normalizePanelPhase(project.value?.ui) !== "wide") return;
  void setPanelPhase("rail");
}

/** Live project, or a display-only slice when replaying. */
export const viewProject = computed<Project | null>(() => {
  const current = project.value;
  if (!current) return null;
  const through = replayThrough.value;
  if (through == null) return current;
  const slice = viewThrough(current, through);
  const board = current.boards[0];
  if (!board) return current;
  return {
    ...current,
    cards: slice.cards,
    links: slice.links,
    boards: [
      {
        ...board,
        cardIds: slice.cardIds,
        positions: slice.positions,
      },
      ...current.boards.slice(1),
    ],
  };
});

type AttributeFilter = {
  query: string;
  findingOnly: boolean;
  thoughtOnly: boolean;
  openOutcomeOnly: boolean;
  storyWhen: StoryWhenFilter;
};

const viewCardById = computed<ReadonlyMap<string, Card>>(
  () =>
    new Map((viewProject.value?.cards ?? []).map((card) => [card.id, card])),
);

function matchesQuery(value: string | undefined, query: string): boolean {
  return Boolean(value?.toLocaleLowerCase("ja").includes(query));
}

function matchesCardUrl(url: string | undefined, query: string): boolean {
  if (matchesQuery(url, query)) return true;
  if (!url) return false;
  const decoded = decodeUrlForSearch(url);
  return decoded !== url && matchesQuery(decoded, query);
}

function cardMatchesTagFocus(
  card: Card,
  tag: string,
  byId: ReadonlyMap<string, Card>,
): boolean {
  const query = tag.toLocaleLowerCase("ja");
  const viaTitle = card.foundVia ? byId.get(card.foundVia)?.title : undefined;
  return (
    [
      card.title,
      card.body,
      card.storyWhen,
      card.storyUntil,
      ...(card.tags ?? []),
      viaTitle,
    ].some((value) => matchesQuery(value, query)) ||
    matchesCardUrl(card.url, query)
  );
}

/** Filters on the card itself. Placement is separate: the board only has placed cards. */
function matchesAttributeFilter(
  card: Card,
  filter: AttributeFilter,
  byId: ReadonlyMap<string, Card>,
): boolean {
  if (filter.findingOnly && card.role === "thought") return false;
  if (filter.thoughtOnly && card.role !== "thought") return false;
  if (filter.openOutcomeOnly && card.outcome !== "open") return false;
  const hasWhen = hasStoryWhen(card);
  if (filter.storyWhen === "with" && !hasWhen) return false;
  if (filter.storyWhen === "without" && hasWhen) return false;
  if (!filter.query) return true;
  // Only the source's current title, one hop up: deeper hops flood the log.
  const viaTitle = card.foundVia ? byId.get(card.foundVia)?.title : undefined;
  return (
    [
      card.title,
      card.body,
      card.storyWhen,
      card.storyUntil,
      ...(card.tags ?? []),
      viaTitle,
    ].some((value) => matchesQuery(value, filter.query)) ||
    matchesCardUrl(card.url, filter.query)
  );
}

const logFilter = computed<AttributeFilter>(() => ({
  query: search.value.trim().toLocaleLowerCase("ja"),
  findingOnly: findingOnly.value,
  thoughtOnly: thoughtOnly.value,
  openOutcomeOnly: openOutcomeOnly.value,
  storyWhen: storyWhenFilter.value,
}));

export const filteredCards = computed(() => {
  const current = viewProject.value;
  if (!current) return [];
  const filter = logFilter.value;
  const byId = viewCardById.value;
  const boardCardIds = new Set(current.boards[0]?.cardIds ?? []);
  const origin = focusOrigin.value;
  const tagFocus = origin?.kind === "tag" ? origin.tag : null;
  return current.cards.filter((card) => {
    if (unplacedOnly.value && boardCardIds.has(card.id)) return false;
    if (placedOnly.value && !boardCardIds.has(card.id)) return false;
    if (tagFocus && !cardMatchesTagFocus(card, tagFocus, byId)) return false;
    return matchesAttributeFilter(card, filter, byId);
  });
});

/** The source title, when the search matches it. */
export function searchHitViaTitle(card: Card): string | null {
  const query = logFilter.value.query;
  if (!query || !card.foundVia) return null;
  const title = viewCardById.value.get(card.foundVia)?.title;
  return matchesQuery(title, query) ? title! : null;
}

/** The log filter as the board sees it. Tag focus does not type into search. */
const boardFilter = computed<AttributeFilter>(() => logFilter.value);

/** Cards made here under the current filter: they stay lit until it changes. */
const freshCards = signal<{ filter: string; ids: ReadonlySet<string> }>({
  filter: "",
  ids: new Set(),
});

function rememberFreshCards(previous: Project | null, next: Project): void {
  if (previous?.id !== next.id) return;
  const known = new Set(previous.cards.map((card) => card.id));
  const added = next.cards.filter((card) => !known.has(card.id));
  if (added.length === 0) return;
  const filter = JSON.stringify(boardFilter.value);
  const kept = freshCards.value.filter === filter ? freshCards.value.ids : [];
  freshCards.value = {
    filter,
    ids: new Set([...kept, ...added.map((card) => card.id)]),
  };
}

/**
 * Board cards to keep bright: (inside the focus view) and (matches the filter).
 * null = nothing to dim.
 */
export const boardLitIds = computed<ReadonlySet<string> | null>(() => {
  const current = viewProject.value;
  if (!current) return null;
  const origin = focusOrigin.value;
  const focused = origin
    ? focusReachableIds(current.links, current.cards, origin, focusHops.value)
    : null;
  if (!boardFilterSync.value) return focused;
  const filter = boardFilter.value;
  const fresh =
    freshCards.value.filter === JSON.stringify(filter)
      ? freshCards.value.ids
      : null;
  const keep = new Set(selectedCardIds.value);
  if (selectedCardId.value) keep.add(selectedCardId.value);
  // A selected thread must not vanish because its ends miss the filter.
  const link = current.links.find((item) => item.id === selectedLinkId.value);
  if (link) keep.add(link.from).add(link.to);
  const byId = viewCardById.value;
  return new Set(
    current.cards
      .filter(
        (card) =>
          (!focused || focused.has(card.id)) &&
          (keep.has(card.id) ||
            fresh?.has(card.id) ||
            matchesAttributeFilter(card, filter, byId)),
      )
      .map((card) => card.id),
  );
});

export const selectedCard = computed(() => {
  const current = viewProject.value;
  const id = selectedCardId.value;
  if (!current || !id) return null;
  return current.cards.find((card) => card.id === id) ?? null;
});

export const selectedLink = computed(() => {
  const current = viewProject.value;
  const id = selectedLinkId.value;
  if (!current || !id) return null;
  return current.links.find((link) => link.id === id) ?? null;
});

async function refreshSummaries(): Promise<void> {
  const summaries = await store.listProjects();
  const merged = new Map(summaries.map((item) => [item.id, item]));
  for (const item of projectSummaries.value) {
    const latest = persistQueue.getLatest(item.id);
    if (latest)
      merged.set(item.id, {
        ...item,
        name: latest.name,
        cardCount: latest.cards.length,
      });
  }
  projectSummaries.value = [...merged.values()];
}

/** Refresh project list for the menu (not on every card edit). */
export async function refreshProjectSummaries(): Promise<void> {
  await refreshSummaries();
}

export async function hasRecordsInAnyProject(): Promise<boolean> {
  const current = project.value;
  if (current && hasUserRecords(current)) return true;
  for (const summary of await store.listProjects()) {
    if (summary.id === current?.id || summary.cardCount === 0) continue;
    const loaded =
      persistQueue.getLatest(summary.id) ??
      (await store.loadProject(summary.id));
    if (loaded && hasUserRecords(loaded)) return true;
  }
  return false;
}

/** Serialize card field patches so each read sees the latest in-memory project. */
let cardUpdateChain: Promise<void> = Promise.resolve();

function upsertSummary(next: Project): void {
  projectSummaries.value = [
    ...projectSummaries.value.filter((item) => item.id !== next.id),
    {
      id: next.id,
      name: next.name,
      cardCount: next.cards.length,
      updatedAt: Date.now(),
    },
  ];
}

let syncBaseline: Project | null = null;
let connection: ReturnType<typeof connectRoom> | undefined;
export const syncStatus = signal(t("sync.status.offline"));
/** The room keeps refusing our changes; the screen says so in plain words. */
export const shareStuck = signal(false);
/** Changes that are too long for the room. They stay here until shortened. */
export const shareHeld = computed(() =>
  project.value?.share ? heldItems(project.value) : [],
);
/** Connect again now, for the “try again” button. */
export function retrySync(): void {
  startSync();
}
let clientId = "",
  opCounter = 0;
const identify = (op: Op) => {
  clientId ||= randomRoom();
  return { oid: `${clientId}:${++opCounter}`, op };
};
function saveSynced(next: Project): void {
  project.value = next;
  syncBaseline = structuredClone(next);
  upsertSummary(next);
  void persistQueue.enqueue(next);
}
function startSync(): void {
  connection?.close();
  connection = undefined;
  syncStatus.value = t("sync.status.offline");
  shareStuck.value = false;
  syncBaseline = project.value ? structuredClone(project.value) : null;
  if (
    project.value?.share &&
    typeof location !== "undefined" &&
    typeof WebSocket !== "undefined"
  ) {
    connection = connectRoom(
      () => project.value!,
      saveSynced,
      (s) => {
        syncStatus.value = s;
      },
      (stuck) => {
        shareStuck.value = stuck;
      },
    );
  }
}
export async function shareProject(): Promise<string> {
  const current = project.value;
  if (!current) return "";
  if (!current.share) {
    const empty = { ...current, name: "", cards: [], links: [], boards: [] };
    saveSynced({
      ...current,
      share: {
        room: randomRoom(),
        seq: 0,
        pending: diffOps(empty, current).map(identify),
      },
    });
    startSync();
  }
  return `${location.origin}/#join=${project.value!.share!.room}`;
}
export function shareLink(): string {
  const room = project.value?.share?.room;
  return room ? `${location.origin}/#join=${room}` : "";
}
export function unshareProject(): void {
  const current = project.value;
  if (!current?.share) return;
  saveSynced({ ...current, share: undefined });
  startSync();
}
async function persist(next: Project): Promise<void> {
  if (syncBaseline?.id === next.id)
    next = queueOps(syncBaseline, next, identify);
  rememberFreshCards(project.value, next);
  saveSynced(next);
  connection?.flush();
}

function withUi(
  current: Project,
  patch: Partial<NonNullable<Project["ui"]>>,
): Project {
  const phase = patch.panelPhase ?? normalizePanelPhase(current.ui);
  return {
    ...current,
    ui: { panelPhase: phase },
  };
}

function migrateProjectUi(next: Project): Project {
  const wire = next.ui as
    | { panelPhase?: PanelPhase; mode?: AppMode; sideOpen?: boolean }
    | undefined;
  const phase = normalizePanelPhase(wire);
  const dirty =
    wire?.panelPhase !== phase || wire?.mode != null || wire?.sideOpen != null;
  if (!dirty) return next;
  return { ...next, ui: { panelPhase: phase } };
}

async function activateProject(next: Project): Promise<void> {
  writeActiveProjectId(next.id);
  clearCardSelection();
  selectedLinkId.value = null;
  revealCardId.value = null;
  clearFocusView();
  clearReplay();
  clearLaneView();
  search.value = "";
  unplacedOnly.value = false;
  placedOnly.value = false;
  findingOnly.value = false;
  thoughtOnly.value = false;
  openOutcomeOnly.value = false;
  storyWhenFilter.value = "off";
  boardFilterSync.value = false;
  freshCards.value = { filter: "", ids: new Set() };
  stopDigging();
  clearSearchKeyword();
  clearAllMediaObjectUrls();
  // Snapshot missing births before open so later edits can rewind text/labels.
  // Data saved by an older import may have odd field types; fix them so the
  // screens can draw, without dropping what was written.
  const birthed = withBirthEvents(
    migrateProjectUi(repairProject(next).project),
  );
  const opened = appendEvent(birthed, {
    type: "project_opened",
    at: Date.now(),
  });
  project.value = opened;
  void persistQueue.enqueue(opened);
  upsertSummary(opened);
  startSync();
}

/** Select from the discovery stream; pan the board if the card is placed. */
export function selectCardFromStream(cardId: string): void {
  if (selectedCardId.value === cardId && selectedCardIds.value.length === 1) {
    clearCardSelection();
    closeExploreCompose();
    revealCardId.value = null;
    return;
  }
  openCard(cardId);
}

/** Select a card and show it, also when it is already selected. */
export function openCard(cardId: string): void {
  if (exploreComposeCardId.value && exploreComposeCardId.value !== cardId) {
    closeExploreCompose();
  }
  selectSingleCard(cardId);
  if (isNarrowScreen()) void setPanelPhase("closed");
  const board = project.value?.boards[0];
  if (board?.cardIds.includes(cardId) && board.positions[cardId]) {
    revealCardId.value = cardId;
  } else {
    revealCardId.value = null;
  }
}

function assertWritable(): Project | null {
  if (replayIndex.value != null) return null;
  return project.value;
}

/** Update in-memory project without writing to IndexedDB (drag/pan frames). */
export function patchProjectLocal(next: Project): void {
  project.value = next;
}

/** Handle invitations both on startup and on same-document hash navigation. */
export async function joinFromHash(): Promise<boolean> {
  const join = parseJoinHash(
    typeof location === "undefined" ? "" : location.hash,
  );
  if (!join) return false;
  await flushSave();
  let joined: Project | undefined;
  for (const summary of await store.listProjects()) {
    const candidate =
      persistQueue.getLatest(summary.id) ??
      (await store.loadProject(summary.id));
    if (candidate?.share?.room === join) {
      joined = candidate;
      break;
    }
  }
  joined ??= {
    ...createEmptyProject("共有ボード"),
    share: { room: join, seq: 0, pending: [] },
  };
  await activateProject(joined);
  history.replaceState(null, "", location.pathname + location.search);
  await refreshSummaries();
  return true;
}

export async function initialize(): Promise<void> {
  listenToOtherTabs();
  if (await joinFromHash()) return;
  let summaries = await store.listProjects();
  if (summaries.length === 0) {
    const seeded = createDemoProject();
    await store.saveProject(seeded);
    writeActiveProjectId(seeded.id);
    summaries = await store.listProjects();
  }

  const id = pickProjectId(summaries);
  let initial = await store.loadProject(id);
  if (!initial) {
    initial = createEmptyProject("新しいケース");
    await store.saveProject(initial);
  }
  await activateProject(initial);
  await refreshSummaries();
}

export async function createProject(name = "新しいケース"): Promise<Project> {
  const next = createEmptyProject(name);
  await activateProject(next);
  return project.value ?? next;
}

export async function renameProject(name: string): Promise<void> {
  const current = project.value;
  if (!current) return;
  const nextName = name.trim();
  if (!nextName || nextName === current.name) return;
  await persist({ ...current, name: nextName });
}

export async function switchProject(id: string): Promise<void> {
  if (project.value?.id === id) return;
  const loaded = persistQueue.getLatest(id) ?? (await store.loadProject(id));
  if (!loaded) return;
  await activateProject(loaded);
}

function normalizeCardTags(raw: string[] | undefined): string[] | undefined {
  if (!raw?.length) return undefined;
  const next: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const name = normalizeTag(item);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    next.push(name);
  }
  return next.length ? next : undefined;
}

export async function addCard(
  title: string,
  options?: {
    role?: "finding" | "thought";
    placeAt?: { x: number; y: number };
    body?: string;
    url?: string;
    storyWhen?: string;
    storyUntil?: string;
    tags?: string[];
  },
): Promise<string | null> {
  const cleanTitle = title.trim();
  if (!cleanTitle) return null;
  const body = appendSearchKeyword(
    options?.body?.trim() ? options.body.trim() : undefined,
  );
  const url = options?.url?.trim() ? options.url.trim() : undefined;
  const storyWhen = options?.storyWhen?.trim()
    ? options.storyWhen.trim()
    : undefined;
  const storyUntil = options?.storyUntil?.trim()
    ? options.storyUntil.trim()
    : undefined;
  const tags = normalizeCardTags(options?.tags);

  // Read + write memory must stay synchronous so overlapping captures
  // cannot both snapshot the same Project and drop a later card.
  const current = assertWritable();
  if (!current) return null;

  const foundVia = resolveDiggingFoundVia();
  const card: Card = {
    id: crypto.randomUUID(),
    title: cleanTitle,
    foundAt: Date.now(),
    ...(options?.role === "thought" ? { role: "thought" as const } : {}),
    ...(body ? { body } : {}),
    ...(url ? { url } : {}),
    ...(storyWhen ? { storyWhen } : {}),
    ...(storyUntil ? { storyUntil } : {}),
    ...(tags ? { tags } : {}),
    ...(foundVia ? { foundVia } : {}),
  };
  let next = appendEvent(
    { ...current, cards: [...current.cards, card] },
    { type: "card_added", at: card.foundAt, card },
  );
  if (options?.placeAt) {
    next =
      applyPlaceCardOnBoard(
        next,
        card.id,
        options.placeAt.x,
        options.placeAt.y,
      ) ?? next;
    next = appendEvent(next, {
      type: "card_placed",
      at: Date.now(),
      cardId: card.id,
      x: options.placeAt.x,
      y: options.placeAt.y,
    });
    selectSingleCard(card.id);
  }
  // persist() writes project.value synchronously before any await.
  const saving = persist(next);
  expandFoundViaAncestors(foundVia);

  if (!persistenceRequested) {
    persistenceRequested = true;
    // Must not block on-memory reflection or later captures.
    void store.requestPersistence().catch(() => false);
  }

  await saving;
  return card.id;
}

/** Persist a card whose image blob is already compressed. */
async function createCardWithCompressedImage(
  compressed: Blob,
  draft?: ParsedCapture,
): Promise<string | null> {
  const current = assertWritable();
  if (!current) return null;
  const mediaId = crypto.randomUUID();
  const cardId = crypto.randomUUID();
  const title = draft?.title.trim() || "（無題）";
  const body = appendSearchKeyword(
    draft?.body?.trim() ? draft.body.trim() : undefined,
  );
  await store.putMedia({
    id: mediaId,
    projectId: current.id,
    blob: compressed,
  });
  const url = draft?.url?.trim() ? draft.url.trim() : undefined;
  const storyWhen = draft?.storyWhen?.trim()
    ? draft.storyWhen.trim()
    : undefined;
  const storyUntil = draft?.storyUntil?.trim()
    ? draft.storyUntil.trim()
    : undefined;
  const tags = normalizeCardTags(draft?.tags);
  const foundVia = resolveDiggingFoundVia();
  const card: Card = {
    id: cardId,
    title,
    foundAt: Date.now(),
    image: mediaId,
    ...(body ? { body } : {}),
    ...(url ? { url } : {}),
    ...(storyWhen ? { storyWhen } : {}),
    ...(storyUntil ? { storyUntil } : {}),
    ...(tags ? { tags } : {}),
    ...(foundVia ? { foundVia } : {}),
  };
  let next = appendEvent(
    { ...current, cards: [...current.cards, card] },
    { type: "card_added", at: card.foundAt, card },
  );
  next = appendEvent(next, {
    type: "card_updated",
    at: Date.now(),
    cardId,
    title: card.title,
    body: card.body,
    url: card.url,
    image: mediaId,
  });
  const saving = persist(next);
  expandFoundViaAncestors(foundVia);
  if (!persistenceRequested) {
    persistenceRequested = true;
    void store.requestPersistence().catch(() => false);
  }
  await saving;
  selectSingleCard(cardId);
  return cardId;
}

/** Create a finding card with a screenshot (file import etc.). */
export async function addCardWithImage(
  source: Blob,
  draft?: ParsedCapture,
): Promise<string | null> {
  if (!source.type.startsWith("image/")) {
    throw new Error(t("image.file.notImage"));
  }
  const compressed = await compressImage(source);
  return createCardWithCompressedImage(compressed, draft);
}

/** Stage a screenshot at the top capture — user commits title/body later. */
export async function stageExploreImage(
  source: Blob,
  parsed?: ParsedCapture,
): Promise<void> {
  if (!source.type.startsWith("image/")) {
    throw new Error(t("image.file.notImage"));
  }
  closeExploreCompose();
  const compressed = await compressImage(source);
  clearExploreImageDraft();
  exploreImageDraft.value = {
    blob: compressed,
    previewUrl: URL.createObjectURL(compressed),
    title: parsed?.title ?? "",
    body: parsed?.body ?? "",
    url: parsed?.url ?? "",
    storyWhen: parsed?.storyWhen ?? "",
    storyUntil: parsed?.storyUntil ?? "",
  };
}

/** Turn the staged screenshot into a card. */
export async function commitExploreImageDraft(options?: {
  tags?: string[];
}): Promise<string | null> {
  const draft = exploreImageDraft.value;
  if (!draft) return null;
  const tags = normalizeCardTags(options?.tags);
  const parsed: ParsedCapture = {
    title: draft.title.trim() || "（無題）",
    ...(draft.body.trim() ? { body: draft.body.trim() } : {}),
    ...(draft.url.trim() ? { url: draft.url.trim() } : {}),
    ...(draft.storyWhen.trim() ? { storyWhen: draft.storyWhen.trim() } : {}),
    ...(draft.storyUntil.trim() ? { storyUntil: draft.storyUntil.trim() } : {}),
    ...(tags ? { tags } : {}),
  };
  const blob = draft.blob;
  clearExploreImageDraft();
  return await createCardWithCompressedImage(blob, parsed);
}

/** Explore-mode image paste from the top capture area — always stages a new card. */
export async function pasteExploreImage(
  source: Blob,
  draft?: ParsedCapture,
): Promise<string | null> {
  if (!assertWritable()) return null;
  await stageExploreImage(source, draft);
  return null;
}

export async function setPanelPhase(phase: PanelPhase): Promise<void> {
  const current = project.value;
  if (!current) return;
  const prev = normalizePanelPhase(current.ui);
  if (prev === phase) return;
  if (phase === "wide") clearReplay();
  if (prev === "wide" && phase !== "wide") {
    closeExploreCompose();
    clearExploreImageDraft();
  }
  await persist(withUi(current, withPanelPhase(phase)));
}

/** @deprecated Smoke / old hooks: explore→wide, contemplate→rail. */
export async function setAppMode(mode: AppMode): Promise<void> {
  await setPanelPhase(mode === "explore" ? "wide" : "rail");
}

/** @deprecated Prefer setPanelPhase. */
export async function setSideOpen(open: boolean): Promise<void> {
  const current = project.value;
  if (!current) return;
  const prev = normalizePanelPhase(current.ui);
  if (open) {
    if (prev !== "closed") return;
    await setPanelPhase("rail");
    return;
  }
  if (prev === "closed") return;
  await setPanelPhase("closed");
}

export type CardPatch = Partial<{
  title: string;
  body: string;
  url: string;
  storyWhen: string;
  storyUntil: string;
  ogpImage: string | null;
}>;

export async function updateCard(id: string, patch: CardPatch): Promise<void> {
  const task = cardUpdateChain.then(() => applyUpdateCard(id, patch));
  cardUpdateChain = task.catch((error) => {
    console.error(error);
  });
  await task;
}

async function applyUpdateCard(id: string, patch: CardPatch): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const card = current.cards.find((item) => item.id === id);
  if (!card) return;

  const updated: Card = { ...card };
  const event: Extract<ProjectEvent, { type: "card_updated" }> = {
    type: "card_updated",
    at: Date.now(),
    cardId: id,
  };
  let changed = false;

  if ("title" in patch && patch.title != null) {
    const title = patch.title.trim();
    if (title && title !== card.title) {
      updated.title = title;
      event.title = title;
      changed = true;
    }
  }

  if ("body" in patch) {
    const body = patch.body?.trim() ? patch.body.trim() : undefined;
    if ((card.body ?? undefined) !== body) {
      if (body) updated.body = body;
      else delete updated.body;
      event.body = body ?? "";
      changed = true;
    }
  }

  if ("url" in patch) {
    const url = patch.url?.trim() ? patch.url.trim() : undefined;
    if ((card.url ?? undefined) !== url) {
      if (url) updated.url = url;
      else delete updated.url;
      event.url = url ?? "";
      changed = true;
    }
  }

  if ("storyWhen" in patch) {
    const storyWhen = patch.storyWhen?.trim()
      ? patch.storyWhen.trim()
      : undefined;
    if ((card.storyWhen ?? undefined) !== storyWhen) {
      if (storyWhen) updated.storyWhen = storyWhen;
      else delete updated.storyWhen;
      event.storyWhen = storyWhen ?? "";
      changed = true;
    }
  }

  if ("storyUntil" in patch) {
    const storyUntil = patch.storyUntil?.trim()
      ? patch.storyUntil.trim()
      : undefined;
    if ((card.storyUntil ?? undefined) !== storyUntil) {
      if (storyUntil) updated.storyUntil = storyUntil;
      else delete updated.storyUntil;
      event.storyUntil = storyUntil ?? "";
      changed = true;
    }
  }

  if ("ogpImage" in patch) {
    const nextOgp = patch.ogpImage ?? undefined;
    if ((card.ogpImage ?? undefined) !== nextOgp) {
      if (nextOgp) updated.ogpImage = nextOgp;
      else delete updated.ogpImage;
      changed = true;
    }
  }

  if (!changed) return;

  const next = {
    ...current,
    cards: current.cards.map((item) => (item.id === id ? updated : item)),
  };
  await persist(appendEvent(next, event));
}

/** Replace a card's free tags (T031). Empty list clears tags. */
export async function updateCardTags(
  id: string,
  tags: string[],
): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const card = current.cards.find((item) => item.id === id);
  if (!card) return;
  const nextTags = tags.length ? [...tags] : undefined;
  const next = {
    ...current,
    cards: current.cards.map((item) => {
      if (item.id !== id) return item;
      if (nextTags) return { ...item, tags: nextTags };
      const { tags: _drop, ...rest } = item;
      return rest;
    }),
  };
  clearTagFocusIfEmpty(next.cards);
  await persist(
    appendEvent(next, {
      type: "card_updated",
      at: Date.now(),
      cardId: id,
      title: card.title,
      body: card.body,
      url: card.url,
      tags: nextTags ?? [],
    }),
  );
}

function cardRoleLabel(role: Card["role"]): "finding" | "thought" {
  return role === "thought" ? "thought" : "finding";
}

/** Switch a card between finding and thought (T044). `"finding"` clears role. */
export async function updateCardRole(
  id: string,
  role: "finding" | "thought",
): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const card = current.cards.find((item) => item.id === id);
  if (!card) return;
  const nextRole = cardRoleLabel(role === "thought" ? "thought" : undefined);
  const prevRole = cardRoleLabel(card.role);
  if (nextRole === prevRole) return;
  const next = {
    ...current,
    cards: current.cards.map((item) => {
      if (item.id !== id) return item;
      if (nextRole === "thought") return { ...item, role: "thought" as const };
      const { role: _drop, outcome: _outcome, ...rest } = item;
      return rest;
    }),
  };
  const event: ProjectEvent = {
    type: "card_updated",
    at: Date.now(),
    cardId: id,
    title: card.title,
    body: card.body,
    url: card.url,
    role: nextRole === "thought" ? "thought" : "",
  };
  if (nextRole !== "thought" && card.outcome) event.outcome = "";
  await persist(appendEvent(next, event));
}

/** Set or clear hypothesis disposition on a thought card. */
export async function updateCardOutcome(
  id: string,
  outcome: ThoughtOutcome | undefined,
): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const card = current.cards.find((item) => item.id === id);
  if (!card) return;
  if (card.role !== "thought") return;
  if ((card.outcome ?? undefined) === outcome) return;
  const next = {
    ...current,
    cards: current.cards.map((item) => {
      if (item.id !== id) return item;
      if (outcome) return { ...item, outcome };
      const { outcome: _drop, ...rest } = item;
      return rest;
    }),
  };
  await persist(
    appendEvent(next, {
      type: "card_updated",
      at: Date.now(),
      cardId: id,
      title: card.title,
      body: card.body,
      url: card.url,
      outcome: outcome ?? "",
    }),
  );
}

/** Set board display size for a card (T022). `"m"` clears to default. */
export async function updateCardSize(
  id: string,
  size: CardSize,
): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const card = current.cards.find((item) => item.id === id);
  if (!card) return;
  const nextSize = normalizeCardSize(size);
  const prev = normalizeCardSize(card.size);
  if (nextSize === prev) return;
  const next = {
    ...current,
    cards: current.cards.map((item) => {
      if (item.id !== id) return item;
      if (nextSize === "l") return { ...item, size: "l" as const };
      const { size: _drop, ...rest } = item;
      return rest;
    }),
  };
  await persist(
    appendEvent(next, {
      type: "card_updated",
      at: Date.now(),
      cardId: id,
      title: card.title,
      body: card.body,
      url: card.url,
      size: nextSize === "l" ? "l" : "",
    }),
  );
}

/** Attach a tag to many cards in one persist (T032). Skips duplicates per card. */
export async function attachTagToCards(
  ids: readonly string[],
  name: string,
): Promise<void> {
  const current = assertWritable();
  if (!current || !normalizeTag(name) || ids.length === 0) return;
  const tag = normalizeTag(name);
  let next = current;
  let any = false;
  for (const id of ids) {
    const card = next.cards.find((item) => item.id === id);
    if (!card) continue;
    const tags = attachTag(card.tags, tag);
    if (tags.length === (card.tags?.length ?? 0)) continue;
    any = true;
    next = patchCardTags(next, card, tags);
  }
  if (any) {
    clearTagFocusIfEmpty(next.cards);
    await persist(next);
  }
}

/** Remove a tag from many cards in one persist (T048). Skips cards without the tag. */
export async function detachTagFromCards(
  ids: readonly string[],
  name: string,
): Promise<void> {
  const current = assertWritable();
  if (!current || !normalizeTag(name) || ids.length === 0) return;
  const tag = normalizeTag(name);
  let next = current;
  let any = false;
  for (const id of ids) {
    const card = next.cards.find((item) => item.id === id);
    if (!card) continue;
    if (!card.tags?.some((item) => normalizeTag(item) === tag)) continue;
    const tags = detachTag(card.tags, tag);
    any = true;
    next = patchCardTags(next, card, tags);
  }
  if (any) {
    clearTagFocusIfEmpty(next.cards);
    await persist(next);
  }
}

/** Rename or merge a tag across all cards (T032). Same op: replace `from` with `to`. */
export async function renameProjectTag(
  from: string,
  to: string,
): Promise<void> {
  await replaceProjectTag(from, to);
}

export async function mergeProjectTags(
  from: string,
  into: string,
): Promise<void> {
  await replaceProjectTag(from, into);
}

function patchCardTags(
  project: Project,
  card: Card,
  nextTags: string[] | undefined,
): Project {
  const cards = project.cards.map((item) => {
    if (item.id !== card.id) return item;
    if (nextTags) return { ...item, tags: nextTags };
    const { tags: _drop, ...rest } = item;
    return rest;
  });
  return appendEvent(
    { ...project, cards },
    {
      type: "card_updated",
      at: Date.now(),
      cardId: card.id,
      title: card.title,
      body: card.body,
      url: card.url,
      tags: nextTags ?? [],
    },
  );
}

async function replaceProjectTag(from: string, to: string): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const src = normalizeTag(from);
  const dst = normalizeTag(to);
  if (!src || !dst || src === dst) return;
  let next = current;
  let any = false;
  for (const card of current.cards) {
    const result = replaceTag(card.tags, src, dst);
    if (!result.changed) continue;
    any = true;
    next = patchCardTags(next, card, result.tags);
  }
  if (!any) return;
  clearTagFocusIfEmpty(next.cards);
  await persist(next);
}

async function gcMediaIfOrphan(
  mediaId: string | undefined,
  cards: ReadonlyArray<Card>,
): Promise<void> {
  if (!isLocalMediaRef(mediaId)) return;
  const id = mediaId!.trim();
  const stillUsed = cards.some(
    (card) => isLocalMediaRef(card.image) && card.image!.trim() === id,
  );
  if (stillUsed) return;
  forgetMediaObjectUrl(id);
  await store.deleteMedia(id).catch(() => undefined);
}

/** Attach or replace the single screenshot on a card. */
export async function setCardImage(
  cardId: string,
  source: Blob,
): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const card = current.cards.find((item) => item.id === cardId);
  if (!card) return;
  if (!source.type.startsWith("image/")) {
    throw new Error(t("image.file.notImage"));
  }
  const compressed = await compressImage(source);
  const mediaId = crypto.randomUUID();
  await store.putMedia({
    id: mediaId,
    projectId: current.id,
    blob: compressed,
  });
  const previous = card.image;
  const next = {
    ...current,
    cards: current.cards.map((item) =>
      item.id === cardId ? { ...item, image: mediaId } : item,
    ),
  };
  await persist(
    appendEvent(next, {
      type: "card_updated",
      at: Date.now(),
      cardId,
      title: card.title,
      body: card.body,
      url: card.url,
      image: mediaId,
    }),
  );
  await gcMediaIfOrphan(previous, next.cards);
}

/** Remove the screenshot from a card and GC the blob. */
export async function clearCardImage(cardId: string): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const card = current.cards.find((item) => item.id === cardId);
  if (!card?.image) return;
  const previous = card.image;
  const next = {
    ...current,
    cards: current.cards.map((item) => {
      if (item.id !== cardId) return item;
      const { image: _drop, ...rest } = item;
      return rest;
    }),
  };
  await persist(
    appendEvent(next, {
      type: "card_updated",
      at: Date.now(),
      cardId,
      title: card.title,
      body: card.body,
      url: card.url,
      image: "",
    }),
  );
  await gcMediaIfOrphan(previous, next.cards);
  if (exploreComposeCardId.value === cardId) closeExploreCompose();
}
export async function resolveMediaUrl(
  image: string | undefined,
): Promise<string | null> {
  if (!isLocalMediaRef(image)) return null;
  const id = image!.trim();
  const cached = peekMediaObjectUrl(id);
  if (cached) return cached;
  const record = await store.getMedia(id);
  if (!record) return null;
  const url = URL.createObjectURL(record.blob);
  rememberMediaObjectUrl(id, url);
  return url;
}

export async function exportProject(): Promise<void> {
  const current = project.value;
  if (!current) return;
  const files = new Map<string, Uint8Array>();
  const json = new TextEncoder().encode(
    JSON.stringify({ ...current, share: undefined }, null, 2),
  );
  files.set("project.json", json);
  for (const id of collectMediaIds(current.cards)) {
    const record = await store.getMedia(id);
    if (!record) continue;
    const ext = mediaExtFromType(record.blob.type);
    const bytes = new Uint8Array(await record.blob.arrayBuffer());
    files.set(`media/${id}.${ext}`, bytes);
  }
  const zipBytes = buildZip(files);
  const blob = new Blob([zipBytes.slice()], { type: "application/zip" });
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(blob);
  anchor.download = `${current.name.replaceAll(/[\\/:*?"<>|]/g, "-")}.zip`;
  anchor.click();
  URL.revokeObjectURL(anchor.href);
}

export function exportMarkdown(): void {
  const current = project.value;
  if (!current) return;
  const blob = new Blob([projectToMarkdown(current)], {
    type: "text/markdown;charset=utf-8",
  });
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(blob);
  anchor.download = `${current.name.replaceAll(/[\\/:*?"<>|]/g, "-")}.md`;
  anchor.click();
  URL.revokeObjectURL(anchor.href);
}

export async function importProjectFromText(text: string): Promise<Project> {
  const parsed = parseProjectJson(text);
  const next: Project = {
    ...parsed,
    id: crypto.randomUUID(),
    name: `${parsed.name}（取り込み）`,
  };
  // Drop dangling local image refs when importing bare JSON (no media/).
  next.cards = next.cards.map((card) => {
    if (!isLocalMediaRef(card.image)) return card;
    const { image: _drop, ...rest } = card;
    return rest;
  });
  await activateProject(next);
  return project.value ?? next;
}

async function importProjectFromZip(bytes: Uint8Array): Promise<Project> {
  const entries = parseZip(bytes);
  const parsed = parseProjectJson(projectJsonFromZip(entries));
  const media = mediaFromZip(entries);
  const next: Project = {
    ...parsed,
    id: crypto.randomUUID(),
    name: `${parsed.name}（取り込み）`,
  };
  const idMap = new Map<string, string>();
  for (const [oldId, { blob }] of media) {
    const newId = crypto.randomUUID();
    idMap.set(oldId, newId);
    await store.putMedia({ id: newId, projectId: next.id, blob });
  }
  next.cards = next.cards.map((card) => {
    if (!isLocalMediaRef(card.image)) return card;
    const mapped = idMap.get(card.image!.trim());
    if (!mapped) {
      const { image: _drop, ...rest } = card;
      return rest;
    }
    return { ...card, image: mapped };
  });
  await activateProject(next);
  return project.value ?? next;
}

export async function importProjectFromFile(file: File): Promise<Project> {
  const name = file.name.toLowerCase();
  if (
    name.endsWith(".zip") ||
    file.type === "application/zip" ||
    file.type === "application/x-zip-compressed"
  ) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return await importProjectFromZip(bytes);
  }
  return await importProjectFromText(await file.text());
}

export function pickAndImportProject(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "application/json,.json,application/zip,.zip";
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    void importProjectFromFile(file).catch((e) =>
      alert(e instanceof Error ? e.message : t("project.import.error")),
    );
  };
  input.click();
}

const pendingEditFlushers = new Set<() => Promise<void>>();

/** Include editor drafts that have not reached their debounce deadline yet. */
export function registerPendingEditFlusher(
  flush: () => Promise<void>,
): () => void {
  pendingEditFlushers.add(flush);
  return () => {
    pendingEditFlushers.delete(flush);
  };
}

export async function flushSave(): Promise<void> {
  for (const flush of pendingEditFlushers) await flush();
  await cardUpdateChain;
  await persistQueue.flush();
  if (project.value) await persistQueue.enqueue(project.value);
  await persistQueue.flush();
}

export async function placeCardOnBoard(
  cardId: string,
  x: number,
  y: number,
): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const next = applyPlaceCardOnBoard(current, cardId, x, y);
  if (!next) return;
  selectSingleCard(cardId);
  await persist(
    appendEvent(next, {
      type: "card_placed",
      at: Date.now(),
      cardId,
      x,
      y,
    }),
  );
}

/** Persist a finished board drag (final position only). */
export async function commitCardPlacement(cardId: string): Promise<void> {
  await commitCardPlacements([cardId]);
}

/** Persist finished board drags for several cards (one event each, single write). */
export async function commitCardPlacements(
  cardIds: readonly string[],
): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const at = Date.now();
  let next = current;
  let any = false;
  for (const cardId of cardIds) {
    const pos = next.boards[0]?.positions[cardId];
    if (!pos) continue;
    next = appendEvent(next, {
      type: "card_placed",
      at,
      cardId,
      x: pos.x,
      y: pos.y,
    });
    any = true;
  }
  if (any) await persist(next);
  else await flushSave();
}

export async function spawnThoughtFromLink(
  fromId: string,
  x: number,
  y: number,
): Promise<string | null> {
  const current = assertWritable();
  if (!current) return null;
  const thoughtId = crypto.randomUUID();
  const at = Date.now();
  const next = applySpawnThoughtFromLink(current, fromId, thoughtId, x, y, at);
  if (!next) return null;
  const card = next.cards.find((item) => item.id === thoughtId);
  const link = next.links.find(
    (item) => !current.links.some((known) => known.id === item.id),
  );
  if (!card || !link) return null;
  let logged = appendEvent(next, { type: "card_added", at, card });
  logged = appendEvent(logged, {
    type: "card_placed",
    at,
    cardId: thoughtId,
    x,
    y,
  });
  logged = appendEvent(logged, { type: "link_added", at, link });
  const saving = persist(logged);
  selectedLinkId.value = null;
  selectSingleCard(thoughtId);
  requestInspectorTitleFocus();
  await saving;
  return thoughtId;
}

export async function connectCards(
  fromId: string,
  toId: string,
  kind: Link["kind"] = "connects",
): Promise<string | null> {
  const current = assertWritable();
  if (!current) return null;
  const next = applyConnectCards(current, fromId, toId, kind);
  if (!next) {
    const known = current.links.find(
      (item) => item.from === fromId && item.to === toId,
    );
    return known?.id ?? null;
  }
  const link = next.links.find(
    (item) => !current.links.some((known) => known.id === item.id),
  );
  // 糸は選ばない。右パネルを切り替えず、ラベルはボードの欄で書く。
  selectedLinkId.value = null;
  clearCardSelection();
  if (!link) {
    await persist(next);
    return null;
  }
  await persist(
    appendEvent(next, { type: "link_added", at: Date.now(), link }),
  );
  return link.id;
}

export async function updateLink(
  linkId: string,
  patch: Partial<Pick<Link, "label" | "kind">>,
): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const next = applyUpdateLink(current, linkId, patch);
  if (!next) return;
  const link = next.links.find((item) => item.id === linkId);
  if (!link) {
    await persist(next);
    return;
  }
  await persist(
    appendEvent(next, {
      type: "link_updated",
      at: Date.now(),
      linkId,
      label: link.label,
      kind: link.kind,
    }),
  );
}

export async function removeLink(linkId: string): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const link = current.links.find((item) => item.id === linkId);
  const next = applyRemoveLink(current, linkId);
  if (!next || !link) return;
  if (selectedLinkId.value === linkId) selectedLinkId.value = null;
  await persist(
    appendEvent(next, {
      type: "link_removed",
      at: Date.now(),
      link,
    }),
  );
}

export async function removeCard(cardId: string): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const card = current.cards.find((item) => item.id === cardId);
  if (!card) return;
  const links = current.links.filter(
    (l) => l.from === cardId || l.to === cardId,
  );
  const position = current.boards[0]?.positions[cardId];
  const next = applyRemoveCard(current, cardId);
  if (!next) return;
  if (
    selectedCardId.value === cardId ||
    selectedCardIds.value.includes(cardId)
  ) {
    setSelectedCards(selectedCardIds.value.filter((id) => id !== cardId));
  }
  if (revealCardId.value === cardId) revealCardId.value = null;
  if (exploreComposeCardId.value === cardId) closeExploreCompose();
  if (pendingCardDeleteIds.value.includes(cardId)) {
    pendingCardDeleteIds.value = [];
  }
  if (diggingCardId.value === cardId) stopDigging();
  const origin = focusOrigin.value;
  if (origin?.kind === "card" && origin.cardId === cardId) clearFocusView();
  clearTagFocusIfEmpty(next.cards);
  if (!next.links.some((link) => link.id === selectedLinkId.value)) {
    selectedLinkId.value = null;
  }
  await persist(
    appendEvent(next, {
      type: "card_removed",
      at: Date.now(),
      card,
      links,
      ...(position ? { position } : {}),
    }),
  );
  await gcMediaIfOrphan(card.image, next.cards);
}

export async function setBoardViewport(
  viewport: NonNullable<Board["viewport"]>,
): Promise<void> {
  const current = project.value;
  if (!current) return;
  await persist(applySetBoardViewport(current, viewport));
}

export function moveCardOnBoardLocal(
  cardId: string,
  x: number,
  y: number,
): void {
  const current = assertWritable();
  if (!current) return;
  const next = applyPlaceCardOnBoard(current, cardId, x, y);
  if (next) patchProjectLocal(next);
}

/** Drag frames: move cards by delta from captured origins (T046 bulk move). */
export function moveCardsOnBoardLocal(
  cardIds: readonly string[],
  origins: Readonly<Record<string, { x: number; y: number }>>,
  dx: number,
  dy: number,
): void {
  const current = assertWritable();
  if (!current) return;
  const moves = cardIds.map((cardId) => {
    const origin = origins[cardId] ?? { x: 0, y: 0 };
    return { cardId, x: origin.x + dx, y: origin.y + dy };
  });
  const next = applyMoveCardsOnBoard(current, moves);
  if (next) patchProjectLocal(next);
}

export function setBoardViewportLocal(
  viewport: NonNullable<Board["viewport"]>,
): void {
  const current = project.value;
  if (!current) return;
  patchProjectLocal(applySetBoardViewport(current, viewport));
}

export function createFrame(
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
): Frame | null {
  const current = assertWritable();
  if (!current) return null;
  const frame = buildFrame(x, y, w, h, title);
  void persist(applyAddFrame(current, frame));
  return frame;
}

export async function updateFrame(
  frameId: string,
  patch: Partial<Omit<Frame, "id">>,
): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const next = applyUpdateFrame(current, frameId, patch);
  if (next) await persist(next);
}

export async function deleteFrame(frameId: string): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const next = applyDeleteFrame(current, frameId);
  if (!next) return;
  if (selectedFrameId.value === frameId) selectedFrameId.value = null;
  await persist(next);
}

/** Resize frames: show the new size without saving. */
export function updateFrameLocal(
  frameId: string,
  patch: Partial<Omit<Frame, "id">>,
): void {
  const current = assertWritable();
  if (!current) return;
  const next = applyUpdateFrame(current, frameId, patch);
  if (next) patchProjectLocal(next);
}

/** Persist what `updateFrameLocal` showed. */
export async function commitFrameResize(): Promise<void> {
  const current = assertWritable();
  if (current) await persist(current);
}

/** Drag frames: offset what was captured when the drag started. */
export function moveFrameLocal(move: FrameMove, dx: number, dy: number): void {
  const current = assertWritable();
  if (current) patchProjectLocal(applyFrameMove(current, move, dx, dy));
}

/** Persist a finished frame move: one placement event per card, single write. */
export async function commitFrameMove(move: FrameMove): Promise<void> {
  const current = assertWritable();
  if (!current) return;
  const at = Date.now();
  let next = current;
  for (const cardId of Object.keys(move.cards)) {
    const pos = next.boards[0]?.positions[cardId];
    if (!pos) continue;
    next = appendEvent(next, {
      type: "card_placed",
      at,
      cardId,
      x: pos.x,
      y: pos.y,
    });
  }
  await persist(next);
}

export async function moveFrameWithCards(
  frameId: string,
  dx: number,
  dy: number,
): Promise<void> {
  const current = assertWritable();
  if (!current || (dx === 0 && dy === 0)) return;
  const move = captureFrameMove(current, frameId);
  if (!move) return;
  moveFrameLocal(move, dx, dy);
  await commitFrameMove(move);
}
