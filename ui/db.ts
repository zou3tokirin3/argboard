import { rebaseProject } from "./tab-merge.ts";
import type { Project } from "./types.ts";

export type MediaRecord = {
  id: string;
  projectId: string;
  blob: Blob;
};

export interface Store {
  listProjects(): Promise<
    { id: string; name: string; cardCount: number; updatedAt: number }[]
  >;
  loadProject(id: string): Promise<Project | null>;
  /**
   * Resolves with what was saved: `project` itself, or, when another tab
   * saved this project in the meantime, both tabs' changes together.
   */
  saveProject(project: Project): Promise<Project | undefined>;
  deleteProject(id: string): Promise<void>;
  requestPersistence(): Promise<boolean>;
  putMedia(record: MediaRecord): Promise<void>;
  getMedia(id: string): Promise<MediaRecord | null>;
  deleteMedia(id: string): Promise<void>;
  listMediaIds(projectId: string): Promise<string[]>;
  deleteMediaForProject(projectId: string): Promise<void>;
}

const DB_NAME = "argboard";
const DB_VERSION = 2;
const STORE_NAME = "projects";
const MEDIA_STORE = "media";

/*
 * Two tabs of this browser share the same saved copy. Remember the copy this
 * tab last read or wrote; if the saved one is different when we save, the
 * other tab wrote in between, and we keep both tabs' changes (tab-merge.ts).
 * Each write is announced so the other tab reads it again.
 */
const lastSeen = new Map<string, string>();
let channel: BroadcastChannel | null | undefined;
function savedChannel(): BroadcastChannel | null {
  if (channel === undefined)
    channel =
      typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("argboard.saved")
        : null;
  return channel;
}
/** Call `listener` with the project id whenever another tab saved it. */
export function onSavedInOtherTab(listener: (id: string) => void): void {
  savedChannel()?.addEventListener("message", (event) => {
    const id = (event as MessageEvent<{ id?: unknown }>).data?.id;
    if (typeof id === "string") listener(id);
  });
}
/** What decides whether a write is needed; the place in the room is per tab. */
const content = (p: Project) =>
  JSON.stringify({
    ...p,
    share: p.share && {
      room: p.share.room,
      pending: p.share.pending.map((o) => o.oid).sort(),
    },
  });

/** Test/diagnostics: how many times `requestPersistence` was invoked. */
let persistenceRequestCount = 0;
export function getPersistenceRequestCount(): number {
  return persistenceRequestCount;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(MEDIA_STORE)) {
        const media = db.createObjectStore(MEDIA_STORE, { keyPath: "id" });
        media.createIndex("projectId", "projectId", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact<T>(
  storeName: string,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openDatabase();
  return await new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, mode);
    const request = operation(transaction.objectStore(storeName));
    // A write can still fail after its request succeeded (for example when
    // storage runs out at commit). Report success only once it is final.
    transaction.oncomplete = () => {
      database.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new DOMException("aborted", "AbortError"));
    };
  });
}

export const store: Store = {
  async listProjects() {
    const projects = await transact<Project[]>(
      STORE_NAME,
      "readonly",
      (objectStore) => objectStore.getAll(),
    );
    return projects.map((project) => {
      // Odd data from an older import must not stop the app from opening.
      const cards = Array.isArray(project.cards) ? project.cards : [];
      return {
        id: project.id,
        name: project.name,
        cardCount: cards.length,
        updatedAt: Math.max(
          project.createdAt,
          ...cards.map((card) => Number(card?.foundAt) || 0),
        ),
      };
    });
  },
  async loadProject(id) {
    const project = await transact<Project | undefined>(
      STORE_NAME,
      "readonly",
      (objectStore) => objectStore.get(id),
    );
    if (project) lastSeen.set(id, JSON.stringify(project));
    return project ?? null;
  },
  async saveProject(project) {
    let saved = project,
      text = "",
      wrote = false,
      failure: unknown;
    // Read and write in one transaction, so no other tab can write in between.
    const saving = transact<unknown>(STORE_NAME, "readwrite", (objectStore) => {
      const read = objectStore.get(project.id);
      read.onsuccess = () => {
        try {
          check();
        } catch (error) {
          // Merging failed and nothing was written: report it, never "saved".
          failure = error;
          objectStore.transaction.abort();
        }
      };
      const check = () => {
        const stored = read.result as Project | undefined;
        const storedText = stored ? JSON.stringify(stored) : undefined;
        const last = lastSeen.get(project.id);
        text = JSON.stringify(project);
        if (stored && last !== undefined && storedText !== last) {
          saved = rebaseProject(JSON.parse(last), project, stored);
          text = JSON.stringify(saved);
          if (content(saved) === content(stored)) {
            // Nothing of ours to add: take theirs and do not write again.
            text = storedText!;
            return;
          }
        } else if (text === storedText) return;
        objectStore.put(saved);
        wrote = true;
      };
      return read;
    });
    await saving.catch((error) => {
      throw failure ?? error;
    });
    lastSeen.set(project.id, text);
    if (wrote) savedChannel()?.postMessage({ id: project.id });
    return saved;
  },
  async deleteProject(id) {
    lastSeen.delete(id);
    await store.deleteMediaForProject(id);
    await transact<undefined>(STORE_NAME, "readwrite", (objectStore) =>
      objectStore.delete(id),
    );
  },
  async requestPersistence() {
    persistenceRequestCount += 1;
    return (await navigator.storage?.persist?.()) ?? false;
  },
  async putMedia(record) {
    await transact<IDBValidKey>(MEDIA_STORE, "readwrite", (objectStore) =>
      objectStore.put(record),
    );
  },
  async getMedia(id) {
    return (
      (await transact<MediaRecord | undefined>(
        MEDIA_STORE,
        "readonly",
        (objectStore) => objectStore.get(id),
      )) ?? null
    );
  },
  async deleteMedia(id) {
    await transact<undefined>(MEDIA_STORE, "readwrite", (objectStore) =>
      objectStore.delete(id),
    );
  },
  async listMediaIds(projectId) {
    const database = await openDatabase();
    return await new Promise<string[]>((resolve, reject) => {
      const transaction = database.transaction(MEDIA_STORE, "readonly");
      const index = transaction.objectStore(MEDIA_STORE).index("projectId");
      const request = index.getAllKeys(IDBKeyRange.only(projectId));
      request.onsuccess = () => {
        resolve((request.result as IDBValidKey[]).map(String));
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => database.close();
      transaction.onerror = () => reject(transaction.error);
    });
  },
  async deleteMediaForProject(projectId) {
    const ids = await store.listMediaIds(projectId);
    for (const id of ids) {
      await store.deleteMedia(id);
    }
  },
};
