/**
 * What a file looked like when it was marked viewed, for "Changes since viewed" in the editor diff.
 * IndexedDB, not the app's key-value storage: file texts would crowd localStorage's few megabytes.
 */
const DATABASE = "paseo-viewed-snapshots";
const STORE = "snapshots";
const MAX_SNAPSHOTS = 300;
const MAX_TEXT_LENGTH = 512 * 1024;

interface Snapshot {
  key: string;
  text: string;
  savedAt: number;
}

let database: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.addEventListener("upgradeneeded", () => {
      const store = request.result.createObjectStore(STORE, { keyPath: "key" });
      store.createIndex("savedAt", "savedAt");
    });
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () =>
      reject(request.error ?? new Error("IndexedDB unavailable")),
    );
  }).catch((error: unknown) => {
    database = null;
    throw error;
  });
  return database;
}

function settle<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () =>
      reject(request.error ?? new Error("IndexedDB request failed")),
    );
  });
}

/** Keeps the newest snapshots; a file marked viewed long ago falls back to its plain diff. */
async function prune(db: IDBDatabase): Promise<void> {
  const store = db.transaction(STORE, "readwrite").objectStore(STORE);
  const count = await settle(store.count());
  if (count <= MAX_SNAPSHOTS) return;
  let excess = count - MAX_SNAPSHOTS;
  const cursor = store.index("savedAt").openCursor();
  cursor.addEventListener("success", () => {
    const current = cursor.result;
    if (!current || excess <= 0) return;
    current.delete();
    excess -= 1;
    current.continue();
  });
}

export function saveViewedSnapshot(key: string, text: string): void {
  if (text.length > MAX_TEXT_LENGTH) return;
  void open()
    .then(async (db) => {
      const snapshot: Snapshot = { key, text, savedAt: Date.now() };
      await settle(db.transaction(STORE, "readwrite").objectStore(STORE).put(snapshot));
      await prune(db);
      return undefined;
    })
    .catch(() => undefined);
}

export async function loadViewedSnapshot(key: string): Promise<string | null> {
  try {
    const db = await open();
    const snapshot = (await settle(db.transaction(STORE).objectStore(STORE).get(key))) as
      | Snapshot
      | undefined;
    return snapshot?.text ?? null;
  } catch {
    return null;
  }
}
