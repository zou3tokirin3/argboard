import { type BrowserContext, expect, type Page } from "@playwright/test";
import { appServer, test } from "./app-server";

const PAGES_ORIGIN = "https://argboard.github.io";
const WITH_RECORDS =
  "ARGBoardの入口が新しくなりました。共有は、新しい入口で使えます。ここの記録は自動では移らないので、書き出して、新しい入口で読み込んでください。";
const EMPTY =
  "ARGBoardの入口が新しくなりました。共有は、新しい入口で使えます。";
const MULTIPLE_PROJECTS =
  "書き出せるのは、いま開いているプロジェクトだけです。プロジェクトごとに書き出してください。";

type NoticeApi = {
  getState: () => { id: string };
  addCard: (title: string) => Promise<string | null>;
  createProject: (name?: string) => Promise<unknown>;
  switchProject: (id: string) => Promise<void>;
  flushSave: () => Promise<void>;
};

async function routeGithubPages(context: BrowserContext, origin: string) {
  await context.route(`${PAGES_ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({
      url: `${origin}${url.pathname}${url.search}`,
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

test("entrance notice with records offers export and the new entrance", async ({
  context,
  page,
}) => {
  const { origin, server } = await appServer();
  try {
    await routeGithubPages(context, origin);
    await page.setViewportSize({ width: 1280, height: 800 });
    await openOnGithubPages(page);
    await page.evaluate(async () => {
      const api = (
        globalThis as typeof globalThis & { __argboardTest?: NoticeApi }
      ).__argboardTest;
      if (!api) throw new Error("Test hooks were not installed");
      const firstId = api.getState().id;
      await api.addCard("自分の記録");
      await api.createProject("別のプロジェクト");
      await api.switchProject(firstId);
      await api.flushSave();
    });
    await page.reload();
    await waitForApp(page);

    const notice = page.getByTestId("entrance-notice");
    await expect(notice).toBeVisible();
    await expect(page.getByTestId("entrance-notice-text")).toHaveText(
      WITH_RECORDS,
    );
    await expect(page.getByTestId("entrance-notice-multiple")).toHaveText(
      MULTIPLE_PROJECTS,
    );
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

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("entrance-notice-export").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.zip$/);
  } finally {
    server.kill();
  }
});

test("entrance notice without records only opens the new entrance", async ({
  context,
  page,
}) => {
  const { origin, server } = await appServer();
  try {
    await routeGithubPages(context, origin);
    await page.setViewportSize({ width: 390, height: 844 });
    await openOnGithubPages(page);

    await expect(page.getByTestId("entrance-notice")).toBeVisible();
    await expect(page.getByTestId("entrance-notice-text")).toHaveText(EMPTY);
    await expect(page.getByTestId("entrance-notice-export")).toHaveCount(0);
    await expect(page.getByTestId("entrance-notice-multiple")).toHaveCount(0);
    await expect(page.getByTestId("entrance-notice-open")).toBeVisible();
    await expect(page.getByTestId("entrance-notice-close")).toBeVisible();
    await expect(page.getByTestId("install-tip")).toHaveCount(0);
    const box = await page.getByTestId("entrance-notice").boundingBox();
    expect(box?.height ?? 0).toBeLessThan(844 * 0.4);
    const openBox = await page.getByTestId("entrance-notice-open").boundingBox();
    const closeBox = await page
      .getByTestId("entrance-notice-close")
      .boundingBox();
    expect(openBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(closeBox?.height ?? 0).toBeGreaterThanOrEqual(44);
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
