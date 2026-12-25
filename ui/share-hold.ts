import { opAccepted } from "../src/room-protocol.ts";
import {
  type Op,
  pickSharedCard,
  SHARE_MESSAGE_BYTES_MAX,
  SHARE_TEXT_MAX,
  type SyncOp,
} from "./sync.ts";
import type { Project } from "./types.ts";

/*
 * The room refuses a whole push when one change in it is too long, and then
 * nothing after it arrives either. Changes the room would refuse are held here
 * instead: they stay in `pending` (so this device keeps the text), are not sent,
 * and everything else goes through. Later changes to the same card, thread,
 * frame or name wait with them so the order stays right.
 */

const PUSH_OVERHEAD = JSON.stringify({ t: "push", ops: [] }).length;

/** Would the room take this change on its own? */
export function shareable(o: SyncOp): boolean {
  return (
    opAccepted(o.op) &&
    new TextEncoder().encode(JSON.stringify(o)).length + PUSH_OVERHEAD <=
      SHARE_MESSAGE_BYTES_MAX
  );
}

/** What a change is about; changes with the same key keep their order. */
export function holdKey(op: Op): string | null {
  if (op.k === "name") return "name";
  if (op.k === "card" || op.k === "cf" || op.k === "pos")
    return `card:${op.id}`;
  if (op.k === "link") return `link:${op.id}`;
  if (op.k === "frame") return `frame:${op.id}`;
  return null;
}

/** Split pending changes into the ones to send and the ones to hold back. */
export function splitPending(pending: readonly SyncOp[]): {
  send: SyncOp[];
  held: SyncOp[];
} {
  const send: SyncOp[] = [],
    held: SyncOp[] = [],
    keys = new Set<string>();
  for (const o of pending) {
    const key = holdKey(o.op);
    if ((key && keys.has(key)) || !shareable(o)) {
      if (key) keys.add(key);
      held.push(o);
    } else send.push(o);
  }
  return { send, held };
}

/** The same change, rewritten from what this device has now. */
function fromNow(project: Project, op: Op): Op | null {
  if (op.k === "name") return { k: "name", v: project.name };
  if (op.k === "card" || op.k === "cf") {
    const card = project.cards.find((c) => c.id === op.id);
    if (!card) return { k: "card", id: op.id, v: null };
    if (op.k === "card")
      return { k: "card", id: op.id, v: pickSharedCard(card) };
    return { k: "cf", id: op.id, f: op.f, v: card[op.f] ?? null };
  }
  if (op.k === "link")
    return {
      k: "link",
      id: op.id,
      v: project.links.find((l) => l.id === op.id) ?? null,
    };
  if (op.k === "frame")
    return {
      k: "frame",
      id: op.id,
      v: project.boards[0]?.frames?.find((f) => f.id === op.id) ?? null,
    };
  return null;
}

/** Changes with the same key set the same thing; only the last one counts. */
function fieldKey(op: Op): string | null {
  if (op.k === "cf") return `cf:${op.id}:${op.f}`;
  if (op.k === "card" || op.k === "pos") return `${op.k}:${op.id}`;
  return holdKey(op);
}

/**
 * Once a held change has been shortened, send it as it is now: each refused
 * change is rewritten from the current state. The changes after it lead to
 * the same result, so they can follow as they are.
 * Held changes were never sent, so of several that set the same field only
 * the last is kept; changes already sent and the order of the rest stay.
 * Returns the same array when nothing changed.
 */
export function refreshHeld(project: Project): SyncOp[] {
  const pending = project.share?.pending ?? [];
  const held = new Set(splitPending(pending).held.map((o) => o.oid));
  if (!held.size) return pending as SyncOp[];
  const rewritten = pending.map((o) => {
    if (shareable(o)) return o;
    const op = fromNow(project, o.op);
    const fresh = op && { oid: o.oid, op };
    return fresh && shareable(fresh) ? fresh : o;
  });
  const later = new Set<string>();
  const next = rewritten
    .toReversed()
    .filter((o) => {
      const key = held.has(o.oid) ? fieldKey(o.op) : null;
      if (!key) return true;
      if (later.has(key)) return false;
      later.add(key);
      return true;
    })
    .toReversed();
  const same =
    next.length === pending.length && next.every((o, i) => o === pending[i]);
  return same ? (pending as SyncOp[]) : next;
}

export type HeldItem = {
  key: string;
  /** Card id, when the change is about a card. */
  cardId?: string;
  /** Title of the card, name of the thread or frame, if any. */
  label: string;
  what: "card" | "link" | "frame" | "name";
  /** The field that is too long, when one is. */
  field?: string;
  length?: number;
};

const tooLong = (v: unknown) =>
  typeof v === "string" && v.length > SHARE_TEXT_MAX;

/** One line per thing that cannot be shared yet, read from what is here now. */
export function heldItems(project: Project | null | undefined): HeldItem[] {
  const pending = project?.share?.pending;
  if (!project || !pending?.length) return [];
  const items = new Map<string, HeldItem>();
  for (const o of splitPending(pending).held) {
    const key = holdKey(o.op);
    if (!key || items.has(key) || shareable(o)) continue;
    // Already shortened (for example while offline): it goes on the next send.
    const now = fromNow(project, o.op);
    if (now && shareable({ oid: o.oid, op: now })) continue;
    const op = o.op;
    if (op.k === "name") {
      items.set(key, {
        key,
        what: "name",
        label: "",
        ...(tooLong(project.name) && {
          field: "name",
          length: project.name.length,
        }),
      });
    } else if (op.k === "link") {
      const link = project.links.find((l) => l.id === op.id);
      items.set(key, {
        key,
        what: "link",
        label: "",
        ...(tooLong(link?.label) && {
          field: "label",
          length: link!.label!.length,
        }),
      });
    } else if (op.k === "frame") {
      items.set(key, { key, what: "frame", label: "" });
    } else if (op.k === "card" || op.k === "cf" || op.k === "pos") {
      const card = project.cards.find((c) => c.id === op.id);
      if (!card) continue;
      const fields = Object.entries(card) as [string, unknown][];
      const tags = card.tags?.find(tooLong);
      const field =
        fields.find(([f, v]) => f !== "image" && tooLong(v)) ??
        (tags !== undefined
          ? (["tags", tags] as [string, unknown])
          : undefined);
      items.set(key, {
        key,
        what: "card",
        cardId: card.id,
        label: card.title,
        ...(field && {
          field: field[0],
          length: (field[1] as string).length,
        }),
      });
    }
  }
  return [...items.values()];
}
