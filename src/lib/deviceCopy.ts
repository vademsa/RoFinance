import type { LocalAppData } from './localDb';

/** In a browser: only books that could not be sent to Google yet. In the phone app: also the latest saved books, for use without a network. */
export interface DeviceCopy {
  data: Partial<LocalAppData>; revision: string; savedAt: string;
  /** What the server had at `revision`, so changes from two devices can be combined. */
  base?: Partial<LocalAppData>;
  /** Fingerprints of versions sent from here; one may have arrived although its answer was lost. */
  tried?: string[];
  storage?: 'app' | 'sheet';
}
export interface SealedCopy { iv: Uint8Array; body: ArrayBuffer }
export interface Shelf { get(key: string): Promise<SealedCopy | undefined>; put(key: string, value: SealedCopy): Promise<unknown>; remove(key: string): Promise<unknown> }

const STORE = 'sealed';
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('RoFinanceDevice', 2);
    request.onupgradeneeded = () => {
      // Version 1 kept a readable copy of the books: erase it.
      for (const name of [...request.result.objectStoreNames]) request.result.deleteObjectStore(name);
      request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
    request.onerror = () => reject(request.error);
  });
}
async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode), request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}
export const browserShelf: Shelf = {
  get: (key) => run<SealedCopy | undefined>('readonly', (store) => store.get(key)).catch(() => undefined),
  put: (key, value) => run('readwrite', (store) => store.put(value, key)),
  remove: (key) => run('readwrite', (store) => store.delete(key)).catch(() => undefined),
};

/**
 * Encrypts with a key that only the RoFinance server can give, and only to the signed-in owner.
 * The key stays in memory, so the stored copy cannot be read from the browser's files alone.
 */
export function createDeviceCopy(shelf: Shelf, fetchKey: (owner: string) => Promise<string>) {
  const keys = new Map<string, Promise<CryptoKey>>();
  const ownerOf = (key: string) => key.split(':')[0];
  const keyFor = (owner: string) => {
    let key = keys.get(owner);
    if (!key) {
      key = fetchKey(owner).then((raw) => crypto.subtle.importKey('raw', Uint8Array.from(atob(raw), (char) => char.charCodeAt(0)), 'AES-GCM', false, ['encrypt', 'decrypt']));
      keys.set(owner, key);
      key.catch(() => keys.delete(owner));
    }
    return key;
  };
  return {
    /** Gets the key while the server is reachable, before it is needed. */
    prepare: (owner: string) => keyFor(owner).then(() => undefined, () => undefined),
    /** Rejects when a copy exists but its key cannot be fetched, so unsent entries are never overlooked. */
    async get<T = DeviceCopy>(key: string): Promise<T | undefined> {
      const sealed = await shelf.get(key);
      if (!sealed) return undefined;
      const secret = await keyFor(ownerOf(key));
      try { return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv as BufferSource, additionalData: new TextEncoder().encode(key) }, secret, sealed.body))); }
      catch { return undefined; } // Damaged, or sealed with a key that no longer exists.
    },
    /** False when nothing was kept, so callers report the failure instead of hiding it. */
    async put(key: string, copy: unknown): Promise<boolean> {
      try {
        const secret = await keyFor(ownerOf(key)), iv = crypto.getRandomValues(new Uint8Array(12));
        const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: new TextEncoder().encode(key) }, secret, new TextEncoder().encode(JSON.stringify(copy)));
        await shelf.put(key, { iv, body });
        return true;
      } catch { return false; }
    },
    remove: async (key: string) => { await shelf.remove(key); },
    forgetKey: (owner: string) => { keys.delete(owner); },
  };
}
