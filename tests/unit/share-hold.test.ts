import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMessage, sequenceOps } from "../../src/room-protocol.ts";
import { createEmptyProject } from "../../ui/project.ts";
import { applyOp, queueOps } from "../../ui/sync.ts";
import { heldItems } from "../../ui/share-hold.ts";
import { connectRoom } from "../../ui/sync-client.ts";

/** Same answers as the room server, including `{ t: "error" }` when it refuses a push. */
function withRoom(run) {
  const keys = [
    "WebSocket",
    "location",
    "addEventListener",
    "removeEventListener",
  ];
  const originals = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const sockets = [],
    log = [],
    refused = [],
    controllers = [];
  class Socket {
    static OPEN = 1;
    readyState = 1;
    incoming = [];
    constructor() {
      sockets.push(this);
    }
    send(raw) {
      let m: ReturnType<typeof parseMessage>;
      try {
        m = parseMessage(raw);
      } catch (e) {
        refused.push(String(e));
        this.incoming.push({ t: "error", error: String(e) });
        return;
      }
      if (m.t === "hello") {
        this.incoming.push(
          { t: "ops", ops: log.filter((o) => o.seq > m.since) },
          { t: "ops", ops: [] },
        );
        return;
      }
      const rows = sequenceOps(m.ops, log.length, (oid) =>
        log.find((o) => o.oid === oid),
      );
      for (const row of rows)
        if (!log.some((o) => o.oid === row.oid)) log.push(row);
      for (const s of sockets)
        if (s.readyState === 1) s.incoming.push({ t: "ops", ops: rows });
    }
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
  }
  const drain = () => {
    while (sockets.some((s) => s.readyState === 1 && s.incoming.length)) {
      for (const s of sockets)
        if (s.readyState === 1 && s.incoming.length)
          s.onmessage?.({ data: JSON.stringify(s.incoming.shift()) });
    }
  };
  const peer = (id, value) => {
    const p = {
      value: value ?? {
        ...createEmptyProject("shared", 1),
        share: { room: "a".repeat(22), seq: 0, pending: [] },
      },
      count: 0,
      status: "",
      connect() {
        this.controller = connectRoom(
          () => this.value,
          (v) => {
            this.value = v;
          },
          (s) => {
            this.status = s;
          },
        );
        controllers.push(this.controller);
        sockets.at(-1).onopen();
      },
      edit(op) {
        this.value = queueOps(this.value, applyOp(this.value, op), (op) => ({
          oid: `${id}:${++this.count}`,
          op,
        }));
        this.controller?.flush();
      },
    };
    return p;
  };
  try {
    Object.assign(globalThis, {
      WebSocket: Socket,
      location: { origin: "https://example.test", protocol: "https:" },
      addEventListener() {},
      removeEventListener() {},
    });
    run({ peer, drain, log, refused });
  } finally {
    for (const c of controllers) c.close();
    for (const [key, value] of Object.entries(originals))
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
  }
}

const long = "文".repeat(20001);
const card = (id, extra = {}) => ({ id, title: id, foundAt: 1, ...extra });

test("a card with a too-long note stays here and does not stop the changes after it", () =>
  withRoom(({ peer, drain, refused }) => {
    const a = peer("a"),
      b = peer("b");
    a.connect();
    b.connect();
    drain();
    a.edit({ k: "card", id: "long", v: card("long", { body: long }) });
    a.edit({ k: "card", id: "after", v: card("after") });
    drain();
    assert.deepEqual(refused, []);
    assert.deepEqual(
      b.value.cards.map((c) => c.id),
      ["after"],
    );
    // The long note is kept on this device, waiting to be shortened.
    assert.equal(a.value.cards.find((c) => c.id === "long").body, long);
    assert.equal(a.value.share.pending.length, 1);
    assert.notEqual(a.status, "");
    assert.doesNotMatch(a.status, /Error|op/);

    // Later edits of the same card wait too, and are kept.
    a.edit({ k: "cf", id: "long", f: "tags", v: ["t"] });
    drain();
    assert.equal(
      b.value.cards.some((c) => c.id === "long"),
      false,
    );
    assert.deepEqual(a.value.cards.find((c) => c.id === "long").tags, ["t"]);

    // Shortening the note sends the card as it is now.
    a.edit({ k: "cf", id: "long", f: "body", v: "短くした" });
    drain();
    assert.deepEqual(refused, []);
    const got = b.value.cards.find((c) => c.id === "long");
    assert.equal(got.body, "短くした");
    assert.deepEqual(got.tags, ["t"]);
    assert.deepEqual(a.value.share.pending, []);
    assert.deepEqual(
      a.value.cards.toSorted((x, y) => x.id.localeCompare(y.id)),
      b.value.cards.toSorted((x, y) => x.id.localeCompare(y.id)),
    );
  }));

test("someone already stuck with a long change gets the rest through after the update", () =>
  withRoom(({ peer, drain, refused }) => {
    const b = peer("b");
    b.connect();
    drain();
    // Saved by an older version: the long card first, then a normal change.
    const stuck = {
      ...createEmptyProject("shared", 1),
      share: { room: "a".repeat(22), seq: 0, pending: [] },
    };
    stuck.cards = [card("long", { body: long }), card("small")];
    stuck.share.pending = [
      {
        oid: "old:1",
        op: { k: "card", id: "long", v: card("long", { body: long }) },
      },
      { oid: "old:2", op: { k: "card", id: "small", v: card("small") } },
      { oid: "old:3", op: { k: "name", v: "部屋の名前" } },
    ];
    stuck.name = "部屋の名前";
    const a = peer("a", stuck);
    a.connect();
    drain();
    assert.deepEqual(refused, []);
    assert.deepEqual(
      b.value.cards.map((c) => c.id),
      ["small"],
    );
    assert.equal(b.value.name, "部屋の名前");
    assert.deepEqual(a.value.cards.map((c) => c.id).sort(), ["long", "small"]);
    assert.deepEqual(
      a.value.share.pending.map((o) => o.oid),
      ["old:1"],
    );
  }));

test("a too-long project name or thread note waits instead of stopping sharing", () =>
  withRoom(({ peer, drain, refused }) => {
    const a = peer("a"),
      b = peer("b");
    a.connect();
    b.connect();
    drain();
    a.edit({ k: "card", id: "x", v: card("x") });
    a.edit({ k: "card", id: "y", v: card("y") });
    a.edit({
      k: "link",
      id: "l",
      v: {
        id: "l",
        from: "x",
        to: "y",
        kind: "connects",
        createdAt: 1,
        label: long,
      },
    });
    a.edit({ k: "name", v: long });
    a.edit({ k: "cf", id: "x", f: "title", v: "届く" });
    drain();
    assert.deepEqual(refused, []);
    assert.equal(b.value.cards.find((c) => c.id === "x").title, "届く");
    assert.deepEqual(b.value.links, []);
    assert.equal(a.value.name, long);
    assert.equal(a.value.links[0].label, long);
  }));

test("shortening sends one change per field, not one per held edit", () =>
  withRoom(({ peer, drain, log, refused }) => {
    const a = peer("a"),
      b = peer("b");
    a.connect();
    b.connect();
    drain();
    a.edit({ k: "card", id: "x", v: card("x") });
    a.edit({ k: "cf", id: "x", f: "title", v: "先に送った" });
    drain();
    a.edit({ k: "cf", id: "x", f: "body", v: long });
    a.edit({ k: "cf", id: "x", f: "tags", v: ["t"] });
    a.edit({ k: "cf", id: "x", f: "body", v: `${long}2` });
    a.edit({ k: "cf", id: "x", f: "body", v: `${long}3` });
    a.edit({ k: "cf", id: "x", f: "body", v: "短い" });
    drain();
    assert.deepEqual(refused, []);
    const bodies = log.filter((o) => o.op.k === "cf" && o.op.f === "body");
    assert.deepEqual(
      bodies.map((o) => o.op.v),
      ["短い"],
    );
    // What was sent before, and the other field, keep their place.
    assert.deepEqual(
      log.filter((o) => o.op.id === "x").map((o) => o.op.f ?? o.op.k),
      ["card", "title", "tags", "body"],
    );
    assert.deepEqual(b.value.cards[0], {
      ...card("x"),
      title: "先に送った",
      body: "短い",
      tags: ["t"],
    });
    assert.deepEqual(a.value.share.pending, []);
  }));

test("a note shortened while offline no longer shows as held", () => {
  const p = {
    ...createEmptyProject("shared", 1),
    share: { room: "a".repeat(22), seq: 0, pending: [] },
  };
  p.cards = [card("x", { body: "短い" })];
  p.share.pending = [
    { oid: "a:1", op: { k: "cf", id: "x", f: "body", v: long } },
    { oid: "a:2", op: { k: "cf", id: "x", f: "body", v: "短い" } },
  ];
  assert.deepEqual(heldItems(p), []);
  p.cards = [card("x", { body: long })];
  p.share.pending = p.share.pending.slice(0, 1);
  assert.deepEqual(
    heldItems(p).map((i) => [i.cardId, i.field, i.length]),
    [["x", "body", 20001]],
  );
});
