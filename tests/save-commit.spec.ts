import { expect } from "@playwright/test";
import { appServer, test } from "./app-server.ts";

// The put request succeeds, then the write is rolled back before it is final.
// WebKit can fail this way when storage runs out at commit time.
test("a write that fails after the request succeeded is not shown as saved", async ({
  page,
}) => {
  const { origin, server } = await appServer();
  try {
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
