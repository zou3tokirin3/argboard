import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const styles = readFileSync(
  new URL("../../ui/styles.css", import.meta.url),
  "utf8",
);

test("save status dot uses distinct background color for saved, saving and error", () => {
  assert.match(
    styles,
    /\.save-status::before \{[^}]*background: var\(--ok\);/s,
  );
  assert.match(
    styles,
    /\.save-status\.is-saving::before \{[^}]*background: var\(--warn\);/s,
  );
  assert.match(
    styles,
    /\.save-status\.is-error::before \{[^}]*background: var\(--danger\);/s,
  );
  assert.doesNotMatch(
    styles,
    /\.save-status\.is-(?:saving|error)::before \{[^}]*color:/s,
  );
});
