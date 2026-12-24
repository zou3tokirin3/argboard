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

async function waitForServer(origin: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${origin}/`);
      if (res.ok) return;
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Local server did not become ready");
}

test("left log uses filter chips and tag focus without filling search", async ({
  page,
}) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  try {
    await waitForServer(origin);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForSelector('[data-testid="capture-input"]');

    await expect(page.locator(".stream .eyebrow")).toHaveCount(0);
    await expect(page.getByTestId("stream-count")).toHaveText("5 件");
    await expect(page.getByTestId("stream-filter-chips")).toHaveCount(0);

    await page.evaluate(async () => {
      const api = (
        globalThis as typeof globalThis & {
          __argboardTest?: { addCard: (title: string) => Promise<unknown> };
        }
      ).__argboardTest;
      if (!api) throw new Error("Test hooks were not installed");
      await api.addCard("駅の時計");
      await api.addCard("夜の放送");
    });
    await expect(page.getByTestId("stream-count")).toHaveText("7 件");

    await page.getByRole("searchbox").fill("駅の時計");
    await expect(page.getByTestId("stream-count")).toHaveText("1 / 7 件");
    await page.getByRole("searchbox").fill("");

    await page.getByTestId("stream-filter-toggle").click();
    await expect(page.getByTestId("stream-filter-pop")).toBeVisible();
    await page.getByTestId("stream-placement-filter").click();
    await expect(page.getByTestId("stream-filter-chips")).toContainText(
      "未配置のみ",
    );
    await expect(page.getByTestId("stream-count")).toHaveText("2 / 7 件");
    await page
      .getByTestId("stream-filter-chips")
      .getByRole("button", { name: "未配置のみを外す" })
      .click();
    await expect(page.getByTestId("stream-filter-chips")).toHaveCount(0);

    await page.getByTestId("stream-card").filter({ hasText: "駅の時計" }).click();
    await page.getByTestId("inspector-tag-input").fill("駅");
    await page
      .getByTestId("inspector-tag-suggest")
      .getByRole("option")
      .first()
      .click();
    await page.getByTestId("stream-filter-toggle").click();
    await page.getByTestId("stream-tag-focus-btn").click();
    await expect(page.getByRole("searchbox")).toHaveValue("");
    await expect(page.getByTestId("stream-filter-chips")).toContainText(
      "周りだけ見る #駅",
    );
    await page
      .getByTestId("stream-filter-chips")
      .getByRole("button", { name: "周りだけ見る #駅を外す" })
      .click();
    await expect(page.getByTestId("stream-filter-chips")).toHaveCount(0);
  } finally {
    server.kill();
  }
});
