import assert from "node:assert/strict";
import { test } from "node:test";
import { projectToMarkdown } from "../../ui/export-markdown.ts";
import { createEmptyProject } from "../../ui/project.ts";
import type { Project } from "../../ui/types.ts";

function sampleProject(): Project {
  const project = createEmptyProject("灯台の声・調査ボード", 1);
  project.cards = [
    {
      id: "poster",
      title: '駅前のポスターに謎のQRコード "引用" [枠] | 糸',
      body: "改札前の黒いポスター。\n```\nQR\n```",
      url: "https://example.com/poster",
      tags: ["ポスター", "駅前"],
      storyWhen: "Day1 08:30",
      foundAt: 1,
    },
    {
      id: "diary",
      title: "QR先のページ『灯台守の日記』",
      foundVia: "poster",
      foundAt: 2,
    },
    {
      id: "when",
      title: "ポスターは事件当日に貼られた",
      role: "thought",
      outcome: "open",
      body: "QRのドメイン取得日とポスターの日付が近い。",
      storyWhen: "Day1 13:00",
      storyUntil: "14:00",
      tags: ["仮説"],
      foundAt: 3,
    },
    {
      id: "author",
      title: "日記の作者は元灯台守",
      role: "thought",
      outcome: "held",
      foundAt: 4,
    },
    {
      id: "memo",
      title: "商店街の掲示板に同じ字のメモ",
      foundAt: 5,
    },
  ];
  project.links = [
    {
      id: "l1",
      from: "poster",
      to: "diary",
      label: "QRの先",
      kind: "connects",
      createdAt: 1,
    },
    {
      id: "l2",
      from: "poster",
      to: "when",
      label: "ポスターから推測",
      kind: "connects",
      createdAt: 1,
    },
    {
      id: "l3",
      from: "diary",
      to: "author",
      label: "日記の主",
      kind: "connects",
      createdAt: 1,
    },
    {
      id: "l4",
      from: "when",
      to: "diary",
      label: "日付が合わない",
      kind: "contradicts",
      createdAt: 1,
    },
    {
      id: "l5",
      from: "when",
      to: "author",
      label: "似た書き方",
      kind: "connects",
      createdAt: 1,
    },
  ];
  project.boards = [
    {
      id: "main-board",
      name: "メインボード",
      cardIds: ["poster", "diary", "when", "author"],
      positions: {
        poster: { x: 40, y: 50 },
        when: { x: 40, y: 220 },
        diary: { x: 580, y: 50 },
        author: { x: 580, y: 220 },
      },
      frames: [
        {
          id: "f1",
          title: "駅前・ポスター周辺",
          x: 20,
          y: 20,
          w: 500,
          h: 400,
        },
        {
          id: "f2",
          title: "日記サイト",
          x: 560,
          y: 20,
          w: 500,
          h: 400,
        },
      ],
    },
  ];
  return project;
}

test("markdown export uses screen words and omits coordinates and image ids", () => {
  const markdown = projectToMarkdown(sampleProject());
  assert.match(markdown, /^# 灯台の声・調査ボード/m);
  assert.match(markdown, /## つながり/);
  assert.match(markdown, /## カードの中身/);
  assert.match(markdown, /発見: 駅前のポスター/);
  assert.match(markdown, /考察: ポスターは事件当日に貼られた（未検証）/);
  assert.match(markdown, /考察: 日記の作者は元灯台守（採用）/);
  assert.match(markdown, /未配置: 商店街の掲示板に同じ字のメモ/);
  assert.match(markdown, /subgraph f0\["枠: 駅前・ポスター周辺"\]/);
  assert.match(markdown, /要検討: 日付が合わない/);
  assert.match(markdown, /出どころ: 駅前のポスター/);
  assert.match(markdown, /画像は含みません。/);
  assert.doesNotMatch(markdown, /held|contradicts|foundVia|"x":/);
  assert.doesNotMatch(markdown, /"poster"|local-media/);
});

test("special characters in titles, labels and bodies stay inside mermaid and markdown", () => {
  const markdown = projectToMarkdown(sampleProject());
  const mermaid = markdown.split("```mermaid\n")[1]?.split("\n```")[0] ?? "";
  assert.equal(mermaid.includes("```"), false);
  assert.equal(mermaid.includes("\n```"), false);
  assert.match(mermaid, /#quot;/);
  assert.match(mermaid, /#91;/);
  assert.match(mermaid, /#124;/);
  assert.match(markdown, /```/);
  assert.doesNotMatch(markdown.split("## カードの中身")[1] ?? "", /^```$/m);
});

test("empty boards, cards and links still produce a document", () => {
  const empty = createEmptyProject("空のケース", 1);
  const markdown = projectToMarkdown(empty);
  assert.match(markdown, /^# 空のケース/m);
  assert.match(markdown, /flowchart LR/);
  assert.match(markdown, /画像は含みません。/);

  const noLinks = sampleProject();
  noLinks.links = [];
  const noLinkMarkdown = projectToMarkdown(noLinks);
  assert.match(noLinkMarkdown, /flowchart LR/);
  assert.doesNotMatch(noLinkMarkdown, /-->/);

  const noBoards = sampleProject();
  noBoards.boards = [];
  const noBoardMarkdown = projectToMarkdown(noBoards);
  assert.match(noBoardMarkdown, /未配置: /);
});

test("overlapping and nested frames keep every card once", () => {
  const project = sampleProject();
  project.boards[0]!.frames = [
    { id: "outer", title: "外側", x: 0, y: 0, w: 900, h: 500 },
    { id: "inner", title: "内側", x: 20, y: 20, w: 500, h: 400 },
    { id: "overlap", title: "重なり", x: 200, y: 20, w: 500, h: 400 },
  ];
  const markdown = projectToMarkdown(project);
  const mermaid = markdown.split("```mermaid\n")[1]?.split("\n```")[0] ?? "";
  const posterNodes = mermaid.match(/発見: 駅前のポスター/g) ?? [];
  assert.equal(posterNodes.length, 1);
  assert.match(mermaid, /subgraph f0\["枠: 外側"\]/);
  assert.match(mermaid, /subgraph f1\["枠: 内側"\]/);
  assert.match(mermaid, /subgraph f2\["枠: 重なり"\]/);
});

test("multiple boards each get a flowchart", () => {
  const project = sampleProject();
  project.boards.push({
    id: "second",
    name: "別ボード",
    cardIds: ["memo"],
    positions: { memo: { x: 40, y: 40 } },
  });
  const markdown = projectToMarkdown(project);
  assert.match(markdown, /### メインボード/);
  assert.match(markdown, /### 別ボード/);
  assert.equal((markdown.match(/```mermaid/g) ?? []).length, 2);
});
