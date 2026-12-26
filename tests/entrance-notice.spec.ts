import { type BrowserContext, expect, type Page } from "@playwright/test";
import { appServer, test } from "./app-server";

const PAGES_ORIGIN = "https://zou3tokirin3.github.io/argboard";
const MESSAGE =
  "ARGBoardの入口が新しくなりました。共有は、新しい入口で使えます。ここに記録がある人は、書き出して、新しい入口で読み込んでください（自動では移りません）。";
const MULTIPLE_PROJECTS =
  "書き出せるのは、いま開いているプロジェクトだけです。プロジェクトごとに書き出してください。";

type NoticeApi = {
  createProject: (name?: string) => Promise<unknown>;
  flushSave: () => Promise<void>;
};

async function routeGithubPages(context: BrowserContext, origin: string) {
  await context.route(`${PAGES_ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.startsWith("/argboard/")
      ? url.pathname.slice("/argboard".length)
      : "/";
    const response = await route.fetch({
      url: `${origin}${path}${url.search}`,
    });
    await route.fulfill({ response });
  });
}

async function waitForApp(page: Page) {
  await page.waitForFunction(() =>
    Boolean(
      (globalThis as typeof globalThis & { __argboardTest?: NoticeApi })
        .__argboardTest,
    ),
  );
  await page.waitForSelector('[data-testid="workspace"]');
}

async function openOnGithubPages(page: Page) {
  await page.goto(`${PAGES_ORIGIN}/?test=1`);
  await waitForApp(page);
}

test("entrance notice offers export and the new entrance, and notes multiple projects", async ({
  context,
  page,
}) => {
  const { origin, server } = await appServer();
  try {
    await routeGithubPages(context, origin);
    await page.setViewportSize({ width: 1280, height: 800 });
    await openOnGithubPages(page);

    const notice = page.getByTestId("entrance-notice");
    await expect(notice).toBeVisible();
    await expect(page.getByTestId("entrance-notice-text")).toHaveText(MESSAGE);
    await expect(page.getByTestId("entrance-notice-multiple")).toHaveCount(0);
    await expect(page.getByTestId("install-tip")).toHaveCount(0);
    const open = page.getByTestId("entrance-notice-open");
    await expect(open).toHaveText("新しい入口を開く");
    await expect(open).toHaveAttribute(
      "href",
      "https://argboard.zou3tokirin3.workers.dev",
    );
    await expect(open).toHaveAttribute("target", "_blank");
    await expect(open).toHaveAttribute("rel", "noopener noreferrer");
    await expect(page.getByTestId("entrance-notice-export")).toHaveText(
      "記録を書き出す",
    );
    await expect(page.getByTestId("entrance-notice-close")).toHaveText(
      "閉じる",
    );

    await page.evaluate(async () => {
      const api = (
        globalThis as typeof globalThis & { __argboardTest?: NoticeApi }
      ).__argboardTest;
      if (!api) throw new Error("Test hooks were not installed");
      await api.createProject("別のプロジェクト");
      await api.flushSave();
    });
    await expect(page.getByTestId("entrance-notice-multiple")).toHaveText(
      MULTIPLE_PROJECTS,
    );

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("entrance-notice-export").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.zip$/);
  } finally {
    server.kill();
  }
});

test("entrance notice shows the same message and buttons on a small screen", async ({
  context,
  page,
}) => {
  const { origin, server } = await appServer();
  try {
    await routeGithubPages(context, origin);
    await page.setViewportSize({ width: 390, height: 844 });
    await openOnGithubPages(page);

    await expect(page.getByTestId("entrance-notice")).toBeVisible();
    await expect(page.getByTestId("entrance-notice-text")).toHaveText(MESSAGE);
    await expect(page.getByTestId("entrance-notice-multiple")).toHaveCount(0);
    await expect(page.getByTestId("entrance-notice-open")).toBeVisible();
    await expect(page.getByTestId("entrance-notice-export")).toBeVisible();
    await expect(page.getByTestId("entrance-notice-close")).toBeVisible();
    await expect(page.getByTestId("install-tip")).toHaveCount(0);
    const box = await page.getByTestId("entrance-notice").boundingBox();
    expect(box?.height ?? 0).toBeLessThan(844 * 0.4);
    for (const testId of [
      "entrance-notice-open",
      "entrance-notice-export",
      "entrance-notice-close",
    ]) {
      const buttonBox = await page.getByTestId(testId).boundingBox();
      expect(buttonBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  } finally {
    server.kill();
  }
});

test("closing the entrance notice hides it until the tab is closed", async ({
  context,
  page,
}) => {
  const { origin, server } = await appServer();
  try {
    await routeGithubPages(context, origin);
    await openOnGithubPages(page);
    await expect(page.getByTestId("entrance-notice")).toBeVisible();
    await page.getByTestId("entrance-notice-close").click();
    await expect(page.getByTestId("entrance-notice")).toHaveCount(0);

    await page.reload();
    await waitForApp(page);
    await expect(page.getByTestId("entrance-notice")).toHaveCount(0);

    const nextTab = await context.newPage();
    await openOnGithubPages(nextTab);
    await expect(nextTab.getByTestId("entrance-notice")).toBeVisible();
  } finally {
    server.kill();
  }
});
