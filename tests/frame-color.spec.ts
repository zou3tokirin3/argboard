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
  createProject: (name: string) => Promise<unknown>;
  selectSingleCard: (id: string) => void;
  getState: () => {
    boards: { frames?: { id: string; title: string; color?: string }[] }[];
  };
  addCard: (title: string) => Promise<string | null>;
  setAppMode: (mode: "contemplate") => Promise<void>;
  setPanelPhase: (phase: "closed") => Promise<void>;
  placeCardOnBoard: (id: string, x: number, y: number) => Promise<void>;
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

const middle = (b: { x: number; y: number; width: number; height: number }) => ({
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
