import * as cp from "node:child_process";
import * as net from "node:net";
import { expect, type Page, test } from "@playwright/test";

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as net.AddressInfo;
      server.close(() => resolve(addr.port));
    });
  });
}

type Link = { id: string; from: string; to: string; label?: string };
type TestApi = {
  getState: () => { links: Link[]; cards: { id: string }[] };
  addCard: (title: string) => Promise<string | null>;
  setAppMode: (mode: "contemplate") => Promise<void>;
  setPanelPhase: (phase: "closed") => Promise<void>;
  placeCardOnBoard: (id: string, x: number, y: number) => Promise<void>;
};
const api = (page: Page) =>
  page.evaluate(
    () =>
      (globalThis as unknown as { __argboardTest: TestApi }).__argboardTest
        .getState().links,
  );
const linkOf = async (page: Page, from: string, to: string) =>
  (await api(page)).find((link) => link.from === from && link.to === to);

async function center(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`${selector} is not on screen`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function drawThread(page: Page, from: string, to: string | null) {
  const start = await center(
    page,
    `[data-testid="board-node"][data-card-id="${from}"] [data-testid="link-handle"]`,
  );
  const end = to
    ? await center(page, `[data-testid="board-node"][data-card-id="${to}"]`)
    : { x: start.x + 60, y: start.y + 260 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 6 });
  await page.mouse.up();
}

test("threads can be labelled on the board right after drawing", async ({
  page,
}) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  try {
    await expect
      .poll(async () => (await fetch(origin).catch(() => null))?.ok)
      .toBe(true);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForFunction(
      () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
    );
    const [a, b, c] = await page.evaluate(async () => {
      const t = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      const ids = [await t.addCard("A"), await t.addCard("B")];
      ids.push(await t.addCard("C"));
      await t.setAppMode("contemplate");
      await t.setPanelPhase("closed");
      await t.placeCardOnBoard(ids[0]!, 60, 60);
      await t.placeCardOnBoard(ids[1]!, 460, 60);
      await t.placeCardOnBoard(ids[2]!, 60, 400);
      return ids as string[];
    });
    // 右パネルを閉じていても、ボードの上で書ける。
    await page.locator(".right-panel-b__toggle").click();
    await expect(page.locator(".right-panel-b--closed")).toBeVisible();
    const field = page.getByTestId("link-label-field");

    // 引いた直後に欄が出て、Enter で保存する。糸は選ばない。
    await drawThread(page, a!, b!);
    await expect(field).toBeFocused();
    await expect(page.locator(".link--hit.is-selected")).toHaveCount(0);
    await page.keyboard.type("同一人物？");
    await page.keyboard.press("Enter");
    await expect(field).toHaveCount(0);
    await expect.poll(async () => (await linkOf(page, a!, b!))?.label).toBe(
      "同一人物？",
    );

    // 変換を確定する Enter では閉じない。Esc は書いた分を捨て、糸は残す。
    await drawThread(page, a!, c!);
    await expect(field).toBeFocused();
    await field.fill("変換中");
    await field.dispatchEvent("compositionstart", { data: "へんかん" });
    await field.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await expect(field).toBeFocused();
    await field.dispatchEvent("compositionend", { data: "変換" });
    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    expect((await linkOf(page, a!, c!))?.label).toBeUndefined();

    // 書きかけのまま次の糸を引くと、保存して閉じる。
    await drawThread(page, b!, c!);
    await expect(field).toBeFocused();
    await page.keyboard.type("書きかけ");
    await expect(field).toHaveValue("書きかけ");
    await drawThread(page, c!, b!);
    await expect.poll(async () => (await linkOf(page, b!, c!))?.label).toBe(
      "書きかけ",
    );
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("");
    // 何も書かずに次の操作をすると、欄が消えて糸は残る。
    await page.getByTestId("board-canvas").click({ position: { x: 900, y: 700 } });
    await expect(field).toHaveCount(0);
    expect(await linkOf(page, c!, b!)).toBeTruthy();

    // ラベルを押すと、その場で直せる。欄の外を押すと保存する。
    const ab = (await linkOf(page, a!, b!))!;
    const label = page
      .locator(".links--visual .link__label")
      .filter({ hasText: "同一人物？" });
    const labelBox = (await label.boundingBox())!;
    await page.mouse.click(
      labelBox.x + labelBox.width / 2,
      labelBox.y + labelBox.height / 2,
    );
    await expect(field).toHaveValue("同一人物？");
    await field.fill("別人？");
    await page.getByTestId("board-canvas").click({ position: { x: 900, y: 700 } });
    await expect(field).toHaveCount(0);
    await expect
      .poll(async () => (await api(page)).find((l) => l.id === ab.id)?.label)
      .toBe("別人？");

    // ラベルのない糸を押すと「＋ひとこと」の札が出る。
    const ac = (await linkOf(page, a!, c!))!;
    const mid = await center(
      page,
      `.links--visual [data-testid="link-line"][data-link-id="${ac.id}"]`,
    );
    await page.mouse.click(mid.x, mid.y);
    await page.getByTestId("link-label-add").click();
    await expect(field).toBeFocused();
    await page.keyboard.type("同じ時刻");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await linkOf(page, a!, c!))?.label).toBe(
      "同じ時刻",
    );

    // 同じ向きにもう一度引くと、今ある糸の欄を開く。
    const count = (await api(page)).length;
    await drawThread(page, a!, b!);
    await expect(field).toHaveValue("別人？");
    expect((await api(page)).length).toBe(count);
    await page.keyboard.press("Escape");

    // 何もない場所で離すと、考察カードを作り、欄は出さない。
    await drawThread(page, c!, null);
    await expect.poll(async () => (await api(page)).length).toBe(count + 1);
    await expect(field).toHaveCount(0);
  } finally {
    server.kill();
  }
});
