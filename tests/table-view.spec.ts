import { expect, type Page } from "@playwright/test";
import { appServer, test } from "./app-server";

const sampleProject = {
  version: 1,
  id: "table-sample",
  name: "灯台ラジオ",
  createdAt: 1,
  cards: [
    {
      id: "old",
      title: "古い発見",
      body: "一行目\n二行目",
      tags: ["灯台"],
      foundAt: 100,
    },
    {
      id: "child",
      title: "枝の発見",
      foundVia: "old",
      foundAt: 150,
    },
    {
      id: "formula",
      title: "=1+1",
      body: "先頭が数式に見える見出し",
      foundAt: 180,
    },
    {
      id: "thought",
      title: "新しい考察",
      role: "thought",
      outcome: "open",
      foundAt: 300,
    },
  ],
  links: [
    {
      id: "l1",
      from: "old",
      to: "thought",
      label: "日から推測",
      kind: "contradicts",
      createdAt: 1,
    },
  ],
  boards: [
    {
      id: "main-board",
      name: "メインボード",
      cardIds: ["old", "child", "thought"],
      positions: {
        old: { x: 10, y: 10 },
        child: { x: 10, y: 180 },
        thought: { x: 300, y: 10 },
      },
    },
  ],
  ui: { panelPhase: "closed" },
};

async function openWithSample(page: Page, origin: string, search = "?test=1") {
  await page.goto(`${origin}/${search}`);
  await page.waitForSelector('[data-testid="workspace"]');
  await page.evaluate(async (project) => {
    localStorage.setItem("argboard.installTipDismissed", "1");
    const api = (
      globalThis as typeof globalThis & {
        __argboardTest?: {
          importProjectFromText: (text: string) => Promise<unknown>;
        };
      }
    ).__argboardTest;
    if (!api) throw new Error("Test hooks were not installed");
    await api.importProjectFromText(JSON.stringify(project));
  }, sampleProject);
  await page.waitForFunction(
    () =>
      (
        globalThis as typeof globalThis & {
          __argboardTest?: { getState: () => { cards: unknown[] } };
        }
      ).__argboardTest?.getState().cards.length === 4,
  );
}

test("table tab lists cards newest-first and copies visible TSV", async ({
  context,
  page,
}) => {
  const { origin } = await appServer();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWithSample(page, origin);

  await expect(page.getByTestId("view-tab-board")).toBeVisible();
  await expect(page.getByTestId("view-tab-table")).toHaveText("表");
  await page.getByTestId("view-tab-table").click();
  await expect(page.getByTestId("card-table")).toBeVisible();

  const titles = await page
    .getByTestId("table-row")
    .locator(".card-table__col--title")
    .allTextContents();
  expect(titles).toEqual(["新しい考察", "=1+1", "古い発見", "枝の発見"]);
  await expect(page.locator(".card-table__col--title").first()).toHaveCSS(
    "position",
    "sticky",
  );
  await expect(page.getByTestId("card-table")).not.toContainText("secret-id");

  await page.getByTestId("table-columns").click();
  await page.getByTestId("table-col-body").uncheck();
  await expect(
    page.getByTestId("card-table").locator("th", { hasText: "メモ" }),
  ).toHaveCount(0);
  await page.reload();
  await page.waitForSelector('[data-testid="workspace"]');
  await page.getByTestId("view-tab-table").click();
  await expect(
    page.getByTestId("card-table").locator("th", { hasText: "メモ" }),
  ).toHaveCount(0);

  const before = await page.evaluate(() =>
    (
      globalThis as typeof globalThis & {
        __argboardTest?: { getState: () => unknown };
      }
    ).__argboardTest?.getState(),
  );
  await page.getByTestId("table-copy").click();
  await expect(page.getByTestId("table-toast")).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.split("\n")[0]).toContain("タイトル");
  expect(copied).toContain("'=1+1");
  expect(copied).not.toContain("一行目");
  const after = await page.evaluate(() =>
    (
      globalThis as typeof globalThis & {
        __argboardTest?: { getState: () => unknown };
      }
    ).__argboardTest?.getState(),
  );
  expect(after).toEqual(before);

  await page.getByTestId("view-tab-board").click();
  await expect(page.getByTestId("card-table")).toHaveCount(0);
});

test("phone table is view-only and can scroll sideways", async ({ page }) => {
  const { origin } = await appServer();
  await page.setViewportSize({ width: 390, height: 844 });
  await openWithSample(page, origin);
  await page.getByTestId("view-tab-table").click();
  await expect(page.getByTestId("card-table")).toBeVisible();
  await expect(page.getByTestId("table-columns")).toBeHidden();
  await expect(page.getByTestId("table-copy")).toBeHidden();
  await expect(
    page.getByText("横にずらすと、ほかの列が見られます。"),
  ).toBeVisible();
  const scrolled = await page.getByTestId("table-scroll").evaluate((el) => {
    el.scrollLeft = 180;
    return el.scrollLeft;
  });
  expect(scrolled).toBeGreaterThan(0);
  await expect(
    page.locator(".card-table input, .card-table textarea"),
  ).toHaveCount(0);
});

test("English table labels follow ?lang=en", async ({ page }) => {
  const { origin } = await appServer();
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWithSample(page, origin, "?test=1&lang=en");
  await expect(page.getByTestId("view-tab-table")).toHaveText("Table");
  await page.getByTestId("view-tab-table").click();
  await expect(page.getByTestId("table-copy")).toHaveText("Copy table");
  await expect(page.getByTestId("table-columns")).toHaveText("Choose columns");
});
