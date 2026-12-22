import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ja } from "../../src/i18n/ja.ts";

test("inspector copy avoids internal words and unused danger hints", () => {
  assert.equal(ja["inspector.tag.label"], "タグ");
  assert.equal(ja["inspector.body.placeholder"], "＋ 本文を書く");
  assert.match(ja["inspector.multi.hint"], /カード/);
  assert.doesNotMatch(ja["inspector.multi.hint"], /糊付け帯|紙クリック/);
  assert.doesNotMatch(ja["inspector.tag.placeholder"], /整理/);
});

test("inspector source keeps confirm-delete and drops the quick-edit eyebrow", () => {
  const source = readFileSync(new URL("../../ui/inspector.tsx", import.meta.url), "utf8");
  assert.match(source, /CardDeleteControl/);
  assert.match(source, /inspector-body/);
  assert.doesNotMatch(source, /inspector\.eyebrow/);
  assert.doesNotMatch(source, /inspector\.storyWhen\.hint/);
  assert.match(source, /data-testid="card-delete"/);
  assert.doesNotMatch(source, /class="inspector__danger"\s+data-testid="card-delete"/);
});
