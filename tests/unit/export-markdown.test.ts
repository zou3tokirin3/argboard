import assert from "node:assert/strict";
import { test } from "node:test";
import { en } from "../../src/i18n/en.ts";
import { createTranslator } from "../../src/i18n/index.ts";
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

function mermaidBlocks(markdown: string): string[] {
  return [...markdown.matchAll(/```mermaid\n([\s\S]*?)\n```/g)].map(
    (match) => match[1] ?? "",
  );
}

test("markdown export uses screen words and omits coordinates and image ids", () => {
  const markdown = projectToMarkdown(sampleProject());
  assert.match(markdown, /^# 灯台の声・調査ボード/m);
  assert.match(markdown, /## つながり/);
  assert.match(markdown, /## カードの中身/);
  assert.match(markdown, /発見: 駅前のポスター/);
  assert.match(markdown, /考察: ポスターは事件当日に貼られた（未検証）/);
  assert.match(markdown, /考察: 日記の作者は元灯台守（採用）/);
  assert.match(markdown, /未配置（発見）: 商店街の掲示板に同じ字のメモ/);
  assert.match(markdown, /subgraph f0\["枠: 駅前・ポスター周辺"\]/);
  assert.match(markdown, /要検討: 日付が合わない/);
  assert.match(markdown, /作中時間: Day1 08:30/);
  assert.match(markdown, /作中時間: Day1 13:00〜14:00/);
  assert.match(markdown, /発見元: 駅前のポスター/);
  assert.match(markdown, /画像は含みません。/);
  assert.doesNotMatch(markdown, /held|contradicts|foundVia|"x":/);
  assert.doesNotMatch(markdown, /"poster"|local-media/);
  assert.doesNotMatch(markdown, /作中の時間|出どころ/);
});

test("special characters in titles, labels and bodies stay inside mermaid and markdown", () => {
  const markdown = projectToMarkdown(sampleProject());
  const mermaid = mermaidBlocks(markdown)[0] ?? "";
  assert.equal(mermaid.includes("```"), false);
  assert.match(mermaid, /#quot;/);
  assert.match(mermaid, /#91;/);
  assert.match(mermaid, /#124;/);
  assert.match(markdown, /````\n改札前の黒いポスター。\n```\nQR\n```\n````/);
  assert.equal(markdown.includes("'''"), false);
});

test("review cases keep later cards visible and preserve raw text", () => {
  const project = createEmptyProject(
    "題名 <script>alert(1)</script> [click](https://evil.example)",
    1,
  );
  project.cards = [
    {
      id: "tilde",
      title: "A ``` B",
      body: "文\n~~~\ncode\n~~~\n終わり\n```\nfence\n```",
      foundAt: 1,
    },
    {
      id: "html",
      title: "<b>bold</b> & < >",
      body: "<!-- hide\n## つながり\n<img src=x onerror=alert(1)>",
      foundAt: 2,
    },
    {
      id: "later",
      title: "後のカード",
      body: "残る本文",
      foundAt: 3,
    },
    {
      id: "unplaced-thought",
      title: "D unplaced",
      role: "thought",
      foundAt: 4,
    },
  ];
  project.links = [
    {
      id: "l",
      from: "tilde",
      to: "html",
      label: "<img src=x onerror=alert(1)> & <b>L</b>",
      kind: "connects",
      createdAt: 1,
    },
  ];
  project.boards[0]!.cardIds = ["tilde", "html", "later"];
  project.boards[0]!.positions = {
    tilde: { x: 10, y: 10 },
    html: { x: 260, y: 10 },
    later: { x: 10, y: 180 },
  };

  const markdown = projectToMarkdown(project);
  const mermaid = mermaidBlocks(markdown)[0] ?? "";

  assert.match(markdown, /### 発見: 後のカード/);
  assert.match(markdown, /### 未配置（考察）: D unplaced/);
  assert.match(markdown, /画像は含みません。/);
  assert.match(markdown, /### 発見: A \\`\\`\\` B/);
  assert.match(mermaid, /A #96;#96;#96; B/);
  assert.equal(markdown.includes("A ''' B"), false);
  assert.match(markdown, /```\nfence\n```/);
  assert.match(markdown, /~~~\ncode\n~~~/);
  assert.match(markdown, /<!-- hide/);
  assert.match(markdown, /## つながり\n<img src=x onerror=alert\(1\)>/);
  assert.match(
    markdown,
    /# 題名 &lt;script&gt;alert\\\(1\\\)&lt;\/script&gt; \\\[click\\\]\\\(https:\/\/evil\.example\\\)/,
  );
  assert.doesNotMatch(markdown, /<script>/);
  assert.doesNotMatch(markdown, /\[click\]\(https:\/\/evil\.example\)/);

  assert.match(mermaid, /#60;b#62;bold#60;\/b#62; #38; #60; #62;/);
  assert.match(
    mermaid,
    /#60;img src=x onerror=alert\(1\)#62; #38; #60;b#62;L#60;\/b#62;/,
  );
  assert.doesNotMatch(mermaid, /<b>|<script>|<img /);
});

test("URL lines keep the original address and stay safe when malformed", () => {
  const project = createEmptyProject("URL確認", 1);
  const original = "https://example.com/my-page?x=1&y=2#sec";
  project.cards = [
    {
      id: "ok",
      title: "普通のURL",
      url: original,
      foundAt: 1,
    },
    {
      id: "weird",
      title: "変なURL",
      url: "https://example.com/<x>\nnext?a=1&b=2",
      foundAt: 2,
    },
    {
      id: "later",
      title: "後のカード",
      foundAt: 3,
    },
  ];
  project.boards[0]!.cardIds = ["ok", "weird", "later"];
  project.boards[0]!.positions = {
    ok: { x: 10, y: 10 },
    weird: { x: 260, y: 10 },
    later: { x: 10, y: 180 },
  };
  const markdown = projectToMarkdown(project);
  assert.match(
    markdown,
    /- 出典URL: <https:\/\/example\.com\/my-page\?x=1&y=2#sec>/,
  );
  assert.equal(markdown.includes(original), true);
  assert.doesNotMatch(markdown, /my\\-page|&amp;y=2|\\#sec/);
  assert.match(markdown, /- 出典URL: `https:\/\/example\.com\/<x> next\?a=1&b=2`/);
  assert.match(markdown, /### 発見: 後のカード/);
  assert.match(markdown, /画像は含みません。/);
});

test("English export uses English punctuation and labels", () => {
  const project = createEmptyProject("Case board", 1);
  project.cards = [
    {
      id: "placed",
      title: "Poster",
      tags: ["poster", "station"],
      foundAt: 1,
    },
    {
      id: "hypo",
      title: "Hypo",
      role: "thought",
      outcome: "held",
      foundVia: "placed",
      foundAt: 2,
    },
  ];
  project.boards[0]!.cardIds = ["placed"];
  project.boards[0]!.positions = { placed: { x: 10, y: 10 } };
  const markdown = projectToMarkdown(project, createTranslator(en));
  assert.match(markdown, /Discovery: Poster/);
  assert.match(markdown, /Unplaced \(Thought\): Hypo \(Accepted\)/);
  assert.match(markdown, /Tags: poster, station/);
  assert.match(markdown, /Discovery origin: Poster/);
  assert.doesNotMatch(markdown, /[（）、]/);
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
  assert.match(noBoardMarkdown, /未配置（発見）: /);
});

test("overlapping and nested frames keep every card once", () => {
  const project = sampleProject();
  project.boards[0]!.frames = [
    { id: "outer", title: "外側", x: 0, y: 0, w: 900, h: 500 },
    { id: "inner", title: "内側", x: 20, y: 20, w: 500, h: 400 },
    { id: "overlap", title: "重なり", x: 200, y: 20, w: 500, h: 400 },
  ];
  const markdown = projectToMarkdown(project);
  const mermaid = mermaidBlocks(markdown)[0] ?? "";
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
