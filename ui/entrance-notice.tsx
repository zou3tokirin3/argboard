import { useEffect, useState } from "preact/hooks";
import { t } from "../src/i18n/index.ts";
import { hasUserRecords } from "./project.ts";
import { shouldShowEntranceNotice } from "./sharing-host.ts";
import {
  activeProjectId,
  exportProject,
  hasRecordsInAnyProject,
  project,
  projectSummaries,
} from "./state.ts";

const NEW_ENTRANCE_URL = "https://argboard.zou3tokirin3.workers.dev";
const DISMISSED_KEY = "argboard.entranceNoticeDismissed";

function wasDismissed(): boolean {
  try {
    return sessionStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function EntranceNotice() {
  const [dismissed, setDismissed] = useState(wasDismissed);
  const [anyRecords, setAnyRecords] = useState(false);
  const activeId = activeProjectId.value;
  const current = project.value;
  const currentHasRecords = current ? hasUserRecords(current) : false;

  useEffect(() => {
    if (!shouldShowEntranceNotice(location.hostname, location.protocol)) return;
    let cancelled = false;
    void hasRecordsInAnyProject()
      .then((hasRecords) => {
        if (!cancelled) setAnyRecords(hasRecords);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  if (!shouldShowEntranceNotice(location.hostname, location.protocol)) {
    return null;
  }
  if (dismissed) return null;

  const hasRecords = currentHasRecords || anyRecords;
  const multipleProjects = projectSummaries.value.length > 1;

  return (
    <div
      class="install-tip entrance-notice"
      role="status"
      data-testid="entrance-notice"
    >
      <div class="entrance-notice__text">
        <p data-testid="entrance-notice-text">
          {hasRecords
            ? t("main.entrance.withRecords")
            : t("main.entrance.empty")}
        </p>
        {hasRecords && multipleProjects ? (
          <p data-testid="entrance-notice-multiple">
            {t("main.entrance.multipleProjects")}
          </p>
        ) : null}
      </div>
      <div class="entrance-notice__actions">
        <a
          href={NEW_ENTRANCE_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="entrance-notice-open"
        >
          {t("main.entrance.open")}
        </a>
        {hasRecords ? (
          <button
            type="button"
            data-testid="entrance-notice-export"
            onClick={() => void exportProject()}
          >
            {t("main.entrance.export")}
          </button>
        ) : null}
        <button
          type="button"
          data-testid="entrance-notice-close"
          onClick={() => {
            try {
              sessionStorage.setItem(DISMISSED_KEY, "1");
            } catch {
              // ignore quota / private mode
            }
            setDismissed(true);
          }}
        >
          {t("capture.close.label")}
        </button>
      </div>
    </div>
  );
}
