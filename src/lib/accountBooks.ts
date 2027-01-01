import { isSheetErrorCode, type SheetErrorCode } from '../../shared/financeStorage';
import type { AuthUser } from './api';
import type { LocalAppData } from './localDb';
import type { DeviceCopy } from './deviceCopy';
import { fingerprint, mergeBooks, sameBooks } from './mergeBooks';

type Books = Partial<LocalAppData>;
interface Remote {
  revision(owner: string): string | undefined;
  load(owner: string): Promise<{ data: Books | null; revision: string; storage?: 'app' | 'sheet'; problem?: SheetErrorCode }>;
  save(owner: string, data: Books): Promise<{ success: true; revision: string; dailyRewardGranted?: boolean; problem?: SheetErrorCode }>;
}
interface Copies {
  prepare(owner: string): Promise<void>;
  get<T = DeviceCopy>(key: string): Promise<T | undefined>;
  put(key: string, copy: unknown): Promise<boolean>;
  remove(key: string): Promise<void>;
  forgetKey(owner: string): void;
}
/** The phone app's encrypted storage: it opens and records without a network. */
export interface OfflineBooks extends Copies {
  offline: true;
  /** Lets this user open the app without a network until the session ends. */
  remember(user: AuthUser): Promise<void>;
  remembered(): Promise<AuthUser | undefined>;
  /** The key is kept only while entries still wait for their owner to sign in again. */
  close(owner: string, keepKey: boolean): Promise<void>;
}
export interface BooksState {
  sheet: boolean; problem: SheetErrorCode | 'OFFLINE' | null; conflict: boolean;
  /** Saves arrive, but wait encrypted on the server until the owner repairs the connection to the sheet. */
  held?: SheetErrorCode;
  /** The server has other books than the ones on screen: load again before saving. */
  moved?: boolean;
  /** The session ended while entries were being recorded; they wait, encrypted. */
  expired?: boolean;
}

const unsyncedKey = (owner: string) => `${owner}:unsynced`, latestKey = (owner: string) => `${owner}:latest`;
const statusOf = (error: unknown) => (error as { status?: number }).status;
const stale = () => Object.assign(new Error('Dữ liệu đã thay đổi trên thiết bị khác. Vui lòng tải lại trước khi lưu.'), { status: 409 });
function soon<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Kết nối quá chậm.')), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/**
 * In a browser, only books kept in a Google Sheet are ever held on the device, encrypted, and only
 * while a save cannot arrive. The phone app also keeps the latest books, encrypted, to work offline.
 */
export function createAccountBooks(remote: Remote, copies: Copies | OfflineBooks | null, onChange: (state: BooksState) => void = () => undefined, patience = 15_000) {
  const device = copies && 'offline' in copies ? copies : null;
  let state: BooksState = { sheet: false, problem: null, conflict: false };
  let open: { owner: string; copy: DeviceCopy } | null = null; // In memory only.
  /** What the server had when these books were read or last saved. */
  let seen: { owner: string; revision: string; data?: Books } | null = null;
  let skipServer = false;
  const held = (problem?: SheetErrorCode) => problem || state.held ? { held: problem } : {};
  const update = (change: Partial<BooksState>) => { state = { ...state, ...change }; onChange(state); };
  const remember = (owner: string, data: Books, revision: string) => { open = { owner, copy: { data, revision, savedAt: new Date().toISOString() } }; return open.copy; };
  /** Null when the failure says nothing about the connection, such as rejected data. */
  const connectionProblem = (error: unknown): BooksState['problem'] => {
    const { code } = error as { code?: unknown }, status = statusOf(error);
    if (isSheetErrorCode(code)) return code;
    return status === undefined || status >= 500 ? device ? 'OFFLINE' : 'SHEET_UNAVAILABLE' : null;
  };
  const storage = () => state.sheet ? 'sheet' as const : 'app' as const;

  async function send(owner: string, data: Books, base: string) {
    if (remote.revision(owner) === undefined) await (device ? soon(remote.load(owner), patience) : remote.load(owner));
    if (remote.revision(owner) !== base) throw stale();
    const result = await remote.save(owner, data);
    const copy = remember(owner, data, result.revision);
    seen = { owner, revision: result.revision, data };
    if (device) await device.put(latestKey(owner), { ...copy, storage: storage() });
    await copies!.remove(owner);
    update({ problem: null, ...held(result.problem) });
    return result;
  }

  /** Books recorded here, placed on the server's current ones; undefined when a person has to choose. */
  async function combine(waiting: DeviceCopy, current: { data: Books | null; revision: string; storage?: 'app' | 'sheet' }): Promise<Books | undefined> {
    if ((waiting.storage || 'sheet') !== (current.storage || 'app')) return undefined;
    if (waiting.revision === current.revision) return waiting.data;
    if (!current.data) return undefined;
    if (waiting.tried?.includes(await fingerprint(current.data))) return waiting.data; // Our own earlier save did arrive.
    return waiting.base && mergeBooks(waiting.base, waiting.data, current.data) || undefined;
  }

  return {
    state: () => state,
    /** Who can open the app in this device without a network. */
    remembered: async () => device?.remembered().catch(() => undefined),
    remember: async (user: AuthUser) => { await device?.remember(user).catch(() => undefined); },
    async load(owner: string): Promise<{ data: Books | null }> {
      const waiting = await copies?.get(owner);
      const latest = device && !waiting ? await device.get(latestKey(owner)) : undefined;
      let current;
      const skip = skipServer; skipServer = false;
      try {
        if (skip && (waiting || latest)) throw new Error('Chưa kết nối được máy chủ.');
        current = await (waiting && device || latest ? soon(remote.load(owner), patience) : remote.load(owner));
      } catch (error) {
        const problem = connectionProblem(error), kept = waiting || latest;
        if (!kept || !problem) {
          if (device && statusOf(error) === 401) update({ expired: true });
          if (isSheetErrorCode((error as { code?: unknown }).code)) update({ sheet: true, problem });
          throw error;
        }
        open = { owner, copy: kept };
        seen = { owner, revision: kept.revision, data: waiting ? waiting.base : kept.data };
        update({ sheet: kept.storage !== 'app', problem, ...(device ? { moved: false } : {}) });
        return { data: kept.data };
      }
      const same = Boolean(waiting && current.data && sameBooks(waiting.data, current.data));
      const sheet = current.storage === 'sheet';
      if (sheet || device) await copies?.prepare(owner);
      update({ sheet, problem: null, ...held(current.problem), ...(device ? { moved: false } : {}), conflict: Boolean(await copies?.get(unsyncedKey(owner))) });
      seen = { owner, revision: current.revision, data: current.data || undefined };
      if (waiting && !same) {
        const data = sheet || device ? await combine(waiting, current) : undefined;
        if (data) {
          // Entries made while the server was out of reach.
          try { await send(owner, data, current.revision); return { data }; }
          catch (error) {
            const problem = connectionProblem(error), status = statusOf(error);
            if (problem) {
              open = { owner, copy: waiting };
              seen = { owner, revision: waiting.revision, data: waiting.base };
              update({ problem });
              return { data: waiting.data };
            }
            if (status !== 400 && status !== 413) throw error;
          }
        }
        if (!await copies!.put(unsyncedKey(owner), waiting)) throw new Error('Chưa giữ được khoản chưa gửi. Vui lòng thử lại.');
        update({ conflict: true });
      }
      if (current.data && (sheet || device)) {
        const copy = remember(owner, current.data, current.revision);
        if (device) await device.put(latestKey(owner), { ...copy, storage: storage() });
      }
      if (waiting) await copies!.remove(owner);
      return { data: current.data };
    },
    async save(owner: string, data: Books) {
      if (!copies || !state.sheet && !device) return remote.save(owner, data);
      const from = seen?.owner === owner ? seen : null;
      const base = from?.revision ?? remote.revision(owner) ?? (await copies.get(owner))?.revision;
      if (base === undefined) return remote.save(owner, data);
      const hold = async () => {
        const earlier = device ? await device.get(owner) : undefined;
        return copies.put(owner, { ...remember(owner, data, base), base: from?.data, storage: storage(),
          tried: [...(earlier?.revision === base && earlier.tried || []).slice(-50), await fingerprint(data)] } satisfies DeviceCopy);
      };
      // On the phone, kept before it is sent: the app may be closed at any moment.
      const held = device ? await hold() : false;
      try { return await send(owner, data, base); }
      catch (error) {
        const problem = connectionProblem(error), status = statusOf(error);
        if (held && status === 409) update({ moved: true });
        else if (held && status === 401) update({ expired: true });
        else if (!problem || !(held || await hold())) throw error;
        else update({ problem }); // Sealed on this device; sent again later.
        return { success: true as const, revision: base, dailyRewardGranted: false };
      }
    },
    /** Sends what is waiting on this device. */
    async retry(owner: string) {
      if (!state.problem) return;
      const waiting = await copies?.get(owner);
      if (waiting) { await this.save(owner, waiting.data); return; }
      const before = seen?.owner === owner ? seen.revision : undefined;
      await (device ? soon(remote.load(owner), patience) : remote.load(owner)).then(
        ({ revision }) => update({ problem: null, ...(device && before !== undefined && revision !== before ? { moved: true } : {}) }),
        (error) => { if (device && statusOf(error) === 401) update({ expired: true }); });
    },
    /** The server just failed to answer at start: open what is on the device at once, and ask again later. */
    openOffline() { skipServer = Boolean(device); },
    /** The network went away while the books are open. */
    lost() { if (device && !state.problem) update({ problem: 'OFFLINE' }); },
    /** The latest books this device has, for use when the sheet can no longer be read. */
    copy: async (owner: string) => await copies?.get(owner) || (open?.owner === owner ? open.copy : undefined),
    unsynced: async (owner: string) => copies?.get(unsyncedKey(owner)),
    async dropUnsynced(owner: string) { await copies?.remove(unsyncedKey(owner)); update({ conflict: false }); },
    async unsent(owner: string): Promise<'waiting' | 'conflict' | null> {
      return await copies?.get(owner) ? 'waiting' : await copies?.get(unsyncedKey(owner)) ? 'conflict' : null;
    },
    /** Leaves nothing about this owner on the device. */
    async erase(owner: string) { open = null; for (const key of [owner, unsyncedKey(owner), latestKey(owner)]) await copies?.remove(key); },
    /** The session ended: keep only sealed, unsent entries. */
    async lock(owner: string) {
      open = null; seen = null;
      state = { sheet: false, problem: null, conflict: false };
      if (!device) { copies?.forgetKey(owner); return; }
      await device.remove(latestKey(owner));
      const left = await device.get(owner).catch(() => true) || await device.get(unsyncedKey(owner)).catch(() => true);
      await device.close(owner, Boolean(left));
    },
    async discard(owner: string) { open = null; seen = null; await copies?.remove(owner); await copies?.remove(latestKey(owner)); },
  };
}
