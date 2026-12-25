import { t } from "../src/i18n/index.ts";
import type { HeldItem } from "./share-hold.ts";
import { openCard, retrySync, shareHeld, shareStuck } from "./state.ts";
import { SHARE_TEXT_MAX } from "./sync.ts";

const LABEL_MAX = 30;
const short = (s: string) =>
  s.length > LABEL_MAX ? `${s.slice(0, LABEL_MAX)}…` : s;
const count = (n: number) => n.toLocaleString();

function heldLine(item: HeldItem): string {
  const n = { count: count(item.length ?? 0), max: count(SHARE_TEXT_MAX) };
  if (item.what === "name" && item.field) return t("shareNotice.name", n);
  if (item.what === "link" && item.field) return t("shareNotice.link", n);
  if (item.what !== "card") return t("shareNotice.other");
  const title = short(item.label);
  if (item.field === "title")
    return t("shareNotice.card.title", { title, ...n });
  if (item.field === "body") return t("shareNotice.card.body", { title, ...n });
  if (item.field === "url") return t("shareNotice.card.url", { title, ...n });
  if (item.field === "tags") return t("shareNotice.card.tags", { title, ...n });
  if (item.field === "storyWhen" || item.field === "storyUntil")
    return t("shareNotice.card.story", { title, ...n });
  return t("shareNotice.card.other", { title });
}

/**
 * Shown only while something cannot be shared, so the person knows without
 * hovering the cloud icon. Hidden the rest of the time.
 */
export function ShareNotice(props: {
  /** Make the details panel visible (the page decides how). */
  onOpenCard?: () => void;
}) {
  const stuck = shareStuck.value;
  const held = shareHeld.value;
  if (!stuck && held.length === 0) return null;
  // A card can be opened and fixed from here, so show that one first.
  const first = held.find((item) => item.cardId) ?? held[0];
  return (
    <div class="share-notice" role="alert" data-testid="share-notice">
      <div class="share-notice__text">
        {stuck && (
          <p data-testid="share-notice-stopped">{t("shareNotice.stopped")}</p>
        )}
        {first && (
          <>
            <p>{t("shareNotice.held")}</p>
            <p data-testid="share-notice-held">
              {heldLine(first)}
              {held.length > 1 &&
                ` · ${t("shareNotice.more", { count: held.length - 1 })}`}
            </p>
          </>
        )}
      </div>
      {first?.cardId && (
        <button
          type="button"
          data-testid="share-notice-open"
          onClick={() => {
            openCard(first.cardId!);
            props.onOpenCard?.();
          }}
        >
          {t("shareNotice.open")}
        </button>
      )}
      {stuck && (
        <button
          type="button"
          data-testid="share-notice-retry"
          onClick={() => retrySync()}
        >
          {t("shareNotice.retry")}
        </button>
      )}
    </div>
  );
}
