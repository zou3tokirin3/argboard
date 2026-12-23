import { useState } from "preact/hooks";
import { t } from "../src/i18n/index.ts";
import { readCaptureDraft } from "./capture-draft.ts";
import { parseCaptureLine } from "./capture-notation.ts";
import { imageBlobFromClipboard } from "./clipboard-image.ts";
import { ImageIcon } from "./icons.tsx";
import { pasteExploreImage } from "./state.ts";

export function withStoryFields(
  draft: ReturnType<typeof parseCaptureLine> | null,
  storyWhen: string,
  storyUntil: string,
):
  | ReturnType<typeof parseCaptureLine>
  | { title: string; storyWhen?: string; storyUntil?: string }
  | null {
  const when = storyWhen.trim();
  const until = storyUntil.trim();
  if (!draft) {
    if (!when && !until) return null;
    return {
      title: "",
      ...(when ? { storyWhen: when } : {}),
      ...(until ? { storyUntil: until } : {}),
    };
  }
  return {
    ...draft,
    ...(when ? { storyWhen: when } : {}),
    ...(until ? { storyUntil: until } : {}),
  };
}

export function CaptureImageSlot(props: {
  disabled: boolean;
  getDraftLine: () => string;
  getStoryWhen: () => string;
  getStoryUntil: () => string;
}) {
  const [busy, setBusy] = useState(false);

  function draftFromLine() {
    const line = props.getDraftLine().trim();
    const parsed = line ? parseCaptureLine(line) : readCaptureDraft();
    return withStoryFields(parsed, props.getStoryWhen(), props.getStoryUntil());
  }

  async function applyBlob(blob: Blob | undefined) {
    if (!blob || props.disabled || busy) return;
    setBusy(true);
    try {
      await pasteExploreImage(blob, draftFromLine() ?? undefined);
    } catch (error) {
      alert(
        error instanceof Error ? error.message : t("cardImage.attach.error"),
      );
    } finally {
      setBusy(false);
    }
  }

  function onPaste(event: ClipboardEvent) {
    if (props.disabled) return;
    const blob = imageBlobFromClipboard(event);
    if (!blob) return;
    event.preventDefault();
    void applyBlob(blob);
  }

  function applyFile(file: File | undefined) {
    if (!file || props.disabled || busy) return;
    setBusy(true);
    void pasteExploreImage(file, draftFromLine() ?? undefined)
      .catch((error) => {
        alert(
          error instanceof Error ? error.message : t("cardImage.attach.error"),
        );
      })
      .finally(() => setBusy(false));
  }

  function onFileChange(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return;
    const file = input.files?.[0];
    input.value = "";
    applyFile(file);
  }

  return (
    <label class="capture__image-slot" title={t("captureImage.pick.label")}>
      <input
        type="file"
        accept="image/*"
        data-testid="capture-image-slot"
        aria-label={t("captureImage.pick.label")}
        disabled={props.disabled || busy}
        onPaste={onPaste}
        onChange={onFileChange}
      />
      <ImageIcon />
    </label>
  );
}
