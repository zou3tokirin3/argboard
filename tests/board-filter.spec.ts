import { expect } from "@playwright/test";
import { appServer, test } from "./app-server";

test("log filters dim the board only while reflection is on", async ({
  page,
}) => {
  const { origin, server } = await appServer();
  try {
    await page.goto(`${origin}/?test=1`);
    await page.waitForSelector('[data-testid="capture-input"]');
    await page.getByTestId("capture-input").fill("盤面の手がかり");
    await page.getByTestId("capture-input").press("Enter");
    await page
      .getByTestId("stream-card")
      .filter({ hasText: "盤面の手がかり" })
      .dragTo(page.getByTestId("board-canvas"));
    const nodes = page.getByTestId("board-node");
    const dimmed = page.locator('[data-testid="board-node"][data-dimmed]');
    await expect(nodes.first()).toBeVisible();
    const total = await nodes.count();

    const search = page.getByRole("searchbox");
    await search.fill("zzz-no-match");
    await page
      .getByTestId("board-canvas")
      .click({ position: { x: 20, y: 300 } });
    await expect(dimmed).toHaveCount(0);
    await expect(page.getByTestId("board-filter-badge")).toHaveCount(0);

    await page.getByTestId("stream-filter-toggle").click();
    await page.getByTestId("stream-filter-to-board").click();
    // Nothing matches, including the card made before the query was typed.
    await expect(dimmed).toHaveCount(total);

    await page.getByTestId("board-filter-clear").click();
    await expect(dimmed).toHaveCount(0);
    if (!(await page.getByTestId("stream-filter-pop").isVisible())) {
      await page.getByTestId("stream-filter-toggle").click();
    }
    await expect(page.getByTestId("stream-filter-to-board")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(search).toHaveValue("zzz-no-match");
  } finally {
    server.kill();
  }
});
