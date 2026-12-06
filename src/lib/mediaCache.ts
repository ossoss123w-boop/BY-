const DB_NAME = 'by_oussama_media_v1';
const STORE_NAME = 'blobs';
const DB_VERSION = 1;
const MAX_SINGLE_BLOB_BYTES = 55 * 1024 * 1024; // Skip caching huge >55MB files in IDB
const MAX_TOTAL_ENTRIES = 260;

interface CachedMediaRecord {
  id: string;
  blob: Blob;
  size: number;
  accessedAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          const store = database.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('accessedAt', 'accessedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

export async function getCachedMediaBlob(mediaId: string): Promise<Blob | null> {
  const database = await openMediaDb();
  if (!database) return null;

  return new Promise((resolve) => {
    try {
      const tx = database.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(mediaId);
      req.onsuccess = () => {
        const rec = req.result as CachedMediaRecord | undefined;
        if (rec?.blob instanceof Blob) {
          resolve(rec.blob);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putCachedMediaBlob(mediaId: string, blob: Blob): Promise<void> {
  if (!blob || blob.size === 0 || blob.size > MAX_SINGLE_BLOB_BYTES) return;
  const database = await openMediaDb();
  if (!database) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({
        id: mediaId,
        blob,
        size: blob.size,
        accessedAt: Date.now(),
      } satisfies CachedMediaRecord);

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });

  // Periodically trim oldest records if store grows too large
  try {
    const countTx = database.transaction(STORE_NAME, 'readwrite');
    const store = countTx.objectStore(STORE_NAME);
    const countReq = store.count();
    countReq.onsuccess = () => {
      const excess = countReq.result - MAX_TOTAL_ENTRIES;
      if (excess <= 0) return;
      const idx = store.index('accessedAt');
      let deleted = 0;
      const cursorReq = idx.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor && deleted < excess) {
          cursor.delete();
          deleted += 1;
          cursor.continue();
        }
      };
    };
  } catch {
    // Ignore non-critical cache trim failure
  }
}
