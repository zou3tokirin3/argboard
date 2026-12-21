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

type State = {
  cards: { id: string }[];
  links: unknown[];
  boards: {
    positions: Record<string, { x: number; y: number }>;
    viewport?: { x: number; y: number; zoom: number };
    frames?: {
      id: string;
      title: string;
      x: number;
      y: number;
      w: number;
      h: number;
    }[];
  }[];
};
type TestApi = {
  createProject: (name: string) => Promise<unknown>;
  selectSingleCard: (id: string) => void;
  getState: () => State;
  addCard: (title: string) => Promise<string | null>;
  setAppMode: (mode: "contemplate") => Promise<void>;
  setPanelPhase: (phase: "closed") => Promise<void>;
  placeCardOnBoard: (id: string, x: number, y: number) => Promise<void>;
  connectCards: (from: string, to: string) => Promise<string | null>;
  enterReplay: () => void;
  setBoardViewportLocal: (viewport: {
    x: number;
    y: number;
    zoom: number;
  }) => void;
};
const state = (page: Page) =>
  page.evaluate(() =>
    (
      globalThis as unknown as { __argboardTest: TestApi }
    ).__argboardTest.getState(),
  );
const board = async (page: Page) => (await state(page)).boards[0]!;

async function box(page: Page, selector: string) {
  const result = await page.locator(selector).boundingBox();
  if (!result) throw new Error(`${selector} is not on screen`);
  return result;
}

async function drag(
  page: Page,
  from: { x: number; y: number },
  dx: number,
  dy: number,
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
  await page.mouse.up();
}

const middle = (b: {
  x: number;
  y: number;
  width: number;
  height: number;
}) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

async function waitForApp(page: Page, origin: string) {
  await expect
    .poll(async () => (await fetch(origin).catch(() => null))?.ok)
    .toBe(true);
  await page.goto(`${origin}/?test=1`);
  await page.waitForFunction(
    () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
  );
}

test("frames can be created, named, moved, resized and removed", async ({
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
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForFunction(
      () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
    );
    const [a, b, c] = await page.evaluate(async () => {
      const t = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      await t.createProject("frames");
      const ids = [await t.addCard("A"), await t.addCard("B")];
      ids.push(await t.addCard("C"));
      await t.setAppMode("contemplate");
      await t.setPanelPhase("closed");
      await t.placeCardOnBoard(ids[0]!, 100, 120);
      await t.placeCardOnBoard(ids[1]!, 400, 120);
      await t.placeCardOnBoard(ids[2]!, 100, 500);
      await t.connectCards(ids[0]!, ids[2]!);
      return ids as string[];
    });
    const node = (id: string) =>
      `[data-testid="board-node"][data-card-id="${id}"]`;

    // 2枚選ぶと「枠で囲む」が出る。作ると名前の欄が開く。
    await page.locator(`${node(a!)} .board-node__paper`).click();
    await expect(page.getByTestId("frame-create")).toHaveCount(0);
    await page.locator(`${node(b!)} .board-node__paper`).click();
    await page.getByTestId("frame-create").click();
    const field = page.getByTestId("frame-name-field");
    await expect(field).toBeFocused();
    await page.keyboard.type("容疑者まわり");
    await page.keyboard.press("Enter");
    await expect(field).toHaveCount(0);
    const label = page.getByTestId("frame-label");
    await expect(label).toHaveText("容疑者まわり");
    const face = ".frame__face";

    // 名前は枠の上の色の帯に乗る。
    const l = await box(page, '[data-testid="frame-label"]');
    const f = await box(page, face);
    expect(l.y).toBeGreaterThanOrEqual(f.y - 1);
    expect(l.y + l.height).toBeLessThanOrEqual(f.y + 32);
    expect(Math.abs(l.x - f.x)).toBeLessThan(10);

    // ダブルクリックで直し、Esc は捨てる。
    await label.dblclick();
    await expect(field).toBeFocused();
    await field.fill("捨てる");
    await page.keyboard.press("Escape");
    await expect(label).toHaveText("容疑者まわり");

    // 名前をドラッグすると、中のカードだけが動く。
    const before = await board(page);
    await drag(
      page,
      middle(await box(page, '[data-testid="frame-label"]')),
      40,
      30,
    );
    const moved = await board(page);
    for (const id of [a!, b!]) {
      expect(moved.positions[id]!.x - before.positions[id]!.x).toBeCloseTo(40);
      expect(moved.positions[id]!.y - before.positions[id]!.y).toBeCloseTo(30);
    }
    expect(moved.positions[c!]).toEqual(before.positions[c!]);
    expect(moved.frames![0]!.x - before.frames![0]!.x).toBeCloseTo(40);

    // つまみは枠だけを伸び縮みさせる。
    await drag(
      page,
      middle(await box(page, '[data-testid="frame-handle-se"]')),
      50,
      60,
    );
    const resized = await board(page);
    expect(resized.frames![0]!.w - moved.frames![0]!.w).toBeCloseTo(50);
    expect(resized.frames![0]!.h - moved.frames![0]!.h).toBeCloseTo(60);
    expect(resized.positions).toEqual(moved.positions);
    await drag(
      page,
      middle(await box(page, '[data-testid="frame-handle-nw"]')),
      -20,
      -10,
    );
    const grown = await board(page);
    expect(grown.frames![0]!.x - resized.frames![0]!.x).toBeCloseTo(-20);
    expect(grown.frames![0]!.w - resized.frames![0]!.w).toBeCloseTo(20);

    // 面をドラッグするとボードが動き、枠は動かない。
    const area = await box(page, face);
    await drag(page, { x: area.x + 8, y: area.y + area.height - 30 }, 30, 20);
    const panned = await board(page);
    expect(panned.viewport!.x).toBeCloseTo((grown.viewport?.x ?? 0) + 30);
    expect(panned.frames).toEqual(grown.frames);

    // 0.4倍でも名前は同じ大きさ。
    const canvas = await box(page, '[data-testid="board-canvas"]');
    await page.mouse.move(canvas.x + 500, canvas.y + 400);
    await page.keyboard.down("Control");
    for (let i = 0; i < 16; i++) await page.mouse.wheel(0, 100);
    await page.keyboard.up("Control");
    await expect
      .poll(async () => (await board(page)).viewport?.zoom)
      .toBeCloseTo(0.4);
    const small = await box(page, '[data-testid="frame-label"]');
    expect(small.height).toBeCloseTo(l.height, 0);
    await page.screenshot({ path: "test-results/frame-zoom-040.png" });

    // Delete で消えるのは枠だけ。
    await label.click();
    await expect(page.getByTestId("frame-handle-se")).toBeVisible();
    await page.screenshot({ path: "test-results/frame-selected.png" });
    await page.keyboard.press("Delete");
    await expect(page.getByTestId("frame")).toHaveCount(0);
    const end = await state(page);
    expect(end.cards).toHaveLength(3);
    expect(end.links).toHaveLength(1);
    expect(end.boards[0]!.frames).toEqual([]);
  } finally {
    server.kill();
  }
});

test("frame button needs two placed cards and naming does not scroll", async ({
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
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForFunction(
      () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
    );
    // A と B は右の端に置き、名前の欄がボードからはみ出るようにする。
    const [a, b, unplaced] = await page.evaluate(async () => {
      const t = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      await t.createProject("frames");
      const ids = [await t.addCard("A"), await t.addCard("B")];
      ids.push(await t.addCard("未配置"));
      await t.setAppMode("contemplate");
      await t.setPanelPhase("closed");
      const width = document.querySelector(
        '[data-testid="board-canvas"]',
      )!.clientWidth;
      await t.placeCardOnBoard(ids[0]!, width - 100, 200);
      await t.placeCardOnBoard(ids[1]!, width - 100, 360);
      return ids as string[];
    });
    const paper = (id: string) =>
      page.locator(
        `[data-testid="board-node"][data-card-id="${id}"] .board-node__paper`,
      );
    await page.evaluate((id) => {
      (
        globalThis as unknown as { __argboardTest: TestApi }
      ).__argboardTest.selectSingleCard(id);
    }, unplaced!);
    await paper(a!).click({ position: { x: 20, y: 60 } });
    await expect(page.getByTestId("board-focus")).toBeVisible();
    await expect(page.getByTestId("frame-create")).toHaveCount(0);
    await paper(b!).click({ position: { x: 20, y: 60 } });
    // click() はボタンを見せようとしてボードをスクロールするので、使わない。
    await page.getByTestId("frame-create").dispatchEvent("click");
    const field = page.getByTestId("frame-name-field");
    await expect(field).toBeFocused();
    await page.keyboard.type("右の端");
    const scroll = await page
      .getByTestId("board-canvas")
      .evaluate((el) => [el.scrollLeft, el.scrollTop]);
    expect(scroll).toEqual([0, 0]);
  } finally {
    server.kill();
  }
});

test("frame name stays usable when a card covers it", async ({ page }) => {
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
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(`${origin}/?test=1`);
    await page.waitForFunction(
      () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
    );
    const [a, b, cover] = await page.evaluate(async () => {
      const t = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      await t.createProject("frames");
      const ids = [await t.addCard("A"), await t.addCard("B")];
      ids.push(await t.addCard("Cover"));
      await t.setAppMode("contemplate");
      await t.setPanelPhase("closed");
      await t.placeCardOnBoard(ids[0]!, 100, 120);
      await t.placeCardOnBoard(ids[1]!, 400, 120);
      return ids as string[];
    });
    const node = (id: string) =>
      `[data-testid="board-node"][data-card-id="${id}"]`;
    // 配置すると最後のカードが選ばれるので、空きをクリックしてから2枚選ぶ。
    await page
      .getByTestId("board-canvas")
      .click({ position: { x: 24, y: 24 } });
    await page.locator(`${node(a!)} .board-node__paper`).click();
    await expect(page.getByTestId("frame-create")).toHaveCount(0);
    await page.locator(`${node(b!)} .board-node__paper`).click();
    await page.getByTestId("frame-create").click();
    const field = page.getByTestId("frame-name-field");
    await expect(field).toBeFocused();
    await page.keyboard.type("容疑者まわり");
    await page.keyboard.press("Enter");
    const label = page.getByTestId("frame-label");
    await expect(label).toHaveText("容疑者まわり");

    const named = await board(page);
    const frame = named.frames![0]!;
    await page.evaluate(
      async ({ id, x, y, from, to }) => {
        const t = (globalThis as unknown as { __argboardTest: TestApi })
          .__argboardTest;
        await t.placeCardOnBoard(id, x, y);
        await t.connectCards(from, to);
      },
      {
        id: cover!,
        x: frame.x + 8,
        y: frame.y + 8,
        from: cover!,
        to: a!,
      },
    );
    const labelBox = await box(page, '[data-testid="frame-label"]');
    const coverBox = await box(page, node(cover!));
    expect(coverBox.x).toBeLessThan(labelBox.x + labelBox.width);
    expect(coverBox.x + coverBox.width).toBeGreaterThan(labelBox.x);
    expect(coverBox.y).toBeLessThan(labelBox.y + labelBox.height);
    expect(coverBox.y + coverBox.height).toBeGreaterThan(labelBox.y);
    const overlap = {
      x: Math.max(labelBox.x, coverBox.x) + 8,
      y: Math.max(labelBox.y, coverBox.y) + 8,
    };
    await page.mouse.click(overlap.x, overlap.y);
    await expect(page.locator(`${node(cover!)}.is-selected`)).toHaveCount(1);
    await expect(page.getByTestId("frame-color-pick")).toHaveCount(0);

    await page.evaluate(
      async ({ id, x, y }) => {
        const t = (globalThis as unknown as { __argboardTest: TestApi })
          .__argboardTest;
        await t.placeCardOnBoard(id, x, y);
      },
      { id: cover!, x: frame.x, y: frame.y + frame.h + 24 },
    );
    await page
      .getByTestId("board-canvas")
      .click({ position: { x: 24, y: 24 } });
    await label.click();
    await expect(page.getByTestId("frame-handle-se")).toBeVisible();
    await expect(page.locator(`${node(cover!)}.is-selected`)).toHaveCount(0);

    await label.dblclick();
    await expect(field).toBeFocused();
    const fieldBox = await box(page, '[data-testid="frame-name-field"]');
    const fieldTop = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return el?.getAttribute("data-testid") === "frame-name-field";
    }, middle(fieldBox));
    expect(fieldTop).toBe(true);
    await field.fill("名前を直す");
    await page.keyboard.press("Enter");
    await expect(label).toHaveText("名前を直す");

    const area = await box(page, ".frame__face");
    const beforePan = await board(page);
    await drag(page, { x: area.x + 8, y: area.y + area.height - 30 }, 30, 20);
    const panned = await board(page);
    expect(panned.viewport!.x).toBeCloseTo((beforePan.viewport?.x ?? 0) + 30);
    expect(panned.frames).toEqual(beforePan.frames);

    // パターンBでは、カードを選んだときだけ右の編集欄と再生の入口が出る。
    await page.locator(`${node(a!)} .board-node__paper`).click();
    await page.getByTestId("replay-enter").click();
    await expect(page.getByTestId("replay-bar")).toBeVisible();
    await expect(page.getByTestId("frame-label")).toHaveCount(0);
    await expect(page.getByTestId("frame-handle-se")).toHaveCount(0);
    await expect(page.getByTestId("frame-name-field")).toHaveCount(0);
    await expect(page.getByTestId("frame")).toHaveCount(0);
    await page.getByTestId("replay-now").click();
    await expect(label).toHaveText("名前を直す");

    await label.click();
    await page.keyboard.press("Delete");
    await expect(page.getByTestId("frame")).toHaveCount(0);
    const end = await state(page);
    expect(end.cards).toHaveLength(3);
    expect(end.links).toHaveLength(1);
    expect(end.boards[0]!.frames).toEqual([]);
  } finally {
    server.kill();
  }
});

test("frame name stays clickable under the selection bar and thread label bar", async ({
  page,
}) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  try {
    await page.setViewportSize({ width: 1400, height: 900 });
    await waitForApp(page, origin);
    const [a, b, left, right] = await page.evaluate(async () => {
      const t = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      await t.createProject("frames");
      const ids = [await t.addCard("A"), await t.addCard("B")];
      ids.push(await t.addCard("左"), await t.addCard("右"));
      await t.setAppMode("contemplate");
      await t.setPanelPhase("closed");
      await t.placeCardOnBoard(ids[0]!, 100, 120);
      await t.placeCardOnBoard(ids[1]!, 400, 120);
      return ids as string[];
    });
    const node = (id: string) =>
      `[data-testid="board-node"][data-card-id="${id}"]`;
    await expect(page.locator(node(a!))).toBeVisible();
    await page
      .getByTestId("board-canvas")
      .click({ position: { x: 24, y: 24 } });
    await page.locator(`${node(a!)} .board-node__paper`).click();
    await page.locator(`${node(b!)} .board-node__paper`).click();
    await page.getByTestId("frame-create").click();
    const field = page.getByTestId("frame-name-field");
    await expect(field).toBeFocused();
    await page.keyboard.type(
      "第一の現場で見つかった関係者と証拠の長い名前です",
    );
    await page.keyboard.press("Enter");
    const label = page.getByTestId("frame-label");
    await expect(label).toHaveText(
      "第一の現場で見つかった関係者と証拠の長い名前です",
    );

    await page.locator(`${node(a!)} .board-node__paper`).click();
    await expect(page.getByTestId("board-focus")).toBeVisible();
    const labelBox = await box(page, '[data-testid="frame-label"]');
    const barBox = await box(page, '[data-testid="board-focus"]');
    expect(overlaps(labelBox, barBox)).toBe(false);
    const barButton = await box(page, '[data-testid="focus-set"]');
    const barTop = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return !!el?.closest('[data-testid="focus-set"]');
    }, middle(barButton));
    expect(barTop).toBe(true);
    await page.getByTestId("focus-set").click();
    await expect(page.getByTestId("focus-clear")).toBeVisible();
    await page.getByTestId("focus-clear").click();
    await expect(page.getByTestId("board-focus")).toBeVisible();
    await label.click();
    await expect(page.getByTestId("frame-handle-se")).toBeVisible();
    await expect(page.getByTestId("board-focus")).toHaveCount(0);

    const named = await board(page);
    const frame = named.frames![0]!;
    await page.evaluate(
      async ({ leftId, rightId, y }) => {
        const t = (globalThis as unknown as { __argboardTest: TestApi })
          .__argboardTest;
        await t.placeCardOnBoard(leftId, 80, y);
        await t.placeCardOnBoard(rightId, 360, y);
        await t.connectCards(leftId, rightId);
      },
      { leftId: left!, rightId: right!, y: frame.y - 140 },
    );
    await page.evaluate(() => {
      const t = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      const vp = t.getState().boards[0]!.viewport ?? { x: 0, y: 0, zoom: 1 };
      t.setBoardViewportLocal({ ...vp, y: vp.y + 56 });
    });
    // 糸全体が名前の下でも、糸を選んでラベルバーを出せる。
    await page.locator(".link--hit").last().dispatchEvent("pointerdown", {
      button: 0,
      bubbles: true,
    });
    const namedBox = await box(page, '[data-testid="frame-label"]');
    const addBox = await box(page, '[data-testid="link-label-add"]');
    expect(overlaps(namedBox, addBox)).toBe(false);
    const addTop = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return el?.getAttribute("data-testid") === "link-label-add";
    }, middle(addBox));
    expect(addTop).toBe(true);
    await page.getByTestId("link-label-add").click();
    await expect(page.getByTestId("link-label-field")).toBeVisible();
    await page.keyboard.press("Escape");
    await label.click();
    await expect(page.getByTestId("frame-handle-se")).toBeVisible();

    await label.dblclick();
    await expect(field).toBeFocused();
    await page.evaluate(() => {
      (
        globalThis as unknown as { __argboardTest: TestApi }
      ).__argboardTest.enterReplay();
    });
    await expect(page.getByTestId("replay-bar")).toBeVisible();
    await expect(page.getByTestId("frame-label")).toHaveCount(0);
    await expect(page.getByTestId("frame-handle-se")).toHaveCount(0);
    await expect(page.getByTestId("frame-name-field")).toHaveCount(0);
  } finally {
    server.kill();
  }
});

test("selected frame handle stays grabbable under another frame name", async ({
  page,
}) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  try {
    await page.setViewportSize({ width: 1400, height: 900 });
    await waitForApp(page, origin);
    const [a, b, c, d] = await page.evaluate(async () => {
      const t = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      await t.createProject("frames");
      const ids = [
        await t.addCard("A"),
        await t.addCard("B"),
        await t.addCard("C"),
        await t.addCard("D"),
      ];
      await t.setAppMode("contemplate");
      await t.setPanelPhase("closed");
      await t.placeCardOnBoard(ids[0]!, 100, 200);
      await t.placeCardOnBoard(ids[1]!, 400, 200);
      await t.placeCardOnBoard(ids[2]!, 560, 220);
      await t.placeCardOnBoard(ids[3]!, 720, 220);
      return ids as string[];
    });
    const node = (id: string) =>
      `[data-testid="board-node"][data-card-id="${id}"]`;
    await expect(page.locator(node(a!))).toBeVisible();
    await page
      .getByTestId("board-canvas")
      .click({ position: { x: 24, y: 24 } });
    await page.locator(`${node(a!)} .board-node__paper`).click();
    await page.locator(`${node(b!)} .board-node__paper`).click();
    await page.getByTestId("frame-create").click();
    const field = page.getByTestId("frame-name-field");
    await expect(field).toBeFocused();
    await page.keyboard.type("左の枠");
    await page.keyboard.press("Enter");
    await expect(field).toHaveCount(0);
    await page
      .getByTestId("board-canvas")
      .click({ position: { x: 24, y: 24 } });
    await page.locator(`${node(c!)} .board-node__paper`).click();
    await page.locator(`${node(d!)} .board-node__paper`).click();
    await page.getByTestId("frame-create").click();
    await expect(field).toBeFocused();
    await page.keyboard.type("右の枠の長い名前でつまみを覆う");
    await page.keyboard.press("Enter");
    await expect(field).toHaveCount(0);

    const created = await board(page);
    const left = created.frames!.find((frame) => frame.title === "左の枠")!;
    const right = created.frames!.find(
      (frame) => frame.title === "右の枠の長い名前でつまみを覆う",
    )!;
    await page
      .locator(`[data-testid="frame-label"][data-frame-id="${left.id}"]`)
      .click();
    await expect(page.getByTestId("frame-handle-ne")).toBeVisible();
    const handleBox = await box(page, '[data-testid="frame-handle-ne"]');
    const rightLabel = await box(
      page,
      `[data-testid="frame-label"][data-frame-id="${right.id}"]`,
    );
    const top = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return {
        handle: !!el?.closest('[data-testid="frame-handle-ne"]'),
        label: !!el?.closest('[data-testid="frame-label"]'),
      };
    }, middle(handleBox));
    expect(top.handle).toBe(true);
    if (overlaps(handleBox, rightLabel)) {
      expect(top.label).toBe(false);
    }
    const before = left;
    await drag(page, middle(handleBox), 40, -20);
    const resized = (await board(page)).frames!.find(
      (frame) => frame.id === left.id,
    )!;
    expect(resized.w - before.w).toBeCloseTo(40);
    expect(resized.h - before.h).toBeCloseTo(20);
  } finally {
    server.kill();
  }
});

test("selection bar clears two nearby frame names", async ({ page }) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  try {
    await page.setViewportSize({ width: 1400, height: 900 });
    await waitForApp(page, origin);
    const [a, b, c, d] = await page.evaluate(async () => {
      const t = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      await t.createProject("frames");
      const ids = [
        await t.addCard("A"),
        await t.addCard("B"),
        await t.addCard("C"),
        await t.addCard("D"),
      ];
      await t.setAppMode("contemplate");
      await t.setPanelPhase("closed");
      await t.placeCardOnBoard(ids[0]!, 100, 140);
      await t.placeCardOnBoard(ids[1]!, 400, 140);
      await t.placeCardOnBoard(ids[2]!, 100, 180);
      await t.placeCardOnBoard(ids[3]!, 400, 180);
      return ids as string[];
    });
    const node = (id: string) =>
      `[data-testid="board-node"][data-card-id="${id}"]`;
    const selectOnly = (id: string) =>
      page.evaluate((cardId) => {
        (
          globalThis as unknown as { __argboardTest: TestApi }
        ).__argboardTest.selectSingleCard(cardId);
      }, id);
    const addToSelection = (id: string) =>
      page
        .locator(`${node(id)} .board-node__paper`)
        .dispatchEvent("pointerdown", { button: 0, bubbles: true });
    await expect(page.locator(node(a!))).toBeVisible();
    await selectOnly(a!);
    await addToSelection(b!);
    await page.getByTestId("frame-create").click();
    const field = page.getByTestId("frame-name-field");
    await expect(field).toBeFocused();
    await page.keyboard.type("上の枠の長い名前で選択バーを覆う");
    await page.keyboard.press("Enter");
    await expect(field).toHaveCount(0);
    await selectOnly(c!);
    await addToSelection(d!);
    await page.getByTestId("frame-create").click();
    await expect(field).toBeFocused();
    await page.keyboard.type("下の枠の長い名前で選択バーを覆う");
    await page.keyboard.press("Enter");
    await expect(field).toHaveCount(0);

    const created = await board(page);
    const upper = created.frames!.find(
      (frame) => frame.title === "上の枠の長い名前で選択バーを覆う",
    )!;
    const lower = created.frames!.find(
      (frame) => frame.title === "下の枠の長い名前で選択バーを覆う",
    )!;
    await selectOnly(c!);
    await expect(page.getByTestId("board-focus")).toBeVisible();

    const upperLabel = await box(
      page,
      `[data-testid="frame-label"][data-frame-id="${upper.id}"]`,
    );
    const lowerLabel = await box(
      page,
      `[data-testid="frame-label"][data-frame-id="${lower.id}"]`,
    );
    const barBox = await box(page, '[data-testid="board-focus"]');
    expect(lowerLabel.y - (upperLabel.y + upperLabel.height)).toBeLessThan(
      barBox.height,
    );
    expect(overlaps(upperLabel, barBox)).toBe(false);
    expect(overlaps(lowerLabel, barBox)).toBe(false);
    const canvasBox = await box(page, '[data-testid="board-canvas"]');
    expect(barBox.y).toBeGreaterThanOrEqual(canvasBox.y);
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(
      canvasBox.y + canvasBox.height,
    );
    const barButton = await box(page, '[data-testid="focus-set"]');
    const barTop = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return !!el?.closest('[data-testid="focus-set"]');
    }, middle(barButton));
    expect(barTop).toBe(true);
    const hitAt = (point: { x: number; y: number }) =>
      page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return {
          frameId: el
            ?.closest("[data-testid='frame-label']")
            ?.getAttribute("data-frame-id"),
          card: !!el?.closest('[data-testid="board-node"]'),
        };
      }, point);
    const upperTop = await hitAt(middle(upperLabel));
    const lowerTop = await hitAt(middle(lowerLabel));
    expect(upperTop.frameId === upper.id || upperTop.card).toBe(true);
    expect(lowerTop.frameId === lower.id || lowerTop.card).toBe(true);
    await page.getByTestId("focus-set").click();
    await expect(page.getByTestId("focus-clear")).toBeVisible();
  } finally {
    server.kill();
  }
});

test("created frame title stays readable and clickable at zoom 0.4", async ({
  page,
}) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  try {
    await page.setViewportSize({ width: 1400, height: 900 });
    await waitForApp(page, origin);
    const [a, b] = await page.evaluate(async () => {
      const t = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      await t.createProject("frames");
      const ids = [await t.addCard("カードA"), await t.addCard("カードB")];
      await t.setAppMode("contemplate");
      await t.setPanelPhase("closed");
      await t.placeCardOnBoard(ids[0]!, 80, 120);
      await t.placeCardOnBoard(ids[1]!, 360, 120);
      return ids as string[];
    });
    const node = (id: string) =>
      `[data-testid="board-node"][data-card-id="${id}"]`;
    await page
      .getByTestId("board-canvas")
      .click({ position: { x: 24, y: 24 } });
    await page.locator(`${node(a!)} .board-node__paper`).click();
    await page.locator(`${node(b!)} .board-node__paper`).click();
    await page.getByTestId("frame-create").click();
    const field = page.getByTestId("frame-name-field");
    await expect(field).toBeFocused();
    await page.keyboard.type("容疑者まわり");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("frame-label")).toHaveText("容疑者まわり");
    await page.evaluate(() => {
      (
        globalThis as unknown as { __argboardTest: TestApi }
      ).__argboardTest.setBoardViewportLocal({ x: 40, y: 40, zoom: 0.4 });
    });
    const labelBox = await box(page, '[data-testid="frame-label"]');
    const cardBox = await box(page, node(a!));
    expect(cardBox.y).toBeGreaterThanOrEqual(labelBox.y + labelBox.height - 1);
    const top = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return !!el?.closest('[data-testid="frame-label"]');
    }, middle(labelBox));
    expect(top).toBe(true);
    await page.getByTestId("frame-label").click();
    await expect(page.getByTestId("frame-color-pick")).toBeVisible();
    const paperBox = await box(page, `${node(a!)} .board-node__paper`);
    const paperPoint = {
      x: paperBox.x + paperBox.width / 2,
      y: paperBox.y + paperBox.height * 0.8,
    };
    const paperHit = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return !!el?.closest(".board-node__paper");
    }, paperPoint);
    expect(paperHit).toBe(true);
    await page.mouse.click(paperPoint.x, paperPoint.y);
    await expect(page.locator(`${node(a!)}.is-selected`)).toHaveCount(1);
  } finally {
    server.kill();
  }
});
