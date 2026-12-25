import * as cp from "node:child_process";
import * as net from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { memoryRoom } from "./memory-room.ts";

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

type Api = {
  getState: () => {
    id: string;
    share?: { room: string; pending: unknown[] };
    cards: { id: string; title: string; image?: string }[];
  };
  addCard: (title: string) => Promise<string | null>;
  updateCardRole: (id: string, role: "finding" | "thought") => Promise<void>;
  flushSave: () => Promise<void>;
  pasteExploreImage: (blob: Blob) => Promise<string | null>;
  patchExploreImageDraft: (patch: { title?: string }) => void;
  commitExploreImageDraft: () => Promise<string | null>;
  setPanelPhase: (phase: "wide" | "rail" | "closed") => Promise<void>;
};
const call = <T>(page: Page, fn: (api: Api, arg: string) => T, arg = "") =>
  page.evaluate(
    ([source, arg]) => {
      const api = (window as unknown as { __argboardTest: Api }).__argboardTest;
      // biome-ignore lint/security/noGlobalEval: runs a test-only helper
      return (0, eval)(source)(api, arg);
    },
    [fn.toString(), arg] as const,
  ) as Promise<Awaited<T>>;
const titles = async (page: Page) =>
  (await call(page, (api) => api.getState())).cards.map((c) => c.title);
const add = async (page: Page, title: string) => {
  const id = await call(page, (api, t) => api.addCard(t), title);
  await call(page, (api) => api.flushSave());
  return id;
};

async function ready(page: Page) {
  await page.waitForFunction(() => {
    const t = (window as unknown as { __argboardTest?: Api }).__argboardTest;
    return !!t?.getState();
  });
  await page.waitForSelector('[data-testid="save-status"].is-saved');
}

test("cards added in two tabs of the same browser are both kept", async ({
  browser,
}) => {
  const server = await startServer();
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  try {
    const one = await context.newPage();
    await one.goto(`${server.origin}/?test=1`);
    await ready(one);
    const two = await context.newPage();
    await two.goto(`${server.origin}/?test=1`);
    await ready(two);

    await add(one, "タブ1のカード");
    // The other tab learns about it without a reload.
    await expect.poll(() => titles(two)).toContain("タブ1のカード");
    await add(two, "タブ2のカード");
    await expect.poll(() => titles(one)).toContain("タブ2のカード");

    // Both edit at nearly the same time, before either hears from the other.
    await Promise.all([add(one, "同時1"), add(two, "同時2")]);
    for (const page of [one, two]) {
      await expect
        .poll(() => titles(page))
        .toEqual(
          expect.arrayContaining([
            "タブ1のカード",
            "タブ2のカード",
            "同時1",
            "同時2",
          ]),
        );
    }

    const third = await context.newPage();
    await third.goto(`${server.origin}/?test=1`);
    await ready(third);
    expect(await titles(third)).toEqual(
      expect.arrayContaining([
        "タブ1のカード",
        "タブ2のカード",
        "同時1",
        "同時2",
      ]),
    );
    for (const page of [one, two, third])
      await expect(page.getByTestId("save-status")).toHaveClass(/is-saved/);

    // Once settled, the tabs do not keep re-saving each other's copy.
    const heard = await one.evaluate(async () => {
      let count = 0;
      const channel = new BroadcastChannel("argboard.saved");
      channel.onmessage = () => count++;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      channel.close();
      return count;
    });
    expect(heard).toBe(0);
  } finally {
    await context.close();
    server.stop();
  }
});

test("a card with a screenshot from one tab survives a card added in another", async ({
  browser,
}) => {
  const server = await startServer();
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  try {
    const one = await context.newPage();
    await one.goto(`${server.origin}/?test=1`);
    await ready(one);
    const two = await context.newPage();
    await two.goto(`${server.origin}/?test=1`);
    await ready(two);

    await one.evaluate(async () => {
      const api = (window as unknown as { __argboardTest: Api }).__argboardTest;
      await api.setPanelPhase("wide");
      const canvas = document.createElement("canvas");
      canvas.width = 2;
      canvas.height = 2;
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      await api.pasteExploreImage(blob!);
      api.patchExploreImageDraft({ title: "スクショ付き" });
      await api.commitExploreImageDraft();
      await api.flushSave();
    });
    await add(two, "別のタブのカード");

    await one.reload();
    await ready(one);
    const state = await call(one, (api) => api.getState());
    const shot = state.cards.find((c) => c.title === "スクショ付き");
    expect(shot?.image).toBeTruthy();
    expect(state.cards.map((c) => c.title)).toContain("別のタブのカード");
    await expect(
      one.locator('[data-testid="stream-card-thumb"]').first(),
    ).toBeVisible();
  } finally {
    await context.close();
    server.stop();
  }
});

test("one tab alone keeps saving normally and is not mistaken for another", async ({
  browser,
}) => {
  const server = await startServer();
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  try {
    const one = await context.newPage();
    await one.goto(`${server.origin}/?test=1`);
    await ready(one);
    for (let i = 0; i < 8; i++)
      await call(one, (api, t) => api.addCard(t), `連続${i}`);
    await call(one, (api) => api.flushSave());
    await expect(one.getByTestId("save-status")).toHaveClass(/is-saved/);
    await one.reload();
    await ready(one);
    const got = await titles(one);
    for (let i = 0; i < 8; i++) expect(got).toContain(`連続${i}`);
  } finally {
    await context.close();
    server.stop();
  }
});

test("two tabs on a shared project keep both cards, here and for the other person", async ({
  browser,
}) => {
  const server = await startServer();
  const room = memoryRoom();
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  const other = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  try {
    await room.attach(context);
    await room.attach(other);
    const one = await context.newPage();
    await one.goto(`${server.origin}/?test=1`);
    await ready(one);
    one.once("dialog", (d) => void d.accept());
    await one.getByTestId("project-menu-toggle").click();
    await one.getByTestId("share-toggle").check();
    await one.keyboard.press("Escape");
    await expect
      .poll(async () => (await call(one, (api) => api.getState())).share?.room)
      .toBeTruthy();
    const roomId = (await call(one, (api) => api.getState())).share!.room;
    const two = await context.newPage();
    await two.goto(`${server.origin}/?test=1`);
    await ready(two);
    expect((await call(two, (api) => api.getState())).share?.room).toBe(roomId);

    await Promise.all([add(one, "共有タブ1"), add(two, "共有タブ2")]);
    const both = expect.arrayContaining(["共有タブ1", "共有タブ2"]);
    const peer = await other.newPage();
    await peer.goto(`${server.origin}/?test=1#join=${roomId}`);
    await ready(peer);
    await expect.poll(() => titles(peer)).toEqual(both);
    for (const page of [one, two]) {
      await expect.poll(() => titles(page)).toEqual(both);
      await expect
        .poll(
          async () =>
            (await call(page, (api) => api.getState())).share?.pending.length,
        )
        .toBe(0);
    }
    expect(room.refused).toEqual([]);
    await one.reload();
    await ready(one);
    expect(await titles(one)).toEqual(both);
  } finally {
    await context.close();
    await other.close();
    server.stop();
  }
});
