import * as fs from "node:fs";
import * as path from "node:path";
import { expect, type Page } from "@playwright/test";
import { parseZip, projectJsonFromZip } from "../ui/media.ts";
import { appServer, test } from "./app-server";

const OGP_IMAGE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const SEED = {
  version: 1,
  id: "old-ogp",
  name: "古いカード",
  createdAt: 1,
  cards: [
    {
      id: "old",
      title: "前に取った画像の付いたカード",
      body: "出典URLと画像が保存されています。",
      url: "https://example.com/old-page",
      ogpImage: OGP_IMAGE,
      foundAt: 1,
    },
  ],
  links: [],
  boards: [
    {
      id: "main-board",
      name: "メインボード",
      cardIds: ["old"],
      positions: { old: { x: 120, y: 140 } },
    },
  ],
};

type TestApi = {
  getState: () => {
    id: string;
    cards: { id: string; ogpImage?: string }[];
  };
  importProjectFromText: (text: string) => Promise<unknown>;
  setAppMode: (mode: "contemplate") => Promise<void>;
  selectSingleCard: (id: string) => void;
};

const state = (page: Page) =>
  page.evaluate(
    () =>
      (globalThis as unknown as { __argboardTest: TestApi }).__argboardTest
        .getState(),
  );

test("an old card with ogpImage shows the image and keeps it through export and import", async ({
  page,
}, testInfo) => {
  const { origin, server } = await appServer();

  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForFunction(
      () =>
        Boolean(
          (globalThis as unknown as { __argboardTest?: TestApi })
            .__argboardTest,
        ),
    );

    const sourceId = await page.evaluate(async (seed) => {
      const api = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      await api.importProjectFromText(JSON.stringify(seed));
      await api.setAppMode("contemplate");
      return api.getState().id;
    }, SEED);
    expect(sourceId).toBeTruthy();

    const thumb = page.locator(
      '[data-testid="board-node"][data-card-id="old"] .board-node__ogp-thumb',
    );
    await expect(thumb).toBeVisible();
    await expect
      .poll(() =>
        thumb.evaluate((el) => (el as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);

    await page.evaluate(() => {
      (globalThis as unknown as { __argboardTest: TestApi }).__argboardTest
        .selectSingleCard("old");
    });
    const preview = page.locator(".inspector__ogp-preview img");
    await expect(preview).toBeVisible();
    await expect
      .poll(() =>
        preview.evaluate((el) => (el as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);

    await page.getByTestId("project-menu-toggle").click();
    await expect(page.getByTestId("export-btn")).toBeVisible();
    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("export-btn").click();
    const download = await downloadPromise;
    const zipPath = testInfo.outputPath("old-ogp.zip");
    fs.mkdirSync(path.dirname(zipPath), { recursive: true });
    await download.saveAs(zipPath);
    const json = JSON.parse(
      projectJsonFromZip(
        parseZip(new Uint8Array(fs.readFileSync(zipPath))),
      ),
    ) as { cards: { id: string; ogpImage?: string }[] };
    expect(json.cards.find((card) => card.id === "old")?.ogpImage).toBe(
      OGP_IMAGE,
    );

    await page.getByTestId("project-menu-toggle").click();
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByTestId("import-btn").click();
    const chooser = await chooserPromise;
    await chooser.setFiles(zipPath);
    await expect
      .poll(async () => {
        const current = await state(page);
        return current.id === sourceId
          ? undefined
          : current.cards.find((card) => card.id === "old")?.ogpImage;
      })
      .toBe(OGP_IMAGE);

    const importedThumb = page.locator(
      '[data-testid="board-node"][data-card-id="old"] .board-node__ogp-thumb',
    );
    await expect(importedThumb).toBeVisible();
    await expect
      .poll(() =>
        importedThumb.evaluate((el) => (el as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
  } finally {
    server.kill("SIGTERM");
  }
});
