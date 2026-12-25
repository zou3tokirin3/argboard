import { isFrameColor } from "./frame-color.ts";
import type { Card, Frame, Link, Project } from "./types.ts";

export type Op =
  | { k: "name"; v: string }
  | { k: "card"; id: string; v: Card | null }
  | {
      k: "cf";
      id: string;
      f: Exclude<keyof Card, "id" | "image">;
      v: Card[keyof Card] | null;
    }
  | { k: "pos"; id: string; v: { x: number; y: number } | null }
  | { k: "link"; id: string; v: Link | null }
  | { k: "frame"; id: string; v: Frame | null };
export type SyncOp = { oid: string; op: Op };
export type OrderedOp = SyncOp & { seq: number };
export const roomValid = (room: string) => /^[A-Za-z0-9_-]{22,64}$/.test(room);
export function parseJoinHash(hash: string): string | null {
  const room = hash.slice(6);
  return hash.startsWith("#join=") && roomValid(room) ? room : null;
}
export const randomRoom = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
/** Ids used as object keys or sent to the room server. */
export const isEntityId = (v: unknown): v is string =>
  typeof v === "string" &&
  v.length > 0 &&
  v.length <= 100 &&
  !["__proto__", "constructor", "prototype"].includes(v);
/** The longest text the room server takes in one field (title, note, URL, …). */
export const SHARE_TEXT_MAX = 20000;
/** The largest message the room server takes. */
export const SHARE_MESSAGE_BYTES_MAX = 256 * 1024;
/** Card fields that travel to the room. Others (like `image`) stay on this device. */
export const SHARED_CARD_FIELDS = [
  "id",
  "title",
  "body",
  "url",
  "ogpImage",
  "storyWhen",
  "storyUntil",
  "foundVia",
  "foundAt",
  "role",
  "size",
  "outcome",
  "tags",
] as const;
export type SharedCardField = (typeof SHARED_CARD_FIELDS)[number];
/**
 * A new `Card` field must be listed above (or be kept local like `image`);
 * otherwise this line stops the build, so it cannot be dropped by mistake.
 */
export const SHARED_CARD_FIELDS_COMPLETE: [
  Exclude<keyof Card, SharedCardField | "image">,
] extends [never]
  ? true
  : never = true;
export const pickSharedCard = (card: Card) =>
  Object.fromEntries(
    Object.entries(card).filter(([f]) =>
      (SHARED_CARD_FIELDS as readonly string[]).includes(f),
    ),
  ) as Card;
export const FRAME_TITLE_MAX = 200;
/** Drop an unknown color and keep the frame. Older files stay readable. */
export function sanitizeFrame(v: unknown): unknown {
  if (!v || typeof v !== "object") return v;
  const frame = { ...(v as Record<string, unknown>) };
  if (frame.color !== undefined && !isFrameColor(frame.color))
    delete frame.color;
  return frame;
}
/** Shared by the server check and file import. */
export function isFrame(v: unknown): v is Frame {
  if (!v || typeof v !== "object") return false;
  const f = v as Record<string, unknown>;
  return (
    isEntityId(f.id) &&
    [f.x, f.y, f.w, f.h].every(Number.isFinite) &&
    (f.w as number) > 0 &&
    (f.h as number) > 0 &&
    typeof f.title === "string" &&
    f.title.length <= FRAME_TITLE_MAX &&
    (f.color === undefined || isFrameColor(f.color))
  );
}
/**
 * Older screens may rewrite a frame without `color`. Keep the last known color
 * so a rename or move on that screen does not wipe it.
 */
export function keepFrameColor(op: Op, previous: Op | undefined): Op {
  if (op.k !== "frame" || op.v === null || op.v.color !== undefined) return op;
  if (previous?.k === "frame" && previous.v && isFrameColor(previous.v.color)) {
    return { k: "frame", id: op.id, v: { ...op.v, color: previous.v.color } };
  }
  return op;
}
export function stripForShare(p: Project) {
  return {
    name: p.name,
    links: p.links,
    cards: p.cards.map(pickSharedCard),
    positions: p.boards[0]?.positions ?? {},
    frames: p.boards[0]?.frames ?? [],
  };
}
const equal = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
export function diffOps(prev: Project, next: Project): Op[] {
  const a = stripForShare(prev),
    b = stripForShare(next),
    ops: Op[] = [];
  if (a.name !== b.name) ops.push({ k: "name", v: b.name });
  for (const id of new Set([...a.cards, ...b.cards].map((c) => c.id))) {
    const x = a.cards.find((c) => c.id === id),
      y = b.cards.find((c) => c.id === id);
    if (!x || !y) ops.push({ k: "card", id, v: y ?? null });
    else
      for (const f of new Set([...Object.keys(x), ...Object.keys(y)]) as Set<
        keyof Card
      >) {
        if (f !== "id" && f !== "image" && !equal(x[f], y[f]))
          ops.push({ k: "cf", id, f, v: y[f] ?? null });
      }
  }
  const x = a.positions,
    y = b.positions;
  for (const id of new Set([...Object.keys(x), ...Object.keys(y)])) {
    if (!equal(x[id], y[id])) ops.push({ k: "pos", id, v: y[id] ?? null });
  }
  for (const id of new Set([...a.links, ...b.links].map((l) => l.id))) {
    const x = a.links.find((l) => l.id === id),
      y = b.links.find((l) => l.id === id);
    if (!equal(x, y)) ops.push({ k: "link", id, v: y ?? null });
  }
  for (const id of new Set([...a.frames, ...b.frames].map((f) => f.id))) {
    const x = a.frames.find((f) => f.id === id),
      y = b.frames.find((f) => f.id === id);
    if (!equal(x, y)) ops.push({ k: "frame", id, v: y ?? null });
  }
  return ops;
}
function setEntity<T extends { id: string }>(
  items: T[],
  op: { id: string; v: T | null },
): T[] {
  return [
    ...items.filter((item) => item.id !== op.id),
    ...(op.v ? [op.v] : []),
  ];
}
export function applyOp(project: Project, op: Op): Project {
  if (op.k === "name") return { ...project, name: op.v };
  if (op.k === "card")
    return { ...project, cards: setEntity(project.cards, op) };
  if (op.k === "link")
    return { ...project, links: setEntity(project.links, op) };
  if (op.k === "cf")
    return {
      ...project,
      cards: project.cards.map((c) => {
        if (c.id !== op.id) return c;
        const next = { ...c };
        if (op.v === null) delete next[op.f];
        else Object.assign(next, { [op.f]: op.v });
        return next;
      }),
    };
  if (op.k === "frame") {
    const [main, ...rest] = project.boards;
    if (!main) return project;
    const frames = setEntity(main.frames ?? [], op);
    return { ...project, boards: [{ ...main, frames }, ...rest] };
  }
  // Ops from newer clients (unknown `k`) are ignored so old clients keep working.
  if (op.k !== "pos") return project;
  const board = project.boards[0];
  if (!board) return project;
  const positions = { ...board.positions };
  delete positions[op.id];
  if (op.v) positions[op.id] = op.v;
  const cardIds = board.cardIds.filter((id) => id !== op.id);
  if (op.v) cardIds.push(op.id);
  return {
    ...project,
    boards: [{ ...board, positions, cardIds }, ...project.boards.slice(1)],
  };
}

export function queueOps(
  prev: Project,
  next: Project,
  identify: (op: Op) => SyncOp,
): Project {
  if (!next.share) return next;
  const pending = [...next.share.pending, ...diffOps(prev, next).map(identify)];
  return { ...next, share: { ...next.share, pending } };
}
/** Apply to the confirmed base, then overlay pending; never apply remote ops to the overlay. */
export function receiveOps(
  base: Project,
  local: Project,
  ops: OrderedOp[],
): [Project, Project] {
  const share = local.share!;
  let seq = share.seq;
  const acknowledged = new Set(ops.map((o) => o.oid));
  for (const o of ops)
    if (o.seq > seq) {
      base = applyOp(base, o.op);
      seq = o.seq;
    }
  const pending = share.pending.filter((o) => !acknowledged.has(o.oid));
  let next = pending.reduce((p, o) => applyOp(p, o.op), base);
  const { positions, cardIds, frames } = next.boards[0];
  next = {
    ...local,
    name: next.name,
    cards: next.cards.map((c) => {
      const image = local.cards.find((x) => x.id === c.id)?.image;
      return image ? { ...c, image } : c;
    }),
    links: next.links,
    boards: local.boards.map((b, i) =>
      i ? b : { ...b, positions, cardIds, ...(frames && { frames }) },
    ),
    share: { ...share, seq, frameSeq: seq, pending },
  };
  return [base, next];
}
