export const TABLE_COLUMN_IDS = [
  "title",
  "role",
  "outcome",
  "tags",
  "body",
  "url",
  "when",
  "image",
  "foundAt",
  "via",
  "links",
  "frame",
  "placed",
] as const;

export type TableColumnId = (typeof TABLE_COLUMN_IDS)[number];

export const TABLE_COLUMNS_KEY = "argboard.tableColumns";

export const DEFAULT_TABLE_COLUMNS: readonly TableColumnId[] = [
  "title",
  "role",
  "outcome",
  "tags",
  "body",
  "url",
  "when",
  "image",
  "foundAt",
];

export type ColumnStore = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

function browserStore(): ColumnStore | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function isTableColumnId(value: string): value is TableColumnId {
  return (TABLE_COLUMN_IDS as readonly string[]).includes(value);
}

/** Title always stays. Unknown ids are dropped. Empty or broken data uses the default. */
export function normalizeTableColumns(raw: unknown): TableColumnId[] {
  const wanted = new Set<TableColumnId>(["title"]);
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" && isTableColumnId(item)) wanted.add(item);
    }
  }
  if (wanted.size === 1 && !Array.isArray(raw)) {
    for (const id of DEFAULT_TABLE_COLUMNS) wanted.add(id);
  }
  return TABLE_COLUMN_IDS.filter((id) => wanted.has(id));
}

export function readStoredTableColumns(
  store: ColumnStore | null = browserStore(),
): TableColumnId[] {
  if (!store) return [...DEFAULT_TABLE_COLUMNS];
  try {
    const text = store.getItem(TABLE_COLUMNS_KEY);
    if (text == null || text === "") return [...DEFAULT_TABLE_COLUMNS];
    return normalizeTableColumns(JSON.parse(text) as unknown);
  } catch {
    return [...DEFAULT_TABLE_COLUMNS];
  }
}

export function writeStoredTableColumns(
  columns: readonly TableColumnId[],
  store: ColumnStore | null = browserStore(),
) {
  if (!store) return;
  try {
    store.setItem(
      TABLE_COLUMNS_KEY,
      JSON.stringify(normalizeTableColumns(columns)),
    );
  } catch {
    // Quota or private mode: keep the choice for this session only.
  }
}

export function toggleTableColumn(
  columns: readonly TableColumnId[],
  id: TableColumnId,
  on: boolean,
): TableColumnId[] {
  if (id === "title") return normalizeTableColumns(columns);
  const next = new Set(columns);
  if (on) next.add(id);
  else next.delete(id);
  next.add("title");
  return TABLE_COLUMN_IDS.filter((column) => next.has(column));
}
