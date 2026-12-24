import { type ParsedCapture, parseCaptureLine } from "./capture-notation.ts";
import { parseStoryWhenInput } from "./story-when.ts";

function readCaptureStoryFields(): {
  storyWhen?: string;
  storyUntil?: string;
} {
  const el = document.querySelector<HTMLInputElement>(
    '[data-testid="capture-story-when"]',
  );
  const parsed = parseStoryWhenInput(el?.value ?? "");
  return {
    ...(parsed.storyWhen ? { storyWhen: parsed.storyWhen } : {}),
    ...(parsed.storyUntil ? { storyUntil: parsed.storyUntil } : {}),
  };
}

function withStoryFields(parsed: ParsedCapture): ParsedCapture {
  return {
    ...parsed,
    ...readCaptureStoryFields(),
  };
}

/** Read the live explore capture line from the DOM (for global paste / drop). */
export function readCaptureDraft(): ParsedCapture | null {
  const el = document.querySelector<HTMLInputElement>(
    '[data-testid="capture-input"]',
  );
  const line = el?.value?.trim();
  if (!line) return null;
  const parsed = parseCaptureLine(line);
  if (!parsed) return null;
  return withStoryFields(parsed);
}

export function clearCaptureDraft(): void {
  const el = document.querySelector<HTMLInputElement>(
    '[data-testid="capture-input"]',
  );
  if (el) el.value = "";
  const when = document.querySelector<HTMLInputElement>(
    '[data-testid="capture-story-when"]',
  );
  if (when) when.value = "";
}
