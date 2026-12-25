import * as cp from "node:child_process";
import * as net from "node:net";
import {
  type BrowserContext,
  expect,
  type Page,
  test,
  type WebSocketRoute,
} from "@playwright/test";
import { parseMessage, sequenceOps } from "../src/room-protocol.ts";
import type { OrderedOp } from "../ui/sync.ts";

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

/**
 * A room in this test process that checks messages with the real server code
 * (`parseMessage`) and answers `{ t: "error" }` the same way when it refuses.
 */
function memoryRoom() {
  const log: OrderedOp[] = [];
  const peers = new Set<WebSocketRoute>();
  const room = {
    log,
    refused: [] as string[],
    /** Refuse every push, like a full room. */
    refuseAll: false,
    async attach(context: BrowserContext) {
      await context.routeWebSocket(/\/api\/rooms\//, (ws) => {
        peers.add(ws);
        ws.onClose(() => peers.delete(ws));
        ws.onMessage((raw) => {
          try {
            const m = parseMessage(String(raw));
            if (m.t === "hello") {
              const ops = log.filter((o) => o.seq > m.since);
              ws.send(JSON.stringify({ t: "ops", ops }));
              ws.send(JSON.stringify({ t: "ops", ops: [] }));
              return;
            }
            if (room.refuseAll) throw Error("room full");
            const rows = sequenceOps(m.ops, log.length, (oid) =>
              log.find((o) => o.oid === oid),
            );
            for (const row of rows)
              if (!log.some((o) => o.oid === row.oid)) log.push(row);
            for (const peer of peers)
              peer.send(JSON.stringify({ t: "ops", ops: rows }));
          } catch (e) {
            room.refused.push(String(e));
            ws.send(JSON.stringify({ t: "error", error: String(e) }));
          }
        });
      });
    },
  };
  return room;
}

type Api = {
  getState: () => {
    name: string;
    share?: { room: string; pending: unknown[] };
    cards: { id: string; title: string; body?: string }[];
  };
  addCard: (title: string) => Promise<string | null>;
  flushSave: () => Promise<void>;
};
const state = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __argboardTest: Api }).__argboardTest.getState(),
  );
const titles = async (page: Page) =>
  (await state(page)).cards.map((c) => c.title);
const addCard = (page: Page, title: string) =>
  page.evaluate(
    (title) =>
      (window as unknown as { __argboardTest: Api }).__argboardTest.addCard(
        title,
      ),
    title,
  );

async function ready(page: Page) {
  await page.waitForFunction(() => {
    const t = (window as unknown as { __argboardTest?: Api }).__argboardTest;
    return !!t?.getState();
  });
  await page.waitForSelector('[data-testid="save-status"].is-saved');
}

async function shareFrom(page: Page): Promise<string> {
  page.once("dialog", (d) => void d.accept());
  await page.getByTestId("project-menu-toggle").click();
  await page.getByTestId("share-toggle").check();
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await state(page)).share?.room).toBeTruthy();
  return (await state(page)).share!.room;
}

const LONG = "文".repeat(20001);

test("a too-long note is kept here, said on screen, and does not stop sharing", async ({
  browser,
}) => {
  const server = await startServer();
  const room = memoryRoom();
  const a = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  const b = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  try {
    await room.attach(a);
    await room.attach(b);
    const pa = await a.newPage();
    const pb = await b.newPage();
    await pa.goto(`${server.origin}/?test=1`);
    await ready(pa);
    const roomId = await shareFrom(pa);
    await pb.goto(`${server.origin}/?test=1#join=${roomId}`);
    await ready(pb);
    await expect.poll(() => titles(pb)).toContain("東口ロッカー B-17");

    // Paste a very long note into a card's details.
    const id = await addCard(pa, "長文を貼るカード");
    await expect.poll(() => titles(pb)).toContain("長文を貼るカード");
    await pa.evaluate(
      (id) =>
        (
          window as unknown as {
            __argboardTest: { selectSingleCard: (id: string) => void };
          }
        ).__argboardTest.selectSingleCard(id),
      id!,
    );
    await pa.getByTestId("inspector-body").fill(LONG);
    await pa.getByTestId("inspector-body").blur();

    const notice = pa.getByTestId("share-notice");
    await expect(notice).toBeVisible();
    await expect(pa.getByTestId("share-notice-held")).toContainText(
      "メモが長すぎます（20,001字。20,000字まで）",
    );
    // The text was not cut here.
    await expect
      .poll(
        async () =>
          (await state(pa)).cards.find((c) => c.id === id)?.body?.length,
      )
      .toBe(20001);

    // Changes after it still reach the other person.
    await addCard(pa, "そのあとのカード");
    await expect.poll(() => titles(pb)).toContain("そのあとのカード");
    expect(room.refused).toEqual([]);
    const bCard = (await state(pb)).cards.find((c) => c.id === id);
    expect(bCard?.body ?? "").toBe("");

    // Open the card from the notice, shorten the note, and it is shared.
    await pa.getByTestId("share-notice-open").click();
    await pa.getByTestId("inspector-body").fill("短くしたメモ");
    await pa.getByTestId("inspector-body").blur();
    await expect(notice).toBeHidden();
    await expect
      .poll(async () => (await state(pb)).cards.find((c) => c.id === id)?.body)
      .toBe("短くしたメモ");
    await expect
      .poll(async () => (await state(pa)).share?.pending.length)
      .toBe(0);
  } finally {
    await a.close();
    await b.close();
    server.stop();
  }
});

test("when the room refuses, the screen says sharing stopped in plain words", async ({
  browser,
}) => {
  const server = await startServer();
  const room = memoryRoom();
  const a = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  const b = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  try {
    await room.attach(a);
    await room.attach(b);
    const pa = await a.newPage();
    const pb = await b.newPage();
    await pa.goto(`${server.origin}/?test=1`);
    await ready(pa);
    const roomId = await shareFrom(pa);
    await pb.goto(`${server.origin}/?test=1#join=${roomId}`);
    await ready(pb);

    room.refuseAll = true;
    await addCard(pa, "止まった間のカード");
    await expect(pa.getByTestId("share-notice-stopped")).toHaveText(
      "共有が止まっています。変更はこのブラウザに残っています。",
    );
    const html = await pa.content();
    expect(html).not.toContain("Error:");
    expect(html).not.toContain("room full");
    await expect(pa.getByTestId("share-badge")).toHaveAttribute(
      "aria-label",
      /共有が止まっています/,
    );

    room.refuseAll = false;
    await pa.getByTestId("share-notice-retry").click();
    await expect(pa.getByTestId("share-notice")).toBeHidden();
    await expect.poll(() => titles(pb)).toContain("止まった間のカード");
  } finally {
    await a.close();
    await b.close();
    server.stop();
  }
});

test("someone already stuck on a long card gets everything else through", async ({
  browser,
}) => {
  const server = await startServer();
  const room = memoryRoom();
  const a = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  const b = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  try {
    await room.attach(a);
    await room.attach(b);
    const pa = await a.newPage();
    await pa.goto(`${server.origin}/?test=1`);
    await ready(pa);
    const roomId = "stuckroom-0123456789abcdef";
    const card = (id: string, body?: string) => ({
      id,
      title: id,
      foundAt: 1_700_000_000_000,
      ...(body && { body }),
    });
    // What an older version left behind: the long card blocks the rest.
    const project = {
      version: 1,
      id: "p-stuck",
      name: "止まっていた部屋",
      createdAt: 1_700_000_000_000,
      cards: [card("長いカード", LONG), card("小さいカード")],
      links: [],
      boards: [{ id: "b", name: "メイン", cardIds: [], positions: {} }],
      share: {
        room: roomId,
        seq: 0,
        pending: [
          {
            oid: "old:1",
            op: { k: "card", id: "長いカード", v: card("長いカード", LONG) },
          },
          {
            oid: "old:2",
            op: { k: "card", id: "小さいカード", v: card("小さいカード") },
          },
          { oid: "old:3", op: { k: "name", v: "止まっていた部屋" } },
        ],
      },
    };
    await pa.evaluate(async (project) => {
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
    }, project);
    await pa.reload();
    await ready(pa);
    await expect(pa.getByTestId("share-notice-held")).toContainText(
      "「長いカード」のメモが長すぎます",
    );

    const pb = await b.newPage();
    await pb.goto(`${server.origin}/?test=1#join=${roomId}`);
    await ready(pb);
    await expect.poll(() => titles(pb)).toEqual(["小さいカード"]);
    await expect
      .poll(async () => (await state(pb)).name)
      .toBe("止まっていた部屋");
    expect(room.refused).toEqual([]);
    // Nothing was lost on the stuck device.
    expect((await titles(pa)).sort()).toEqual(["小さいカード", "長いカード"]);
  } finally {
    await a.close();
    await b.close();
    server.stop();
  }
});
