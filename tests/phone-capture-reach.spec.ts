import * as cp from "node:child_process";
import * as net from "node:net";
import { type Browser, expect, type Page, test } from "@playwright/test";

// 束1: スマホで記録欄を本当に押せる・Tab で記録欄まで届く・
// 「気になる」の部品が来なくてもアプリが出る、を確かめる。

const WIDGET_URL = "https://kininaru.zou3tokirin3.workers.dev/widget/v1.js";

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as net.AddressInfo;
      server.close(() => resolve(addr.port));
    });
  });
}

async function withServer(run: (origin: string) => Promise<void>) {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  try {
    await expect
      .poll(async () => (await fetch(origin).catch(() => null))?.ok)
      .toBe(true);
    await run(origin);
  } finally {
    server.kill();
  }
}

/** 外の部品は、テストではネットに出さずに空で返す。 */
async function stubWidget(page: Page) {
  await page.route(WIDGET_URL, (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
}

async function withPhone(
  browser: Browser,
  viewport: { width: number; height: number },
  run: (page: Page) => Promise<void>,
) {
  const context = await browser.newContext({
    viewport,
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  try {
    await stubWidget(page);
    await run(page);
  } finally {
    await context.close();
  }
}

type TestApi = {
  getState: () => { cards: { title?: string }[] };
};

async function cardTitles(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (
      globalThis as unknown as { __argboardTest: TestApi }
    ).__argboardTest
      .getState()
      .cards.map((card) => card.title ?? ""),
  );
}

/** その点でいちばん上にある要素が、target の中にあるか。 */
async function isOnTop(page: Page, testId: string): Promise<boolean> {
  return page.getByTestId(testId).evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const hit = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    return !!hit && (hit === el || el.contains(hit));
  });
}

for (const viewport of [
  { width: 412, height: 839 },
  { width: 360, height: 740 },
]) {
  test(`phone ${viewport.width}: capture stays tappable while the log is open`, async ({
    browser,
  }) => {
    await withServer(async (origin) => {
      await withPhone(browser, viewport, async (page) => {
        // 初めて開いた人と同じ: 見本のプロジェクト、発見ログは開いたまま、帯も出る。
        await page.goto(`${origin}/?test=1`);
        await expect(page.getByTestId("workspace")).toHaveAttribute(
          "data-panel-phase",
          "rail",
        );
        const input = page.getByTestId("capture-input");
        await expect(input).toBeVisible();
        await expect.poll(() => isOnTop(page, "capture-input")).toBe(true);

        // 帯を閉じても、記録欄は押せる。
        await page.getByTestId("install-tip-dismiss").tap();
        await expect.poll(() => isOnTop(page, "capture-input")).toBe(true);

        const before = await cardTitles(page);
        await input.tap();
        await expect(input).toBeFocused();
        await page.keyboard.type("改札の落書き");
        await page.keyboard.press("Enter");
        await expect
          .poll(() => cardTitles(page))
          .toHaveLength(before.length + 1);
        expect(await cardTitles(page)).toContain("改札の落書き");

        // 発見ログはまだ開いていて、最後の1件まで動かして読める。
        await expect(page.getByTestId("workspace")).toHaveAttribute(
          "data-panel-phase",
          "rail",
        );
        const list = page.locator(".side-panel .stream__list");
        await list.evaluate((el) => {
          el.scrollTop = el.scrollHeight;
        });
        const last = page.getByTestId("stream-card").last();
        await expect(last).toBeInViewport();
        const lastBox = (await last.boundingBox())!;
        const captureBox = (await input.boundingBox())!;
        expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(
          captureBox.y + 1,
        );

        // 作中時間を開いても、記録欄は押せて、ログの下に隠れない。
        await page.getByTestId("capture-story-toggle").tap();
        await expect(page.getByTestId("capture-story-when")).toBeVisible();
        await expect.poll(() => isOnTop(page, "capture-story-when")).toBe(true);
        await expect.poll(() => isOnTop(page, "capture-input")).toBe(true);

        // 開き直しても、同じように押せる。
        await page.reload();
        await expect(input).toBeVisible();
        await expect.poll(() => isOnTop(page, "capture-input")).toBe(true);
        await input.tap();
        await expect(input).toBeFocused();
      });
    });
  });
}

test("Tab moves on from the skip link and reaches the capture field", async ({
  page,
}) => {
  await withServer(async (origin) => {
    await stubWidget(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(() => {
      localStorage.setItem("argboard.installTipDismissed", "1");
    });
    await page.goto(`${origin}/?test=1`);
    await expect(page.getByTestId("capture-input")).toBeVisible();

    await page.keyboard.press("Tab");
    await expect(page.getByTestId("skip-link")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("skip-link")).not.toBeFocused();

    let reached = false;
    for (let i = 0; i < 200 && !reached; i += 1) {
      reached = await page
        .getByTestId("capture-input")
        .evaluate((el) => el === document.activeElement);
      if (!reached) await page.keyboard.press("Tab");
    }
    expect(reached).toBe(true);

    // 「メインへ」を押すと、本当に中身へ移る。
    await page.reload();
    await expect(page.getByTestId("capture-input")).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("skip-link")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#main-content")).toBeFocused();
    await page.keyboard.press("Tab");
    const insideMain = await page.evaluate(
      () =>
        !!document.activeElement &&
        document.activeElement !== document.body &&
        !!document.activeElement.closest("#main-content"),
    );
    expect(insideMain).toBe(true);
  });
});

test("app shows up even when the feedback widget never answers", async ({
  page,
}) => {
  await withServer(async (origin) => {
    let release: (() => void) | null = null;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(WIDGET_URL, async (route) => {
      await held;
      // 本物と同じく、あとから来ても設定メニューの slot に入る小さな代わり。
      await route
        .fulfill({
          contentType: "text/javascript",
          body: `(() => {
            const script = document.currentScript;
            const box = document.createElement("kininaru-slot");
            box.setAttribute("data-testid", "late-widget");
            box.textContent = "気になる";
            const place = () => {
              const slot = document.querySelector(script.dataset.slot);
              if (slot && box.parentNode !== slot) slot.appendChild(box);
            };
            place();
            new MutationObserver(place).observe(document.body, {
              childList: true,
              subtree: true,
            });
          })();`,
        })
        .catch(() => {});
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${origin}/?test=1`, { waitUntil: "commit" });
    await expect(page.getByTestId("capture-input")).toBeVisible({
      timeout: 5_000,
    });

    // 部品がまだ来ていなくても、設定メニューはエラーなく開く。
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.getByTestId("project-menu-toggle").click();
    await expect(page.locator("#feedback-slot")).toBeAttached();
    await expect(page.getByTestId("late-widget")).toHaveCount(0);

    // あとから来たら、今までどおりメニューの中に出る。
    release!();
    await expect(
      page.locator("#feedback-slot").getByTestId("late-widget"),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
});
