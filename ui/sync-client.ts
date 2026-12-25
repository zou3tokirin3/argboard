import { t } from "../src/i18n/index.ts";
import { refreshHeld, splitPending } from "./share-hold.ts";
import {
  type OrderedOp,
  receiveOps,
  SHARE_MESSAGE_BYTES_MAX,
  type SyncOp,
} from "./sync.ts";
import type { Project } from "./types.ts";

/** One active project; switching closes the socket and cancels reconnects. */
export function connectRoom(
  read: () => Project,
  write: (p: Project) => void,
  report: (s: string) => void,
  /** True while the room refuses our changes, so the screen can say so. */
  onStuck?: (stuck: boolean) => void,
) {
  let stuck = false;
  const status = (s: string) => report(stuck ? t("sync.status.stopped") : s);
  const setStuck = (next: boolean) => {
    if (stuck === next) return;
    stuck = next;
    // Back to the short wait once the room takes our changes again.
    if (!next) delay = 500;
    onStuck?.(next);
  };
  let socket: WebSocket | undefined,
    timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false,
    ready = false,
    delay = 500;
  let base = read(),
    // An older client may have skipped frame ops yet counted them as received
    // (see `frameSeq`), so read the room from the start.
    replay =
      base.share!.pending.length > 0 ||
      base.share!.seq !== (base.share!.frameSeq ?? 0);
  let catchup: OrderedOp[] = [],
    sent = new Set<string>(),
    // Everything the room has shown us on this connection.
    known = new Set<string>();
  const flush = () => {
    if (!ready || socket?.readyState !== WebSocket.OPEN) return;
    let local = read();
    const waiting = local.share!.pending;
    // Another tab of this browser may hand back changes the room already has.
    const fresh = waiting.filter((o) => !known.has(o.oid));
    if (fresh.length !== waiting.length)
      local = { ...local, share: { ...local.share!, pending: fresh } };
    // A held change that has been shortened can go now, as it is now.
    const refreshed = refreshHeld(local);
    if (refreshed !== waiting) {
      local = { ...local, share: { ...local.share!, pending: refreshed } };
      write(local);
    }
    // Changes the room would refuse stay here; they must not block the rest.
    const pending = splitPending(local.share!.pending).send.filter(
      (o) => !sent.has(o.oid),
    );
    if (!pending.length && stuck) {
      setStuck(false);
      status(t("sync.status.connected"));
    }
    let ops: SyncOp[] = [];
    // Keep the existing server input byte limit as well as the operation limit.
    const overhead = JSON.stringify({ t: "push", ops: [] }).length;
    let bytes = overhead;
    const send = () => {
      socket!.send(JSON.stringify({ t: "push", ops }));
      for (const o of ops) sent.add(o.oid);
      ops = [];
      bytes = overhead;
    };
    for (const o of pending) {
      const size = new TextEncoder().encode(JSON.stringify(o)).length;
      if (
        ops.length &&
        (ops.length === 500 || bytes + size + 1 > SHARE_MESSAGE_BYTES_MAX)
      )
        send();
      bytes += size + (ops.length ? 1 : 0);
      ops.push(o);
    }
    if (ops.length) send();
  };
  const connect = () => {
    if (stopped) return;
    clearTimeout(timer);
    ready = false;
    status(t("sync.status.offline"));
    if (navigator.onLine === false) return;
    sent = new Set();
    known = new Set();
    catchup = [];
    try {
      const url = new URL(`/api/rooms/${read().share!.room}`, location.origin);
      url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(url);
      socket = ws;
      ws.onopen = () => {
        if (!stopped && socket === ws)
          ws.send(JSON.stringify({ t: "hello", since: read().share!.seq }));
      };
      let rebuilding = false;
      ws.onmessage = (event) => {
        if (stopped || socket !== ws) return;
        try {
          const m = JSON.parse(event.data);
          if (m.t === "error") {
            // The room refused a push. Say so in plain words and try again
            // later on a fresh connection, which also catches up again.
            ready = false;
            setStuck(true);
            status(t("sync.status.offline"));
            ws.onclose = null;
            ws.close();
            timer = setTimeout(connect, delay);
            delay = Math.min(delay * 2, 30000);
            return;
          }
          if (m.t !== "ops" || !Array.isArray(m.ops)) return;
          for (const o of m.ops as OrderedOp[]) known.add(o.oid);
          if (replay && !rebuilding) {
            if (m.ops.length) return;
            rebuilding = true;
            ws.send(JSON.stringify({ t: "hello", since: 0 }));
            return;
          }
          if (!ready) {
            catchup.push(...m.ops);
            if (m.ops.length) return;
            let local = read();
            if (rebuilding) {
              base = {
                ...local,
                name: "",
                cards: [],
                links: [],
                boards: local.boards.map((b) => ({
                  ...b,
                  cardIds: [],
                  positions: {},
                  frames: [],
                })),
              };
              local = { ...local, share: { ...local.share!, seq: 0 } };
            }
            [base, local] = receiveOps(base, local, catchup);
            write(local);
            replay = false;
            catchup = [];
            ready = true;
            // Keep backing off while the room keeps refusing our changes.
            if (!stuck) delay = 500;
            status(t("sync.status.connected"));
            flush();
          } else {
            if (stuck && m.ops.some((o: SyncOp) => sent.has(o.oid))) {
              setStuck(false);
              status(t("sync.status.connected"));
            }
            const result = receiveOps(base, read(), m.ops);
            base = result[0];
            write(result[1]);
            flush();
          }
        } catch {
          ready = false;
          status(t("sync.status.error"));
        }
      };
      ws.onerror = () => ws.close();
      ws.onclose = () => {
        if (stopped || socket !== ws) return;
        ready = false;
        status(t("sync.status.offline"));
        timer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 30000);
      };
    } catch {
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, 30000);
    }
  };
  const online = () => {
    if (!ready) {
      if (socket) {
        socket.onclose = null;
        socket.close();
      }
      connect();
    }
  };
  globalThis.addEventListener("online", online);
  connect();
  return {
    flush,
    close() {
      stopped = true;
      clearTimeout(timer);
      globalThis.removeEventListener("online", online);
      socket?.close();
    },
  };
}
