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

// The put request succeeds, then the write is rolled back before it is final.
// WebKit can fail this way when storage runs out at commit time.
test("a write that fails after the request succeeded is not shown as saved", async ({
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
    await page.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        const request = put.apply(this, args as Parameters<typeof put>);
        const transaction = this.transaction;
        request.addEventListener("success", () => {
          if ((globalThis as { __abortCommit?: boolean }).__abortCommit)
            transaction.abort();
        });
        return request;
      };
    });
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForSelector('[data-testid="save-status"].is-saved');

    await page.evaluate(() => {
      (globalThis as { __abortCommit?: boolean }).__abortCommit = true;
    });
    await page.evaluate(() =>
      window.__argboardTest!.addCard("消えるはずのカード"),
    );
    await expect(page.getByTestId("save-status")).toHaveClass(/is-error/);
    await expect(page.getByTestId("save-retry")).toBeVisible();

    // Retrying after the storage recovers writes the card for real.
    await page.evaluate(() => {
      (globalThis as { __abortCommit?: boolean }).__abortCommit = false;
    });
    await page.getByTestId("save-retry").click();
    await expect(page.getByTestId("save-status")).toHaveClass(/is-saved/);
    await page.reload();
    await page.waitForSelector('[data-testid="save-status"].is-saved');
    const titles = await page.evaluate(() =>
      (
        window.__argboardTest!.getState() as { cards: { title: string }[] }
      ).cards.map((c) => c.title),
    );
    expect(titles).toContain("消えるはずのカード");
  } finally {
    server.kill();
  }
});
