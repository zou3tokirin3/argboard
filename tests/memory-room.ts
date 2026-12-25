import type { BrowserContext, WebSocketRoute } from "@playwright/test";
import { parseMessage, sequenceOps } from "../src/room-protocol.ts";
import type { OrderedOp } from "../ui/sync.ts";

/**
 * A room in this test process that checks messages with the real server code
 * (`parseMessage`) and answers `{ t: "error" }` the same way when it refuses.
 */
export function memoryRoom() {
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
              // Like src/room.ts: the ops (if any), then one empty frame.
              if (ops.length) ws.send(JSON.stringify({ t: "ops", ops }));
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
