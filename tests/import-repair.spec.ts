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

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = cp.spawn("node", ["scripts/serve.js"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  await expect
    .poll(async () => (await fetch(origin).catch(() => null))?.ok)
    .toBe(true);
  return { origin, stop: () => server.kill() };
}

const broken = (id: string) => ({
  version: 1,
  id,
  name: "形のおかしいファイル",
  createdAt: 1_700_000_000_000,
  cards: [
    {
      id: "c1",
      title: "タグが文字のカード",
      tags: "abc",
      storyWhen: 5,
      foundAt: 1_700_000_000_000,
    },
    { id: "c2", title: 42, body: ["配列のメモ"], foundAt: "1700000000001" },
  ],
  links: [{ id: "l1", from: "c1", to: "c2", kind: "connects", createdAt: 1 }],
  boards: [{ id: "b1", name: "メイン", cardIds: [], positions: {} }],
});

type Api = {
  getState: () => {
    id: string;
    name: string;
    cards: { id: string; title: string; tags?: unknown; body?: unknown }[];
  };
  importProjectFromText: (text: string) => Promise<unknown>;
  listProjects: () => { id: string }[];
  flushSave: () => Promise<void>;
};
const api = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __argboardTest: Api }).__argboardTest.getState(),
  );

async function open(page: Page, origin: string) {
  await page.goto(`${origin}/?test=1`);
  await page.waitForSelector('[data-testid="save-status"].is-saved');
}

test("a file with wrong field types is fixed on import and still opens after reload", async ({
  page,
}) => {
  const server = await startServer();
  try {
    await page.setViewportSize({ width: 1400, height: 900 });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await open(page, server.origin);
    await page.evaluate(
      async (text) => {
        const t = (window as unknown as { __argboardTest: Api }).__argboardTest;
        await t.importProjectFromText(text);
        await t.flushSave();
      },
      JSON.stringify(broken("p-broken")),
    );
    await expect(page.getByText("タグが文字のカード").first()).toBeVisible();

    await page.reload();
    await page.waitForSelector('[data-testid="save-status"].is-saved');
    await expect(page.getByText("タグが文字のカード").first()).toBeVisible();
    await expect(page.locator(".topbar")).toBeVisible();
    const state = await api(page);
    expect(state.name).toBe("形のおかしいファイル（取り込み）");
    const c1 = state.cards.find((c) => c.id === "c1")!;
    const c2 = state.cards.find((c) => c.id === "c2")!;
    expect(c1.tags).toEqual(["abc"]);
    expect(c2.title).toBe("42");
    expect(String(c2.body)).toContain("配列のメモ");
    expect(errors).toEqual([]);
  } finally {
    server.stop();
  }
});

test("a file that cannot be fixed is refused in plain words and nothing is saved", async ({
  page,
}) => {
  const server = await startServer();
  try {
    await page.setViewportSize({ width: 1400, height: 900 });
    await open(page, server.origin);
    const before = await page.evaluate(
      () =>
        (
          window as unknown as { __argboardTest: Api }
        ).__argboardTest.listProjects().length,
    );
    const bad = { ...broken("p-null"), cards: [null] };
    const message = await page.evaluate(async (text) => {
      try {
        await (
          window as unknown as { __argboardTest: Api }
        ).__argboardTest.importProjectFromText(text);
        return "";
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    }, JSON.stringify(bad));
    expect(message).toContain("読み込めませんでした");
    expect(message).not.toMatch(/null|undefined|Cannot read/);
    const after = await page.evaluate(
      () =>
        (
          window as unknown as { __argboardTest: Api }
        ).__argboardTest.listProjects().length,
    );
    expect(after).toBe(before);
  } finally {
    server.stop();
  }
});

test("data that was already saved in a broken shape still opens and is kept", async ({
  page,
}) => {
  const server = await startServer();
  try {
    await page.setViewportSize({ width: 1400, height: 900 });
    await open(page, server.origin);
    // Write the broken project straight into IndexedDB, like an older import did.
    await page.evaluate(async (project) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("argboard", 2);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("projects", "readwrite");
          tx.objectStore("projects").put(project);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        request.onerror = () => reject(request.error);
      });
      localStorage.setItem("argboard.activeProjectId", project.id);
    }, broken("p-stored"));
    await page.reload();
    await page.waitForSelector('[data-testid="save-status"].is-saved');
    await expect(page.getByText("タグが文字のカード").first()).toBeVisible();
    const state = await api(page);
    expect(state.id).toBe("p-stored");
    expect(state.cards.map((c) => c.id).sort()).toEqual(["c1", "c2"]);
    expect(state.cards.find((c) => c.id === "c1")!.tags).toEqual(["abc"]);
  } finally {
    server.stop();
  }
});
