const DB_NAME = 'pufam-rx-v1';
const DB_VERSION = 3;

export const STORE_PADDOCKS = 'paddocks';
export const STORE_MAPS = 'maps';
export const STORE_OVERLAYS = 'overlays';
export const STORE_STATIONS = 'rtk_stations';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PADDOCKS)) db.createObjectStore(STORE_PADDOCKS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_MAPS)) db.createObjectStore(STORE_MAPS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_OVERLAYS)) db.createObjectStore(STORE_OVERLAYS);
      if (!db.objectStoreNames.contains(STORE_STATIONS)) {
        db.createObjectStore(STORE_STATIONS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Could not open the local project store.'));
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('Close other Prescription tabs, then reload so the local store can update.'));
    };
  });
  return dbPromise;
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Local store write failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('Local store write aborted.'));
  });
}

export async function idbGetAll<T>(store: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error('Local store read failed.'));
  });
}

export async function idbGet<T>(store: string, key: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error('Local store read failed.'));
  });
}

export async function idbPut(store: string, value: unknown, key?: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  if (key === undefined) tx.objectStore(store).put(value);
  else tx.objectStore(store).put(value, key);
  await txDone(tx);
}

export async function idbDelete(store: string, key: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  await txDone(tx);
}

/** Write to several stores in one transaction, so either every row lands or none does. */
export async function idbPutAll(rows: Record<string, unknown[]>): Promise<void> {
  const db = await openDb();
  const stores = Object.keys(rows);
  const tx = db.transaction(stores, 'readwrite');
  const done = txDone(tx);
  try {
    for (const store of stores) {
      const target = tx.objectStore(store);
      for (const row of rows[store]) target.put(row);
    }
  } catch (err) {
    tx.abort();
    await done.catch(() => undefined);
    throw err;
  }
  await done;
}
