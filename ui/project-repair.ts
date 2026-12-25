import { isEntityId } from "./sync.ts";
import type { Board, Card, Link, Project } from "./types.ts";

/**
 * Fix field types the screens rely on (for example `tags` must be a list) so a
 * hand-edited or older file cannot leave the app blank. Values are converted,
 * not thrown away: `tags: "abc"` becomes `["abc"]`, a number title becomes text.
 * Entries that are not objects at all carry nothing to keep and are counted in
 * `dropped`. Projects that are already well formed come back unchanged.
 */
export function repairProject(project: Project): {
  project: Project;
  dropped: number;
} {
  let dropped = 0;
  let changed = false;
  const fallbackAt = Number.isFinite(project.createdAt)
    ? project.createdAt
    : Date.now();
  const keep = <T>(items: unknown, fix: (v: Record<string, unknown>) => T) => {
    if (!Array.isArray(items)) {
      changed = true;
      return [];
    }
    const out: T[] = [];
    for (const item of items) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        dropped++;
        changed = true;
        continue;
      }
      const fixed = fix(item as Record<string, unknown>);
      if (fixed !== item) changed = true;
      out.push(fixed);
    }
    return out;
  };
  const cards = keep<Card>(project.cards, (c) => repairCard(c, fallbackAt));
  const links = keep<Link>(project.links, (l) => repairLink(l, fallbackAt));
  const boards = keep<Board>(project.boards, repairBoard);
  let next: Project = project;
  if (changed) next = { ...project, cards, links, boards };
  if (typeof project.name !== "string") {
    next = { ...next, name: text(project.name) ?? "" };
  }
  if (project.events !== undefined && !Array.isArray(project.events)) {
    const { events: _, ...rest } = next;
    next = rest;
  }
  if (
    project.ui !== undefined &&
    (!project.ui || typeof project.ui !== "object")
  ) {
    const { ui: _, ...rest } = next;
    next = rest;
  }
  return { project: next, dropped };
}

function text(v: unknown): string | undefined {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v && typeof v === "object") {
    try {
      return JSON.stringify(v);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** Plain-text fields keep their content even when stored as another type. */
const TEXT_FIELDS = ["title", "body", "storyWhen", "storyUntil"] as const;
/** References and URLs: only text or numbers make sense. */
const REF_FIELDS = ["url", "image", "ogpImage", "foundVia"] as const;
const CHOICES: Record<string, readonly string[]> = {
  role: ["finding", "thought"],
  size: ["m", "l"],
  outcome: ["open", "held", "failed"],
};

/** Copy on the first change; `undefined` removes the key. */
function editor(raw: Record<string, unknown>) {
  let copy: Record<string, unknown> | undefined;
  return {
    get: (key: string) => (copy ?? raw)[key],
    set(key: string, value: unknown) {
      copy ??= { ...raw };
      if (value === undefined) delete copy[key];
      else copy[key] = value;
    },
    result: () => copy ?? raw,
  };
}

function repairCard(raw: Record<string, unknown>, fallbackAt: number): Card {
  const { set, result } = editor(raw);
  if (!isEntityId(raw.id)) {
    set(
      "id",
      typeof raw.id === "number" && Number.isFinite(raw.id)
        ? String(raw.id)
        : crypto.randomUUID(),
    );
  }
  if (typeof raw.title !== "string") set("title", text(raw.title) ?? "");
  for (const key of TEXT_FIELDS) {
    if (key === "title" || raw[key] === undefined) continue;
    if (typeof raw[key] !== "string") set(key, text(raw[key]));
  }
  for (const key of REF_FIELDS) {
    const v = raw[key];
    if (v === undefined || typeof v === "string") continue;
    set(key, typeof v === "number" ? String(v) : undefined);
  }
  for (const [key, values] of Object.entries(CHOICES)) {
    const v = raw[key];
    if (v !== undefined && !values.includes(v as string)) set(key, undefined);
  }
  if (raw.tags !== undefined) {
    const list = Array.isArray(raw.tags) ? raw.tags : [raw.tags];
    const tags = list
      .map((tag) =>
        typeof tag === "number"
          ? String(tag)
          : typeof tag === "string"
            ? tag
            : "",
      )
      .filter((tag) => tag.trim() !== "");
    const same =
      Array.isArray(raw.tags) &&
      tags.length === raw.tags.length &&
      tags.every((tag, i) => tag === (raw.tags as unknown[])[i]);
    if (!same) set("tags", tags.length ? tags : undefined);
  }
  if (typeof raw.foundAt !== "number" || !Number.isFinite(raw.foundAt)) {
    const n = Number(raw.foundAt);
    set("foundAt", raw.foundAt !== null && Number.isFinite(n) ? n : fallbackAt);
  }
  return result() as Card;
}

function repairLink(raw: Record<string, unknown>, fallbackAt: number): Link {
  const { get, set, result } = editor(raw);
  for (const key of ["id", "from", "to"]) {
    if (typeof raw[key] === "number") set(key, String(raw[key]));
  }
  if (!isEntityId(get("id"))) set("id", crypto.randomUUID());
  if (raw.label !== undefined && typeof raw.label !== "string")
    set("label", text(raw.label));
  if (raw.kind !== "connects" && raw.kind !== "contradicts")
    set("kind", "connects");
  if (typeof raw.createdAt !== "number" || !Number.isFinite(raw.createdAt))
    set("createdAt", fallbackAt);
  return result() as Link;
}

function repairBoard(raw: Record<string, unknown>): Board {
  const { get, set, result } = editor(raw);
  const positions =
    raw.positions &&
    typeof raw.positions === "object" &&
    !Array.isArray(raw.positions)
      ? (raw.positions as Record<string, unknown>)
      : null;
  if (!positions) set("positions", {});
  else {
    const fine = Object.entries(positions).filter(
      ([, p]) =>
        !!p &&
        typeof p === "object" &&
        Number.isFinite((p as { x: unknown }).x) &&
        Number.isFinite((p as { y: unknown }).y),
    );
    if (fine.length !== Object.keys(positions).length)
      set("positions", Object.fromEntries(fine));
  }
  if (
    !Array.isArray(raw.cardIds) ||
    !raw.cardIds.every((id) => typeof id === "string")
  ) {
    const ids = Array.isArray(raw.cardIds)
      ? raw.cardIds.filter((id): id is string => typeof id === "string")
      : Object.keys(get("positions") as object);
    set("cardIds", ids);
  }
  if (raw.frames !== undefined && !Array.isArray(raw.frames)) set("frames", []);
  if (typeof raw.id !== "string")
    set("id", text(raw.id) ?? crypto.randomUUID());
  if (typeof raw.name !== "string") set("name", text(raw.name) ?? "");
  return result() as Board;
}
