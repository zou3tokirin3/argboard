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

type TestApi = {
  getState: () => { cards: { id: string }[] };
  setPanelPhase: (phase: "wide" | "rail" | "closed") => Promise<void>;
  selectSingleCard: (id: string) => void;
};

async function layout(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        height: rect.height,
        width: rect.width,
      };
    };
    const board = box(".board");
    const rightPanel = box(".right-panel-b");
    if (!board || !rightPanel) throw new Error("board layout is missing");
    const panelEl = document.querySelector(
      ".right-panel-b__content, .inspector",
    ) as HTMLElement | null;
    const panelBox = box(".right-panel-b__content, .inspector");
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      board,
      capture: box(".right-panel-b .capture-block, .capture-block"),
      panel:
        panelEl && panelBox
          ? {
              ...panelBox,
              scrollHeight: panelEl.scrollHeight,
              clientHeight: panelEl.clientHeight,
            }
          : null,
      rightPanel,
    };
  });
}

async function setPanel(page: Page, phase: "rail" | "closed") {
  await page.evaluate(async (next) => {
    await (
      globalThis as unknown as { __argboardTest: TestApi }
    ).__argboardTest.setPanelPhase(next);
  }, phase);
}

async function selectFirstCard(page: Page) {
  await page.evaluate(() => {
    const api = (globalThis as unknown as { __argboardTest: TestApi })
      .__argboardTest;
    const id = api.getState().cards[0]?.id;
    if (!id) throw new Error("no card to select");
    api.selectSingleCard(id);
  });
  await expect(page.locator(".inspector")).toBeVisible();
}

async function withApp(
  page: Page,
  viewport: { width: number; height: number },
  run: () => Promise<void>,
  options?: { keepTip?: boolean },
) {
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
    if (!options?.keepTip) {
      await page.addInitScript(() => {
        localStorage.setItem("argboard.installTipDismissed", "1");
      });
    }
    await page.setViewportSize(viewport);
    await page.goto(`${origin}/?test=1`);
    await page.waitForFunction(
      () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
    );
    await page.waitForSelector(".board");
    if (options?.keepTip) {
      await expect(page.getByTestId("install-tip")).toBeVisible();
    } else {
      await expect(page.getByTestId("install-tip")).toHaveCount(0);
    }
    await run();
  } finally {
    server.kill();
  }
}

async function visiblePanel(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      const visibleTop = Math.max(rect.top, 0);
      const visibleBottom = Math.min(rect.bottom, window.innerHeight);
      const visibleLeft = Math.max(rect.left, 0);
      const visibleRight = Math.min(rect.right, window.innerWidth);
      return {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        height: rect.height,
        width: rect.width,
        visibleHeight: Math.max(0, visibleBottom - visibleTop),
        visibleWidth: Math.max(0, visibleRight - visibleLeft),
      };
    };
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      board: box(".board"),
      rightPanel: box(".right-panel-b"),
      toggle: box(".right-panel-b__toggle"),
      capture: box(".right-panel-b .capture-block, .capture-block"),
      captureInput: box('[data-testid="capture-input"]'),
      inspector: box(".inspector"),
      tip: box('[data-testid="install-tip"]'),
    };
  });
}

function expectBoardOnScreen(
  board: { top: number; bottom: number; height: number },
  viewport: { height: number },
  minHeight: number,
) {
  expect(board.height).toBeGreaterThanOrEqual(minHeight);
  expect(board.top).toBeGreaterThanOrEqual(0);
  expect(board.bottom).toBeLessThanOrEqual(viewport.height + 1);
}

const phones = [
  { name: "412x839", width: 412, height: 839 },
  { name: "360x740", width: 360, height: 740 },
] as const;

for (const phone of phones) {
  test(`${phone.name}: board fills remaining height and stays on screen`, async ({
    page,
  }) => {
    await withApp(page, phone, async () => {
      await setPanel(page, "closed");
      const closed = await layout(page);
      expect(closed.board.height).toBeGreaterThan(150);
      expectBoardOnScreen(closed.board, closed.viewport, 150);
      expect(closed.capture).not.toBeNull();
      expect(closed.capture!.left).toBeGreaterThanOrEqual(-1);
      expect(closed.capture!.right).toBeLessThanOrEqual(
        closed.viewport.width + 1,
      );

      await setPanel(page, "rail");
      const open = await layout(page);
      expectBoardOnScreen(open.board, open.viewport, 150);
      expect(open.capture!.right).toBeLessThanOrEqual(open.viewport.width + 1);
    });
  });

  test(`${phone.name}: selecting a card keeps the board and lets the inspector scroll`, async ({
    page,
  }) => {
    await withApp(page, phone, async () => {
      await setPanel(page, "closed");
      await selectFirstCard(page);
      const selected = await layout(page);
      expectBoardOnScreen(selected.board, selected.viewport, 150);
      expect(selected.rightPanel.bottom).toBeLessThanOrEqual(
        selected.viewport.height + 1,
      );
      expect(selected.panel).not.toBeNull();
      expect(selected.panel!.bottom).toBeLessThanOrEqual(
        selected.viewport.height + 1,
      );
      const scrolled = await page.evaluate(() => {
        const inspector = document.querySelector(".inspector") as HTMLElement;
        const content = document.querySelector(
          ".right-panel-b__content",
        ) as HTMLElement | null;
        const target =
          inspector.scrollHeight > inspector.clientHeight
            ? inspector
            : content && content.scrollHeight > content.clientHeight
              ? content
              : inspector;
        target.scrollTop = 80;
        return {
          overflow: target.scrollHeight > target.clientHeight,
          scrollTop: target.scrollTop,
        };
      });
      expect(scrolled.overflow).toBe(true);
      expect(scrolled.scrollTop).toBeGreaterThan(0);
    });
  });
}

const landscapes = [
  { name: "740x360", width: 740, height: 360 },
  { name: "667x375", width: 667, height: 375 },
  { name: "800x400", width: 800, height: 400 },
] as const;

for (const screen of landscapes) {
  test(`${screen.name} landscape with install tip: board and capture stay usable`, async ({
    page,
  }) => {
    await withApp(
      page,
      screen,
      async () => {
        await setPanel(page, "closed");
        const closed = await visiblePanel(page);
        expect(closed.tip).not.toBeNull();
        expect(closed.board).not.toBeNull();
        expect(closed.board!.height).toBeGreaterThanOrEqual(80);
        expect(closed.board!.bottom).toBeLessThanOrEqual(
          closed.viewport.height + 1,
        );
        expect(closed.rightPanel!.visibleHeight).toBeGreaterThanOrEqual(120);
        expect(closed.rightPanel!.bottom).toBeLessThanOrEqual(
          closed.viewport.height + 1,
        );
        expect(closed.toggle!.visibleHeight).toBeGreaterThanOrEqual(36);
        expect(closed.toggle!.bottom).toBeLessThanOrEqual(
          closed.viewport.height + 1,
        );
        expect(closed.captureInput).not.toBeNull();
        expect(closed.captureInput!.visibleHeight).toBeGreaterThanOrEqual(24);
        expect(closed.captureInput!.bottom).toBeLessThanOrEqual(
          closed.viewport.height + 1,
        );
        expect(closed.captureInput!.right).toBeLessThanOrEqual(
          closed.viewport.width + 1,
        );

        await selectFirstCard(page);
        const selected = await visiblePanel(page);
        expect(selected.board!.height).toBeGreaterThanOrEqual(80);
        expect(selected.inspector).not.toBeNull();
        expect(selected.inspector!.visibleHeight).toBeGreaterThanOrEqual(80);
        expect(selected.inspector!.bottom).toBeLessThanOrEqual(
          selected.viewport.height + 1,
        );
        expect(selected.toggle!.visibleHeight).toBeGreaterThanOrEqual(36);
      },
      { keepTip: true },
    );
  });
}

test("801px: right panel content stays inside the viewport", async ({
  page,
}) => {
  await withApp(page, { width: 801, height: 900 }, async () => {
    await setPanel(page, "closed");
    const closed = await layout(page);
    expect(closed.board.height).toBeGreaterThan(150);
    expect(closed.capture!.right).toBeLessThanOrEqual(
      closed.viewport.width + 1,
    );
    expect(closed.rightPanel.right).toBeLessThanOrEqual(
      closed.viewport.width + 1,
    );
    expect(closed.panel!.right).toBeLessThanOrEqual(closed.viewport.width + 1);

    await selectFirstCard(page);
    const selected = await layout(page);
    expect(selected.board.height).toBeGreaterThan(150);
    expect(selected.panel!.right).toBeLessThanOrEqual(
      selected.viewport.width + 1,
    );
    expect(selected.rightPanel.right).toBeLessThanOrEqual(
      selected.viewport.width + 1,
    );
  });
});

test("PC width: board still fills the workspace height", async ({ page }) => {
  await withApp(page, { width: 1280, height: 800 }, async () => {
    await setPanel(page, "closed");
    const closed = await layout(page);
    expect(closed.board.height).toBeGreaterThan(600);
    expect(closed.board.bottom).toBeLessThanOrEqual(closed.viewport.height + 1);
    expect(closed.capture!.right).toBeLessThanOrEqual(
      closed.viewport.width + 1,
    );
  });
});
