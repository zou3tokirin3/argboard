import { expect, test } from "@playwright/test";
import { appServer } from "./app-server";

test("save status dot color differs between saved, saving and error", async ({
  page,
}) => {
  const { origin, server } = await appServer();
  try {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForSelector('[data-testid="save-status"].is-saved');

    const colors = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="save-status"]');
      if (!(el instanceof HTMLElement)) {
        throw new Error("save-status is missing");
      }
      const read = (state: string) => {
        el.className = `save-status is-${state}`;
        return getComputedStyle(el, "::before").backgroundColor;
      };
      return {
        saved: read("saved"),
        saving: read("saving"),
        error: read("error"),
      };
    });

    expect(colors.saved).toBe("rgb(0, 186, 124)");
    expect(colors.saving).toBe("rgb(255, 122, 0)");
    expect(colors.error).toBe("rgb(160, 18, 18)");
  } finally {
    server.kill();
  }
});
