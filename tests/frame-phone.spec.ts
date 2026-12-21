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
  importProjectFromText: (text: string) => Promise<unknown>;
  setAppMode: (mode: "contemplate") => Promise<void>;
  setPanelPhase: (phase: "closed") => Promise<void>;
  getState: () => {
    boards: {
      viewport?: { x: number; y: number; zoom: number };
      frames?: { id: string; x: number; y: number; w: number; h: number }[];
    }[];
  };
};

const SEED = {
  version: 1,
  id: "phone-p2",
  name: "駅の調査",
  createdAt: 1,
  cards: [
    { id: "a", title: "改札の張り紙", foundAt: 1 },
    { id: "b", title: "掲示板の暗号", foundAt: 1 },
  ],
  links: [],
  boards: [
    {
      id: "main-board",
      name: "メインボード",
      cardIds: ["a", "b"],
      positions: { a: { x: 32, y: 80 }, b: { x: 280, y: 80 } },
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

async function withPhone(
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
    await page.evaluate(async (seed) => {
      const api = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      await api.importProjectFromText(JSON.stringify(seed));
      await api.setAppMode("contemplate");
      await api.setPanelPhase("closed");
    }, SEED);
    await expect(page.getByTestId("frame-label").first()).toBeVisible();
    await run();
  } finally {
    server.kill();
  }
}

test("PC keeps frame editing and uses the title band colors", async ({
  page,
}) => {
  await withPhone(page, { width: 1400, height: 900 }, async () => {
    await page.getByTestId("frame-label").first().click();
    await expect(page.getByTestId("frame-color-pick")).toBeVisible();
    await expect(page.getByTestId("frame-handle-se")).toBeVisible();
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
    page,
  }) => {
    await withPhone(page, screen, async () => {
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
      await expect(page.getByTestId("board-show-all")).toBeVisible();
      await expect(page.getByTestId("side-open")).toBeVisible();
      await expect(page.getByTestId("project-menu-toggle")).toBeVisible();
      await expect(page.locator(".ui-variant-badge")).toBeVisible();

      const before = await page.evaluate(
        () =>
          (
            globalThis as unknown as { __argboardTest: TestApi }
          ).__argboardTest.getState().boards[0]!.frames![0],
      );
      const zoomBefore = await page.evaluate(
        () =>
          (
            globalThis as unknown as { __argboardTest: TestApi }
          ).__argboardTest.getState().boards[0]!.viewport?.zoom ?? 1,
      );
      await page.getByTestId("frame-label").first().click();
      await expect
        .poll(async () => {
          const zoom = await page.evaluate(
            () =>
              (
                globalThis as unknown as { __argboardTest: TestApi }
              ).__argboardTest.getState().boards[0]!.viewport?.zoom ?? 1,
          );
          return zoom;
        })
        .toBeGreaterThan(zoomBefore);
      const afterTap = await page.evaluate(
        () =>
          (
            globalThis as unknown as { __argboardTest: TestApi }
          ).__argboardTest.getState().boards[0]!.frames![0],
      );
      expect(afterTap).toEqual(before);
      await expect(page.getByTestId("frame-color-pick")).toHaveCount(0);
      await page.getByTestId("frame-label").first().dblclick();
      await expect(page.getByTestId("frame-name-field")).toHaveCount(0);

      await page.getByTestId("board-show-all").click();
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
        .click();
      await expect(page.getByTestId("phone-inspector")).toBeVisible();
      await expect(page.getByTestId("capture-input")).toBeVisible();

      await page.getByTestId("side-open").click();
      await expect(page.getByTestId("side-close")).toBeVisible();
      await page.getByTestId("project-menu-toggle").click();
      await expect(page.getByTestId("export-btn")).toBeVisible();
      await expect(page.locator("#feedback-slot")).toHaveCount(1);
    });
  });
}
