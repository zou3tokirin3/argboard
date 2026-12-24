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

type TestApi = {
  importProjectFromText: (text: string) => Promise<unknown>;
  setPanelPhase: (phase: "closed" | "rail" | "wide") => Promise<void>;
  selectSingleCard: (cardId: string) => void;
  setBoardViewportLocal: (viewport: {
    x: number;
    y: number;
    zoom: number;
  }) => void;
};

const SEED = {
  version: 1,
  id: "outcome-stamp",
  name: "駅の調査",
  createdAt: 1,
  cards: [
    {
      id: "plain",
      title: "共犯は清掃員？",
      role: "thought",
      foundAt: 1,
      body: "判定なし",
    },
    {
      id: "open",
      title: "犯人は駅員？",
      role: "thought",
      outcome: "open",
      foundAt: 2,
      body: "未検証",
    },
    {
      id: "held",
      title: "暗号は時刻表？",
      role: "thought",
      outcome: "held",
      foundAt: 3,
      body: "採用",
    },
    {
      id: "failed",
      title: "掲示は偽物？",
      role: "thought",
      outcome: "failed",
      foundAt: 4,
      body: "棄却",
    },
    {
      id: "finding",
      title: "改札の張り紙",
      foundAt: 5,
      body: "発見カード",
    },
  ],
  links: [{ id: "k1", from: "open", to: "held", label: "", kind: "connects" }],
  boards: [
    {
      id: "main-board",
      name: "メインボード",
      cardIds: ["plain", "open", "held", "failed", "finding"],
      positions: {
        plain: { x: 40, y: 60 },
        open: { x: 300, y: 60 },
        held: { x: 40, y: 220 },
        failed: { x: 300, y: 220 },
        finding: { x: 560, y: 60 },
      },
    },
  ],
  ui: { panelPhase: "closed" },
};

const LAYOUT_SEED = {
  ...SEED,
  links: [
    {
      id: "k1",
      from: "open",
      to: "held",
      label: "時刻が逆",
      kind: "contradicts",
    },
    { id: "k2", from: "held", to: "failed", label: "", kind: "connects" },
  ],
  boards: [
    {
      ...SEED.boards[0],
      positions: {
        plain: { x: 40, y: 70 },
        open: { x: 300, y: 70 },
        held: { x: 40, y: 230 },
        failed: { x: 300, y: 230 },
        finding: { x: 560, y: 70 },
      },
      frames: [{ id: "f1", title: "駅員まわり", x: 20, y: 40, w: 540, h: 340 }],
    },
  ],
};

async function withServer(run: (origin: string) => Promise<void>) {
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
    await run(origin);
  } finally {
    server.kill();
  }
}

async function seed(
  page: Page,
  origin: string,
  data: unknown = SEED,
) {
  await page.addInitScript(() => {
    localStorage.setItem("argboard.installTipDismissed", "1");
  });
  await page.goto(`${origin}/?test=1`);
  await page.waitForFunction(
    () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
  );
  await page.evaluate(async (project) => {
    const api = (globalThis as unknown as { __argboardTest: TestApi })
      .__argboardTest;
    await api.importProjectFromText(JSON.stringify(project));
    await api.setPanelPhase("closed");
  }, data);
  await expect(page.getByTestId("board-node").first()).toBeVisible();
}

test("board stamps mark thought outcomes and skip unset or finding cards", async ({
  page,
}) => {
  await withServer(async (origin) => {
    await seed(page, origin);
    await expect(page.getByTestId("board-outcome-stamp")).toHaveCount(3);
    await expect(
      page.locator('[data-testid="board-outcome-stamp"][data-card-id="plain"]'),
    ).toHaveCount(0);
    await expect(
      page.locator(
        '[data-testid="board-outcome-stamp"][data-card-id="finding"]',
      ),
    ).toHaveCount(0);

    const open = page.locator(
      '[data-testid="board-outcome-stamp"][data-card-id="open"]',
    );
    await expect(open).toHaveAttribute("data-outcome", "open");
    await expect(open).toHaveAttribute("aria-label", "判定: 未検証");
    await expect(open.locator("title")).toHaveText("判定: 未検証");
    await expect(open.locator("circle")).toHaveCount(1);
    await expect(open.locator("text")).toHaveText("?");

    const held = page.locator(
      '[data-testid="board-outcome-stamp"][data-card-id="held"]',
    );
    await expect(held).toHaveAttribute("aria-label", "判定: 採用");
    await expect(held.locator("circle")).toHaveCount(1);
    await expect(held.locator("path")).toHaveCount(1);

    const failed = page.locator(
      '[data-testid="board-outcome-stamp"][data-card-id="failed"]',
    );
    await expect(failed).toHaveAttribute("aria-label", "判定: 棄却");
    await expect(failed.locator("rect")).toHaveCount(1);
    await expect(failed.locator("path")).toHaveCount(1);
  });
});

test("stamp stays in front of the selection ring and does not block dragging", async ({
  page,
}) => {
  await withServer(async (origin) => {
    await seed(page, origin);
    await page.evaluate(() => {
      const api = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      api.selectSingleCard("open");
    });
    await expect(page.getByTestId("link-ring").first()).toBeVisible();

    const paint = await page.evaluate(() => {
      const front = document.querySelector(".board__link-front");
      const stamps = document.querySelector(".board__outcome-stamps");
      const stamp = document.querySelector(
        '[data-testid="board-outcome-stamp"][data-card-id="held"]',
      );
      if (!front || !stamps || !stamp) {
        throw new Error("stamp overlay or ring layer missing");
      }
      const box = stamp.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.left + box.width / 2,
        box.top + box.height / 2,
      );
      return {
        afterRing:
          (front.compareDocumentPosition(stamps) &
            Node.DOCUMENT_POSITION_FOLLOWING) !==
          0,
        pointerEvents: getComputedStyle(stamp).pointerEvents,
        hitIsStamp: Boolean(hit && stamp.contains(hit)),
      };
    });
    expect(paint.afterRing).toBe(true);
    expect(paint.pointerEvents).toBe("none");
    expect(paint.hitIsStamp).toBe(false);

    const node = page.locator(
      '[data-testid="board-node"][data-card-id="open"]',
    );
    const before = await node.evaluate((el) => el.getAttribute("transform"));
    const stampBox = await page
      .locator('[data-testid="board-outcome-stamp"][data-card-id="open"]')
      .boundingBox();
    if (!stampBox) throw new Error("open stamp missing");
    await page.mouse.move(
      stampBox.x + 3,
      stampBox.y + stampBox.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(stampBox.x + 48, stampBox.y + 36);
    await page.mouse.up();
    await expect
      .poll(async () => node.evaluate((el) => el.getAttribute("transform")))
      .not.toBe(before);
  });
});

test("filter dimming fades the stamp with the card", async ({ page }) => {
  await withServer(async (origin) => {
    await seed(page, origin);
    await page.evaluate(async () => {
      const api = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      await api.setPanelPhase("rail");
    });
    await page.getByRole("searchbox").fill("犯人は駅員");
    await page.getByTestId("stream-filter-toggle").click();
    await page.getByTestId("stream-filter-to-board").click();
    const dimmed = page.locator(
      '[data-testid="board-outcome-stamp"][data-card-id="held"]',
    );
    await expect(dimmed).toHaveClass(/is-dimmed/);
    const opacity = await dimmed.evaluate((el) => getComputedStyle(el).opacity);
    expect(Number(opacity)).toBeLessThan(0.3);
    await expect(
      page.locator('[data-testid="board-outcome-stamp"][data-card-id="open"]'),
    ).not.toHaveClass(/is-dimmed/);
  });
});

test("discovery log shows each outcome once", async ({ page }) => {
  await withServer(async (origin) => {
    await seed(page, origin);
    await page.evaluate(async () => {
      const api = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      await api.setPanelPhase("rail");
    });

    const unselected = page.locator(
      '[data-testid="stream-card"][data-card-id="held"]',
    );
    await expect(unselected.locator(".stream-card__meta-label")).toHaveText(
      /考察 · /,
    );
    await expect(unselected.locator(".stream-card__meta-label")).not.toHaveText(
      /採用/,
    );
    await expect(unselected.locator(".stream-card__outcome")).toHaveCount(1);

    await page.evaluate(() => {
      const api = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      api.selectSingleCard("held");
    });
    const selected = page.locator(
      '[data-testid="stream-card"][data-card-id="held"]',
    );
    await expect(selected).toHaveClass(/is-selected/);
    await expect(selected.getByTestId("stream-outcome-held")).toBeVisible();
    await expect(selected.locator(".stream-card__outcome")).toHaveCount(0);
  });
});

test("zoomed-out stamp stays small enough to stay inside the header and clear of labels", async ({
  page,
}) => {
  await withServer(async (origin) => {
    await seed(page, origin, LAYOUT_SEED);
    const scaleOf = () =>
      page
        .locator('[data-testid="board-outcome-stamp"][data-card-id="open"]')
        .evaluate((el) => {
          const transform = el.getAttribute("transform") ?? "";
          return Number(transform.match(/scale\(([\d.]+)\)/)?.[1] ?? "1");
        });
    const problems = () =>
      page.evaluate(() => {
        const overlap = (a: DOMRect, b: DOMRect) => {
          const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          return w > 0.01 && h > 0.01;
        };
        const rect = (el: Element) => el.getBoundingClientRect();
        const stamps = [
          ...document.querySelectorAll('[data-testid="board-outcome-stamp"]'),
        ];
        const labels = [
          ...document.querySelectorAll(".link__label, .frame-label"),
        ];
        const texts = [
          ...document.querySelectorAll(
            ".board-node__index, .board-node__title, .board-node__preview",
          ),
        ];
        const bad: string[] = [];
        for (const stamp of stamps) {
          const id = stamp.getAttribute("data-card-id") ?? "";
          const paper = document.querySelector(
            `[data-testid="board-node"][data-card-id="${id}"] .board-node__paper`,
          );
          if (!paper) {
            bad.push(`${id}:no-paper`);
            continue;
          }
          const s = rect(stamp);
          const c = rect(paper);
          if (
            s.left < c.left - 0.01 ||
            s.right > c.right + 0.01 ||
            s.top < c.top - 0.01 ||
            s.bottom > c.bottom + 0.01
          ) {
            bad.push(`${id}:outside-card`);
          }
          for (const el of [...labels, ...texts]) {
            if (overlap(s, rect(el))) {
              bad.push(
                `${id}:overlaps:${el.getAttribute("class") ?? el.tagName}`,
              );
            }
          }
        }
        return bad;
      });

    await page.evaluate(() => {
      const api = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      api.setBoardViewportLocal({ x: 20, y: 40, zoom: 1 });
    });
    expect(await scaleOf()).toBe(1);
    expect(await problems()).toEqual([]);

    await page.evaluate(() => {
      const api = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      api.setBoardViewportLocal({ x: 20, y: 40, zoom: 0.4 });
    });
    const atMinZoom = await scaleOf();
    expect(atMinZoom).toBeCloseTo(1.25, 5);
    expect(24 * atMinZoom * 0.4).toBeCloseTo(12, 4);
    expect(await problems()).toEqual([]);

    await page.evaluate(() => {
      const api = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      api.setBoardViewportLocal({ x: 20, y: 40, zoom: 0.15 });
    });
    const far = await scaleOf();
    expect(far).toBeCloseTo(1.25, 5);
    expect(24 * far * 0.15).toBeLessThan(12);
    expect(await problems()).toEqual([]);
  });
});

test("every point on the stamp hits its card and dragging the outer edge moves it", async ({
  page,
}) => {
  await withServer(async (origin) => {
    await seed(page, origin, LAYOUT_SEED);
    await page.evaluate(() => {
      const api = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      api.setBoardViewportLocal({ x: 20, y: 40, zoom: 0.4 });
    });
    const hits = await page.evaluate(() => {
      const stamp = document.querySelector(
        '[data-testid="board-outcome-stamp"][data-card-id="failed"]',
      );
      if (!stamp) throw new Error("failed stamp missing");
      const b = stamp.getBoundingClientRect();
      const points = [
        [b.left + 1, b.top + b.height / 2],
        [b.right - 1, b.top + b.height / 2],
        [b.left + b.width / 2, b.top + 1],
        [b.left + b.width / 2, b.bottom - 1],
        [b.left + b.width / 2, b.top + b.height / 2],
      ];
      return points.map(([x, y]) => {
        const el = document.elementFromPoint(x, y);
        return el?.closest('[data-testid="board-node"]')?.getAttribute(
          "data-card-id",
        );
      });
    });
    expect(hits).toEqual(["failed", "failed", "failed", "failed", "failed"]);

    const node = page.locator(
      '[data-testid="board-node"][data-card-id="failed"]',
    );
    const before = await node.evaluate((el) => el.getAttribute("transform"));
    const stampBox = await page
      .locator('[data-testid="board-outcome-stamp"][data-card-id="failed"]')
      .boundingBox();
    if (!stampBox) throw new Error("failed stamp missing");
    await page.mouse.move(stampBox.x + 3, stampBox.y + stampBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(stampBox.x + 43, stampBox.y + 33, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(async () => node.evaluate((el) => el.getAttribute("transform")))
      .not.toBe(before);
  });
});

test("stamp on a card at the frame's top-left corner stays clear of the frame label", async ({
  page,
}) => {
  await withServer(async (origin) => {
    const data = structuredClone(LAYOUT_SEED);
    data.boards[0].positions.plain = { x: 560, y: 230 };
    data.boards[0].positions.held = { x: 20, y: 40 };
    await seed(page, origin, data);
    await page.evaluate(() => {
      const api = (globalThis as unknown as { __argboardTest: TestApi })
        .__argboardTest;
      api.setBoardViewportLocal({ x: 20, y: 20, zoom: 1 });
    });
    const result = await page.evaluate(() => {
      const stamp = document.querySelector(
        '[data-testid="board-outcome-stamp"][data-card-id="held"]',
      );
      const label = document.querySelector(".frame-label");
      if (!stamp || !label) throw new Error("stamp or frame label missing");
      const s = stamp.getBoundingClientRect();
      const l = label.getBoundingClientRect();
      const w = Math.min(s.right, l.right) - Math.max(s.left, l.left);
      const h = Math.min(s.bottom, l.bottom) - Math.max(s.top, l.top);
      const hit = document
        .elementFromPoint(s.left + s.width / 2, s.top + s.height / 2)
        ?.closest('[data-testid="board-node"]')
        ?.getAttribute("data-card-id");
      return { overlaps: w > 0.01 && h > 0.01, hit };
    });
    expect(result.overlaps).toBe(false);
    expect(result.hit).toBe("held");
  });
});
