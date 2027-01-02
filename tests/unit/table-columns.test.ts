import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_TABLE_COLUMNS,
  normalizeTableColumns,
  readStoredTableColumns,
  TABLE_COLUMNS_KEY,
  toggleTableColumn,
  writeStoredTableColumns,
} from "../../ui/table-columns.ts";

test("column prefs always keep title and drop unknown ids", () => {
  assert.deepEqual(normalizeTableColumns(["body", "secret", "title"]), [
    "title",
    "body",
  ]);
  assert.deepEqual(normalizeTableColumns(null), [...DEFAULT_TABLE_COLUMNS]);
  assert.equal(normalizeTableColumns(["title"]).includes("title"), true);
});

test("toggle cannot hide title and keeps catalog order", () => {
  const hidden = toggleTableColumn(DEFAULT_TABLE_COLUMNS, "body", false);
  assert.equal(hidden.includes("body"), false);
  assert.equal(hidden[0], "title");
  const restored = toggleTableColumn(hidden, "via", true);
  assert.deepEqual(restored.slice(-1), ["via"]);
  assert.deepEqual(toggleTableColumn(hidden, "title", false), hidden);
});

test("column prefs stay in local storage, not in project data", () => {
  const memory = new Map<string, string>();
  const store = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => {
      memory.set(key, value);
    },
  };
  writeStoredTableColumns(["title", "url", "via"], store);
  assert.equal(memory.has(TABLE_COLUMNS_KEY), true);
  assert.deepEqual(readStoredTableColumns(store), ["title", "url", "via"]);
  assert.deepEqual(
    readStoredTableColumns({ getItem: () => "{", setItem() {} }),
    [...DEFAULT_TABLE_COLUMNS],
  );
});
