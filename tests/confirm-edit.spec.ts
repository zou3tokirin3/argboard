import { test } from "@playwright/test";
import { appServer } from "./app-server";
import { verifyEdits } from "./confirm-edit.mjs";
import { selectStream, verifyStream } from "./stream-confirm.mjs";

test("T098 confirms changed fields and stream Escape cancellation", async ({ page }) => {
  const { origin, server } = await appServer();
  try {
    await verifyEdits(page, origin);
    await page.reload();
    await page.waitForFunction(() => window.__argboardTest?.getState()?.id);
    const [id, destination] = await page.evaluate(async () => [
      await window.__argboardTest.addCard("TITLE-X-original"),
      await window.__argboardTest.addCard("Destination"),
    ]);
    await selectStream(page, id);
    await verifyStream(page, null, id, destination);
  } finally {
    server.kill();
  }
});
