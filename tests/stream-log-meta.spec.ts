import * as cp from "node:child_process";
import * as net from "node:net";
import { type Browser, expect, type Page, test } from "@playwright/test";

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
};

const SEED = {
  version: 1,
  id: "stream-log-meta",
  name: "駅の調査",
  createdAt: 1,
  cards: [
    {
      id: "a",
      title: "改札の張り紙",
      foundAt: 1,
      tags: ["駅"],
      storyWhen: "Day1 08:30",
      storyUntil: "13:00",
    },
    {
      id: "b",
      title: "掲示板の暗号は暗号では?",
      role: "thought",
      outcome: "open",
      foundAt: 1,
    },
    {
      id: "c",
      title: "下のカード",
      foundAt: 1,
      foundVia: "a",
      storyWhen: "Day1 09:00",
      storyUntil: "10:00",
    },
    {
      id: "d",
      title: "孫のカード",
      foundAt: 1,
      foundVia: "c",
    },
  ],
  links: [],
  boards: [
    {
      id: "main-board",
      name: "メインボード",
      cardIds: ["a", "b"],
      positions: { a: { x: 32, y: 80 }, b: { x: 280, y: 80 } },
    },
  ],
  ui: { panelPhase: "closed" },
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

async function seedProject(page: Page, origin: string) {
  await page.addInitScript(() => {
    localStorage.setItem("argboard.installTipDismissed", "1");
  });
  await page.goto(`${origin}/?test=1`);
  await page.waitForFunction(
    () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
  );
  await page.evaluate(async (seed) => {
    const api = (globalThis as unknown as { __argboardTest: TestApi })
      .__argboardTest;
    await api.importProjectFromText(JSON.stringify(seed));
    await api.setPanelPhase("rail");
  }, SEED);
  await expect(page.getByTestId("stream-card").first()).toBeVisible();
  await expect(page.getByTestId("side-close")).toBeVisible();
}

async function selectCardInLog(page: Page, cardId: string) {
  await page.evaluate((id) => {
    const api = (globalThis as unknown as { __argboardTest: TestApi })
      .__argboardTest;
    api.selectSingleCard(id);
  }, cardId);
  const row = page.locator(
    `[data-testid="stream-card"][data-card-id="${cardId}"]`,
  );
  await expect(row).toHaveClass(/is-selected/);
  await expect(row.locator(".stream-card__meta-tools")).toBeVisible();
  await row.scrollIntoViewIfNeeded();
}

type RowInfo = {
  viewportWidth: number;
  viewportHeight: number;
  panel: {
    left: number;
    right: number;
    top: number;
    bottom: number;
  };
  row: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    clientWidth: number;
    scrollWidth: number;
  };
  controls: {
    testId: string | null;
    label: string | null;
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
    hit: boolean;
  }[];
  texts: {
    cls: string;
    text: string;
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
    scrollWidth: number;
    clientWidth: number;
  }[];
  overlaps: string[];
};

async function inspectSelectedRow(
  page: Page,
  cardId: string,
): Promise<RowInfo> {
  return page.evaluate((id) => {
    const card = document.querySelector(
      `[data-testid="stream-card"][data-card-id="${id}"]`,
    );
    const row = card?.querySelector(".stream-card__meta-row");
    const panel = document.querySelector(".side-panel");
    if (!row || !panel) throw new Error("selected meta row is missing");
    const rect = (el: Element) => {
      const r = el.getBoundingClientRect();
      return {
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      };
    };
    const rowRect = rect(row);
    const controls = [...row.querySelectorAll("button")].map((el) => {
      const r = rect(el);
      const hitEl = document.elementFromPoint(
        (r.left + r.right) / 2,
        (r.top + r.bottom) / 2,
      );
      return {
        testId: el.getAttribute("data-testid"),
        label: el.getAttribute("aria-label"),
        ...r,
        hit: Boolean(hitEl && (hitEl === el || el.contains(hitEl))),
      };
    });
    const textEls = [
      ...row.querySelectorAll(
        "time, .stream-card__story-when, .stream-card__status",
      ),
    ];
    const texts = textEls.map((el) => ({
      cls: el.className || el.tagName,
      text: el.textContent?.trim() ?? "",
      ...rect(el),
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    const things = [
      ...[...row.querySelectorAll("button")].map((el) => ({
        name: el.getAttribute("data-testid") ?? el.className,
        ...rect(el),
      })),
      ...textEls.map((el) => ({
        name: el.className || el.tagName,
        ...rect(el),
      })),
    ];
    const overlaps: string[] = [];
    for (let i = 0; i < things.length; i += 1) {
      for (let j = i + 1; j < things.length; j += 1) {
        const a = things[i]!;
        const b = things[j]!;
        if (
          a.left < b.right - 1 &&
          b.left < a.right - 1 &&
          a.top < b.bottom - 1 &&
          b.top < a.bottom - 1
        ) {
          overlaps.push(`${a.name} × ${b.name}`);
        }
      }
    }
    return {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      panel: rect(panel),
      row: {
        left: rowRect.left,
        right: rowRect.right,
        top: rowRect.top,
        bottom: rowRect.bottom,
        clientWidth: row.clientWidth,
        scrollWidth: row.scrollWidth,
      },
      controls,
      texts,
      overlaps,
    };
  }, cardId);
}

async function inspectThoughtRow(page: Page, cardId: string) {
  return page.evaluate((id) => {
    const row = document.querySelector(
      `[data-testid="stream-card"][data-card-id="${id}"] .stream-card__meta-row`,
    );
    const field = row?.querySelector(".inspector__outcome");
    const firstButton = field?.querySelector(
      ".inspector__outcome-toggle-btn",
    );
    const openButton = row?.querySelector('[data-testid="stream-outcome-open"]');
    const openText = openButton?.querySelector(".icon-labeled-btn__text");
    const roleToggle = row?.querySelector(".inspector__size-toggle");
    const status = row?.querySelector(".stream-card__status");
    const deleteButton = row?.querySelector('[data-testid="stream-card-delete"]');
    if (
      !row ||
      !field ||
      !firstButton ||
      !openButton ||
      !openText ||
      !roleToggle ||
      !status ||
      !deleteButton
    ) {
      throw new Error("thought row parts are missing");
    }
    const centerY = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2;
    };
    const buttonRect = openButton.getBoundingClientRect();
    const textRect = openText.getBoundingClientRect();
    const deleteRect = deleteButton.getBoundingClientRect();
    return {
      outcomeOffsetLeft:
        firstButton.getBoundingClientRect().left -
        field.getBoundingClientRect().left,
      openLabelFits:
        textRect.left >= buttonRect.left - 0.5 &&
        textRect.right <= buttonRect.right + 0.5,
      roleCenterY: centerY(roleToggle),
      statusCenterY: centerY(status),
      deleteCenterY: centerY(deleteButton),
      deleteVisible: deleteRect.width > 0 && deleteRect.height > 0,
    };
  }, cardId);
}

async function expectSelectedRowFits(
  page: Page,
  cardId: string,
  expectedStory: string | null,
  minControlSize = 32,
) {
  const info = await inspectSelectedRow(page, cardId);
  expect(info.row.scrollWidth).toBeLessThanOrEqual(info.row.clientWidth + 1);
  expect(info.controls.length).toBeGreaterThan(0);
  for (const control of info.controls) {
    if (minControlSize > 0) {
      expect(
        control.width,
        `${control.testId ?? control.label} width`,
      ).toBeGreaterThanOrEqual(minControlSize);
      expect(
        control.height,
        `${control.testId ?? control.label} height`,
      ).toBeGreaterThanOrEqual(minControlSize);
    }
    expect(control.left, `${control.testId} left`).toBeGreaterThanOrEqual(0);
    expect(control.right, `${control.testId} right`).toBeLessThanOrEqual(
      info.viewportWidth + 1,
    );
    expect(control.left, `${control.testId} panel left`).toBeGreaterThanOrEqual(
      info.panel.left - 1,
    );
    expect(control.right, `${control.testId} panel right`).toBeLessThanOrEqual(
      info.panel.right + 1,
    );
    expect(control.top, `${control.testId} top`).toBeGreaterThanOrEqual(0);
    expect(control.bottom, `${control.testId} bottom`).toBeLessThanOrEqual(
      info.viewportHeight + 1,
    );
    expect(control.hit, `${control.testId ?? control.label} hittable`).toBe(
      true,
    );
  }
  for (const text of info.texts) {
    expect(text.left, `${text.cls} left`).toBeGreaterThanOrEqual(0);
    expect(text.right, `${text.cls} right`).toBeLessThanOrEqual(
      info.viewportWidth + 1,
    );
    expect(text.left, `${text.cls} panel left`).toBeGreaterThanOrEqual(
      info.panel.left - 1,
    );
    expect(text.right, `${text.cls} panel right`).toBeLessThanOrEqual(
      info.panel.right + 1,
    );
    expect(text.top, `${text.cls} top`).toBeGreaterThanOrEqual(0);
    expect(text.bottom, `${text.cls} bottom`).toBeLessThanOrEqual(
      info.viewportHeight + 1,
    );
  }
  const story = info.texts.find((text) =>
    text.cls.includes("stream-card__story-when"),
  );
  if (expectedStory) {
    expect(story).toBeDefined();
    expect(story!.text).toBe(expectedStory);
    expect(story!.width).toBeGreaterThan(0);
    expect(story!.scrollWidth).toBeLessThanOrEqual(story!.clientWidth + 1);
  } else {
    expect(story).toBeUndefined();
  }
  const deleteControl = info.controls.find(
    (control) => control.testId === "stream-card-delete",
  );
  expect(deleteControl).toBeDefined();
  expect(deleteControl!.hit).toBe(true);
  expect(info.overlaps).toEqual([]);
}

async function withPhone(
  browser: Browser,
  viewport: { width: number; height: number },
  run: (page: Page) => Promise<void>,
) {
  await withServer(async (origin) => {
    const context = await browser.newContext({
      viewport,
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    try {
      await seedProject(page, origin);
      await run(page);
    } finally {
      await context.close();
    }
  });
}

for (const screen of [
  { name: "412x839", width: 412, height: 839 },
  { name: "360x740", width: 360, height: 740 },
  { name: "740x360", width: 740, height: 360 },
] as const) {
  test(`${screen.name}: selected log card keeps actions and story time on screen`, async ({
    browser,
  }) => {
    await withPhone(browser, screen, async (page) => {
      await selectCardInLog(page, "a");
      await expectSelectedRowFits(page, "a", "Day1 08:30〜13:00");

      await selectCardInLog(page, "b");
      await expectSelectedRowFits(page, "b", null);
      await expect(
        page.locator(
          '[data-testid="stream-card"][data-card-id="b"] [data-testid="stream-outcome-open"]',
        ),
      ).toBeVisible();
      const thought = await inspectThoughtRow(page, "b");
      expect(thought.outcomeOffsetLeft).toBeLessThanOrEqual(4);
      expect(thought.openLabelFits).toBe(true);
      expect(thought.deleteVisible).toBe(true);
      expect(
        Math.abs(thought.deleteCenterY - thought.statusCenterY),
      ).toBeLessThanOrEqual(2);

      await selectCardInLog(page, "c");
      await expectSelectedRowFits(page, "c", "Day1 09:00〜10:00");
      await expect(
        page.locator(
          '[data-testid="stream-card"][data-card-id="c"] [data-testid="stream-branch-toggle"]',
        ),
      ).toBeVisible();
      await expect(
        page.locator(
          '[data-testid="stream-card"][data-card-id="c"] [data-testid="stream-clear-found-via"]',
        ),
      ).toBeVisible();
    });
  });
}

async function withDesktop(
  browser: Browser,
  viewport: { width: number; height: number },
  run: (page: Page) => Promise<void>,
) {
  await withServer(async (origin) => {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    try {
      await seedProject(page, origin);
      await run(page);
    } finally {
      await context.close();
    }
  });
}

async function evaluateWhileResponsive<T>(
  page: Page,
  fn: () => T | Promise<T>,
  ms = 2000,
): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      page.evaluate(fn),
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

test("740x360: sticky trail does not cover the selected card actions", async ({
  browser,
}) => {
  await withPhone(browser, { width: 740, height: 360 }, async (page) => {
    const selectAndCenter = async (cardId: string) => {
      await page.evaluate((id) => {
        const api = (globalThis as unknown as { __argboardTest: TestApi })
          .__argboardTest;
        api.selectSingleCard(id);
      }, cardId);
      await page.waitForTimeout(200);
      await page.evaluate((id) => {
        document
          .querySelector(`[data-testid="stream-card"][data-card-id="${id}"]`)
          ?.scrollIntoView({ block: "center" });
      }, cardId);
      await page.waitForTimeout(300);
    };
    await selectAndCenter("a");
    await selectAndCenter("b");
    await expect(page.getByTestId("stream-sticky-trail")).toBeVisible();
    await expectSelectedRowFits(page, "b", null);
    const overlaps = await page.evaluate(() => {
      const trail = document
        .querySelector('[data-testid="stream-sticky-trail"]')
        ?.getBoundingClientRect();
      const row = document
        .querySelector(
          '[data-testid="stream-card"][data-card-id="b"] .stream-card__meta-row',
        )
        ?.getBoundingClientRect();
      if (!trail || !row) throw new Error("trail or row is missing");
      return (
        trail.left < row.right &&
        row.left < trail.right &&
        trail.top < row.bottom &&
        row.top < trail.bottom
      );
    });
    expect(overlaps).toBe(false);
  });
});

for (const screen of [
  { name: "801x600", width: 801, height: 600 },
  { name: "1400x900", width: 1400, height: 900 },
] as const) {
  test(`${screen.name}: rail selected log card keeps delete visible and pressable`, async ({
    browser,
  }) => {
    await withDesktop(browser, screen, async (page) => {
      for (const [cardId, story] of [
        ["a", "Day1 08:30〜13:00"],
        ["b", null],
        ["c", "Day1 09:00〜10:00"],
      ] as const) {
        await selectCardInLog(page, cardId);
        await expectSelectedRowFits(page, cardId, story, 0);
        if (cardId === "b") {
          const thought = await inspectThoughtRow(page, "b");
          expect(thought.outcomeOffsetLeft).toBeLessThanOrEqual(4);
          expect(thought.openLabelFits).toBe(true);
          expect(thought.deleteVisible).toBe(true);
          expect(
            Math.abs(thought.deleteCenterY - thought.roleCenterY),
          ).toBeLessThanOrEqual(4);
        }
      }
    });
  });
}

test("740x360: selecting a placed card from the log does not freeze the page", async ({
  browser,
}) => {
  await withPhone(browser, { width: 740, height: 360 }, async (page) => {
    const row = page.locator('[data-testid="stream-card"][data-card-id="a"]');
    await row.scrollIntoViewIfNeeded();
    await row.locator(".stream-card__main").tap();
    await expect(row).toHaveClass(/is-selected/);
    const responsive = await evaluateWhileResponsive(
      page,
      () =>
        document
          .querySelector('[data-testid="board-focus"]')
          ?.getAttribute("data-testid") ?? null,
    );
    expect(responsive).toBe("board-focus");
    await page.getByTestId("side-open").tap();
    await expect(page.getByTestId("side-close")).toBeVisible();
    await row.scrollIntoViewIfNeeded();
    await expectSelectedRowFits(page, "a", "Day1 08:30〜13:00");
  });
});

test("1400x900: PC selected log card keeps the one-line layout", async ({
  browser,
}) => {
  await withServer(async (origin) => {
    const context = await browser.newContext({
      viewport: { width: 1400, height: 900 },
    });
    const page = await context.newPage();
    try {
      await page.addInitScript(() => {
        localStorage.setItem("argboard.installTipDismissed", "1");
      });
      await page.goto(`${origin}/?test=1`);
      await page.waitForFunction(
        () => (globalThis as { __argboardTest?: TestApi }).__argboardTest,
      );
      await page.evaluate(async (seed) => {
        const api = (globalThis as unknown as { __argboardTest: TestApi })
          .__argboardTest;
        await api.importProjectFromText(JSON.stringify(seed));
        await api.setPanelPhase("wide");
        api.selectSingleCard("c");
      }, SEED);
      const row = page.locator(
        '[data-testid="stream-card"][data-card-id="c"] .stream-card__meta-row',
      );
      await expect(row).toBeVisible();
      const layout = await row.evaluate((el) => {
        const rowStyle = getComputedStyle(el);
        const tools = el.querySelector(".stream-card__meta-tools");
        const time = el.querySelector("time");
        if (!tools || !time) throw new Error("meta row parts are missing");
        return {
          rowWrap: rowStyle.flexWrap,
          toolsWrap: getComputedStyle(tools).flexWrap,
          rowHeight: el.getBoundingClientRect().height,
          timeCenter:
            time.getBoundingClientRect().top +
            time.getBoundingClientRect().height / 2,
          toolsCenter:
            tools.getBoundingClientRect().top +
            tools.getBoundingClientRect().height / 2,
        };
      });
      expect(layout.rowWrap).toBe("nowrap");
      expect(layout.toolsWrap).toBe("nowrap");
      expect(Math.abs(layout.timeCenter - layout.toolsCenter)).toBeLessThan(16);
      expect(layout.rowHeight).toBeLessThanOrEqual(64);

      await page.evaluate(() => {
        const api = (globalThis as unknown as { __argboardTest: TestApi })
          .__argboardTest;
        api.selectSingleCard("b");
      });
      const thoughtRow = page.locator(
        '[data-testid="stream-card"][data-card-id="b"]',
      );
      await expect(thoughtRow).toHaveClass(/is-selected/);
      await expectSelectedRowFits(page, "b", null, 0);
      const thought = await inspectThoughtRow(page, "b");
      expect(thought.outcomeOffsetLeft).toBeLessThanOrEqual(4);
      expect(thought.openLabelFits).toBe(true);
      expect(thought.deleteVisible).toBe(true);
      expect(
        Math.abs(thought.deleteCenterY - thought.roleCenterY),
      ).toBeLessThanOrEqual(4);
    } finally {
      await context.close();
    }
  });
});
