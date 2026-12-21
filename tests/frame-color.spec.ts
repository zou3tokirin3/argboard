import * as cp from "node:child_process";
import * as net from "node:net";
import {
  type Browser,
  devices,
  expect,
  type Page,
  test,
} from "@playwright/test";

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
  createProject: (name: string) => Promise<unknown>;
  selectSingleCard: (id: string) => void;
  getState: () => {
    boards: { frames?: { id: string; title: string; color?: string }[] }[];
  };
  addCard: (title: string) => Promise<string | null>;
  importProjectFromText: (text: string) => Promise<unknown>;
  setAppMode: (mode: "contemplate") => Promise<void>;
  setPanelPhase: (phase: "closed") => Promise<void>;
  placeCardOnBoard: (id: string, x: number, y: number) => Promise<void>;
};

type FrameSeed = {
  id: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color?: string;
};

async function box(page: Page, selector: string) {
  const result = await page.locator(selector).boundingBox();
  if (!result) throw new Error(`${selector} is not on screen`);
  return result;
}

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

const middle = (b: {
  x: number;
  y: number;
  width: number;
  height: number;
}) => ({
  x: b.x + b.width / 2,
  y: b.y + b.height / 2,
});

test("frame color picks stay clickable beside the name, handles and selection bar", async ({
  page,
}) => {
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
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForFunction(
      () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
    );
    const [a, b] = await page.evaluate(async () => {
      const t = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      await t.createProject("frame-color");
      const ids = [await t.addCard("A"), await t.addCard("B")];
      await t.setAppMode("contemplate");
      await t.setPanelPhase("closed");
      await t.placeCardOnBoard(ids[0]!, 100, 160);
      await t.placeCardOnBoard(ids[1]!, 400, 160);
      return ids as string[];
    });
    const node = (id: string) =>
      `[data-testid="board-node"][data-card-id="${id}"]`;
    // 配置すると最後のカードが選ばれるので、空きをクリックしてから2枚選ぶ。
    await page
      .getByTestId("board-canvas")
      .click({ position: { x: 24, y: 24 } });
    await page.locator(`${node(a!)} .board-node__paper`).click();
    await page.locator(`${node(b!)} .board-node__paper`).click();
    await page.getByTestId("frame-create").click();
    const field = page.getByTestId("frame-name-field");
    await expect(field).toBeFocused();
    await page.keyboard.type("駅まわり");
    await page.keyboard.press("Enter");
    const label = page.getByTestId("frame-label");
    await expect(label).toHaveText("駅まわり");
    await label.click();
    const pick = page.getByTestId("frame-color-pick");
    await expect(pick).toBeVisible();
    await expect(page.getByTestId("frame-handle-se")).toBeVisible();

    const labelBox = await box(page, '[data-testid="frame-label"]');
    const pickBox = await box(page, '[data-testid="frame-color-pick"]');
    const handleBox = await box(page, '[data-testid="frame-handle-nw"]');
    expect(overlaps(labelBox, pickBox)).toBe(false);
    expect(overlaps(pickBox, handleBox)).toBe(false);

    for (const color of ["sage", "sand", "clay", "moss"]) {
      const swatch = await box(page, `[data-testid="frame-color-${color}"]`);
      const top = await page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return el?.getAttribute("data-testid") ?? "";
      }, middle(swatch));
      expect(top).toBe(`frame-color-${color}`);
    }
    const handleTop = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return !!el?.closest('[data-testid="frame-handle-nw"]');
    }, middle(handleBox));
    expect(handleTop).toBe(true);

    await page.getByTestId("frame-color-sand").click();
    await expect
      .poll(async () => {
        const frames = await page.evaluate(
          () =>
            (
              globalThis as unknown as { __argboardTest: TestApi }
            ).__argboardTest.getState().boards[0]!.frames,
        );
        return frames?.[0]?.color;
      })
      .toBe("sand");
    await page.screenshot({ path: "test-results/frame-color-pick.png" });

    // 枠の選択とカードの選択は同時に出ない。カードを選んだバーは枠の名前を隠さない。
    await page.locator(`${node(a!)} .board-node__paper`).click();
    await expect(page.getByTestId("board-focus")).toBeVisible();
    await expect(pick).toHaveCount(0);
    const barBox = await box(page, '[data-testid="board-focus"]');
    const nameBox = await box(page, '[data-testid="frame-label"]');
    expect(overlaps(barBox, nameBox)).toBe(false);
    const nameTop = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return !!el?.closest('[data-testid="frame-label"]');
    }, middle(nameBox));
    expect(nameTop).toBe(true);

    await label.click();
    await expect(pick).toBeVisible();
    await expect(page.getByTestId("board-focus")).toHaveCount(0);
    const sandBox = await box(page, '[data-testid="frame-color-sand"]');
    const sandTop = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return el?.getAttribute("data-testid") ?? "";
    }, middle(sandBox));
    expect(sandTop).toBe("frame-color-sand");
  } finally {
    server.kill();
  }
});

async function withBoard(
  browser: Browser,
  options: Parameters<Browser["newContext"]>[0],
  run: (page: Page, origin: string) => Promise<void>,
) {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const context = await browser.newContext(options);
  const page = await context.newPage();
  try {
    await expect
      .poll(async () => (await fetch(origin).catch(() => null))?.ok)
      .toBe(true);
    await run(page, origin);
  } finally {
    await context.close();
    server.kill();
  }
}

async function openSeededFrame(page: Page, origin: string, frame: FrameSeed) {
  await page.goto(`${origin}/?test=1`);
  await page.waitForFunction(
    () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
  );
  const tip = page.getByTestId("install-tip-dismiss");
  if (await tip.count()) await tip.click();
  await page.evaluate(async (next) => {
    const t = (globalThis as unknown as { __argboardTest: TestApi })
      .__argboardTest;
    await t.importProjectFromText(
      JSON.stringify({
        version: 1,
        id: "frame-color-review",
        name: "frame-color-review",
        createdAt: 1,
        cards: [],
        links: [],
        boards: [
          {
            id: "main-board",
            name: "メインボード",
            cardIds: [],
            positions: {},
            frames: [next],
          },
        ],
        ui: { panelPhase: "closed" },
      }),
    );
    await t.setAppMode("contemplate");
    await t.setPanelPhase("closed");
  }, frame);
  await expect(page.getByTestId("frame-label")).toHaveText(frame.title);
}

async function frameColor(page: Page) {
  return page.evaluate(
    () =>
      (
        globalThis as unknown as { __argboardTest: TestApi }
      ).__argboardTest.getState().boards[0]!.frames?.[0]?.color,
  );
}

async function clearSelection(page: Page) {
  await page.getByTestId("board-canvas").click({ position: { x: 24, y: 24 } });
  await expect(page.getByTestId("frame-color-pick")).toHaveCount(0);
}

const surfaces = [
  {
    name: "PC",
    slug: "pc",
    options: { viewport: { width: 1400, height: 900 } },
  },
  { name: "Pixel 7", slug: "pixel-7", options: { ...devices["Pixel 7"] } },
] as const;

for (const surface of surfaces) {
  test(`${surface.name}: tapping an unselected frame name does not change its color`, async ({
    browser,
  }) => {
    await withBoard(browser, surface.options, async (page, origin) => {
      await openSeededFrame(page, origin, {
        id: "f-tap",
        title: "枠",
        x: 80,
        y: 60,
        w: 200,
        h: 80,
        color: "sand",
      });
      await clearSelection(page);
      const label = page.getByTestId("frame-label");
      if (surface.name === "Pixel 7") {
        await label.tap();
        await expect(page.getByTestId("frame-color-pick")).toHaveCount(0);
        expect(await frameColor(page)).toBe("sand");
        return;
      }
      await label.click();
      await expect(page.getByTestId("frame-color-pick")).toBeVisible();
      expect(await frameColor(page)).toBe("sand");
      const labelBox = await box(page, '[data-testid="frame-label"]');
      const pickBox = await box(page, '[data-testid="frame-color-pick"]');
      expect(overlaps(labelBox, pickBox)).toBe(false);
      await page.getByTestId("frame-color-clay").click();
      await expect.poll(async () => frameColor(page)).toBe("clay");
      await page.screenshot({
        path: `test-results/frame-color-${surface.slug}-selected.png`,
      });
    });
  });

  test(`${surface.name}: double-clicking an unselected frame name opens the editor`, async ({
    browser,
  }) => {
    await withBoard(browser, surface.options, async (page, origin) => {
      await openSeededFrame(page, origin, {
        id: "f-edit",
        title: "駅まわり",
        x: 80,
        y: 60,
        w: 200,
        h: 80,
      });
      await clearSelection(page);
      await page.getByTestId("frame-label").dblclick();
      if (surface.name === "Pixel 7") {
        await expect(page.getByTestId("frame-name-field")).toHaveCount(0);
        return;
      }
      await expect(page.getByTestId("frame-name-field")).toBeFocused();
    });
  });

  test(`${surface.name}: color picks stay on screen for frames near the edges`, async ({
    browser,
  }) => {
    await withBoard(browser, surface.options, async (page, origin) => {
      await openSeededFrame(page, origin, {
        id: "f-edge",
        title: "右上",
        x: 40,
        y: 80,
        w: 120,
        h: 80,
        color: "sand",
      });
      const canvas = await box(page, '[data-testid="board-canvas"]');
      await page.evaluate(
        async (next) => {
          const t = (globalThis as unknown as { __argboardTest: TestApi })
            .__argboardTest;
          const state = t.getState() as {
            boards: { frames?: FrameSeed[] }[];
          };
          const frame = state.boards[0]!.frames![0]!;
          await t.importProjectFromText(
            JSON.stringify({
              version: 1,
              id: "frame-color-review",
              name: "frame-color-review",
              createdAt: 1,
              cards: [],
              links: [],
              boards: [
                {
                  id: "main-board",
                  name: "メインボード",
                  cardIds: [],
                  positions: {},
                  frames: [{ ...frame, ...next }],
                },
              ],
              ui: { panelPhase: "closed" },
            }),
          );
          await t.setAppMode("contemplate");
          await t.setPanelPhase("closed");
        },
        { x: Math.max(24, canvas.width - 140), y: 48 },
      );
      await expect(page.getByTestId("frame-label")).toHaveText("右上");
      await clearSelection(page);
      const label = page.getByTestId("frame-label");
      if (surface.name === "Pixel 7") {
        await label.tap();
        await expect(page.getByTestId("frame-color-pick")).toHaveCount(0);
        return;
      }
      await label.click();
      await expect(page.getByTestId("frame-color-pick")).toBeVisible();
      const canvasBox = await box(page, '[data-testid="board-canvas"]');
      const labelBox = await box(page, '[data-testid="frame-label"]');
      const pickBox = await box(page, '[data-testid="frame-color-pick"]');
      expect(overlaps(labelBox, pickBox)).toBe(false);
      expect(pickBox.x).toBeGreaterThanOrEqual(canvasBox.x - 1);
      expect(pickBox.y).toBeGreaterThanOrEqual(canvasBox.y - 1);
      expect(pickBox.x + pickBox.width).toBeLessThanOrEqual(
        canvasBox.x + canvasBox.width + 1,
      );
      expect(pickBox.y + pickBox.height).toBeLessThanOrEqual(
        canvasBox.y + canvasBox.height + 1,
      );
      for (const color of ["sage", "sand", "clay", "moss"]) {
        const swatch = await box(page, `[data-testid="frame-color-${color}"]`);
        expect(swatch.x).toBeGreaterThanOrEqual(canvasBox.x - 1);
        expect(swatch.x + swatch.width).toBeLessThanOrEqual(
          canvasBox.x + canvasBox.width + 1,
        );
        const top = await page.evaluate(({ x, y }) => {
          const el = document.elementFromPoint(x, y);
          return el?.getAttribute("data-testid") ?? "";
        }, middle(swatch));
        expect(top).toBe(`frame-color-${color}`);
      }
    });
  });
}
