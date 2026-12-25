import { type Browser, expect, type Page } from "@playwright/test";
import { appServer, cacheExternal, test } from "./app-server";

// 細い画面でカードを tap したとき、指を離した後の click が、
// 先に出てきたインスペクタ（「新しいカード」ボタン）に当たらないこと。
// 重い端末では、指を離してから click が届くまでに間があく。
// tap の本物の click を一度止めて 200ms 後に同じ場所へ届け直し、それを毎回起こす
// （届け直す先は、その時に指の下にある物。ブラウザが遅れて当たり判定するのと同じ）。

type TestApi = {
  importProjectFromText: (text: string) => Promise<unknown>;
  setAppMode: (mode: "contemplate") => Promise<void>;
  setPanelPhase: (phase: "closed") => Promise<void>;
  getState: () => { cards: { id: string }[] };
};

const SEED = {
  version: 1,
  id: "phone-tap-click",
  name: "駅の調査",
  createdAt: 1,
  cards: [
    { id: "a", title: "改札の張り紙", foundAt: 1, tags: ["駅"] },
    { id: "b", title: "掲示板の暗号", foundAt: 1 },
    { id: "c", title: "下のカード", foundAt: 1, tags: ["駅"] },
  ],
  links: [],
  boards: [
    {
      id: "main-board",
      name: "メインボード",
      cardIds: ["a", "b", "c"],
      positions: {
        a: { x: 32, y: 80 },
        b: { x: 280, y: 80 },
        c: { x: 48, y: 520 },
      },
      frames: [
        {
          id: "f1",
          title: "駅まわり",
          x: 16,
          y: 40,
          w: 220,
          h: 180,
          color: "sage",
        },
        {
          id: "f2",
          title: "暗号",
          x: 260,
          y: 40,
          w: 220,
          h: 180,
          color: "sand",
        },
      ],
    },
  ],
  ui: { panelPhase: "closed" },
};

async function withBusyPhone(
  browser: Browser,
  viewport: { width: number; height: number },
  run: (page: Page) => Promise<void>,
) {
  const { origin } = await appServer();
  const context = await browser.newContext({
    viewport,
    hasTouch: true,
    isMobile: true,
  });
  await cacheExternal(context);
  const page = await context.newPage();
  try {
    await page.addInitScript(() => {
      localStorage.setItem("argboard.installTipDismissed", "1");
      const clicks: string[] = [];
      Object.assign(globalThis, { __tapClicks: clicks });
      let delayed = false;
      window.addEventListener(
        "click",
        (event) => {
          if (event.isTrusted && !delayed) {
            delayed = true;
            event.stopImmediatePropagation();
            event.preventDefault();
            const { clientX, clientY } = event;
            window.setTimeout(() => {
              const late = document.elementFromPoint(clientX, clientY);
              late?.dispatchEvent(
                new MouseEvent("click", {
                  bubbles: true,
                  cancelable: true,
                  composed: true,
                  clientX,
                  clientY,
                }),
              );
            }, 200);
            return;
          }
          const el = event.target as Element | null;
          clicks.push(
            el?.closest("[data-testid]")?.getAttribute("data-testid") ?? "",
          );
        },
        true,
      );
    });
    await page.goto(`${origin}/?test=1`);
    await page.waitForFunction(
      () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
    );
    await page.evaluate(async (seed) => {
      const api = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      await api.importProjectFromText(JSON.stringify(seed));
      await api.setAppMode("contemplate");
      await api.setPanelPhase("closed");
    }, SEED);
    await expect(page.getByTestId("frame-label").first()).toBeVisible();
    await run(page);
  } finally {
    await context.close();
  }
}

for (const screen of [
  { name: "412x839", width: 412, height: 839 },
  { name: "360x740", width: 360, height: 740 },
  { name: "740x360", width: 740, height: 360 },
] as const) {
  test(`${screen.name}: a slow tap on a card opens the inspector, not a new card`, async ({
    browser,
  }) => {
    await withBusyPhone(browser, screen, async (page) => {
      const card = page.locator(
        '[data-testid="board-node"][data-card-id="a"] .board-node__paper',
      );
      await card.tap();
      // tap の click が届き終わるまで待つ（click は1回だけ来る）。
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (globalThis as unknown as { __tapClicks: string[] }).__tapClicks
                .length,
          ),
        )
        .toBe(1);
      await expect(page.getByTestId("phone-inspector")).toBeVisible();
      await expect(
        page.locator(
          '[data-testid="board-node"][data-card-id="a"].is-selected',
        ),
      ).toHaveCount(1);
      await expect(page.getByTestId("inspector-title")).toHaveValue(
        "改札の張り紙",
      );
      expect(
        await page.evaluate(
          () =>
            (globalThis as unknown as { __tapClicks: string[] }).__tapClicks,
        ),
      ).toEqual(["board-node"]);
      // 押したあとも、そのまま使える（インスペクタの題名を本当に押せる）。
      await page.getByTestId("inspector-title").tap();
      await expect(page.getByTestId("inspector-title")).toBeFocused();
    });
  });
}

// click の来ない押し（動かす・長押し）のあと、待ちの終わり際（480ms）に次の指を置く。
// 指が下りている間に待ちが切れても、情報欄は出さない。離したあと click を待ってから出す。
test("412x839: a tap that starts as the no-click wait ends still hits the card", async ({
  browser,
}) => {
  await withBusyPhone(browser, { width: 412, height: 839 }, async (page) => {
    await page.evaluate(() => {
      const center = (id: string) => {
        const paper = document.querySelector(
          `[data-testid="board-node"][data-card-id="${id}"] .board-node__paper`,
        );
        if (!paper) throw new Error(`card ${id} is not on screen`);
        const r = paper.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      };
      const touch = (type: string, x: number, y: number, id: number) =>
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: id,
          pointerType: "touch",
          isPrimary: true,
          button: 0,
          buttons: type === "pointerdown" ? 1 : 0,
          clientX: x,
          clientY: y,
        });
      const at = (x: number, y: number) => document.elementFromPoint(x, y);
      // 1つ目: カード a を押して離す。click は来ない（動かした・長押しと同じ）。
      const a = center("a");
      at(a.x, a.y)?.dispatchEvent(touch("pointerdown", a.x, a.y, 1));
      window.dispatchEvent(touch("pointerup", a.x, a.y, 1));
      // 2つ目: 480ms 後にカード c を押し、510ms で離す。click は離して 280ms 後に届く。
      window.setTimeout(() => {
        const c = center("c");
        at(c.x, c.y)?.dispatchEvent(touch("pointerdown", c.x, c.y, 2));
        window.setTimeout(() => {
          window.dispatchEvent(touch("pointerup", c.x, c.y, 2));
          window.setTimeout(() => {
            at(c.x, c.y)?.dispatchEvent(
              new MouseEvent("click", {
                bubbles: true,
                cancelable: true,
                composed: true,
                clientX: c.x,
                clientY: c.y,
              }),
            );
          }, 280);
        }, 30);
      }, 480);
    });
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (globalThis as unknown as { __tapClicks: string[] }).__tapClicks,
        ),
      )
      .toEqual(["board-node"]);
    await expect(page.getByTestId("phone-inspector")).toBeVisible();
    await expect(
      page.locator('[data-testid="board-node"][data-card-id="c"].is-selected'),
    ).toHaveCount(1);
  });
});
