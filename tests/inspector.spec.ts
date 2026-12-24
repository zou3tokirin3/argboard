import * as cp from "node:child_process";
import * as net from "node:net";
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

const SEED = {
  version: 1,
  id: "insp-ui",
  name: "インスペクタ確認",
  createdAt: 1,
  cards: [
    {
      id: "heavy",
      title: "23:17の短波ラジオ 毎晩同じ時刻に流れる数字列の放送",
      role: "finding",
      body: "毎晩23:17ちょうどに、短波の周波数 6.998MHz で女性の声が数字列を読み上げる。",
      url: "https://example.com/forum/thread/1234567890/very-long-path-name-for-testing",
      tags: ["駅", "短波"],
      size: "l",
      foundAt: 1000,
      storyWhen: "23:17",
      storyUntil: "+20min",
    },
    {
      id: "thought",
      title: "17は集合時刻ではなく番号？",
      role: "thought",
      outcome: "open",
      body: "時刻、ロッカー、投稿IDに17が繰り返し現れる。",
      tags: ["17"],
      foundAt: 2000,
    },
    { id: "empty", title: "改札の看板", foundAt: 3000, tags: ["駅"] },
  ],
  links: [
    {
      id: "l1",
      from: "heavy",
      to: "thought",
      label: "B-17",
      kind: "connects",
      createdAt: 5,
    },
  ],
  boards: [
    {
      id: "main-board",
      name: "メインボード",
      cardIds: ["heavy", "thought", "empty"],
      positions: {
        heavy: { x: 60, y: 140 },
        thought: { x: 360, y: 140 },
        empty: { x: 60, y: 360 },
      },
    },
  ],
};

test("inspector keeps readable type, confirm-delete, and hides internal labels", async ({
  page,
}) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });

  try {
    await waitForServer(origin);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForFunction(() => window.__argboardTest?.getState()?.id);
    await page.evaluate(async (seed) => {
      const api = window.__argboardTest;
      await api.importProjectFromText(JSON.stringify(seed));
      await api.setAppMode("contemplate");
      api.selectSingleCard("heavy");
    }, SEED);

    const inspector = page.locator(".inspector");
    await expect(inspector).toBeVisible();
    await expect(inspector).toHaveAttribute("aria-label", "詳細");
    await expect(inspector.getByText("簡易編集")).toHaveCount(0);
    await expect(inspector.getByText("カード編集")).toHaveCount(0);
    await expect(inspector.getByText("壁時計")).toHaveCount(0);
    await expect(inspector.getByText("Delete キーでも削除できます")).toHaveCount(
      0,
    );
    await expect(page.locator(".ui-variant-badge")).toHaveCount(0);

    const titleSize = await page
      .getByTestId("inspector-title")
      .evaluate((el) => getComputedStyle(el).fontSize);
    const bodySize = await page
      .getByTestId("inspector-body")
      .evaluate((el) => getComputedStyle(el).fontSize);
    const urlSize = await page
      .getByTestId("inspector-url")
      .evaluate((el) => getComputedStyle(el).fontSize);
    expect(Number.parseFloat(titleSize)).toBeGreaterThanOrEqual(16);
    expect(Number.parseFloat(bodySize)).toBeGreaterThanOrEqual(15);
    expect(Number.parseFloat(urlSize)).toBeGreaterThanOrEqual(14);

    const order = await inspector.evaluate((root) => {
      const ids = [
        "inspector-title",
        "inspector-body",
        "inspector-tag-input",
        "inspector-story-when",
        "inspector-url",
        "inspector-image",
        "card-links",
        "inspector-dig-start",
        "card-delete",
      ];
      return ids.map((id) => {
        const el = root.querySelector(`[data-testid="${id}"]`);
        return el ? [...root.querySelectorAll("*")].indexOf(el) : -1;
      });
    });
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i]).toBeGreaterThan(order[i - 1]!);
    }

    await expect(page.getByTestId("inspector-card-size-m")).toHaveAttribute(
      "title",
      /ボード上のサイズ/,
    );
    await expect(page.locator(".right-panel-b__toggle")).toHaveAttribute(
      "title",
      /右パネル/,
    );

    const tagRemove = page.locator(".inspector__tag-chip-remove").first();
    const tagBox = await tagRemove.boundingBox();
    expect(tagBox?.height ?? 0).toBeGreaterThanOrEqual(32);
    await expect(page.getByTestId("inspector-tag-organize")).toBeVisible();
    await expect(page.getByTestId("inspector-tag-organize")).toHaveText(
      "タグを整理",
    );
    const organizeBox = await page
      .getByTestId("inspector-tag-organize")
      .boundingBox();
    expect(organizeBox?.height ?? 0).toBeGreaterThanOrEqual(32);
    await page.getByTestId("inspector-tag-organize").click();
    await expect(page.locator(".inspector__tag-organize-choice")).toHaveCount(2);
    page.once("dialog", (dialog) => dialog.dismiss());
    await page.locator(".inspector__tag-organize-choice").first().click();

    const deleteBox = await page.getByTestId("card-delete").boundingBox();
    expect(deleteBox?.height ?? 0).toBeGreaterThanOrEqual(32);

    await page.getByTestId("card-delete").click();
    await expect(page.getByTestId("card-delete-confirm")).toBeVisible();
    await expect(page.getByTestId("card-delete-confirm")).toContainText(
      "23:17の短波ラジオ",
    );
    await expect(page.getByTestId("card-delete-yes")).toBeVisible();
    await page.getByTestId("card-delete-no").click();
    await expect(page.getByTestId("card-delete")).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            window.__argboardTest.getState().cards.some((card) => card.id === "heavy"),
        ),
      )
      .toBe(true);

    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await page.keyboard.press("Delete");
    await expect(page.getByTestId("card-delete-confirm")).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            window.__argboardTest.getState().cards.some((card) => card.id === "heavy"),
        ),
      )
      .toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("card-delete")).toBeVisible();

    await page.evaluate(() => window.__argboardTest.selectSingleCard("empty"));
    await expect(page.getByTestId("inspector-body")).toHaveAttribute(
      "placeholder",
      "メモを書く",
    );
    const emptyBodyHeight = await page
      .getByTestId("inspector-body")
      .evaluate((el) => el.getBoundingClientRect().height);
    expect(emptyBodyHeight).toBeLessThan(64);
    await expect(page.getByTestId("inspector-story-when")).toHaveAttribute(
      "placeholder",
      "作中時間 例 8:30〜13:00",
    );
    await expect(page.getByTestId("inspector-story-until")).toHaveCount(0);
    await expect(page.getByTestId("inspector-url")).toHaveAttribute(
      "placeholder",
      "出典URLを書く",
    );
    await expect(page.getByTestId("inspector-image")).toHaveText(
      "スクショを付ける",
    );
    const emptyStoryHeight = await page
      .getByTestId("inspector-story-when")
      .evaluate((el) => el.getBoundingClientRect().height);
    const emptyUrlHeight = await page
      .getByTestId("inspector-url")
      .evaluate((el) => el.getBoundingClientRect().height);
    const emptyImageHeight = await page
      .getByTestId("inspector-image")
      .evaluate((el) => el.getBoundingClientRect().height);
    expect(emptyStoryHeight).toBeLessThan(64);
    expect(emptyUrlHeight).toBeLessThan(64);
    expect(emptyImageHeight).toBeGreaterThanOrEqual(32);
    expect(emptyImageHeight).toBeLessThan(64);

    await page.getByTestId("inspector-image").click();
    await expect(page.getByTestId("inspector-image-pick")).toBeVisible();
    const pickBox = await page.getByTestId("inspector-image-pick").boundingBox();
    expect(pickBox?.height ?? 0).toBeGreaterThanOrEqual(32);
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByTestId("inspector-image-pick").click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: "shot.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64",
      ),
    });
    await expect(page.getByTestId("inspector-image-reference")).toBeVisible();
    const referenceBox = await page
      .getByTestId("inspector-image-reference")
      .boundingBox();
    expect(referenceBox?.height ?? 0).toBeGreaterThanOrEqual(32);

    await page.evaluate(() => window.__argboardTest.selectSingleCard("heavy"));
    await page.getByTestId("inspector-body").fill(
      "毎晩23:17ちょうどに、短波の周波数 6.998MHz で女性の声が数字列を読み上げる。同じ文が続いても幅が変わると折り返しが増える。",
    );
    await page.setViewportSize({ width: 900, height: 900 });
    await expect
      .poll(async () =>
        page.getByTestId("inspector-body").evaluate((el) => {
          const area = el as HTMLTextAreaElement;
          return area.scrollHeight - area.clientHeight;
        }),
      )
      .toBeLessThanOrEqual(1);

    await page.evaluate(() => window.__argboardTest.selectSingleCard("heavy"));
    await page.evaluate(() => {
      const paper = document.querySelector(
        '[data-testid="board-node"][data-card-id="thought"] .board-node__paper',
      );
      paper?.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, button: 0 }),
      );
    });
    await expect(page.locator(".inspector__hint")).toContainText("カード");
    await expect(page.locator(".inspector__hint")).not.toContainText("糊付け帯");
    await expect(page.locator(".inspector__hint")).not.toContainText("紙クリック");
  } finally {
    server.kill("SIGTERM");
  }
});

test("inspector stays usable on a phone-sized screen", async ({ page }) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });

  try {
    await waitForServer(origin);
    await page.setViewportSize({ width: 412, height: 839 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForFunction(() => window.__argboardTest?.getState()?.id);
    await page.evaluate(async (seed) => {
      const api = window.__argboardTest;
      await api.importProjectFromText(JSON.stringify(seed));
      await api.setAppMode("contemplate");
      await api.setPanelPhase("closed");
    }, SEED);
    await page
      .locator(
        '[data-testid="board-node"][data-card-id="heavy"] .board-node__paper',
      )
      .click();

    await expect(page.getByTestId("phone-inspector")).toBeVisible();
    await expect(page.getByTestId("inspector-title")).toBeVisible();
    await expect(page.getByTestId("inspector-tag-organize")).toBeVisible();
    await page.getByTestId("inspector-tag-input").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("inspector-tag-input")).toBeVisible();
    await page.getByTestId("inspector-image").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("inspector-image")).toBeVisible();
    await page.getByTestId("card-links").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("card-links")).toBeVisible();
    await page.getByTestId("inspector-dig-start").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("inspector-dig-start")).toBeVisible();
    await page.getByTestId("card-delete").scrollIntoViewIfNeeded();
    await page.getByTestId("card-delete").click();
    await expect(page.getByTestId("card-delete-confirm")).toBeVisible();
    await page.getByTestId("card-delete-no").click();
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            window.__argboardTest.getState().cards.some((card) => card.id === "heavy"),
        ),
      )
      .toBe(true);

    await page.evaluate(() => window.__argboardTest.selectSingleCard("thought"));
    await expect(page.getByTestId("inspector-outcome-open")).toBeVisible();
    await page.getByTestId("inspector-card-size-l").click();
  } finally {
    server.kill("SIGTERM");
  }
});

test("delete confirm shows targets and does not appear later", async ({
  page,
}) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });

  try {
    await waitForServer(origin);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForFunction(() => window.__argboardTest?.getState()?.id);
    await page.evaluate(async (seed) => {
      const api = window.__argboardTest;
      await api.importProjectFromText(JSON.stringify(seed));
      await api.setAppMode("contemplate");
      api.selectSingleCard("heavy");
    }, SEED);

    await page.locator(".right-panel-b__toggle").click();
    await expect(page.locator(".right-panel-b--closed")).toBeVisible();
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await page.keyboard.press("Delete");
    await expect(page.locator(".right-panel-b--closed")).toHaveCount(0);
    await expect(page.getByTestId("card-delete-confirm")).toBeVisible();
    await expect(page.getByTestId("card-delete-confirm")).toContainText(
      "23:17の短波ラジオ",
    );
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            window.__argboardTest
              .getState()
              .cards.some((card) => card.id === "heavy"),
        ),
      )
      .toBe(true);
    await page.getByTestId("card-delete-no").click();

    await page.getByTestId("card-delete").click();
    await expect(page.getByTestId("card-delete-confirm")).toBeVisible();
    await page.locator(".right-panel-b__toggle").click();
    await expect(page.locator(".right-panel-b--closed")).toBeVisible();
    await page.locator(".right-panel-b__toggle").click();
    await expect(page.getByTestId("card-delete")).toBeVisible();
    await expect(page.getByTestId("card-delete-confirm")).toHaveCount(0);

    await page.evaluate(() =>
      window.__argboardTest.setSelectedCards(["heavy", "thought"]),
    );
    await expect(page.getByTestId("card-delete")).toHaveText("選んだ2枚を削除");
    await page.getByTestId("card-delete").click();
    await expect(page.getByTestId("card-delete-confirm")).toContainText(
      "選んだ2枚を消しますか？",
    );
    await expect(page.getByTestId("card-delete-targets")).toContainText(
      "23:17の短波ラジオ",
    );
    await expect(page.getByTestId("card-delete-targets")).toContainText(
      "17は集合時刻ではなく番号？",
    );
    await page.getByTestId("card-delete-yes").click();
    await expect
      .poll(async () =>
        page.evaluate(() =>
          window.__argboardTest.getState().cards.map((card) => card.id).sort(),
        ),
      )
      .toEqual(["empty"]);

    await page.evaluate(async (seed) => {
      const api = window.__argboardTest;
      await api.importProjectFromText(JSON.stringify(seed));
      await api.setAppMode("contemplate");
      api.selectSingleCard("heavy");
    }, SEED);
    await page.getByTestId("card-delete").click();
    await expect(page.getByTestId("card-delete-confirm")).toBeVisible();
    await page.evaluate(() => window.__argboardTest.enterReplay());
    await expect(page.getByTestId("card-delete-confirm")).toHaveCount(0);
    await page.getByTestId("replay-exit").click();
    await expect(page.getByTestId("card-delete")).toBeVisible();
    await expect(page.getByTestId("card-delete-confirm")).toHaveCount(0);
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            window.__argboardTest
              .getState()
              .cards.some((card) => card.id === "heavy"),
        ),
      )
      .toBe(true);
  } finally {
    server.kill("SIGTERM");
  }
});

declare global {
  interface Window {
    __argboardTest: {
      getState: () => {
        id: string;
        cards: { id: string; title?: string }[];
      };
      importProjectFromText: (text: string) => Promise<unknown>;
      setAppMode: (mode: "contemplate") => Promise<void>;
      selectSingleCard: (id: string) => void;
      setSelectedCards: (ids: string[]) => void;
      enterReplay: () => void;
      setPanelPhase: (phase: "closed" | "rail") => Promise<void>;
    };
  }
}
