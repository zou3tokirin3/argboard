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
  setPanelPhase: (phase: "wide" | "rail" | "closed") => Promise<void>;
};

async function layout(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) throw new Error(`${selector} is missing`);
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
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      board: box(".board"),
      capture: box(".right-panel-b .capture-block, .capture-block"),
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

async function openApp(
  page: Page,
  viewport: { width: number; height: number },
) {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  await expect
    .poll(async () => (await fetch(origin).catch(() => null))?.ok)
    .toBe(true);
  await page.setViewportSize(viewport);
  await page.goto(`${origin}/?test=1`);
  await page.waitForFunction(
    () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
  );
  const tip = page.getByTestId("install-tip-dismiss");
  if (await tip.count()) await tip.click();
  return server;
}

const phones = [
  { name: "412x839", width: 412, height: 839 },
  { name: "360x740", width: 360, height: 740 },
] as const;

for (const phone of phones) {
  test(`${phone.name}: board fills remaining height and stays on screen`, async ({
    page,
  }) => {
    const server = await openApp(page, phone);
    try {
      await setPanel(page, "closed");
      const closed = await layout(page);
      expect(closed.board.height).toBeGreaterThan(150);
      expect(closed.board.top).toBeGreaterThanOrEqual(0);
      expect(closed.board.bottom).toBeLessThanOrEqual(
        closed.viewport.height + 1,
      );
      expect(closed.capture.left).toBeGreaterThanOrEqual(-1);
      expect(closed.capture.right).toBeLessThanOrEqual(
        closed.viewport.width + 1,
      );

      await setPanel(page, "rail");
      const open = await layout(page);
      expect(open.board.height).toBeGreaterThan(150);
      expect(open.board.top).toBeGreaterThanOrEqual(0);
      expect(open.board.bottom).toBeLessThanOrEqual(open.viewport.height + 1);
      expect(open.capture.right).toBeLessThanOrEqual(open.viewport.width + 1);
    } finally {
      server.kill();
    }
  });
}

test("PC width: board still fills the workspace height", async ({ page }) => {
  const server = await openApp(page, { width: 1280, height: 800 });
  try {
    await setPanel(page, "closed");
    const closed = await layout(page);
    expect(closed.board.height).toBeGreaterThan(600);
    expect(closed.board.bottom).toBeLessThanOrEqual(closed.viewport.height + 1);
    expect(closed.capture.right).toBeLessThanOrEqual(closed.viewport.width + 1);
  } finally {
    server.kill();
  }
});
