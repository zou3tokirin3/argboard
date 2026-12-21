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
    await page.addInitScript(() => {
      localStorage.setItem("argboard.installTipDismissed", "1");
    });
    await page.setViewportSize(viewport);
    await page.goto(`${origin}/?test=1`);
    await page.waitForFunction(
      () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
    );
    await page.waitForSelector(".board");
    await expect(page.getByTestId("install-tip")).toHaveCount(0);
    await run();
  } finally {
    server.kill();
  }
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

test("740x360 landscape: board keeps at least 150px", async ({ page }) => {
  await withApp(page, { width: 740, height: 360 }, async () => {
    await setPanel(page, "closed");
    const closed = await layout(page);
    expectBoardOnScreen(closed.board, closed.viewport, 150);
    expect(closed.capture!.right).toBeLessThanOrEqual(
      closed.viewport.width + 1,
    );
  });
});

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
