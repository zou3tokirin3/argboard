import * as cp from "node:child_process";
import * as net from "node:net";
import { expect, type Page, test } from "@playwright/test";

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as net.AddressInfo;
      server.close(() => resolve(addr.port));
    });
  });
}

async function waitForServer(origin: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${origin}/`);
      if (res.ok) return;
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Local server did not become ready");
}

async function withServer(run: (origin: string) => Promise<void>) {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  try {
    await waitForServer(origin);
    await run(origin);
  } finally {
    server.kill();
  }
}

type CardState = {
  id: string;
  title: string;
  storyWhen?: string;
  storyUntil?: string;
};

async function cards(page: Page): Promise<CardState[]> {
  return page.evaluate(() => {
    const api = (
      globalThis as typeof globalThis & {
        __argboardTest?: { getState: () => { cards: CardState[] } };
      }
    ).__argboardTest;
    return api?.getState().cards ?? [];
  });
}

async function openApp(page: Page, origin: string) {
  await page.addInitScript(() => {
    localStorage.setItem("argboard.installTipDismissed", "1");
  });
  await page.goto(`${origin}/?test=1`);
  await page.waitForSelector('[data-testid="capture-input"]');
}

test("PC capture records one story-time field and keeps dates intact", async ({
  page,
}) => {
  await withServer(async (origin) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await openApp(page, origin);

    await expect(page.getByTestId("capture-story-when")).toBeVisible();
    await expect(page.getByTestId("capture-story-toggle")).toHaveCount(0);

    await page.getByTestId("capture-input").fill("公衆電話");
    await page.getByTestId("capture-story-when").fill("8:30〜13:00");
    await page.getByTestId("capture-input").press("Enter");
    await expect
      .poll(async () => (await cards(page)).find((card) => card.title === "公衆電話"))
      .toMatchObject({ storyWhen: "8:30", storyUntil: "13:00" });
    await expect(
      page.locator(".stream-card__story-when").filter({ hasText: "8:30〜13:00" }),
    ).toBeVisible();

    await page.getByTestId("capture-input").fill("日付だけ");
    await page.getByTestId("capture-story-when").fill("2026-03-05");
    await page.getByTestId("capture-input").press("Enter");
    await expect
      .poll(async () => (await cards(page)).find((card) => card.title === "日付だけ"))
      .toMatchObject({ storyWhen: "2026-03-05" });
    expect(
      (await cards(page)).find((card) => card.title === "日付だけ")?.storyUntil,
    ).toBeUndefined();

    await page.getByTestId("capture-input").fill("終わりだけ");
    await page.getByTestId("capture-story-when").fill("〜翌2:00");
    await page.getByTestId("capture-input").press("Enter");
    await expect
      .poll(async () => (await cards(page)).find((card) => card.title === "終わりだけ"))
      .toMatchObject({ storyUntil: "翌2:00" });
    await expect(
      page.locator(".stream-card__story-when").filter({ hasText: "〜翌2:00" }),
    ).toBeVisible();
  });
});

test("switching case clears a half-typed story time", async ({ page }) => {
  await withServer(async (origin) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await openApp(page, origin);
    const firstId = await page.evaluate(() => {
      const api = (
        globalThis as typeof globalThis & {
          __argboardTest?: { getState: () => { id: string } };
        }
      ).__argboardTest;
      return api?.getState().id ?? "";
    });
    expect(firstId).not.toBe("");

    await page.getByTestId("capture-input").fill("混入チェック");
    await page.getByTestId("capture-story-when").fill("12:00〜13:00");

    await page.evaluate(async () => {
      const api = (
        globalThis as typeof globalThis & {
          __argboardTest?: { createProject: (name: string) => Promise<unknown> };
        }
      ).__argboardTest;
      await api?.createProject("別ケース");
    });

    await expect(page.getByTestId("capture-story-when")).toHaveValue("");
    await page.getByTestId("capture-input").fill("次のケースの手がかり");
    await page.getByTestId("capture-input").press("Enter");
    await expect
      .poll(async () =>
        (await cards(page)).find((card) => card.title === "次のケースの手がかり"),
      )
      .toMatchObject({ title: "次のケースの手がかり" });
    const recorded = (await cards(page)).find(
      (card) => card.title === "次のケースの手がかり",
    );
    expect(recorded?.storyWhen).toBeUndefined();
    expect(recorded?.storyUntil).toBeUndefined();

    await page.evaluate(async (projectId: string) => {
      const api = (
        globalThis as typeof globalThis & {
          __argboardTest?: { switchProject: (id: string) => Promise<void> };
        }
      ).__argboardTest;
      await api?.switchProject(projectId);
    }, firstId);
    await expect(page.getByTestId("capture-story-when")).toHaveValue("");
  });
});

test("IME confirm Enter does not record from the story-time field", async ({
  page,
}) => {
  await withServer(async (origin) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await openApp(page, origin);
    await page.getByTestId("capture-input").fill("変換中の記録");
    const story = page.getByTestId("capture-story-when");
    await story.fill("夜");
    await story.dispatchEvent("compositionstart", { data: "よる" });
    await story.dispatchEvent("keydown", {
      key: "Enter",
      isComposing: true,
      keyCode: 229,
    });
    await page.waitForTimeout(200);
    expect(
      (await cards(page)).some((card) => card.title === "変換中の記録"),
    ).toBe(false);
    await story.dispatchEvent("compositionend", { data: "夜" });
    await page.getByTestId("capture-input").press("Enter");
    await expect
      .poll(async () =>
        (await cards(page)).some((card) => card.title === "変換中の記録"),
      )
      .toBe(true);
  });
});

test("inspector one field keeps saved values that contain a separator", async ({
  page,
}) => {
  await withServer(async (origin) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await openApp(page, origin);
    await page.evaluate(async () => {
      const api = (
        globalThis as typeof globalThis & {
          __argboardTest: {
            importProjectFromText: (text: string) => Promise<unknown>;
            setAppMode: (mode: string) => Promise<void>;
            selectSingleCard: (id: string) => void;
          };
        }
      ).__argboardTest;
      await api.importProjectFromText(
        JSON.stringify({
          version: 1,
          id: "story-sep",
          name: "区切り入り",
          createdAt: 1,
          cards: [
            {
              id: "sep",
              title: "区切り入りの値",
              foundAt: 1,
              storyWhen: "8:30〜13:00",
            },
          ],
          links: [],
          boards: [
            {
              id: "main-board",
              name: "メインボード",
              cardIds: ["sep"],
              positions: { sep: { x: 40, y: 40 } },
            },
          ],
        }),
      );
      await api.setAppMode("contemplate");
      api.selectSingleCard("sep");
    });
    const field = page.getByTestId("inspector-story-when");
    await expect(field).toHaveValue("8:30〜13:00");
    await field.focus();
    await field.press("Enter");
    await page.waitForTimeout(200);
    const saved = (await cards(page)).find((card) => card.id === "sep");
    expect(saved?.storyWhen).toBe("8:30〜13:00");
    expect(saved?.storyUntil).toBeUndefined();
  });
});

for (const screen of [
  { name: "412x839", width: 412, height: 839 },
  { name: "360x740", width: 360, height: 740 },
  { name: "740x360", width: 740, height: 360 },
] as const) {
  test(`${screen.name}: clock button opens one story-time field and keeps a chip`, async ({
    browser,
  }) => {
    await withServer(async (origin) => {
      const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      try {
        await openApp(page, origin);
        if (await page.getByTestId("side-close").isVisible()) {
          await page.getByTestId("side-close").tap();
        }
        await expect(page.getByTestId("capture-input")).toBeVisible();
        await expect(page.getByTestId("capture-story-toggle")).toBeVisible();
        await expect(page.getByTestId("capture-story-when")).toBeHidden();
        await page.getByTestId("capture-story-toggle").tap();
        await expect(page.getByTestId("capture-story-when")).toBeVisible();
        const clockBox = await page.getByTestId("capture-story-toggle").boundingBox();
        const keyBox = await page.getByTestId("capture-keyword-btn").boundingBox();
        expect(clockBox).not.toBeNull();
        expect(keyBox).not.toBeNull();
        expect(Math.abs((clockBox?.y ?? 0) - (keyBox?.y ?? 0))).toBeLessThan(8);
        await expect(page.getByTestId("capture-story-when")).toHaveAttribute(
          "placeholder",
          "作中時間 例 8:30〜13:00",
        );
        await page.getByTestId("capture-input").fill("非常口の番号");
        await page.getByTestId("capture-story-when").fill("8:30〜13:00");
        await page.getByTestId("capture-story-toggle").tap();
        await expect(page.getByTestId("capture-story-when")).toBeHidden();
        await expect(page.getByTestId("capture-story-chip")).toHaveText(
          "作中 8:30〜13:00",
        );
        await page.getByTestId("capture-input").press("Enter");
        await expect
          .poll(async () =>
            (await cards(page)).find((card) => card.title === "非常口の番号"),
          )
          .toMatchObject({ storyWhen: "8:30", storyUntil: "13:00" });
      } finally {
        await context.close();
      }
    });
  });
}
