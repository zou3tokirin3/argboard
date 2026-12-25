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

// Another tab left a copy that cannot be merged with ours. Nothing is written,
// so the screen must not say "saved"; after the copy is fixed, retrying works.
test("a failed merge with another tab's copy is shown as not saved", async ({
  page,
}) => {
  const { origin } = await appServer();
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`${origin}/?test=1`);
  await page.waitForSelector('[data-testid="save-status"].is-saved');
  type Saved = { id: string; cards: unknown };
  const putRaw = (change: "break" | "fix") =>
    page.evaluate(async (change) => {
      const api = (
        window as unknown as { __argboardTest: { getState: () => Saved } }
      ).__argboardTest;
      const current = structuredClone(api.getState());
      // What another tab might have written, here broken or repaired.
      const copy =
        change === "break"
          ? { ...current, cards: "not a list" }
          : { ...current, name: "ほかのタブで変えた名前" };
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("argboard", 2);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("projects", "readwrite");
          tx.objectStore("projects").put(copy);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        request.onerror = () => reject(request.error);
      });
    }, change);

  await putRaw("break");
  await page.evaluate(() =>
    window.__argboardTest!.addCard("取り込みに失敗する間のカード"),
  );
  await expect(page.getByTestId("save-status")).toHaveClass(/is-error/);
  await expect(page.getByTestId("save-retry")).toBeVisible();

  await putRaw("fix");
  await page.getByTestId("save-retry").click();
  await expect(page.getByTestId("save-status")).toHaveClass(/is-saved/);
  await page.reload();
  await page.waitForSelector('[data-testid="save-status"].is-saved');
  const state = (await page.evaluate(() =>
    window.__argboardTest!.getState(),
  )) as { name: string; cards: { title: string }[] };
  expect(state.cards.map((c) => c.title)).toContain(
    "取り込みに失敗する間のカード",
  );
  expect(state.name).toBe("ほかのタブで変えた名前");
});
