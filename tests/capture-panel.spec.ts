import { expect } from "@playwright/test";
import { appServer, test } from "./app-server";

test("capture panel shows story-time label and one image entry", async ({
  page,
}) => {
  const { origin, server } = await appServer();
  try {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForSelector('[data-testid="capture-input"]');

    await expect(page.getByTestId("capture-story-when")).toBeVisible();
    await expect(page.getByTestId("capture-story-when")).toHaveAttribute(
      "placeholder",
      "作中時間 例 8:30〜13:00",
    );
    await expect(page.getByTestId("capture-story-until")).toHaveCount(0);
    await expect(page.getByTestId("capture-story-toggle")).toHaveCount(0);
    await expect(page.getByTestId("capture-image-slot")).toHaveCount(1);
    await expect(page.getByTestId("capture-image-pick")).toHaveCount(0);
    await expect(page.locator(".capture kbd")).toHaveCount(0);
    await expect(page.locator("#capture-hint")).toHaveText(
      "で追加 · URLを貼ると出典URLに",
    );
    await expect(page.locator("#capture-hint .icon")).toHaveCount(1);
    await expect(page.locator("#capture-hint code")).toHaveCount(0);
    await expect(page.locator(".right-panel-b__toggle")).toHaveAttribute(
      "title",
      "右パネルを閉じる",
    );
    await expect(page.locator(".side-toggle")).toHaveAttribute(
      "title",
      "発見ログを閉じる",
    );

    await page.getByTestId("capture-input").fill("最初の記録");
    await page.getByTestId("capture-input").press("Enter");
    await page
      .getByTestId("stream-card")
      .filter({ hasText: "最初の記録" })
      .click();
    await page.getByTestId("inspector-tag-input").fill("駅");
    await page
      .getByTestId("inspector-tag-suggest")
      .getByRole("option")
      .first()
      .click();
    await page.getByRole("button", { name: "新規" }).click();
    const chip = page.getByTestId("capture-tag-chip");
    await expect(chip).toBeVisible();
    const box = await chip.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(32);

    await page.getByTestId("capture-input").fill("#駅");
    await page.getByTestId("capture-input").press("Enter");
    const tagged = await page.evaluate(() => {
      const api = (
        globalThis as typeof globalThis & {
          __argboardTest?: {
            getState: () => {
              cards: { title: string; tags?: string[] }[];
            };
          };
        }
      ).__argboardTest;
      return api?.getState().cards.find((card) => card.title === "#駅");
    });
    expect(tagged?.title).toBe("#駅");
    expect(tagged?.tags ?? []).toEqual([]);
  } finally {
    server.kill();
  }
});
