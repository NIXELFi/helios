/**
 * One small key/value table in IndexedDB, for what is too big for localStorage.
 *
 * Chromium (WebView2) commits localStorage to disk at about 10 MB an hour, all
 * keys of the app together: one 1.8 MB value holds every setting saved after it
 * back for ten minutes, and a Helios that is killed or restarts for an update
 * in between loses them. IndexedDB has no such budget and is stored apart.
 *
 * Never rejects: this is a cache. A miss is null, a failed write is false.
 */
const DB = "helios-cache";
const STORE = "kv";

let opening: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise<IDBDatabase | null>((resolve) => {
    const none = () => {
      opening = null; // asked again next time
      resolve(null);
    };
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => void req.result.createObjectStore(STORE);
      req.onerror = none;
      req.onblocked = none;
      req.onsuccess = () => {
        const db = req.result;
        const drop = () => { opening = null; };
        db.onclose = drop;
        db.onversionchange = () => { db.close(); drop(); };
        resolve(db);
      };
    } catch {
      none();
    }
  });
  return opening;
}

async function run<T>(mode: IDBTransactionMode, ask: (s: IDBObjectStore) => IDBRequest<T>): Promise<{ value: T } | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, mode);
      const req = ask(tx.objectStore(STORE));
      tx.oncomplete = () => resolve({ value: req.result });
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      opening = null; // the connection is gone
      resolve(null);
    }
  });
}

export async function dbGet(key: string): Promise<string | null> {
  const got = await run("readonly", (s) => s.get(key) as IDBRequest<unknown>);
  return typeof got?.value === "string" ? got.value : null;
}
export const dbPut = async (key: string, value: string): Promise<boolean> => (await run("readwrite", (s) => s.put(value, key))) !== null;
export const dbDelete = async (key: string): Promise<boolean> => (await run("readwrite", (s) => s.delete(key))) !== null;
/** Null: it could not be asked. */
export async function dbKeys(): Promise<string[] | null> {
  const got = await run("readonly", (s) => s.getAllKeys());
  return got ? got.value.filter((k): k is string => typeof k === "string") : null;
}
