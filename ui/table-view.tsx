import { useEffect, useRef, useState } from "preact/hooks";
import { t } from "../src/i18n/index.ts";
import { ColumnsIcon, CopyIcon } from "./icons.tsx";
import { project } from "./state.ts";
import {
  readStoredTableColumns,
  TABLE_COLUMN_IDS,
  type TableColumnId,
  toggleTableColumn,
  writeStoredTableColumns,
} from "./table-columns.ts";
import { buildTableRecords, tableColumnLabel } from "./table-rows.ts";
import { tableToTsv } from "./table-tsv.ts";

function isHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value);
}

export function TableView() {
  const current = project.value;
  const records = current ? buildTableRecords(current) : [];
  const [columns, setColumns] = useState<TableColumnId[]>(() =>
    readStoredTableColumns(),
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pickerOpen) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (pickerRef.current?.contains(target)) return;
      setPickerOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPickerOpen(false);
    };
    globalThis.addEventListener("pointerdown", onPointer);
    globalThis.addEventListener("keydown", onKey);
    return () => {
      globalThis.removeEventListener("pointerdown", onPointer);
      globalThis.removeEventListener("keydown", onKey);
    };
  }, [pickerOpen]);

  useEffect(() => {
    if (!toast) return;
    const timer = globalThis.setTimeout(() => setToast(null), 2400);
    return () => globalThis.clearTimeout(timer);
  }, [toast]);

  const setColumn = (id: TableColumnId, on: boolean) => {
    const next = toggleTableColumn(columns, id, on);
    setColumns(next);
    writeStoredTableColumns(next);
  };

  const copyTable = async () => {
    const headers = columns.map(tableColumnLabel);
    const rows = records.map((row) => columns.map((id) => row.values[id]));
    try {
      await navigator.clipboard.writeText(tableToTsv(headers, rows));
      setToast(t("table.copied"));
    } catch {
      setToast(t("table.copy.failed"));
    }
  };

  return (
    <section class="table-view" data-testid="table-view">
      <div class="table-view__bar">
        <h2>{t("table.heading")}</h2>
        <span class="table-view__count">
          {t("stream.count", { count: records.length })}
        </span>
        <span class="table-view__spacer" />
        <div class="table-view__ops" ref={pickerRef}>
          <button
            type="button"
            class={`table-view__btn${pickerOpen ? " is-on" : ""}`}
            data-testid="table-columns"
            aria-expanded={pickerOpen}
            onClick={() => setPickerOpen((open) => !open)}
          >
            <ColumnsIcon />
            {t("table.columns.label")}
          </button>
          <button
            type="button"
            class="table-view__btn"
            data-testid="table-copy"
            onClick={() => void copyTable()}
          >
            <CopyIcon />
            {t("table.copy")}
          </button>
          {pickerOpen ? (
            <div
              class="table-view__pop"
              data-testid="table-columns-pop"
              role="group"
              aria-label={t("table.columns.label")}
            >
              {TABLE_COLUMN_IDS.map((id) => (
                <label key={id}>
                  <input
                    type="checkbox"
                    data-testid={`table-col-${id}`}
                    checked={columns.includes(id)}
                    disabled={id === "title"}
                    onChange={(event) =>
                      setColumn(id, (event.target as HTMLInputElement).checked)
                    }
                  />
                  {tableColumnLabel(id)}
                </label>
              ))}
              <p>{t("table.columns.hint")}</p>
            </div>
          ) : null}
        </div>
      </div>
      <div class="table-view__scroll" data-testid="table-scroll">
        {records.length === 0 ? (
          <p class="table-view__empty">{t("table.empty")}</p>
        ) : (
          <table class="card-table" data-testid="card-table">
            <thead>
              <tr>
                {columns.map((id) => (
                  <th key={id} class={`card-table__col card-table__col--${id}`}>
                    {tableColumnLabel(id)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {records.map((row) => (
                <tr
                  key={row.id}
                  class={row.thought ? "is-thought" : undefined}
                  data-testid="table-row"
                >
                  {columns.map((id) => (
                    <td
                      key={id}
                      class={`card-table__col card-table__col--${id}`}
                    >
                      {id === "tags" ? (
                        row.tags.map((tag) => (
                          <span key={tag} class="card-table__tag">
                            #{tag}
                          </span>
                        ))
                      ) : id === "outcome" && row.values.outcome ? (
                        <span
                          class={`card-table__outcome card-table__outcome--${row.outcome}`}
                        >
                          {row.values.outcome}
                        </span>
                      ) : id === "url" && isHttpUrl(row.values.url) ? (
                        <a
                          href={row.values.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {row.values.url}
                        </a>
                      ) : (
                        row.values[id]
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p class="table-view__hint">{t("table.scroll.hint")}</p>
      {toast ? (
        <div class="table-view__toast" role="status" data-testid="table-toast">
          {toast}
        </div>
      ) : null}
    </section>
  );
}
