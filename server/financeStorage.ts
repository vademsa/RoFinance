import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import { needsOwnerAction, type SheetErrorCode, type StorageStatus } from '../shared/financeStorage';
import { noticeIds } from '../shared/bankNotice';
import { Lanes, Slots } from './pace';
import { validateAndNormalizeUserData } from './dataValidation';
import { SheetError, type GoogleGrant, type GoogleSheets } from './googleSheets';

export const FINANCE_SHEET_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS finance_sheets (
 user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 spreadsheet_id TEXT NOT NULL,
 google_subject TEXT NOT NULL,
 google_email TEXT NOT NULL,
 refresh_token TEXT NOT NULL,
 revision BIGINT NOT NULL,
 last_saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Books saved on the web, encrypted, until Google Sheets has them; then they are erased.
ALTER TABLE finance_sheets ADD COLUMN IF NOT EXISTS pending_books TEXT, ADD COLUMN IF NOT EXISTS pending_revision BIGINT, ADD COLUMN IF NOT EXISTS pending_problem TEXT;
`;

type Finance = Record<string, unknown>;
type Database = Pick<PoolClient, 'query'>;
export interface StoredFinance { data: Finance | null; revision: string; storage: 'app' | 'sheet';
  /** Why the newest books still wait here for their sheet, when its owner has to act. */
  problem?: SheetErrorCode }
/** A sheet read before the database was locked, valid only while nothing was saved since. */
export interface Prepared { finance: StoredFinance; savedAs: string }
interface ReadOptions { recent?: boolean; prepared?: Prepared }
interface SheetRow { spreadsheet_id: string; google_subject: string; google_email: string; refresh_token: string; revision: string; last_saved_at: Date;
  pending_books: string | null; pending_revision: string | null; pending_problem: SheetErrorCode | null }

/** Where one owner's books live. Callers hold the owner's advisory lock and an open transaction. */
export interface FinanceBooks {
  /** Call before taking a database connection, so that none is held while Google answers. */
  prepare?(owner: string, options?: { recent?: boolean }): Promise<Prepared | undefined>;
  read(db: Database, owner: string, options?: ReadOptions): Promise<StoredFinance>;
  /** Books of a sheet wait here, encrypted, and are copied to it right after COMMIT. */
  write(db: Database, owner: string, data: Finance): Promise<string>;
}

/** Books kept in the application's own database. */
export const appBooks: FinanceBooks = {
  async read(db, owner) {
    const row = (await db.query<{ data: Finance; revision: string }>('SELECT data,revision FROM user_data WHERE user_id=$1 FOR UPDATE', [owner])).rows[0];
    return { data: row?.data || null, revision: row?.revision || '0', storage: 'app' };
  },
  async write(db, owner, data) {
    return (await db.query<{ revision: string }>(`INSERT INTO user_data (user_id,data,revision) VALUES ($1,$2,1) ON CONFLICT (user_id) DO UPDATE SET data=EXCLUDED.data,revision=user_data.revision+1,updated_at=NOW() RETURNING revision`,
      [owner, JSON.stringify(data)])).rows[0].revision;
  },
};

const sameJson = (a: unknown, b: unknown) => isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
const RECENT_MS = 60_000;
const SEND_AFTER_MS = 1_500; // Entries made one after another travel together.
const SWEEP_MS = 60_000, OWNER_RETRY_MS = 600_000;

export class FinanceStorage implements FinanceBooks {
  private readonly key: Buffer;
  private readonly recent = new Map<string, Prepared & { until: number }>();
  /** Files already noted and in their folder, so Google is asked once. */
  private readonly placed = new Set<string>();
  private readonly lanes = new Lanes();
  /** Phone saves hold a database connection while Google answers, so only some may at a time. */
  private readonly direct: Slots;
  private readonly sending = new Slots(10);
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly failures = new Map<string, number>();
  constructor(private readonly pool: Pick<Pool, 'connect'>, private readonly secret: string, private readonly sheets: GoogleSheets, connections = 10) {
    this.direct = new Slots(Math.max(1, Math.floor(connections * 0.7)));
    this.key = Buffer.from(hkdfSync('sha256', secret, 'rofinance', 'google-sheet-token', 32));
  }

  /** Opens unsent entries kept in the owner's browser; given only to a signed-in owner. */
  deviceKey(owner: string) { return Buffer.from(hkdfSync('sha256', this.secret, owner, 'device-copy', 32)).toString('base64'); }

  /** Marks this account's file in Google Drive without revealing the account. */
  private mark(owner: string) { return Buffer.from(hkdfSync('sha256', this.secret, owner, 'sheet-owner', 16)).toString('hex'); }

  private seal(token: string, owner: string, use = '') {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key, iv).setAAD(Buffer.from(use + owner));
    const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  }
  private open(sealed: string, owner: string, use = '') {
    try {
      const raw = Buffer.from(sealed, 'base64'), decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12)).setAAD(Buffer.from(use + owner));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    } catch { throw new SheetError('SHEET_RECONNECT'); }
  }

  private async row(db: Database, owner: string) {
    return (await db.query<SheetRow>('SELECT * FROM finance_sheets WHERE user_id=$1', [owner])).rows[0] as SheetRow | undefined;
  }
  private keep(owner: string, finance: StoredFinance, savedAs: string) {
    if (this.recent.size > 200) this.recent.clear();
    this.recent.set(owner, { finance, savedAs, until: Date.now() + RECENT_MS });
    return finance;
  }

  private async withDb<T>(action: (db: PoolClient) => Promise<T>) {
    const db = await this.pool.connect();
    try { return await action(db); } finally { db.release(); }
  }

  private waiting(row: SheetRow, owner: string): StoredFinance | undefined {
    if (!row.pending_books) return undefined;
    const data = JSON.parse(this.open(row.pending_books, owner, 'books:')) as Finance;
    return { data: Object.keys(data).length ? data : null, revision: row.pending_revision!, storage: 'sheet', ...(row.pending_problem ? { problem: row.pending_problem } : {}) };
  }

  async prepare(owner: string, options: { recent?: boolean } = {}): Promise<Prepared | undefined> {
    const row = await this.withDb((db) => this.row(db, owner));
    if (!row || row.pending_books) return undefined;
    const known = this.recent.get(owner);
    if (options.recent && known && known.savedAs === row.revision && known.until > Date.now()) return undefined;
    return { finance: await this.fetch(row, owner), savedAs: row.revision };
  }

  async read(db: Database, owner: string, options: ReadOptions = {}): Promise<StoredFinance> {
    const row = await this.row(db, owner);
    if (!row) return appBooks.read(db, owner);
    const waiting = this.waiting(row, owner);
    if (waiting) return waiting;
    const known = this.recent.get(owner);
    if (options.recent && known && known.savedAs === row.revision && known.until > Date.now()) return known.finance;
    if (options.prepared?.savedAs === row.revision) return options.prepared.finance;
    return this.fetch(row, owner);
  }
  private async fetch(row: SheetRow, owner: string) {
    const book = await this.sheets.read(this.open(row.refresh_token, owner), row.spreadsheet_id);
    return this.keep(owner, { data: Object.keys(book.data).length ? book.data : null, revision: book.revision, storage: 'sheet' }, row.revision);
  }

  /**
   * One save from a phone goes straight to the sheet and leaves nothing here: the phone keeps its own encrypted
   * copy until it succeeded. Nothing else may write to that sheet until the save is committed.
   */
  saving<T>(owner: string, direct: boolean, action: (prepared?: Prepared) => Promise<T>) {
    const save = async () => {
      const prepared = await this.prepare(owner);
      return direct ? this.direct.run(() => action(prepared)) : action(prepared);
    };
    return direct ? this.lanes.run(owner, save) : save();
  }

  async write(db: Database, owner: string, data: Finance, options: { direct?: boolean } = {}): Promise<string> {
    const row = await this.row(db, owner);
    if (!row) return appBooks.write(db, owner, data);
    const current = row.pending_revision || this.recent.get(owner)?.finance.revision || '0';
    // Never reuse a number, even after the owner restored an older version of the file.
    const revision = String(Math.max(Number(current), Number(row.revision)) + 1);
    await this.markRecorded(db, owner, data);
    this.recent.delete(owner);
    if (!options.direct) {
      await db.query('UPDATE finance_sheets SET revision=$2,pending_books=$3,pending_revision=$2 WHERE user_id=$1', [owner, revision, this.seal(JSON.stringify(data), owner, 'books:')]);
      this.wake(owner);
      return revision;
    }
    await db.query('UPDATE finance_sheets SET revision=$2,last_saved_at=NOW(),pending_books=NULL,pending_revision=NULL,pending_problem=NULL WHERE user_id=$1', [owner, revision]);
    const token = this.open(row.refresh_token, owner);
    try { await this.sheets.write(token, row.spreadsheet_id, data, revision); }
    catch (error) {
      // An answer can be lost after Google applied the change; look before reporting a failure.
      const stored = error instanceof SheetError && error.code === 'SHEET_UNAVAILABLE' ? await this.sheets.read(token, row.spreadsheet_id).catch(() => null) : null;
      if (stored?.revision !== revision) throw error;
    }
    this.keep(owner, { data, revision, storage: 'sheet' }, revision);
    this.tidy(row, token, owner);
    return revision;
  }
  /** Files from before the folder existed are moved after a save, without making the save wait. */
  private tidy(row: SheetRow, token: string, owner: string) {
    if (!this.placed.has(row.spreadsheet_id)) { this.placed.add(row.spreadsheet_id); void this.sheets.place(token, row.spreadsheet_id, this.mark(owner)); }
  }

  /** Copies waiting books to their sheets, also those left from before a restart. */
  start() {
    const sweep = () => this.withDb((db) => db.query<{ user_id: string }>('SELECT user_id FROM finance_sheets WHERE pending_books IS NOT NULL'))
      .then(({ rows }) => rows.forEach((row) => this.wake(row.user_id)), () => console.error('Could not look for books waiting for Google Sheets'));
    void sweep();
    setInterval(sweep, SWEEP_MS).unref();
  }
  private wake(owner: string, delay = SEND_AFTER_MS) {
    if (this.timers.has(owner)) return;
    this.timers.set(owner, setTimeout(() => { void this.sending.run(() => this.deliver(owner)); }, delay).unref());
  }
  private async deliver(owner: string) {
    this.timers.delete(owner); // A save from now on gets its own turn.
    try { await this.flush(owner); this.failures.delete(owner); }
    catch (error) {
      const failed = (this.failures.get(owner) || 0) + 1, asksOwner = error instanceof SheetError && error.code !== 'SHEET_UNAVAILABLE';
      this.failures.set(owner, failed);
      if (!(error instanceof SheetError)) console.error('Sending to Google Sheets failed:', error instanceof Error ? error.message : 'unknown');
      this.wake(owner, asksOwner ? OWNER_RETRY_MS : Math.min(300_000, 2_500 * 2 ** failed) * (0.5 + Math.random()));
    }
  }

  /** Copies one owner's waiting books to the sheet, then erases them here. No database connection is held meanwhile. */
  flush(owner: string): Promise<void> {
    return this.lanes.run(owner, async () => {
      const row = await this.withDb((db) => this.row(db, owner));
      if (!row?.pending_books) return;
      const revision = row.pending_revision!;
      try {
        const token = this.open(row.refresh_token, owner), data = this.waiting(row, owner)!.data || {};
        await this.sheets.write(token, row.spreadsheet_id, data, revision);
        this.tidy(row, token, owner);
      } catch (error) {
        const problem = error instanceof SheetError && error.code !== 'SHEET_UNAVAILABLE' ? error.code : null;
        await this.withDb((db) => db.query('UPDATE finance_sheets SET pending_problem=$2 WHERE user_id=$1 AND pending_books IS NOT NULL', [owner, problem]));
        throw error;
      }
      // Newer books that arrived meanwhile stay and have their own turn.
      await this.withDb((db) => db.query(`UPDATE finance_sheets SET last_saved_at=NOW(),pending_problem=NULL,
        pending_books=CASE WHEN pending_revision=$2 THEN NULL ELSE pending_books END,pending_revision=NULLIF(pending_revision,$2) WHERE user_id=$1`, [owner, revision]));
    });
  }

  /** The books are no longer in this database, so saved alerts are closed when they are written. */
  private async markRecorded(db: Database, owner: string, data: Finance) {
    const ids = (Array.isArray(data.transactions) ? data.transactions : []).flatMap((item) => noticeIds(item?.bankTransactionId));
    if (ids.length) await db.query("UPDATE bank_notices SET status='saved',description='' WHERE user_id=$1 AND status='pending' AND id::text=ANY($2::text[])", [owner, ids]);
  }

  /** Whether a save that seemed to fail had in fact arrived. */
  alreadySaved(stored: StoredFinance, changes: Finance) {
    if (stored.storage !== 'sheet' || !stored.data) return false;
    const checked = validateAndNormalizeUserData({ ...stored.data, ...changes }, stored.data);
    return Boolean(checked.value && sameJson(stored.data, checked.value));
  }

  async locked<T>(owner: string, action: (db: PoolClient) => Promise<T>) {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [owner]);
      const result = await action(db);
      await db.query('COMMIT');
      return result;
    } catch (error) { await db.query('ROLLBACK').catch(() => undefined); throw error; } finally { db.release(); }
  }

  async status(owner: string, available: boolean): Promise<StorageStatus> {
    const row = await this.locked(owner, (db) => this.row(db, owner));
    if (!row) return { available, mode: 'app', email: null, url: null, lastSavedAt: null, trashed: false };
    let trashed = false;
    try { trashed = await this.sheets.trashed(this.open(row.refresh_token, owner), row.spreadsheet_id); } catch { /* Reported when the books are read. */ }
    return { available, mode: 'sheet', email: row.google_email, url: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(row.spreadsheet_id)}/edit`,
      lastSavedAt: row.last_saved_at.toISOString(), trashed, waiting: Boolean(row.pending_books) };
  }

  /** Moves the books to this account's sheet, made only when there is none to use, or renews the permission of the current one. */
  connect(owner: string, grant: GoogleGrant) { return this.lanes.run(owner, () => this.connectNow(owner, grant)); }
  private async connectNow(owner: string, grant: GoogleGrant) {
    let created = '';
    try {
      await this.locked(owner, async (db) => {
        const identity = (await db.query<{ provider_subject: string }>("SELECT provider_subject FROM auth_identities WHERE user_id=$1 AND provider='google'", [owner])).rows[0];
        const row = await this.row(db, owner);
        const expected = row?.google_subject || identity?.provider_subject;
        if (expected && expected !== grant.subject) throw new SheetError('SHEET_WRONG_ACCOUNT');
        const sealed = this.seal(grant.refreshToken, owner);
        if (row) { await db.query('UPDATE finance_sheets SET refresh_token=$2,google_email=$3,pending_problem=NULL WHERE user_id=$1', [owner, sealed, grant.email]); return; }
        const current = await appBooks.read(db, owner);
        const data = current.data || {}, revision = String(Number(current.revision) + 1);
        const fill = async (id: string) => {
          await this.sheets.write(grant.refreshToken, id, data, revision); // Also brings an older layout up to date.
          // The application's copy is removed only after the sheet returned exactly the same books.
          const copy = await this.sheets.read(grant.refreshToken, id);
          if (copy.revision !== revision || !sameJson(copy.data, data)) throw new SheetError('SHEET_FAILED');
          return id;
        };
        const earlier = await this.sheets.find(grant.refreshToken, this.mark(owner));
        // An earlier file that can no longer hold the books is left as it is, and replaced.
        let file = earlier && await fill(earlier).catch((error) => {
          if (error instanceof SheetError && ['SHEET_DAMAGED', 'SHEET_MISSING', 'SHEET_FAILED'].includes(error.code)) return undefined;
          throw error;
        });
        if (!file) { created = await this.sheets.create(grant.refreshToken); file = await fill(created); }
        await this.sheets.place(grant.refreshToken, file, this.mark(owner));
        await this.markRecorded(db, owner, data);
        await db.query('INSERT INTO finance_sheets (user_id,spreadsheet_id,google_subject,google_email,refresh_token,revision) VALUES ($1,$2,$3,$4,$5,$6)',
          [owner, file, grant.subject, grant.email, sealed, revision]);
        await db.query("UPDATE user_data SET data='{}'::jsonb,revision=$2,updated_at=NOW() WHERE user_id=$1", [owner, revision]);
      });
    } catch (error) {
      if (created) await this.sheets.discard(grant.refreshToken, created);
      throw error;
    } finally { this.recent.delete(owner); }
    clearTimeout(this.timers.get(owner)); this.timers.delete(owner);
    this.wake(owner, 0); // Books that waited for the permission.
  }

  /** Brings the books back. A replacement is used only when the sheet itself can no longer be read. */
  useApp(owner: string, replacement?: { data: Finance } | { empty: true }) { return this.lanes.run(owner, () => this.useAppNow(owner, replacement)); }
  private async useAppNow(owner: string, replacement?: { data: Finance } | { empty: true }) {
    const left = await this.locked(owner, async (db) => {
      const row = await this.row(db, owner);
      if (!row) return null;
      let data: Finance, revision = Number(row.revision);
      const waiting = this.waiting(row, owner); // Newer than the sheet, and readable without Google.
      if (waiting) data = waiting.data || {};
      else try { const book = await this.sheets.read(this.open(row.refresh_token, owner), row.spreadsheet_id); data = book.data; revision = Math.max(revision, Number(book.revision)); }
      catch (error) {
        if (!replacement || !(error instanceof SheetError) || !needsOwnerAction(error.code)) throw error;
        data = 'data' in replacement ? replacement.data : {};
      }
      if (Object.keys(data).length) {
        const checked = validateAndNormalizeUserData(data, data);
        if (!checked.value) throw new SheetError('SHEET_DAMAGED');
        data = checked.value;
      }
      if (Object.keys(data).length) await db.query('INSERT INTO user_data (user_id,data,revision) VALUES ($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET data=EXCLUDED.data,revision=EXCLUDED.revision,updated_at=NOW()', [owner, JSON.stringify(data), revision + 1]);
      else await db.query('DELETE FROM user_data WHERE user_id=$1', [owner]);
      await db.query('DELETE FROM finance_sheets WHERE user_id=$1', [owner]);
      try { return { token: this.open(row.refresh_token, owner), file: row.spreadsheet_id }; } catch { return null; }
    });
    this.recent.delete(owner);
    if (!left) return;
    // The token is gone from the database. The permission itself is not revoked: Google would then hide
    // the file from RoFinance, and coming back would need yet another file.
    await this.sheets.place(left.token, left.file, this.mark(owner));
    this.sheets.forget(left.token);
  }
}
