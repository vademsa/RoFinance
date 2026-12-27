import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import { needsOwnerAction, type StorageStatus } from '../shared/financeStorage';
import { NOTICE_REFERENCE_PREFIX } from '../shared/bankNotice';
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
`;

type Finance = Record<string, unknown>;
type Database = Pick<PoolClient, 'query'>;
export interface StoredFinance { data: Finance | null; revision: string; storage: 'app' | 'sheet' }
interface SheetRow { spreadsheet_id: string; google_subject: string; google_email: string; refresh_token: string; revision: string; last_saved_at: Date }

/** Where one owner's books live. Callers hold the owner's advisory lock and an open transaction. */
export interface FinanceBooks {
  read(db: Database, owner: string, options?: { recent?: boolean }): Promise<StoredFinance>;
  /** Call last, just before COMMIT: a sheet cannot be rolled back. */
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

export class FinanceStorage implements FinanceBooks {
  private readonly key: Buffer;
  private readonly recent = new Map<string, { finance: StoredFinance; until: number }>();
  constructor(private readonly pool: Pick<Pool, 'connect'>, private readonly secret: string, private readonly sheets: GoogleSheets) {
    this.key = Buffer.from(hkdfSync('sha256', secret, 'rofinance', 'google-sheet-token', 32));
  }

  /** Opens unsent entries kept in the owner's browser; given only to a signed-in owner. */
  deviceKey(owner: string) { return Buffer.from(hkdfSync('sha256', this.secret, owner, 'device-copy', 32)).toString('base64'); }

  private seal(token: string, owner: string) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key, iv).setAAD(Buffer.from(owner));
    const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  }
  private open(sealed: string, owner: string) {
    try {
      const raw = Buffer.from(sealed, 'base64'), decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12)).setAAD(Buffer.from(owner));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    } catch { throw new SheetError('SHEET_RECONNECT'); }
  }

  private async row(db: Database, owner: string) {
    return (await db.query<SheetRow>('SELECT * FROM finance_sheets WHERE user_id=$1', [owner])).rows[0] as SheetRow | undefined;
  }
  private keep(owner: string, finance: StoredFinance) {
    if (this.recent.size > 200) this.recent.clear();
    this.recent.set(owner, { finance, until: Date.now() + RECENT_MS });
    return finance;
  }

  async read(db: Database, owner: string, options: { recent?: boolean } = {}): Promise<StoredFinance> {
    const row = await this.row(db, owner);
    if (!row) return appBooks.read(db, owner);
    const known = this.recent.get(owner);
    if (options.recent && known && known.until > Date.now()) return known.finance;
    const book = await this.sheets.read(this.open(row.refresh_token, owner), row.spreadsheet_id);
    return this.keep(owner, { data: Object.keys(book.data).length ? book.data : null, revision: book.revision, storage: 'sheet' });
  }

  async write(db: Database, owner: string, data: Finance): Promise<string> {
    const row = await this.row(db, owner);
    if (!row) return appBooks.write(db, owner, data);
    const current = this.recent.get(owner)?.finance.revision || '0';
    // Never reuse a number, even after the owner restored an older version of the file.
    const revision = String(Math.max(Number(current), Number(row.revision)) + 1);
    await this.markRecorded(db, owner, data);
    await db.query('UPDATE finance_sheets SET revision=$2,last_saved_at=NOW() WHERE user_id=$1', [owner, revision]);
    this.recent.delete(owner);
    const token = this.open(row.refresh_token, owner);
    try { await this.sheets.write(token, row.spreadsheet_id, data, revision); }
    catch (error) {
      // An answer can be lost after Google applied the change; look before reporting a failure.
      const stored = error instanceof SheetError && error.code === 'SHEET_UNAVAILABLE' ? await this.sheets.read(token, row.spreadsheet_id).catch(() => null) : null;
      if (stored?.revision !== revision) throw error;
    }
    this.keep(owner, { data, revision, storage: 'sheet' });
    return revision;
  }

  /** The books are no longer in this database, so saved alerts are closed when they are written. */
  private async markRecorded(db: Database, owner: string, data: Finance) {
    const ids = (Array.isArray(data.transactions) ? data.transactions : []).map((item) => String(item?.bankTransactionId || ''))
      .filter((reference) => reference.startsWith(NOTICE_REFERENCE_PREFIX)).map((reference) => reference.slice(NOTICE_REFERENCE_PREFIX.length));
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
      lastSavedAt: row.last_saved_at.toISOString(), trashed };
  }

  /** Moves the books to a new sheet, or renews the permission of the current one. */
  async connect(owner: string, grant: GoogleGrant) {
    let created = '';
    try {
      await this.locked(owner, async (db) => {
        const identity = (await db.query<{ provider_subject: string }>("SELECT provider_subject FROM auth_identities WHERE user_id=$1 AND provider='google'", [owner])).rows[0];
        const row = await this.row(db, owner);
        const expected = row?.google_subject || identity?.provider_subject;
        if (expected && expected !== grant.subject) throw new SheetError('SHEET_WRONG_ACCOUNT');
        const sealed = this.seal(grant.refreshToken, owner);
        if (row) { await db.query('UPDATE finance_sheets SET refresh_token=$2,google_email=$3 WHERE user_id=$1', [owner, sealed, grant.email]); return; }
        const current = await appBooks.read(db, owner);
        const data = current.data || {}, revision = String(Number(current.revision) + 1);
        created = await this.sheets.create(grant.refreshToken);
        await this.sheets.write(grant.refreshToken, created, data, revision);
        // The application's copy is removed only after the sheet returned exactly the same books.
        const copy = await this.sheets.read(grant.refreshToken, created);
        if (copy.revision !== revision || !sameJson(copy.data, data)) throw new SheetError('SHEET_FAILED');
        await this.markRecorded(db, owner, data);
        await db.query('INSERT INTO finance_sheets (user_id,spreadsheet_id,google_subject,google_email,refresh_token,revision) VALUES ($1,$2,$3,$4,$5,$6)',
          [owner, created, grant.subject, grant.email, sealed, revision]);
        await db.query("UPDATE user_data SET data='{}'::jsonb,revision=$2,updated_at=NOW() WHERE user_id=$1", [owner, revision]);
      });
    } catch (error) {
      if (created) await this.sheets.discard(grant.refreshToken, created);
      throw error;
    } finally { this.recent.delete(owner); }
  }

  /** Brings the books back. A replacement is used only when the sheet itself can no longer be read. */
  async useApp(owner: string, replacement?: { data: Finance } | { empty: true }) {
    const token = await this.locked(owner, async (db) => {
      const row = await this.row(db, owner);
      if (!row) return null;
      let data: Finance, revision = Number(row.revision);
      try { const book = await this.sheets.read(this.open(row.refresh_token, owner), row.spreadsheet_id); data = book.data; revision = Math.max(revision, Number(book.revision)); }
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
      try { return this.open(row.refresh_token, owner); } catch { return null; }
    });
    this.recent.delete(owner);
    if (token) await this.sheets.revoke(token);
  }
}
