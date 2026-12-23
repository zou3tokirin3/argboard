import { t } from "../src/i18n/index.ts";
/** Icon-only digging controls — orange chips, distinct from text meta buttons. */

import { IconTip, type IconTipAlign } from "./icon-tip.tsx";
import { DigFillIcon, DigShovelIcon, XIcon } from "./icons.tsx";

export { DigFillIcon, DigShovelIcon };
export const DigPickIcon = DigShovelIcon;

export function DigCancelIcon() {
  return <XIcon />;
}

/** Capture bar cancel. */
export const DigStopIcon = DigCancelIcon;

type DigStartButtonProps = {
  active?: boolean;
  testId?: string;
  title?: string;
  tipAlign?: IconTipAlign;
  onClick?: (event: Event) => void;
};

export function DigStartButton({
  active = false,
  testId = "stream-dig-start",
  title = t("digging.start"),
  tipAlign = "center",
  onClick,
}: DigStartButtonProps) {
  if (active) {
    return (
      <IconTip align={tipAlign} label={t("digging.active.tip")}>
        <span
          class="dig-act is-active"
          data-testid="stream-dig-active"
          aria-label={t("digging.active.label")}
          title={t("digging.active.tip")}
        >
          <DigShovelIcon />
        </span>
      </IconTip>
    );
  }
  return (
    <IconTip align={tipAlign} label={title}>
      <button
        type="button"
        class="dig-act"
        data-testid={testId}
        aria-label={title}
        title={title}
        onClick={onClick}
      >
        <DigShovelIcon />
      </button>
    </IconTip>
  );
}

type DigStopButtonProps = {
  testId?: string;
  title?: string;
  tipAlign?: IconTipAlign;
  onClick?: () => void;
};

export function DigStopButton({
  testId = "capture-digging-stop",
  title = t("digging.stop"),
  tipAlign = "center",
  onClick,
}: DigStopButtonProps) {
  return (
    <IconTip align={tipAlign} label={title}>
      <button
        type="button"
        class="dig-act dig-act--stop"
        data-testid={testId}
        aria-label={title}
        title={title}
        onClick={onClick}
      >
        <DigCancelIcon />
      </button>
    </IconTip>
  );
}

type DigClearViaButtonProps = {
  testId?: string;
  title?: string;
  tipAlign?: IconTipAlign;
  onClick?: (event: Event) => void;
};

export function DigClearViaButton({
  testId = "stream-clear-found-via",
  title = t("stream.via.clear"),
  tipAlign = "center",
  onClick,
}: DigClearViaButtonProps) {
  return (
    <IconTip align={tipAlign} label={title}>
      <button
        type="button"
        class="dig-act dig-act--fill"
        data-testid={testId}
        aria-label={title}
        title={title}
        onClick={onClick}
      >
        <DigFillIcon />
      </button>
    </IconTip>
  );
}
