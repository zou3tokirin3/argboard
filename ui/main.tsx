import { signal } from "@preact/signals";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { lang, t } from "../src/i18n/index.ts";
import { BoardView } from "./board.tsx";
import { Capture } from "./capture.tsx";
import { readCaptureDraft } from "./capture-draft.ts";
import { imageBlobFromClipboard } from "./clipboard-image.ts";
import { getPersistenceRequestCount } from "./db.ts";
import {
  ChevronDownIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  CloudIcon,
  HouseIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  PlusIcon,
  XIcon,
} from "./icons.tsx";
import { Inspector } from "./inspector.tsx";
import { LaneWorkspace } from "./lane-view.tsx";
import { isNarrowScreen, useNarrowScreen } from "./narrow-screen.ts";
import { appTitle } from "./release.ts";
import { shouldShowShareButton } from "./sharing-host.ts";
import {
  activeProjectId,
  addCard,
  clearCardFoundVia,
  clearCardSelection,
  clearExploreImageDraft,
  closeExploreCompose,
  commitExploreImageDraft,
  connectCards,
  createProject,
  deleteFrame,
  enterReplay,
  exploreComposeCardId,
  exploreImageDraft,
  exportMarkdown,
  exportProject,
  flushSave,
  hasProject,
  importProjectFromText,
  initialize,
  isReplaying,
  joinFromHash,
  laneView,
  panelPhase,
  pasteExploreImage,
  patchExploreImageDraft,
  pendingCardDeleteIds,
  phoneInspectorVisible,
  pickAndImportProject,
  placeCardOnBoard,
  project,
  projectMenuVisible,
  projectName,
  projectSummaries,
  refreshProjectSummaries,
  removeLink,
  renameProject,
  retrySave,
  saveStatus,
  saveStatusProject,
  selectCardFromBoard,
  selectCardFromStream,
  selectedCardId,
  selectedCardIds,
  selectedFrameId,
  selectedLinkId,
  selectSingleCard,
  setAppMode,
  setBoardViewportLocal,
  setPanelPhase,
  setSelectedCards,
  shareLink,
  shareProject,
  spawnThoughtFromLink,
  startDigging,
  stopDigging,
  switchProject,
  syncStatus,
  unshareProject,
  updateCardRole,
  updateLink,
} from "./state.ts";
import { Stream } from "./stream.tsx";

const captureFloatOpen = signal(false);
const captureRightOpen = signal(true);

function isLocalDevHost(): boolean {
  return location.hostname === "localhost" || location.hostname === "127.0.0.1";
}

// ?ui=a/b/c/d で切り替え（比較検討用。開発ホストだけ）
const requestedUi = new URLSearchParams(location.search).get("ui");
const UI_VARIANT = isLocalDevHost() && requestedUi ? requestedUi : "b";

const INSTALL_TIP_KEY = "argboard.installTipDismissed";

function isStandaloneDisplay(): boolean {
  if (globalThis.matchMedia("(display-mode: standalone)").matches) return true;
  const safari = navigator as Navigator & { standalone?: boolean };
  return safari.standalone === true;
}

function useAppTitle() {
  useEffect(() => {
    document.title = appTitle();
  }, []);
}

function InstallTip() {
  const [open, setOpen] = useState(() => {
    if (isStandaloneDisplay()) return false;
    try {
      return localStorage.getItem(INSTALL_TIP_KEY) !== "1";
    } catch {
      return true;
    }
  });

  if (!open) return null;

  return (
    <div class="install-tip" role="status" data-testid="install-tip">
      <p>{t("main.install.hint")}</p>
      <button
        type="button"
        data-testid="install-tip-dismiss"
        onClick={() => {
          try {
            localStorage.setItem(INSTALL_TIP_KEY, "1");
          } catch {
            // ignore quota / private mode
          }
          setOpen(false);
        }}
      >
        {t("capture.close.label")}
      </button>
    </div>
  );
}

declare global {
  interface Window {
    __argboardTest?: {
      getState: () => unknown;
      flushSave: () => Promise<void>;
      getPersistenceRequestCount: () => number;
      renameProject: (name: string) => Promise<void>;
      addCard: (
        title: string,
        options?: {
          role?: "finding" | "thought";
          placeAt?: { x: number; y: number };
        },
      ) => Promise<string | null>;
      updateCardRole: (
        id: string,
        role: "finding" | "thought",
      ) => Promise<void>;
      createProject: (name?: string) => Promise<unknown>;
      importProjectFromText: (text: string) => Promise<unknown>;
      switchProject: (id: string) => Promise<void>;
      listProjects: () => unknown;
      placeCardOnBoard: (cardId: string, x: number, y: number) => Promise<void>;
      connectCards: (fromId: string, toId: string) => Promise<string | null>;
      spawnThoughtFromLink: (
        fromId: string,
        x: number,
        y: number,
      ) => Promise<string | null>;
      updateLink: (
        linkId: string,
        patch: { label?: string; kind?: "connects" | "contradicts" },
      ) => Promise<void>;
      setAppMode: (mode: "explore" | "contemplate") => Promise<void>;
      setPanelPhase: (phase: "wide" | "rail" | "closed") => Promise<void>;
      enterReplay: () => void;
      commitExploreImageDraft: () => Promise<string | null>;
      patchExploreImageDraft: (patch: {
        title?: string;
        body?: string;
        url?: string;
      }) => void;
      pasteExploreImage: (
        blob: Blob,
        draft?: { title: string; body?: string; url?: string },
      ) => Promise<string | null>;
      startDigging: (cardId: string) => void;
      stopDigging: () => void;
      clearCardFoundVia: (cardId: string) => Promise<void>;
      selectCardFromStream: (cardId: string) => void;
      selectCardFromBoard: (cardId: string) => void;
      selectSingleCard: (cardId: string) => void;
      setSelectedCards: (ids: readonly string[]) => void;
      setBoardViewportLocal: (viewport: {
        x: number;
        y: number;
        zoom: number;
      }) => void;
    };
  }
}

function ShareBadge() {
  const shared = Boolean(project.value?.share);
  const tip = shared
    ? t("main.share.tip.shared", { status: syncStatus.value })
    : t("main.share.tip.local");
  return (
    <span
      class={`share-badge ${shared ? "is-shared" : "is-local"}`}
      role="status"
      tabIndex={0}
      data-tip={tip}
      aria-label={tip}
      data-testid="share-badge"
    >
      {shared ? <CloudIcon /> : <HouseIcon />}
    </span>
  );
}

function ShareMenuItems() {
  const shared = Boolean(project.value?.share);
  const copyLink = () => {
    const link = shareLink();
    if (!link) return;
    void navigator.clipboard?.writeText(link).catch(() => undefined);
    prompt(t("main.share.prompt"), link);
  };
  return (
    <div class="project-menu__share" data-testid="share-control">
      <label class="share-toggle">
        <input
          type="checkbox"
          data-testid="share-toggle"
          checked={shared}
          onChange={(event) => {
            const input = event.currentTarget;
            if (input.checked) {
              void shareProject().then(copyLink);
            } else if (confirm(t("main.share.off.confirm"))) {
              unshareProject();
            } else {
              input.checked = true;
            }
          }}
        />
        {t("main.share.toggle")}
      </label>
      {shared && (
        <button
          type="button"
          class="project-menu__action"
          data-testid="share-copy"
          onClick={copyLink}
        >
          {t("main.share.copy")}
        </button>
      )}
    </div>
  );
}

function SaveStatusLabel() {
  const status = saveStatus.value;
  const savingProject = saveStatusProject.value;
  const otherProject =
    savingProject && savingProject.id !== activeProjectId.value;
  const label =
    status === "saving"
      ? otherProject
        ? t("main.save.project.saving", { name: savingProject.name })
        : t("main.save.saving")
      : status === "error"
        ? otherProject
          ? t("main.save.project.error", { name: savingProject.name })
          : t("main.save.error")
        : status === "loading"
          ? t("main.loading")
          : t("main.save.saved");
  return (
    <span
      class={`save-status is-${status}`}
      role="status"
      aria-live="polite"
      tabIndex={0}
      data-tip={label}
      aria-label={label}
      data-testid="save-status"
    >
      {status === "error" && (
        <button
          type="button"
          class="save-status__retry"
          data-testid="save-retry"
          onClick={() => void retrySave()}
        >
          {t("main.save.retry")}
        </button>
      )}
    </span>
  );
}

function TopBar() {
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projectRename, setProjectRename] = useState("");
  const renameSource = projectName.value;
  const renameProjectId = activeProjectId.value;

  useEffect(() => {
    projectMenuVisible.value = projectMenuOpen;
    return () => {
      projectMenuVisible.value = false;
    };
  }, [projectMenuOpen]);

  useEffect(() => {
    setProjectRename((prev) => (prev === renameSource ? prev : renameSource));
  }, [renameProjectId, renameSource]);

  useEffect(() => {
    if (!projectMenuOpen) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Element | null;
      if (target?.closest("[data-project-menu-root]")) return;
      setProjectMenuOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setProjectMenuOpen(false);
    }
    globalThis.addEventListener("pointerdown", onPointerDown);
    globalThis.addEventListener("keydown", onKeyDown);
    return () => {
      globalThis.removeEventListener("pointerdown", onPointerDown);
      globalThis.removeEventListener("keydown", onKeyDown);
    };
  }, [projectMenuOpen]);

  return (
    <header class="topbar">
      <div class="topbar__left">
        <div
          class={`project-menu ${projectMenuOpen ? "is-open" : ""}`}
          data-project-menu-root
        >
          <button
            type="button"
            class="project-menu__toggle"
            data-testid="project-menu-toggle"
            aria-haspopup="menu"
            aria-expanded={projectMenuOpen}
            aria-controls="project-menu-panel"
            aria-label={t("main.project.menu.label")}
            title={t("main.project.menu.label")}
            onClick={() => {
              const next = !projectMenuOpen;
              setProjectMenuOpen(next);
              if (next) void refreshProjectSummaries();
            }}
          >
            <span class="project-menu__name">
              {projectName.value.trim() || t("main.project.label")}
            </span>
            <ChevronDownIcon />
          </button>
          {projectMenuOpen ? (
            <div
              id="project-menu-panel"
              class="project-menu__panel"
              role="menu"
              aria-label={t("main.project.menu.label")}
            >
              <label class="project-menu__field">
                <span>{t("main.project.switch")}</span>
                <select
                  data-testid="project-select"
                  aria-label={t("main.project.switch.label")}
                  value={activeProjectId.value}
                  onChange={(event) => {
                    void switchProject(event.currentTarget.value);
                    setProjectMenuOpen(false);
                  }}
                >
                  {projectSummaries.value
                    .toSorted((left, right) => right.updatedAt - left.updatedAt)
                    .map((item) => {
                      const when = new Date(item.updatedAt).toLocaleString(
                        "ja",
                        {
                          month: "numeric",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        },
                      );
                      return (
                        <option key={item.id} value={item.id}>
                          {t("main.project.summary", {
                            name: item.name,
                            count: item.cardCount,
                            when,
                          })}
                        </option>
                      );
                    })}
                </select>
              </label>
              <button
                type="button"
                class="project-menu__action"
                data-testid="project-create"
                role="menuitem"
                onClick={() => {
                  void createProject();
                  setProjectMenuOpen(false);
                }}
              >
                {t("main.project.create")}
              </button>
              <form
                class="project-menu__rename"
                onSubmit={(event) => {
                  event.preventDefault();
                  void renameProject(projectRename);
                  setProjectMenuOpen(false);
                }}
              >
                <label class="project-menu__field">
                  <span>{t("main.project.rename")}</span>
                  <input
                    data-testid="project-rename-input"
                    aria-label={t("main.project.name.label")}
                    value={projectRename}
                    onInput={(event) =>
                      setProjectRename(event.currentTarget.value)
                    }
                  />
                </label>
                <button
                  type="submit"
                  class="project-menu__action"
                  data-testid="project-rename-save"
                >
                  {t("main.project.save")}
                </button>
              </form>
              {shouldShowShareButton(location.hostname) && <ShareMenuItems />}
              <button
                type="button"
                class="project-menu__action"
                data-testid="export-btn"
                role="menuitem"
                onClick={() => {
                  void exportProject();
                  setProjectMenuOpen(false);
                }}
              >
                {t("main.export")}
              </button>
              <button
                type="button"
                class="project-menu__action"
                data-testid="export-markdown-btn"
                role="menuitem"
                onClick={() => {
                  exportMarkdown();
                  setProjectMenuOpen(false);
                }}
              >
                {t("main.exportMarkdown")}
              </button>
              <button
                type="button"
                class="project-menu__action"
                data-testid="import-btn"
                role="menuitem"
                onClick={() => {
                  pickAndImportProject();
                  setProjectMenuOpen(false);
                }}
              >
                {t("main.import")}
              </button>
              <div id="feedback-slot" />
              <small class="project-menu__version" data-testid="app-version">
                {appTitle()}
              </small>
            </div>
          ) : null}
        </div>
      </div>
      <div class="topbar__actions">
        <SaveStatusLabel />
        {shouldShowShareButton(location.hostname) && <ShareBadge />}
      </div>
    </header>
  );
}

function Workspace() {
  const phase = panelPhase.value;
  const open = phase !== "closed";
  const wide = phase === "wide";

  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      const captureBVisible =
        UI_VARIANT === "b" && (!selectedCardId.value || isNarrowScreen());
      if (
        !captureFloatOpen.value &&
        panelPhase.value !== "wide" &&
        !captureBVisible
      )
        return;
      if (isReplaying.value) return;
      const blob = imageBlobFromClipboard(event);
      if (!blob) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable=true]")) {
        if (!target.closest(".capture-block")) return;
      }
      event.preventDefault();
      const draft = readCaptureDraft() ?? undefined;
      void pasteExploreImage(blob, draft ?? undefined);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const captureActive =
        captureFloatOpen.value ||
        panelPhase.value === "wide" ||
        (UI_VARIANT === "b" && (!selectedCardId.value || isNarrowScreen()));
      if (captureActive && exploreImageDraft.value) {
        event.preventDefault();
        clearExploreImageDraft();
        return;
      }
      if (!exploreComposeCardId.value) return;
      event.preventDefault();
      closeExploreCompose();
    }
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Element | null;
      const captureActive =
        captureFloatOpen.value ||
        panelPhase.value === "wide" ||
        (UI_VARIANT === "b" && (!selectedCardId.value || isNarrowScreen()));
      if (captureActive && exploreImageDraft.value) {
        if (target?.closest(".capture-image-staging")) return;
        if (target?.closest('[data-testid="capture-image-slot"]')) return;
        return;
      }
      if (!exploreComposeCardId.value) return;
      if (target?.closest(".capture-block")) return;
      if (target?.closest('[data-testid="stream-card-thumb"]')) return;
      if (target?.closest(".inspector")) return;
      closeExploreCompose();
    }
    globalThis.addEventListener("paste", onPaste);
    globalThis.addEventListener("keydown", onKeyDown);
    globalThis.addEventListener("pointerdown", onPointerDown);
    return () => {
      globalThis.removeEventListener("paste", onPaste);
      globalThis.removeEventListener("keydown", onKeyDown);
      globalThis.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);

  return (
    <div
      class={`workspace workspace--board is-side-${phase}`}
      data-testid="workspace"
      data-panel-phase={phase}
    >
      <aside
        class="side-panel"
        id="discovery-side"
        aria-label={t("stream.label")}
        aria-hidden={!open}
        inert={!open || undefined}
      >
        <div class="side-panel__inner">
          <Stream />
        </div>
      </aside>
      <div class="side-chrome">
        {open ? (
          <button
            type="button"
            class="side-phase"
            data-testid={wide ? "side-rail" : "side-wide"}
            aria-label={wide ? t("main.stream.narrow") : t("main.stream.widen")}
            title={wide ? t("main.stream.narrow") : t("main.stream.widen")}
            onClick={() => void setPanelPhase(wide ? "rail" : "wide")}
          >
            {wide ? <ChevronsLeftIcon /> : <ChevronsRightIcon />}
          </button>
        ) : null}
        <button
          type="button"
          class="side-toggle"
          data-testid={open ? "side-close" : "side-open"}
          aria-expanded={open}
          aria-controls="discovery-side"
          aria-label={open ? t("main.stream.close") : t("main.stream.open")}
          title={open ? t("main.stream.close") : t("main.stream.open")}
          onClick={() => void setPanelPhase(open ? "closed" : "rail")}
        >
          {open ? <PanelLeftCloseIcon /> : <PanelLeftOpenIcon />}
        </button>
        {UI_VARIANT === "a" ? <CaptureChromeTrigger /> : null}
      </div>
      <div
        class={`contemplate-main${
          laneView.value.open ? " is-chrono-open" : ""
        }${UI_VARIANT === "b" ? (captureRightOpen.value ? " has-right-panel-b" : " has-right-panel-b--closed") : ""}`}
      >
        {laneView.value.open ? <LaneWorkspace /> : null}
        <BoardView />
        {UI_VARIANT === "b" ? (
          <RightPanelB />
        ) : UI_VARIANT === "c" ? (
          <RightPanelC />
        ) : (
          <Inspector />
        )}
      </div>
      {UI_VARIANT === "a" ? <CaptureChrome /> : null}
      {UI_VARIANT === "d" ? <CaptureModal /> : null}
      <UiVariantBadge />
    </div>
  );
}

// ── パターンA: side-chrome に + ボタン ───────────────────
function CaptureChromeTrigger() {
  const open = captureFloatOpen.value;
  return (
    <button
      type="button"
      class={`side-capture-btn${open ? " is-open" : ""}`}
      data-testid="capture-chrome-toggle"
      aria-label={open ? t("main.capture.close") : t("main.capture.add")}
      title={open ? t("main.capture.close") : t("main.capture.add")}
      aria-expanded={open}
      onClick={() => {
        captureFloatOpen.value = !open;
        if (!open) {
          requestAnimationFrame(() => {
            const el = document.querySelector<HTMLElement>(
              '.capture-chrome [data-testid="capture-input"]',
            );
            el?.focus();
          });
        }
      }}
    >
      {open ? <XIcon /> : <PlusIcon />}
    </button>
  );
}

function CaptureChrome() {
  const open = captureFloatOpen.value;
  if (!open) return null;
  return (
    <div class="capture-chrome">
      <Capture wide={true} />
    </div>
  );
}

/** タッチの pointerdown 中は true。電話用インスペクタを指の下に出さないために使う。 */
let pointerIsDown = false;
if (typeof window !== "undefined") {
  window.addEventListener(
    "pointerdown",
    () => {
      pointerIsDown = true;
    },
    true,
  );
  const releasePointer = () => {
    pointerIsDown = false;
  };
  window.addEventListener("pointerup", releasePointer, true);
  window.addEventListener("pointercancel", releasePointer, true);
}

// ── パターンB: 右エリア出し分け ──────────────────────────
function RightPanelB() {
  const narrow = useNarrowScreen();
  const isOpen = narrow || captureRightOpen.value;
  const hasSelection = !!(selectedCardId.value || selectedLinkId.value);
  const logOpen = panelPhase.value !== "closed";
  const [phoneInspectorReady, setPhoneInspectorReady] = useState(false);
  const staging = !!exploreImageDraft.value;
  const menuOpen = projectMenuVisible.value;
  const phoneInspectorShown =
    narrow &&
    hasSelection &&
    phoneInspectorReady &&
    !logOpen &&
    !menuOpen &&
    !staging;

  useEffect(() => {
    phoneInspectorVisible.value = phoneInspectorShown;
    if (!phoneInspectorShown) pendingCardDeleteIds.value = [];
    return () => {
      phoneInspectorVisible.value = false;
    };
  }, [phoneInspectorShown]);

  useEffect(() => {
    if (!narrow || !hasSelection || logOpen) {
      setPhoneInspectorReady(false);
      return;
    }
    let cancelled = false;
    const show = () => {
      if (!cancelled) setPhoneInspectorReady(true);
    };
    if (!pointerIsDown) {
      show();
      return () => {
        cancelled = true;
      };
    }
    const onRelease = () => {
      // click は pointerup の直後に来るので、そのタップが終わるまで待つ。
      window.setTimeout(show, 0);
    };
    window.addEventListener("pointerup", onRelease, true);
    window.addEventListener("pointercancel", onRelease, true);
    return () => {
      cancelled = true;
      window.removeEventListener("pointerup", onRelease, true);
      window.removeEventListener("pointercancel", onRelease, true);
    };
  }, [narrow, hasSelection, logOpen]);

  return (
    <div
      class={`right-panel-b${isOpen ? "" : " right-panel-b--closed"}${
        phoneInspectorShown ? " is-phone-inspector" : ""
      }${narrow && staging ? " is-phone-staging" : ""}`}
    >
      {narrow ? null : (
        <button
          type="button"
          class="right-panel-b__toggle"
          aria-label={isOpen ? t("main.right.close") : t("main.right.open")}
          title={isOpen ? t("main.right.close") : t("main.right.open")}
          onClick={() => {
            const next = !captureRightOpen.value;
            captureRightOpen.value = next;
            if (!next) pendingCardDeleteIds.value = [];
          }}
        >
          {isOpen ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
        </button>
      )}
      {isOpen && (!narrow || !phoneInspectorShown) ? (
        <div class="right-panel-b__content">
          {hasSelection && !narrow ? (
            <>
              <button
                type="button"
                class="right-panel-b__new-btn"
                onClick={() => {
                  selectedLinkId.value = null;
                  clearCardSelection();
                }}
              >
                <PlusIcon />
                {t("main.capture.new")}
              </button>
              <Inspector />
            </>
          ) : (
            <div class="right-panel-b__capture">
              <Capture wide={true} />
            </div>
          )}
        </div>
      ) : null}
      {phoneInspectorShown ? (
        <div class="phone-inspector" data-testid="phone-inspector">
          <button
            type="button"
            class="right-panel-b__new-btn"
            onClick={() => {
              selectedLinkId.value = null;
              clearCardSelection();
            }}
          >
            <PlusIcon />
            {t("main.capture.new")}
          </button>
          <Inspector />
        </div>
      ) : null}
    </div>
  );
}

// ── パターンC: 右エリアにタブ ────────────────────────────
const rightPanelTab = signal<"new" | "detail">("new");

function RightPanelC() {
  const tab = rightPanelTab.value;
  const hasCard = !!selectedCardId.value;
  // カードが選択されたら自動的に詳細タブへ
  if (hasCard && tab === "new") rightPanelTab.value = "detail";

  return (
    <div class="right-panel-c">
      <div class="right-panel-c__tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "new"}
          class={`right-panel-c__tab${tab === "new" ? " is-active" : ""}`}
          onClick={() => {
            rightPanelTab.value = "new";
          }}
        >
          <PlusIcon />
          {t("main.capture.new")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "detail"}
          class={`right-panel-c__tab${tab === "detail" ? " is-active" : ""}`}
          onClick={() => {
            rightPanelTab.value = "detail";
          }}
        >
          {t("main.right.detail")}
        </button>
      </div>
      <div class="right-panel-c__body">
        {tab === "new" ? (
          <div class="right-panel-c__capture">
            <Capture wide={true} />
          </div>
        ) : (
          <Inspector />
        )}
      </div>
    </div>
  );
}

// ── パターンD: モーダル ──────────────────────────────────
const captureModalOpen = signal(false);

function CaptureModal() {
  const open = captureModalOpen.value;
  return (
    <>
      <button
        type="button"
        class="capture-modal-fab"
        data-testid="capture-modal-fab"
        aria-label={t("main.capture.add")}
        title={t("main.capture.add")}
        onClick={() => {
          captureModalOpen.value = true;
          requestAnimationFrame(() => {
            const el = document.querySelector<HTMLElement>(
              '.capture-modal__body [data-testid="capture-input"]',
            );
            el?.focus();
          });
        }}
      >
        <PlusIcon />
      </button>
      {open ? (
        <div
          class="capture-modal__backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) captureModalOpen.value = false;
          }}
        >
          <div
            class="capture-modal__body"
            role="dialog"
            aria-modal="true"
            aria-label={t("main.capture.dialog.label")}
          >
            <button
              type="button"
              class="capture-modal__close"
              aria-label={t("capture.close.label")}
              title={t("capture.close.label")}
              onClick={() => {
                captureModalOpen.value = false;
              }}
            >
              <XIcon />
            </button>
            <Capture wide={true} />
          </div>
        </div>
      ) : null}
    </>
  );
}

// ── バリアント表示バッジ ─────────────────────────────────
function UiVariantBadge() {
  if (!isLocalDevHost() || !requestedUi) return null;
  const labels: Record<string, string> = {
    a: "A: side-chrome＋",
    b: t("main.variant.b"),
    c: t("main.variant.c"),
    d: t("main.variant.d"),
  };
  return (
    <div class="ui-variant-badge" title={t("main.variant.tip")}>
      {labels[UI_VARIANT] ?? UI_VARIANT}
    </div>
  );
}

// ── (旧) CaptureFloat ────────────────────────────────────
function _CaptureFloat() {
  const open = captureFloatOpen.value;
  return (
    <div class={`capture-float${open ? " capture-float--open" : ""}`}>
      <button
        type="button"
        class="capture-float__toggle"
        data-testid="capture-float-toggle"
        aria-label={open ? t("main.capture.close") : t("main.capture.add")}
        title={open ? t("main.capture.close") : t("main.capture.add")}
        aria-expanded={open}
        onClick={() => {
          captureFloatOpen.value = !open;
          if (!open) {
            requestAnimationFrame(() => {
              const el = document.querySelector<HTMLElement>(
                '.capture-float [data-testid="capture-input"]',
              );
              el?.focus();
            });
          }
        }}
      >
        {open ? <XIcon /> : <PlusIcon />}
      </button>
      {open ? (
        <div class="capture-float__body">
          <Capture wide={true} />
        </div>
      ) : null}
    </div>
  );
}

function AppShell() {
  return (
    <div class="app-shell">
      <a class="skip-link" href="#main-content" data-testid="skip-link">
        {t("main.skip")}
      </a>
      <InstallTip />
      <TopBar />
      <main id="main-content" tabIndex={-1}>
        <Workspace />
      </main>
    </div>
  );
}

function ProjectBootstrap() {
  if (!hasProject.value) {
    return <main class="loading">{t("main.loading")}</main>;
  }
  return <AppShell />;
}

function isUsableControl(el: HTMLElement | null): el is HTMLElement {
  if (!el) return false;
  if (el.closest("[inert]")) return false;
  if (el instanceof HTMLButtonElement && el.disabled) return false;
  if (el instanceof HTMLInputElement && el.disabled) return false;
  return true;
}

/** Capture-float → search. Mac Tab otherwise leaves the page. */
function chromeTabCycle(): HTMLElement[] {
  const capture = document.querySelector<HTMLElement>(
    '.capture-float [data-testid="capture-input"]',
  );
  const search = document.querySelector<HTMLElement>(
    '.search input[type="search"]',
  );
  return [capture, search].filter(isUsableControl);
}

function moveChromeTab(event: KeyboardEvent): boolean {
  if (event.key !== "Tab") return false;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return false;

  if (target.closest(".skip-link") && !event.shiftKey) {
    event.preventDefault();
    captureFloatOpen.value = true;
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(
        '.capture-float [data-testid="capture-input"]',
      );
      el?.focus();
    });
    return true;
  }

  const items = chromeTabCycle();
  if (items.length < 2) return false;
  const index = items.findIndex((el) => el === target || el.contains(target));
  if (index < 0) return false;
  event.preventDefault();
  const next = event.shiftKey
    ? items[(index - 1 + items.length) % items.length]!
    : items[(index + 1) % items.length]!;
  next.focus();
  return true;
}

function App() {
  useAppTitle();
  useEffect(() => {
    const onHashChange = () => {
      void joinFromHash();
    };
    window.addEventListener("hashchange", onHashChange);
    void initialize();
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (moveChromeTab(event)) return;
      if (event.key === "Escape" && pendingCardDeleteIds.value.length) {
        event.preventDefault();
        pendingCardDeleteIds.value = [];
        return;
      }
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      const target = event.target;
      const input =
        target instanceof HTMLElement ? target.closest("input") : null;
      const textEntry =
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          Boolean(target.closest("textarea, [contenteditable='true']")) ||
          (input instanceof HTMLInputElement &&
            ![
              "button",
              "checkbox",
              "color",
              "file",
              "hidden",
              "image",
              "radio",
              "range",
              "reset",
              "submit",
            ].includes(input.type)));
      // Safari は、文章を打つ欄以外の Backspace で前のページへ戻る。
      if (event.key === "Backspace" && !textEntry) event.preventDefault();
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          target.closest("input, textarea, select, [contenteditable='true']"))
      ) {
        return;
      }
      const frameId = selectedFrameId.value;
      if (frameId) {
        event.preventDefault();
        if (!isNarrowScreen()) void deleteFrame(frameId);
        return;
      }
      const linkId = selectedLinkId.value;
      if (linkId) {
        event.preventDefault();
        void removeLink(linkId);
        return;
      }
      const ids = selectedCardIds.value.length
        ? [...selectedCardIds.value]
        : selectedCardId.value
          ? [selectedCardId.value]
          : [];
      if (!ids.length || isReplaying.value) return;
      event.preventDefault();
      if (isNarrowScreen()) {
        if (!phoneInspectorVisible.value) return;
      } else if (!captureRightOpen.value) {
        captureRightOpen.value = true;
      }
      pendingCardDeleteIds.value = ids;
    }
    globalThis.addEventListener("keydown", onKeyDown, true);
    return () => globalThis.removeEventListener("keydown", onKeyDown, true);
  }, []);

  return <ProjectBootstrap />;
}

const isTest = new URLSearchParams(location.search).has("test");

if (isTest) {
  (globalThis as Window & typeof globalThis).__argboardTest = {
    getState: () => structuredClone(project.value),
    flushSave,
    getPersistenceRequestCount,
    renameProject,
    addCard,
    updateCardRole,
    createProject: async (name?: string) =>
      structuredClone(await createProject(name)),
    importProjectFromText: (text: string) =>
      importProjectFromText(text).then(structuredClone),
    switchProject,
    listProjects: () => structuredClone(projectSummaries.value),
    placeCardOnBoard,
    connectCards,
    spawnThoughtFromLink,
    updateLink,
    setAppMode,
    setPanelPhase,
    enterReplay,
    pasteExploreImage,
    commitExploreImageDraft,
    patchExploreImageDraft,
    startDigging,
    stopDigging,
    clearCardFoundVia,
    selectCardFromStream,
    selectCardFromBoard,
    selectSingleCard,
    setSelectedCards,
    setBoardViewportLocal,
  };
  document.documentElement.dataset.test = "true";
} else if ("serviceWorker" in navigator) {
  const localDev = isLocalDevHost();
  if (localDev) {
    // Local verify: an old shell worker makes every reload look stale.
    void navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) {
        void registration.unregister();
      }
    });
  } else {
    void navigator.serviceWorker.register(new URL("./sw.js", location.href), {
      scope: "./",
    });
  }
}

document.documentElement.lang = lang;
render(<App />, document.getElementById("app")!);
