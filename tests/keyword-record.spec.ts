import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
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

const shotDir = path.join("test-results", "keyword-record");

async function openApp(
  page: import("@playwright/test").Page,
  size: { width: number; height: number },
) {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  await waitForServer(origin);
  await page.setViewportSize(size);
  await page.goto(`${origin}/?test=1`);
  await page.waitForSelector('[data-testid="capture-input"]');
  return server;
}

test("keyword bar writes 検索 into new cards and can be cleared", async ({
  page,
}) => {
  const server = await openApp(page, { width: 1400, height: 900 });
  try {
    const key = page.getByTestId("capture-keyword-btn");
    await expect(key).toBeVisible();
    const box = await key.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(32);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(32);
    await expect(key).toHaveAttribute("title", "このキーワードで探し中にする");
    await expect(key).toHaveAttribute(
      "aria-label",
      "このキーワードで探し中にする",
    );

    await key.click();
    await page.getByTestId("capture-keyword-input").fill("星見 廃墟");
    await page.getByTestId("capture-keyword-input").press("Enter");
    await expect(page.getByTestId("capture-keyword-bar")).toContainText(
      "星見 廃墟",
    );

    await page.getByTestId("capture-input").fill("公式サイト");
    await page.getByTestId("capture-input").press("Enter");
    await page.getByTestId("capture-input").fill("日誌 // 鍵の場所");
    await page.getByTestId("capture-input").press("Enter");

    await page.getByTestId("stream-card").filter({ hasText: "公式サイト" }).click();
    await expect(page.getByTestId("inspector-body")).toHaveValue(
      "検索: 星見 廃墟",
    );
    await page.getByTestId("stream-card").filter({ hasText: "日誌" }).click();
    await expect(page.getByTestId("inspector-body")).toHaveValue(
      "鍵の場所\n検索: 星見 廃墟",
    );

    await page.getByRole("searchbox").fill("廃墟");
    await expect(
      page.getByTestId("stream-card").filter({ hasText: "公式サイト" }),
    ).toBeVisible();
    await page.getByRole("searchbox").fill("");

    await page.getByRole("button", { name: "新規" }).click();
    await page.getByTestId("capture-keyword-stop").click();
    await expect(page.getByTestId("capture-keyword-bar")).toHaveCount(0);
    await page.getByTestId("capture-input").fill("帯なし");
    await page.getByTestId("capture-input").press("Enter");
    await page.getByTestId("stream-card").filter({ hasText: "帯なし" }).click();
    await expect(page.getByTestId("inspector-body")).toHaveValue("");
  } finally {
    server.kill();
  }
});

test("starting to dig from another card clears the keyword bar", async ({
  page,
}) => {
  const server = await openApp(page, { width: 1400, height: 900 });
  try {
    await page.getByTestId("capture-input").fill("観測所");
    await page.getByTestId("capture-input").press("Enter");
    await page.getByTestId("capture-keyword-btn").click();
    await page.getByTestId("capture-keyword-input").fill("星見 廃墟");
    await page.getByTestId("capture-keyword-input").press("Enter");
    await expect(page.getByTestId("capture-keyword-bar")).toBeVisible();

    await page.getByTestId("stream-card").filter({ hasText: "観測所" }).click();
    await page.getByTestId("stream-dig-start").click();
    await expect(page.getByTestId("capture-keyword-bar")).toHaveCount(0);
    await expect(page.getByTestId("capture-digging-bar")).toBeVisible();

    await page.getByTestId("capture-keyword-btn").click();
    await page.getByTestId("capture-keyword-input").fill("星見 廃墟");
    await page.getByTestId("capture-keyword-input").press("Enter");
    await expect(page.getByTestId("capture-digging-bar")).toBeVisible();
    await expect(page.getByTestId("capture-keyword-bar")).toBeVisible();
  } finally {
    server.kill();
  }
});

test("reload clears the keyword bar", async ({ page }) => {
  const server = await openApp(page, { width: 1400, height: 900 });
  try {
    await page.getByTestId("capture-keyword-btn").click();
    await page.getByTestId("capture-keyword-input").fill("星見 廃墟");
    await page.getByTestId("capture-keyword-input").press("Enter");
    await expect(page.getByTestId("capture-keyword-bar")).toBeVisible();
    await page.reload();
    await page.waitForSelector('[data-testid="capture-input"]');
    await expect(page.getByTestId("capture-keyword-bar")).toHaveCount(0);
  } finally {
    server.kill();
  }
});

test("screenshot cards also receive the keyword line", async ({ page }) => {
  const server = await openApp(page, { width: 1400, height: 900 });
  try {
    await page.getByTestId("capture-keyword-btn").click();
    await page.getByTestId("capture-keyword-input").fill("星見 廃墟");
    await page.getByTestId("capture-keyword-input").press("Enter");

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    await page.getByTestId("capture-image-slot").setInputFiles({
      name: "shot.png",
      mimeType: "image/png",
      buffer: png,
    });
    await page.waitForSelector('[data-testid="capture-image-staging"]');
    await page.getByTestId("capture-image-staging-title").fill("現場写真");
    await page.getByTestId("capture-image-staging-submit").click();
    await expect(page.getByTestId("inspector-title")).toHaveValue("現場写真");
    await expect(page.getByTestId("inspector-body")).toHaveValue(
      "検索: 星見 廃墟",
    );
  } finally {
    server.kill();
  }
});

test("Escape while editing the keyword keeps a staged screenshot", async ({
  page,
}) => {
  const server = await openApp(page, { width: 1400, height: 900 });
  try {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    await page.getByTestId("capture-image-slot").setInputFiles({
      name: "shot.png",
      mimeType: "image/png",
      buffer: png,
    });
    await expect(page.getByTestId("capture-image-staging")).toBeVisible();
    await page.getByTestId("capture-keyword-btn").click();
    await page.getByTestId("capture-keyword-input").fill("星見 廃墟");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("capture-keyword-edit")).toHaveCount(0);
    await expect(page.getByTestId("capture-keyword-bar")).toHaveCount(0);
    await expect(page.getByTestId("capture-image-staging")).toBeVisible();

    await page.getByTestId("capture-image-staging-title").fill("現場写真");
    await page.getByTestId("capture-image-staging-submit").click();
    await expect(page.getByTestId("inspector-title")).toHaveValue("現場写真");
    await expect(page.getByTestId("inspector-body")).toHaveValue("");
  } finally {
    server.kill();
  }
});

test("composition Enter and Escape do not close the keyword editor", async ({
  page,
}) => {
  const server = await openApp(page, { width: 1400, height: 900 });
  try {
    await page.getByTestId("capture-keyword-btn").click();
    const input = page.getByTestId("capture-keyword-input");
    await input.fill("星見 廃墟");
    await input.dispatchEvent("compositionstart", { data: "ほし" });
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("capture-keyword-edit")).toBeVisible();
    await expect(page.getByTestId("capture-keyword-bar")).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("capture-keyword-edit")).toBeVisible();
    await expect(input).toHaveValue("星見 廃墟");

    await input.dispatchEvent("compositionend", { data: "星見 廃墟" });
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("capture-keyword-bar")).toContainText(
      "星見 廃墟",
    );
    await expect(page.getByTestId("capture-keyword-edit")).toHaveCount(0);
  } finally {
    server.kill();
  }
});

test("switching cases closes an uncommitted keyword edit", async ({
  page,
}) => {
  const server = await openApp(page, { width: 1400, height: 900 });
  try {
    await page.getByTestId("capture-keyword-btn").click();
    await page.getByTestId("capture-keyword-input").fill("下書きキーワード");
    await page.evaluate(async () => {
      const api = (
        window as unknown as {
          __argboardTest?: { createProject: () => Promise<unknown> };
        }
      ).__argboardTest;
      await api?.createProject();
    });
    await expect(page.getByTestId("capture-keyword-edit")).toHaveCount(0);
    await expect(page.getByTestId("capture-keyword-bar")).toHaveCount(0);

    await page.getByTestId("capture-keyword-btn").click();
    await expect(page.getByTestId("capture-keyword-input")).toHaveValue("");
    await page.keyboard.press("Escape");
    await page.getByTestId("capture-input").fill("別ケースのカード");
    await page.getByTestId("capture-input").press("Enter");
    await page
      .getByTestId("stream-card")
      .filter({ hasText: "別ケースのカード" })
      .click();
    await expect(page.getByTestId("inspector-body")).toHaveValue("");
  } finally {
    server.kill();
  }
});

for (const size of [
  { width: 1400, height: 900, name: "pc-1400x900" },
  { width: 412, height: 839, name: "phone-412x839" },
  { width: 360, height: 740, name: "phone-360x740" },
  { width: 740, height: 360, name: "phone-740x360" },
]) {
  test(`keyword record layout ${size.name}`, async ({ page }) => {
    const server = await openApp(page, size);
    try {
      await page.getByTestId("capture-input").fill("観測所");
      await page.getByTestId("capture-input").press("Enter");
      const card = page.getByTestId("stream-card").filter({ hasText: "観測所" });
      if (!(await card.isVisible())) {
        await page.locator(".side-toggle").click();
      }
      await card.click();
      const dig = page.getByTestId("inspector-dig-start");
      await dig.scrollIntoViewIfNeeded();
      await dig.click();
      await expect(page.getByTestId("capture-input")).toBeVisible();
      await page.getByTestId("capture-keyword-btn").click();
      await page.getByTestId("capture-keyword-input").fill("星見 廃墟");
      await page.getByTestId("capture-keyword-input").press("Enter");
      await expect(page.getByTestId("capture-keyword-bar")).toBeVisible();
      const key = page.getByTestId("capture-keyword-btn");
      await expect(key).toBeVisible();
      const box = await key.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(32);
      const block = await page.locator(".capture-block").boundingBox();
      expect((block?.y ?? 0) + (block?.height ?? 0)).toBeLessThanOrEqual(
        size.height + 0.5,
      );
      fs.mkdirSync(shotDir, { recursive: true });
      await page.screenshot({
        path: path.join(shotDir, `${size.name}.png`),
        fullPage: true,
      });
    } finally {
      server.kill();
    }
  });
}
