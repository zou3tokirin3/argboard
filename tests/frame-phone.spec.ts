import * as cp from "node:child_process";
import * as net from "node:net";
import { type Browser, expect, type Page, test } from "@playwright/test";

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as net.AddressInfo;
      server.close(() => resolve(addr.port));
    });
  });
}

type TestApi = {
  importProjectFromText: (text: string) => Promise<unknown>;
  setAppMode: (mode: "contemplate") => Promise<void>;
  setPanelPhase: (phase: "closed" | "rail") => Promise<void>;
  selectSingleCard: (cardId: string) => void;
  placeCardOnBoard: (id: string, x: number, y: number) => Promise<void>;
  pasteExploreImage: (blob: Blob) => Promise<string | null>;
  setBoardViewportLocal: (viewport: {
    x: number;
    y: number;
    zoom: number;
  }) => void;
  getState: () => {
    cards: {
      id: string;
      title?: string;
      role?: string;
      tags?: string[];
      body?: string;
    }[];
    boards: {
      viewport?: { x: number; y: number; zoom: number };
      frames?: { id: string; x: number; y: number; w: number; h: number }[];
    }[];
  };
};

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const SEED = {
  version: 1,
  id: "phone-p2",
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

const LONG_TITLE =
  "改札の張り紙に書かれた長い注意書き 端から端まで読むと三行以上になるくらい長い題名のカード";

const LONG_TITLE_SEED = {
  ...SEED,
  id: "phone-delete-layout",
  cards: SEED.cards.map((card) =>
    card.id === "a" ? { ...card, title: LONG_TITLE } : card,
  ),
};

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

async function openSeeded(page: Page, origin: string) {
  await page.addInitScript(() => {
    localStorage.setItem("argboard.installTipDismissed", "1");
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
}

async function withDesktop(
  page: Page,
  viewport: { width: number; height: number },
  run: () => Promise<void>,
) {
  await withServer(async (origin) => {
    await page.setViewportSize(viewport);
    await openSeeded(page, origin);
    await run();
  });
}

async function withPhone(
  browser: Browser,
  viewport: { width: number; height: number },
  run: (page: Page) => Promise<void>,
) {
  await withServer(async (origin) => {
    const context = await browser.newContext({
      viewport,
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    try {
      await openSeeded(page, origin);
      await run(page);
    } finally {
      await context.close();
    }
  });
}

function apiState(page: Page) {
  return page.evaluate(() =>
    (
      globalThis as unknown as { __argboardTest: TestApi }
    ).__argboardTest.getState(),
  );
}

async function hittable(page: Page, selector: string) {
  await page.locator(selector).scrollIntoViewIfNeeded();
  const visible = await page.locator(selector).evaluate((node) => {
    const el = node as HTMLElement;
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const rect = el.getBoundingClientRect();
    let top = rect.top;
    let bottom = rect.bottom;
    let left = rect.left;
    let right = rect.right;
    let parent = el.parentElement;
    while (parent) {
      const style = getComputedStyle(parent);
      const clipped = `${style.overflow}${style.overflowX}${style.overflowY}`;
      if (/(auto|scroll|hidden|clip)/.test(clipped)) {
        const box = parent.getBoundingClientRect();
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
      }
      parent = parent.parentElement;
    }
    top = Math.max(top, 0);
    bottom = Math.min(bottom, window.innerHeight);
    left = Math.max(left, 0);
    right = Math.min(right, window.innerWidth);
    return {
      width: rect.width,
      height: rect.height,
      visibleWidth: right - left,
      visibleHeight: bottom - top,
      x: (left + right) / 2,
      y: top + Math.min((bottom - top) / 2, 20),
    };
  });
  expect(visible.visibleHeight).toBeGreaterThanOrEqual(
    Math.min(24, visible.height),
  );
  expect(visible.visibleWidth).toBeGreaterThanOrEqual(
    Math.min(24, visible.width),
  );
  const hit = await page.evaluate(
    ({ x, y, selector }) => {
      const el = document.elementFromPoint(x, y);
      return !!el?.closest(selector);
    },
    { x: visible.x, y: visible.y, selector },
  );
  expect(hit).toBe(true);
}

test("PC keeps frame editing and uses the title band colors", async ({
  page,
}) => {
  await withDesktop(page, { width: 1400, height: 900 }, async () => {
    await page.getByTestId("frame-label").first().click();
    await expect(page.getByTestId("frame-color-pick")).toBeVisible();
    await expect(page.getByTestId("frame-handle-se")).toBeVisible();
    await expect(page.getByTestId("frame-delete")).toBeVisible();
    const band = await page.locator(".frame--sage .frame__band").boundingBox();
    const del = await page.getByTestId("frame-delete").boundingBox();
    expect(band).not.toBeNull();
    expect(del).not.toBeNull();
    expect(
      band!.x < del!.x + del!.width &&
        band!.x + band!.width > del!.x &&
        band!.y < del!.y + del!.height &&
        band!.y + band!.height > del!.y,
    ).toBe(false);
    await expect(page.getByTestId("board-show-all")).toHaveCount(0);
    const sage = await page
      .locator(".frame--sage .frame__band")
      .evaluate((el) => getComputedStyle(el).fill);
    expect(sage).toBe("rgb(15, 122, 83)");
    const sand = await page
      .locator('[data-testid="frame-color-sand"]')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(sand).toBe("rgb(179, 87, 0)");
  });
});

for (const screen of [
  { name: "412x839", width: 412, height: 839 },
  { name: "360x740", width: 360, height: 740 },
  { name: "740x360", width: 740, height: 360 },
] as const) {
  test(`${screen.name}: phone is view-only and can zoom a frame`, async ({
    browser,
  }) => {
    await withPhone(browser, screen, async (page) => {
      const header = await page.locator(".topbar").boundingBox();
      const board = await page.locator(".board").boundingBox();
      const capture = await page.getByTestId("capture-input").boundingBox();
      expect(header).not.toBeNull();
      expect(board).not.toBeNull();
      expect(capture).not.toBeNull();
      expect(header!.height).toBeLessThan(72);
      expect(board!.height).toBeGreaterThan(screen.height * 0.45);
      expect(capture!.y + capture!.height).toBeLessThanOrEqual(
        screen.height + 1,
      );
      await expect(page.getByTestId("frame-color-pick")).toHaveCount(0);
      await expect(page.getByTestId("frame-handle-se")).toHaveCount(0);
      await expect(page.getByTestId("frame-delete")).toHaveCount(0);
      await expect(page.getByTestId("board-show-all")).toBeVisible();
      await expect(page.getByTestId("side-open")).toBeVisible();
      await expect(page.getByTestId("project-menu-toggle")).toBeVisible();
      await expect(page.locator(".ui-variant-badge")).toHaveCount(0);

      const before = (await apiState(page)).boards[0]!.frames![0];
      const zoomBefore = (await apiState(page)).boards[0]!.viewport?.zoom ?? 1;
      await page.getByTestId("frame-label").first().tap();
      await expect
        .poll(async () => (await apiState(page)).boards[0]!.viewport?.zoom ?? 1)
        .toBeGreaterThan(zoomBefore);
      const afterTap = (await apiState(page)).boards[0]!.frames![0];
      expect(afterTap).toEqual(before);
      await expect(page.getByTestId("frame-color-pick")).toHaveCount(0);
      await expect(page.getByTestId("frame-delete")).toHaveCount(0);
      await page.getByTestId("frame-label").first().dblclick();
      await expect(page.getByTestId("frame-name-field")).toHaveCount(0);

      await page.getByTestId("board-show-all").tap();
      const canvas = await page.getByTestId("board-canvas").boundingBox();
      expect(canvas).not.toBeNull();
      for (const title of ["駅まわり", "暗号"]) {
        const label = await page
          .locator('[data-testid="frame-label"]', { hasText: title })
          .boundingBox();
        expect(label).not.toBeNull();
        expect(label!.x).toBeGreaterThanOrEqual(canvas!.x - 1);
        expect(label!.y).toBeGreaterThanOrEqual(canvas!.y - 1);
        expect(label!.x + label!.width).toBeLessThanOrEqual(
          canvas!.x + canvas!.width + 1,
        );
        expect(label!.y + label!.height).toBeLessThanOrEqual(
          canvas!.y + canvas!.height + 1,
        );
      }

      await page
        .locator('[data-testid="board-node"] .board-node__paper')
        .first()
        .tap();
      await expect(page.getByTestId("phone-inspector")).toBeVisible();
      await hittable(page, '[data-testid="inspector-title"]');
      await hittable(page, '[data-testid="inspector-card-role-thought"]');
      await expect(page.getByTestId("capture-input")).toHaveCount(0);

      await page.getByTestId("project-menu-toggle").tap();
      await expect(page.getByTestId("phone-inspector")).toHaveCount(0);
      await page.getByTestId("import-btn").scrollIntoViewIfNeeded();
      await hittable(page, '[data-testid="import-btn"]');
      await page.locator("#feedback-slot").scrollIntoViewIfNeeded();
      await hittable(page, "#feedback-slot");
      await page.getByTestId("project-menu-toggle").tap();
      await expect(page.getByTestId("phone-inspector")).toBeVisible();

      await page.getByTestId("side-open").tap();
      await expect(page.getByTestId("side-close")).toBeVisible();
      await expect(page.getByTestId("board-focus")).toHaveCount(0);
      await page.getByTestId("side-close").tap();
      await expect(page.getByTestId("phone-inspector")).toBeVisible();
      await page
        .getByTestId("phone-inspector")
        .locator(".right-panel-b__new-btn")
        .tap();
      await expect(page.getByTestId("capture-input")).toBeVisible();
    });
  });

  test(`${screen.name}: tapping a card does not press the inspector`, async ({
    browser,
  }) => {
    await withPhone(browser, screen, async (page) => {
      const card = page.locator(
        '[data-testid="board-node"][data-card-id="c"] .board-node__paper',
      );
      if (screen.height < 500) {
        await page.evaluate(async () => {
          const api = (globalThis as unknown as { __argboardTest: TestApi })
            .__argboardTest;
          await api.placeCardOnBoard("c", 420, 100);
        });
        await expect(card).toBeVisible();
        await page
          .getByTestId("board-canvas")
          .tap({ position: { x: 16, y: 16 } });
        await expect(page.getByTestId("phone-inspector")).toHaveCount(0);
      }
      const before = (await apiState(page)).cards.find(
        (item) => item.id === "c",
      );
      await card.tap();
      await expect(page.getByTestId("phone-inspector")).toBeVisible();
      await expect(
        page.locator(
          '[data-testid="board-node"][data-card-id="c"].is-selected',
        ),
      ).toHaveCount(1);
      const after = (await apiState(page)).cards.find(
        (item) => item.id === "c",
      );
      expect(after?.role ?? "finding").toBe(before?.role ?? "finding");
      expect(after?.tags ?? []).toEqual(before?.tags ?? []);
      await hittable(page, '[data-testid="inspector-title"]');
      await hittable(page, '[data-testid="inspector-card-role-thought"]');
    });
  });

  test(`${screen.name}: focusing capture keeps the title field wide`, async ({
    browser,
  }) => {
    await withPhone(browser, screen, async (page) => {
      const input = page.getByTestId("capture-input");
      const before = await input.boundingBox();
      expect(before).not.toBeNull();
      await input.tap();
      const after = await input.boundingBox();
      const form = await page.locator(".right-panel-b .capture").boundingBox();
      expect(after).not.toBeNull();
      expect(form).not.toBeNull();
      expect(after!.width).toBeGreaterThan(Math.min(140, screen.width * 0.4));
      expect(after!.width).toBeGreaterThan(before!.width * 0.85);
      expect(form!.height).toBeLessThanOrEqual(56);
    });
  });

  test(`${screen.name}: a card on the title band stays selectable`, async ({
    browser,
  }) => {
    await withPhone(browser, screen, async (page) => {
      await page.evaluate(async () => {
        const api = (globalThis as unknown as { __argboardTest: TestApi })
          .__argboardTest;
        await api.placeCardOnBoard("a", 24, 48);
      });
      const zoomBefore = (await apiState(page)).boards[0]!.viewport?.zoom ?? 1;
      await page
        .locator(
          '[data-testid="board-node"][data-card-id="a"] .board-node__adhesive',
        )
        .tap();
      await expect(
        page.locator(
          '[data-testid="board-node"][data-card-id="a"].is-selected',
        ),
      ).toHaveCount(1);
      const zoomAfter = (await apiState(page)).boards[0]!.viewport?.zoom ?? 1;
      expect(zoomAfter).toBeCloseTo(zoomBefore);
    });
  });

  test(`${screen.name}: phone cannot create or rename a frame`, async ({
    browser,
  }) => {
    await withPhone(browser, screen, async (page) => {
      await page
        .locator(
          '[data-testid="board-node"][data-card-id="a"] .board-node__paper',
        )
        .tap();
      await expect(page.getByTestId("phone-inspector")).toBeVisible();
      await page
        .locator(
          '[data-testid="board-node"][data-card-id="b"] .board-node__paper',
        )
        .tap();
      await expect(page.getByTestId("frame-create")).toHaveCount(0);
      await expect(page.getByTestId("frame-name-field")).toHaveCount(0);
      await expect(
        page.locator(".contemplate-main.is-chrono-open"),
      ).toHaveCount(0);
      await expect(
        page.locator('[data-testid="board-node"].is-selected'),
      ).toHaveCount(2);
      expect((await apiState(page)).boards[0]!.frames).toHaveLength(2);
    });
  });

  test(`${screen.name}: opening the log hides show-all`, async ({
    browser,
  }) => {
    await withPhone(browser, screen, async (page) => {
      await page
        .locator(
          '[data-testid="board-node"][data-card-id="a"] .board-node__paper',
        )
        .tap();
      await expect(page.getByTestId("board-focus")).toBeVisible();
      await page.getByTestId("side-open").tap();
      await expect(page.getByTestId("side-close")).toBeVisible();
      await expect(page.getByTestId("board-show-all")).toHaveCount(0);
      await expect(page.getByTestId("frame-label")).toHaveCount(0);
      await expect(page.getByTestId("board-focus")).toHaveCount(0);
      await expect(page.getByTestId("phone-inspector")).toHaveCount(0);
    });
  });

  test(`${screen.name}: card delete confirm clears when the inspector hides`, async ({
    browser,
  }) => {
    await withPhone(browser, screen, async (page) => {
      const openConfirm = async () => {
        await page.getByTestId("card-delete").scrollIntoViewIfNeeded();
        await page.getByTestId("card-delete").tap();
        await expect(page.getByTestId("card-delete-confirm")).toBeVisible();
      };
      const cardA = page.locator(
        '[data-testid="board-node"][data-card-id="a"] .board-node__paper',
      );
      await cardA.tap();
      await expect(page.getByTestId("phone-inspector")).toBeVisible();

      await openConfirm();
      await page.getByTestId("side-open").tap();
      await expect(page.getByTestId("phone-inspector")).toHaveCount(0);
      await expect(page.getByTestId("card-delete-confirm")).toHaveCount(0);
      await page.getByTestId("side-close").tap();
      await expect(page.getByTestId("phone-inspector")).toBeVisible();
      await expect(page.getByTestId("card-delete")).toBeVisible();
      await expect(page.getByTestId("card-delete-confirm")).toHaveCount(0);

      await openConfirm();
      await page.getByTestId("project-menu-toggle").tap();
      await expect(page.getByTestId("phone-inspector")).toHaveCount(0);
      await expect(page.getByTestId("card-delete-confirm")).toHaveCount(0);
      await page.getByTestId("project-menu-toggle").tap();
      await expect(page.getByTestId("phone-inspector")).toBeVisible();
      await expect(page.getByTestId("card-delete-confirm")).toHaveCount(0);

      await openConfirm();
      await page.evaluate(async (png) => {
        const bytes = Uint8Array.from(atob(png), (ch) => ch.charCodeAt(0));
        const blob = new Blob([bytes], { type: "image/png" });
        await (
          globalThis as unknown as { __argboardTest: TestApi }
        ).__argboardTest.pasteExploreImage(blob);
      }, PNG_1X1.toString("base64"));
      await expect(page.getByTestId("phone-inspector")).toHaveCount(0);
      await expect(page.getByTestId("card-delete-confirm")).toHaveCount(0);
      await page.getByTestId("capture-image-staging-cancel").tap();
      await expect(page.getByTestId("phone-inspector")).toBeVisible();
      await expect(page.getByTestId("card-delete-confirm")).toHaveCount(0);

      await openConfirm();
      await page.evaluate(() => {
        (
          globalThis as unknown as { __argboardTest: TestApi }
        ).__argboardTest.selectSingleCard("b");
      });
      await expect(page.getByTestId("inspector-title")).toHaveValue(
        "掲示板の暗号",
      );
      await expect(page.getByTestId("card-delete-confirm")).toHaveCount(0);
      expect((await apiState(page)).cards.map((card) => card.id)).toEqual([
        "a",
        "b",
        "c",
      ]);
    });
  });

  test(`${screen.name}: project menu stays wide and reachable`, async ({
    browser,
  }) => {
    await withPhone(browser, screen, async (page) => {
      await page.getByTestId("project-menu-toggle").tap();
      const panel = page.locator(".project-menu__panel");
      await expect(panel).toBeVisible();
      const box = await panel.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThan(screen.width * 0.7);
      await page.getByTestId("export-btn").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("export-btn")).toBeVisible();
      const exportBox = await page.getByTestId("export-btn").boundingBox();
      expect(exportBox).not.toBeNull();
      expect(exportBox!.y + exportBox!.height).toBeLessThanOrEqual(
        screen.height + 1,
      );
      await page.locator("#feedback-slot").scrollIntoViewIfNeeded();
      await expect(page.locator("#feedback-slot")).toBeVisible();
    });
  });

  test(`${screen.name}: a slightly jittery frame tap still zooms`, async ({
    browser,
  }) => {
    await withPhone(browser, screen, async (page) => {
      const label = await page.getByTestId("frame-label").first().boundingBox();
      expect(label).not.toBeNull();
      const zoomBefore = (await apiState(page)).boards[0]!.viewport?.zoom ?? 1;
      const x = label!.x + Math.min(16, label!.width / 2);
      const y = label!.y + label!.height / 2;
      await page.evaluate(
        ({ x, y }) => {
          const target = document.elementFromPoint(x, y);
          if (!target) throw new Error("frame label missing");
          const fire = (type: string, cx: number, cy: number) => {
            target.dispatchEvent(
              new PointerEvent(type, {
                bubbles: true,
                cancelable: true,
                clientX: cx,
                clientY: cy,
                pointerId: 1,
                pointerType: "touch",
                isPrimary: true,
                buttons: type === "pointerup" ? 0 : 1,
              }),
            );
          };
          fire("pointerdown", x, y);
          fire("pointermove", x + 8, y);
          fire("pointerup", x + 8, y);
        },
        { x, y },
      );
      await expect
        .poll(async () => (await apiState(page)).boards[0]!.viewport?.zoom ?? 1)
        .toBeGreaterThan(zoomBefore);
    });
  });
}

for (const screen of [
  { name: "740x360", width: 740, height: 360 },
  { name: "360x740", width: 360, height: 740 },
] as const) {
  test(`${screen.name}: single delete confirm clamps long titles and keeps buttons tappable`, async ({
    browser,
  }) => {
    await withPhone(browser, screen, async (page) => {
      await page.evaluate(async (seed) => {
        const api = (globalThis as unknown as { __argboardTest: TestApi })
          .__argboardTest;
        await api.importProjectFromText(JSON.stringify(seed));
        await api.setAppMode("contemplate");
        await api.setPanelPhase("closed");
        api.selectSingleCard("a");
      }, LONG_TITLE_SEED);
      await expect(page.getByTestId("phone-inspector")).toBeVisible();
      await expect(page.getByTestId("inspector-title")).toHaveValue(LONG_TITLE);

      await page.getByTestId("card-delete").scrollIntoViewIfNeeded();
      const deleteBox = await page.getByTestId("card-delete").boundingBox();
      expect(deleteBox).not.toBeNull();
      const tapX = deleteBox!.x + 40;
      const tapY = deleteBox!.y + deleteBox!.height / 2;
      await page.touchscreen.tap(tapX, tapY);
      await expect(page.getByTestId("card-delete-confirm")).toBeVisible();

      const info = await page.evaluate(
        ({ tapX, tapY }) => {
          const rectOf = (selector: string) => {
            const el = document.querySelector(selector);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return {
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
              right: r.right,
              bottom: r.bottom,
            };
          };
          const hits = (selector: string) => {
            const el = document.querySelector(selector);
            if (!el) return false;
            const r = el.getBoundingClientRect();
            const found = document.elementFromPoint(
              r.x + r.width / 2,
              r.y + r.height / 2,
            );
            return !!found?.closest(selector);
          };
          const yes = document.querySelector('[data-testid="card-delete-yes"]');
          const span = document.querySelector(
            ".inspector__delete-confirm > span",
          );
          if (!yes || !span) throw new Error("delete confirm is missing");
          const yesRect = yes.getBoundingClientRect();
          const spanStyle = getComputedStyle(span);
          return {
            yes: rectOf('[data-testid="card-delete-yes"]')!,
            no: rectOf('[data-testid="card-delete-no"]')!,
            inspector: rectOf(".phone-inspector .inspector")!,
            spanHeight: span.getBoundingClientRect().height,
            lineHeight: Number.parseFloat(spanStyle.lineHeight),
            lineClamp: spanStyle.getPropertyValue("-webkit-line-clamp"),
            clamped:
              (span as HTMLElement).scrollHeight >
              (span as HTMLElement).clientHeight + 1,
            yesHit: hits('[data-testid="card-delete-yes"]'),
            noHit: hits('[data-testid="card-delete-no"]'),
            tapHitsYes:
              tapX >= yesRect.left &&
              tapX <= yesRect.right &&
              tapY >= yesRect.top &&
              tapY <= yesRect.bottom,
            yesCenter: {
              x: yesRect.left + yesRect.width / 2,
              y: yesRect.top + yesRect.height / 2,
            },
          };
        },
        { tapX, tapY },
      );

      expect(info.lineClamp).toBe("2");
      expect(info.spanHeight).toBeLessThanOrEqual(info.lineHeight * 2 + 1);
      if (screen.name === "360x740") expect(info.clamped).toBe(true);
      for (const button of [info.yes, info.no]) {
        expect(button.y).toBeGreaterThanOrEqual(0);
        expect(button.x).toBeGreaterThanOrEqual(0);
        expect(button.bottom).toBeLessThanOrEqual(screen.height);
        expect(button.right).toBeLessThanOrEqual(screen.width);
        expect(button.bottom).toBeLessThanOrEqual(info.inspector.bottom + 1);
      }
      expect(info.yesHit).toBe(true);
      expect(info.noHit).toBe(true);
      expect(info.tapHitsYes).toBe(false);

      await page.touchscreen.tap(tapX, tapY);
      await expect(page.getByTestId("card-delete-confirm")).toHaveCount(0);
      expect((await apiState(page)).cards.some((card) => card.id === "a")).toBe(
        true,
      );

      await page.getByTestId("card-delete").scrollIntoViewIfNeeded();
      await page.getByTestId("card-delete").tap();
      await expect(page.getByTestId("card-delete-confirm")).toBeVisible();
      await page.touchscreen.tap(info.yesCenter.x, info.yesCenter.y);
      await expect
        .poll(async () =>
          (await apiState(page)).cards.some((card) => card.id === "a"),
        )
        .toBe(false);
    });
  });
}

test("740x360: image staging keeps submit reachable", async ({ browser }) => {
  await withPhone(browser, { width: 740, height: 360 }, async (page) => {
    await page.getByTestId("capture-image-slot").setInputFiles({
      name: "dot.png",
      mimeType: "image/png",
      buffer: PNG_1X1,
    });
    await expect(
      page.getByTestId("capture-image-staging-submit"),
    ).toBeVisible();
    const board = await page.locator(".board").boundingBox();
    expect(board).not.toBeNull();
    expect(board!.height).toBeGreaterThan(80);
    const submit = page.getByTestId("capture-image-staging-submit");
    await submit.scrollIntoViewIfNeeded();
    const box = await submit.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(361);
    const hit = await page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return (
          el?.closest("[data-testid='capture-image-staging-submit']") != null
        );
      },
      { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 },
    );
    expect(hit).toBe(true);
    await page.getByTestId("capture-image-staging-cancel").tap();
    await expect(page.getByTestId("capture-input")).toBeVisible();
  });
});

for (const screen of [
  { name: "412x839", width: 412, height: 839 },
  { name: "360x740", width: 360, height: 740 },
  { name: "740x360", width: 740, height: 360 },
] as const) {
  test(`${screen.name}: phone operations from main stay tappable`, async ({
    browser,
  }) => {
    await withPhone(browser, screen, async (page) => {
      await hittable(page, '[data-testid="project-menu-toggle"]');
      await page.getByTestId("project-menu-toggle").tap();
      await hittable(page, '[data-testid="export-btn"]');
      await hittable(page, '[data-testid="export-markdown-btn"]');
      await hittable(page, '[data-testid="import-btn"]');
      await hittable(page, '[data-testid="project-rename-input"]');
      await page.getByTestId("project-menu-toggle").tap();

      await hittable(page, '[data-testid="side-open"]');
      await page.getByTestId("side-open").tap();
      await expect(page.getByTestId("side-close")).toBeVisible();
      await hittable(page, '[data-testid="side-close"]');
      await page.getByTestId("side-close").tap();

      await hittable(page, '[data-testid="capture-input"]');
      await page.getByTestId("capture-input").tap();
      await page.getByTestId("capture-input").fill("指で書いた記録");
      await page.getByTestId("capture-input").press("Enter");
      await expect
        .poll(async () =>
          (await apiState(page)).cards.some(
            (card) => card.title === "指で書いた記録",
          ),
        )
        .toBe(true);
      if (await page.getByTestId("phone-inspector").count()) {
        await page
          .getByTestId("phone-inspector")
          .locator(".right-panel-b__new-btn")
          .tap();
      }

      await page
        .locator(
          '[data-testid="board-node"][data-card-id="a"] .board-node__paper',
        )
        .tap();
      await hittable(page, '[data-testid="inspector-title"]');
      await hittable(page, '[data-testid="focus-set"]');
      await hittable(page, '[data-testid="story-chrono-set"]');
      await page.getByTestId("project-menu-toggle").tap();
      await expect(page.getByTestId("phone-inspector")).toHaveCount(0);
      await page.getByTestId("import-btn").scrollIntoViewIfNeeded();
      await hittable(page, '[data-testid="import-btn"]');
      await page.locator("#feedback-slot").scrollIntoViewIfNeeded();
      await hittable(page, "#feedback-slot");
      await page.getByTestId("project-menu-toggle").tap();
      await expect(page.getByTestId("phone-inspector")).toBeVisible();

      await page.getByTestId("inspector-title").tap();
      await page.getByTestId("inspector-title").fill("改札の張り紙を直す");
      await page.getByTestId("inspector-title").press("Enter");
      await expect
        .poll(
          async () =>
            (await apiState(page)).cards.find((card) => card.id === "a")?.title,
        )
        .toBe("改札の張り紙を直す");

      await hittable(page, '[data-testid="inspector-card-role-thought"]');
      await page.getByTestId("inspector-card-role-thought").tap();
      await expect
        .poll(
          async () =>
            (await apiState(page)).cards.find((card) => card.id === "a")?.role,
        )
        .toBe("thought");
      await page.getByTestId("inspector-card-role-finding").tap();

      await hittable(page, '[data-testid="inspector-tag-input"]');
      await page.getByTestId("inspector-tag-input").tap();
      await page.getByTestId("inspector-tag-input").fill("現場");
      await page.getByTestId("inspector-tag-input").press("Enter");
      await expect
        .poll(
          async () =>
            (await apiState(page)).cards.find((card) => card.id === "a")?.tags,
        )
        .toContain("現場");

      await page.getByTestId("inspector-body").scrollIntoViewIfNeeded();
      await hittable(page, '[data-testid="inspector-body"]');
      await page.getByTestId("inspector-story-when").scrollIntoViewIfNeeded();
      await hittable(page, '[data-testid="inspector-story-when"]');
      await page.getByTestId("inspector-card-size-l").scrollIntoViewIfNeeded();
      await hittable(page, '[data-testid="inspector-card-size-l"]');
      await page.getByTestId("inspector-dig-start").scrollIntoViewIfNeeded();
      await hittable(page, '[data-testid="inspector-dig-start"]');
      await page.getByTestId("card-delete").scrollIntoViewIfNeeded();
      await hittable(page, '[data-testid="card-delete"]');

      await page.evaluate(async (png) => {
        const bytes = Uint8Array.from(atob(png), (ch) => ch.charCodeAt(0));
        const blob = new Blob([bytes], { type: "image/png" });
        await (
          globalThis as unknown as { __argboardTest: TestApi }
        ).__argboardTest.pasteExploreImage(blob);
      }, PNG_1X1.toString("base64"));
      await expect(page.getByTestId("phone-inspector")).toHaveCount(0);
      await expect(
        page.getByTestId("capture-image-staging-title"),
      ).toBeVisible();
      await hittable(page, '[data-testid="capture-image-staging-title"]');
      await hittable(page, '[data-testid="capture-image-staging-submit"]');
      await page.getByTestId("capture-image-staging-cancel").tap();
      await expect(page.getByTestId("phone-inspector")).toBeVisible();

      await page
        .getByTestId("phone-inspector")
        .locator(".right-panel-b__new-btn")
        .tap();
      await expect(page.getByTestId("phone-inspector")).toHaveCount(0);

      await page
        .locator(
          '[data-testid="board-node"][data-card-id="a"] .board-node__paper',
        )
        .tap();
      await page
        .locator(
          '[data-testid="board-node"][data-card-id="b"] .board-node__paper',
        )
        .tap();
      await expect(
        page.locator('[data-testid="board-node"].is-selected'),
      ).toHaveCount(2);
      await expect(page.locator(".contemplate-main.is-chrono-open")).toHaveCount(
        0,
      );
      const second = await page
        .locator(
          '[data-testid="board-node"][data-card-id="b"] .board-node__paper',
        )
        .boundingBox();
      expect(second).not.toBeNull();
      const secondHit = await page.evaluate(
        ({ x, y }) => {
          const el = document.elementFromPoint(x, y);
          return !!el?.closest(
            '[data-testid="board-node"][data-card-id="b"]',
          );
        },
        {
          x: second!.x + second!.width / 2,
          y: second!.y + second!.height / 2,
        },
      );
      expect(secondHit).toBe(true);
      await page
        .locator(
          '[data-testid="board-node"][data-card-id="b"] .board-node__paper',
        )
        .tap();
      await expect(page.locator(".contemplate-main.is-chrono-open")).toHaveCount(
        0,
      );
      await hittable(page, '[data-testid="story-chrono-set"]');
      await page.getByTestId("story-chrono-set").tap();
      await expect(page.locator(".contemplate-main.is-chrono-open")).toHaveCount(
        1,
      );

      await page.evaluate(() => {
        (
          globalThis as unknown as { __argboardTest: TestApi }
        ).__argboardTest.setBoardViewportLocal({ x: 0, y: 0, zoom: 0.4 });
      });
      const label = page.getByTestId("frame-label").first();
      await expect(label).toBeVisible();
      const labelBox = await label.boundingBox();
      expect(labelBox).not.toBeNull();
      const labelHit = await page.evaluate(
        ({ x, y }) => {
          const el = document.elementFromPoint(x, y);
          return !!el?.closest('[data-testid="frame-label"]');
        },
        {
          x: labelBox!.x + Math.min(12, labelBox!.width / 2),
          y: labelBox!.y + labelBox!.height / 2,
        },
      );
      expect(labelHit).toBe(true);
    });
  });
}
