import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { expect, test } from "@playwright/test";

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as net.AddressInfo;
      server.close(() => resolve(addr.port));
    });
  });
}

const sampleProject = {
  version: 1,
  id: "sample-export",
  name: "灯台の声・調査ボード",
  createdAt: 1,
  cards: [
    {
      id: "poster",
      title: "駅前のポスターに謎のQRコード",
      body: "改札前の黒いポスター。QRの先は日記サイトらしい。",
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
  ],
  links: [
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
  ],
  boards: [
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
  ],
};

test("markdown export menu works and mermaid parses", async ({ page }) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const outDir = path.join(process.cwd(), "test-results");
  fs.mkdirSync(outDir, { recursive: true });

  try {
    await expect
      .poll(async () => (await fetch(origin).catch(() => null))?.ok)
      .toBe(true);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForSelector('[data-testid="capture-input"]');
    await page.evaluate(async (project) => {
      const api = (
        globalThis as typeof globalThis & {
          __argboardTest?: {
            importProjectFromText: (text: string) => Promise<unknown>;
          };
        }
      ).__argboardTest;
      if (!api) throw new Error("Test hooks were not installed");
      await api.importProjectFromText(JSON.stringify(project));
    }, sampleProject);

    await page.getByTestId("project-menu-toggle").click();
    await expect(page.getByTestId("export-markdown-btn")).toBeVisible();
    await page.screenshot({
      path: path.join(outDir, "export-markdown-menu-1280.png"),
    });

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("export-markdown-btn").click();
    const download = await downloadPromise;
    const mdPath = path.join(outDir, "export-markdown-sample.md");
    await download.saveAs(mdPath);
    const markdown = fs.readFileSync(mdPath, "utf8");
    expect(markdown).toMatch(/^# 灯台の声・調査ボード/m);
    expect(markdown).toContain("要検討: 日付が合わない");
    expect(markdown).toContain("発見元:");
    expect(markdown).toContain("画像は含みません。");
    expect(markdown).toContain("未配置（発見）:");
    expect(download.suggestedFilename()).toMatch(/\.md$/);

    const mermaid = markdown.split("```mermaid\n")[1]?.split("\n```")[0];
    expect(mermaid).toBeTruthy();
    await page.addScriptTag({
      url: "https://cdn.jsdelivr.net/npm/mermaid@11.6.0/dist/mermaid.min.js",
    });
    const parseError = await page.evaluate(async (source) => {
      const mermaidApi = (
        globalThis as typeof globalThis & {
          mermaid?: { parse: (text: string) => Promise<unknown> };
        }
      ).mermaid;
      if (!mermaidApi) return "mermaid did not load";
      try {
        await mermaidApi.parse(source);
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    }, mermaid);
    expect(parseError).toBeNull();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("project-menu-toggle").click();
    await expect(page.getByTestId("export-markdown-btn")).toBeVisible();
    await page.screenshot({
      path: path.join(outDir, "export-markdown-menu-390.png"),
    });
  } finally {
    server.kill();
  }
});
