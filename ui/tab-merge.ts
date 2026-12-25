import { applyOp, diffOps, SHARED_CARD_FIELDS } from "./sync.ts";
import type { Card, Project } from "./types.ts";

/*
 * Two tabs of the same browser share one saved copy of each project. When the
 * other tab saved after we last read it, replay what this tab changed on top
 * of what the other tab saved, so the additions of both tabs stay.
 * The changes are found the same way sharing finds them (`diffOps`), plus the
 * parts that never travel: screenshots, history, panel and view.
 */

const json = (v: unknown) => JSON.stringify(v) ?? "";
const same = (a: unknown, b: unknown) => json(a) === json(b);

const isShared = (f: string) =>
  (SHARED_CARD_FIELDS as readonly string[]).includes(f);
/** Card fields kept on this device only, such as `image`. */
function localFields(card: Card | undefined): Record<string, unknown> {
  if (!card) return {};
  return Object.fromEntries(Object.entries(card).filter(([f]) => !isShared(f)));
}

/**
 * `base` is the saved copy this tab started from, `mine` is this tab now and
 * `theirs` is what is saved now. Returns `theirs` itself when this tab changed
 * nothing, so an unchanged tab never writes again.
 */
export function rebaseProject(
  base: Project,
  mine: Project,
  theirs: Project,
): Project {
  let next = theirs;
  for (const op of diffOps(base, mine)) next = applyOp(next, op);

  // Screenshots and other device-only card fields.
  for (const card of mine.cards) {
    const before = localFields(base.cards.find((c) => c.id === card.id));
    const now = localFields(card);
    if (same(before, now)) continue;
    next = {
      ...next,
      cards: next.cards.map((c) => {
        if (c.id !== card.id) return c;
        const out: Record<string, unknown> = { ...c };
        for (const f of Object.keys(before)) if (!(f in now)) delete out[f];
        return { ...out, ...now } as Card;
      }),
    };
  }

  // History: add the events this tab wrote that the saved copy does not have.
  const known = new Set((base.events ?? []).map(json));
  const saved = new Set((theirs.events ?? []).map(json));
  const added = (mine.events ?? []).filter(
    (e) => !known.has(json(e)) && !saved.has(json(e)),
  );
  if (added.length)
    next = { ...next, events: [...(next.events ?? []), ...added] };

  // How this tab shows the board, if this tab changed it.
  if (!same(base.ui, mine.ui)) next = { ...next, ui: mine.ui };
  const view = mine.boards[0]?.viewport;
  if (next.boards[0] && !same(base.boards[0]?.viewport, view)) {
    const [main, ...rest] = next.boards;
    next = { ...next, boards: [{ ...main!, viewport: view }, ...rest] };
  }

  // Sharing. Whoever turned sharing on or off last decides. Otherwise this
  // tab keeps its own place in the room (`seq`), which its open connection
  // relies on, and also keeps the other tab's changes still waiting to be sent.
  if (!same(base.share?.room, mine.share?.room)) {
    next = { ...next, share: mine.share };
  } else if (mine.share && same(theirs.share?.room, mine.share.room)) {
    const before = new Set(base.share?.pending.map((o) => o.oid));
    const waiting = new Set(mine.share.pending.map((o) => o.oid));
    // Ones this tab had and no longer has were already taken by the room.
    const theirsNew = theirs.share!.pending.filter(
      (o) => !before.has(o.oid) && !waiting.has(o.oid),
    );
    next = {
      ...next,
      share: { ...mine.share, pending: [...theirsNew, ...mine.share.pending] },
    };
  }
  return next;
}
