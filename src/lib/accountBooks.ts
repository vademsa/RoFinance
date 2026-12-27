import { isSheetErrorCode, type SheetErrorCode } from '../../shared/financeStorage';
import type { LocalAppData } from './localDb';
import type { DeviceCopy } from './deviceCopy';

type Books = Partial<LocalAppData>;
interface Remote {
  revision(owner: string): string | undefined;
  load(owner: string): Promise<{ data: Books | null; revision: string; storage?: 'app' | 'sheet' }>;
  save(owner: string, data: Books): Promise<{ success: true; revision: string; dailyRewardGranted?: boolean }>;
}
interface Copies {
  prepare(owner: string): Promise<void>;
  get(key: string): Promise<DeviceCopy | undefined>;
  put(key: string, copy: DeviceCopy): Promise<boolean>;
  remove(key: string): Promise<void>;
  forgetKey(owner: string): void;
}
export interface BooksState { sheet: boolean; problem: SheetErrorCode | null; conflict: boolean }

const unsyncedKey = (owner: string) => `${owner}:unsynced`;
/** Null when the failure says nothing about the connection, such as rejected data. */
function connectionProblem(error: unknown): SheetErrorCode | null {
  const { code, status } = error as { code?: unknown; status?: number };
  if (isSheetErrorCode(code)) return code;
  return status === undefined || status >= 500 ? 'SHEET_UNAVAILABLE' : null;
}

/**
 * Books kept in a Google Sheet are read from and written to that sheet. Only when a
 * save cannot arrive are they kept on this device, encrypted, until it does.
 */
export function createAccountBooks(remote: Remote, copies: Copies | null, onChange: (state: BooksState) => void = () => undefined) {
  let state: BooksState = { sheet: false, problem: null, conflict: false };
  let open: { owner: string; copy: DeviceCopy } | null = null; // In memory only.
  const update = (change: Partial<BooksState>) => { state = { ...state, ...change }; onChange(state); };
  const remember = (owner: string, data: Books, revision: string) => { open = { owner, copy: { data, revision, savedAt: new Date().toISOString() } }; return open.copy; };

  async function send(owner: string, data: Books, base: string) {
    if (remote.revision(owner) === undefined) {
      const current = await remote.load(owner);
      if (current.revision !== base) throw Object.assign(new Error('Dữ liệu đã thay đổi trên thiết bị khác. Vui lòng tải lại trước khi lưu.'), { status: 409 });
    }
    const result = await remote.save(owner, data);
    remember(owner, data, result.revision);
    await copies!.remove(owner);
    update({ problem: null });
    return result;
  }

  return {
    state: () => state,
    async load(owner: string): Promise<{ data: Books | null }> {
      const waiting = await copies?.get(owner);
      let current;
      try { current = await remote.load(owner); }
      catch (error) {
        const problem = connectionProblem(error);
        if (!waiting || !problem) { if (isSheetErrorCode((error as { code?: unknown }).code)) update({ sheet: true, problem }); throw error; }
        update({ sheet: true, problem });
        return { data: waiting.data };
      }
      const same = waiting && current.data && Object.entries(waiting.data).every(([key, value]) => JSON.stringify(value) === JSON.stringify(current.data![key as keyof Books]));
      if (current.storage !== 'sheet') {
        if (waiting && !same) await copies!.put(unsyncedKey(owner), waiting);
        if (waiting) await copies!.remove(owner);
        update({ sheet: false, problem: null, conflict: Boolean(await copies?.get(unsyncedKey(owner))) });
        return { data: current.data };
      }
      await copies?.prepare(owner);
      update({ sheet: true, problem: null, conflict: Boolean(await copies?.get(unsyncedKey(owner))) });
      if (waiting && !same && waiting.revision === current.revision) {
        // Entries made while Google was unreachable; nobody else has written since.
        try { await send(owner, waiting.data, waiting.revision); }
        catch (error) { const problem = connectionProblem(error); if (!problem) throw error; update({ problem }); }
        return { data: waiting.data };
      }
      if (waiting && !same) {
        if (!await copies!.put(unsyncedKey(owner), waiting)) throw new Error('Chưa giữ được khoản chưa gửi. Vui lòng thử lại.');
        update({ conflict: true });
      }
      if (waiting) await copies!.remove(owner);
      if (current.data) remember(owner, current.data, current.revision);
      return { data: current.data };
    },
    async save(owner: string, data: Books) {
      if (!state.sheet || !copies) return remote.save(owner, data);
      const base = remote.revision(owner) ?? (await copies.get(owner))?.revision;
      if (base === undefined) return remote.save(owner, data);
      try { return await send(owner, data, base); }
      catch (error) {
        const problem = connectionProblem(error);
        if (!problem || !await copies.put(owner, remember(owner, data, base))) throw error;
        update({ problem }); // Sealed on this device; sent again later.
        return { success: true as const, revision: base, dailyRewardGranted: false };
      }
    },
    /** Sends what is waiting on this device. */
    async retry(owner: string) {
      if (!state.problem) return;
      const waiting = await copies?.get(owner);
      if (waiting) await this.save(owner, waiting.data);
      else await remote.load(owner).then(() => update({ problem: null }), () => undefined);
    },
    /** The latest books this browser has, for use when the sheet can no longer be read. */
    copy: async (owner: string) => await copies?.get(owner) || (open?.owner === owner ? open.copy : undefined),
    unsynced: async (owner: string) => copies?.get(unsyncedKey(owner)),
    async dropUnsynced(owner: string) { await copies?.remove(unsyncedKey(owner)); update({ conflict: false }); },
    async unsent(owner: string): Promise<'waiting' | 'conflict' | null> {
      return await copies?.get(owner) ? 'waiting' : await copies?.get(unsyncedKey(owner)) ? 'conflict' : null;
    },
    /** Leaves nothing about this owner in the browser. */
    async erase(owner: string) { open = null; await copies?.remove(owner); await copies?.remove(unsyncedKey(owner)); },
    /** The session ended: keep only sealed, unsent entries. */
    lock(owner: string) { open = null; copies?.forgetKey(owner); },
    async discard(owner: string) { open = null; await copies?.remove(owner); },
  };
}
