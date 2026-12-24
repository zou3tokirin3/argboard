import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ja } from "../../src/i18n/ja.ts";

test("inspector copy avoids internal words and unused danger hints", () => {
  assert.equal(ja["inspector.tag.label"], "タグ");
  assert.equal(ja["inspector.body.placeholder"], "メモを書く");
  assert.equal(ja["inspector.label"], "詳細");
  assert.equal(ja["inspector.eyebrow"], "詳細");
  assert.equal(ja["inspector.url.placeholder"], "出典URLを書く");
  assert.equal(ja["inspector.ogp.title"], "ページからタイトルを取得");
  assert.match(ja["inspector.multi.hint"], /カード/);
  assert.doesNotMatch(ja["inspector.multi.hint"], /糊付け帯|紙クリック/);
  assert.doesNotMatch(ja["inspector.tag.placeholder"], /整理/);
  assert.equal(ja["inspector.tag.organize.label"], "タグを整理");
  assert.equal(ja["inspector.storyWhen.placeholder"], "作中時間 例 8:30〜13:00");
  assert.equal(ja["capture.storyTime.label"], "作中時間");
  assert.equal(ja["inspector.image.empty"], "スクショを付ける");
  assert.equal(ja["inspector.card.delete.confirm"], "「{title}」を消しますか？");
  assert.equal(ja["inspector.card.delete.many.confirm"], "選んだ{count}枚を消しますか？");
});

test("inspector source keeps confirm-delete and drops the quick-edit eyebrow", () => {
  const source = readFileSync(new URL("../../ui/inspector.tsx", import.meta.url), "utf8");
  assert.match(source, /CardDeleteControl/);
  assert.match(source, /inspector-body/);
  assert.doesNotMatch(source, /inspector\.eyebrow/);
  assert.doesNotMatch(source, /inspector\.storyWhen\.hint/);
  assert.match(source, /data-testid="card-delete"/);
  assert.match(source, /data-testid="inspector-tag-organize"/);
  assert.match(source, /pendingCardDeleteIds/);
  assert.match(source, /ResizeObserver/);
  assert.doesNotMatch(source, /class="inspector__danger"\s+data-testid="card-delete"/);
});

test("delete confirm clears when the phone inspector hides and keeps buttons on their own row", () => {
  const main = readFileSync(new URL("../../ui/main.tsx", import.meta.url), "utf8");
  const inspector = readFileSync(new URL("../../ui/inspector.tsx", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../../ui/styles.css", import.meta.url), "utf8");
  assert.match(main, /if \(!phoneInspectorShown\) pendingCardDeleteIds\.value = \[\];/);
  assert.match(inspector, /ref=\{confirmRef\}/);
  assert.match(inspector, /confirmRef\.current\?\.scrollIntoView\(\{ block: "nearest" \}\)/);
  assert.match(inspector, /class="inspector__delete-actions"/);
  assert.match(styles, /\.inspector__delete-confirm > span \{[^}]*flex: 1 0 100%;/s);
  assert.match(styles, /\.inspector__delete-confirm > span \{[^}]*-webkit-line-clamp: 2;/s);
  assert.match(styles, /\.inspector__delete-actions \{[^}]*display: flex;/s);
});
