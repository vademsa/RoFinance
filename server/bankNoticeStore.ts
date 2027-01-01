import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import { identifiesOneEvent, readNoticeAccount, maskNumbers, MAX_NOTICE_LENGTH, NOTICE_REFERENCE_PREFIX, parseBankNotice, type BankNoticeConnection, type PendingBankNotice } from '../shared/bankNotice';

export const BANK_NOTICE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS bank_notice_connections (
 user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 key_id TEXT NOT NULL UNIQUE,
 last_at TIMESTAMPTZ,
 last_status TEXT,
 last_text TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS bank_notices (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 fingerprint TEXT NOT NULL,
 bank_code TEXT,
 direction TEXT NOT NULL CHECK (direction IN ('income','expense')),
 amount BIGINT NOT NULL CHECK (amount > 0),
 occurred_on TEXT NOT NULL,
 description TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','saved','dismissed')),
 received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE bank_notices ADD COLUMN IF NOT EXISTS account_tail TEXT;
CREATE INDEX IF NOT EXISTS bank_notices_owner_idx ON bank_notices(user_id, status, received_at DESC);
`;

const MAX_PENDING = 300;
const KEEP_DAYS = 45;
type Database = Pick<pg.Pool, 'connect'>;
type Received = 'saved' | 'duplicate' | 'secret' | 'promotion' | 'unreadable' | 'full';

export class BankNoticeStore {
  constructor(private readonly db: Database, private readonly secret: string) {}

  /** The key is derived, so the database alone cannot be used to post entries. */
  private token(keyId: string) {
    return `${keyId}.${createHmac('sha256', this.secret).update(`bank-notice:${keyId}`).digest('base64url').slice(0, 32)}`;
  }

  private async transaction<T>(userId: string | null, action: (db: pg.PoolClient) => Promise<T>) {
    const db = await this.db.connect();
    try {
      await db.query('BEGIN');
      if (userId) await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bank-notice:${userId}`]);
      const result = await action(db);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally { db.release(); }
  }

  /** Returns the owner of a well-formed, current key. */
  async ownerOf(token: string): Promise<string | null> {
    const keyId = /^([a-f0-9]{24})\.[\w-]{32}$/.exec(token)?.[1];
    if (!keyId || !timingSafeEqual(Buffer.from(this.token(keyId)), Buffer.from(token))) return null;
    return this.transaction(null, async (db) =>
      (await db.query<{ user_id: string }>('SELECT user_id FROM bank_notice_connections WHERE key_id = $1', [keyId])).rows[0]?.user_id || null);
  }

  async receive(userId: string, raw: string, addressBank: string | null, now = new Date()): Promise<Received> {
    const text = raw.normalize('NFC').slice(0, MAX_NOTICE_LENGTH).trim();
    // One address may be used for several banks, so what the alert says comes first.
    const { bankCode: ownBank, accountTail } = readNoticeAccount(text);
    const bankCode = ownBank || addressBank;
    const parsed = parseBankNotice(text, now);
    return this.transaction(userId, async (db) => {
      let status: Received = parsed.status === 'ok' ? 'saved' : parsed.status;
      if (parsed.status === 'ok') {
        const fingerprint = createHash('sha256').update(`${bankCode || ''}\n${text}`).digest('hex');
        const since = new Date(now.getTime() - (identifiesOneEvent(text) ? KEEP_DAYS * 86_400_000 : 60_000));
        const known = await db.query('SELECT 1 FROM bank_notices WHERE user_id = $1 AND fingerprint = $2 AND received_at > $3 LIMIT 1', [userId, fingerprint, since]);
        const pending = await db.query<{ count: string }>("SELECT count(*) FROM bank_notices WHERE user_id = $1 AND status = 'pending'", [userId]);
        if (known.rows.length) status = 'duplicate';
        else if (Number(pending.rows[0].count) >= MAX_PENDING) status = 'full';
        else await db.query(`INSERT INTO bank_notices (user_id, fingerprint, bank_code, direction, amount, occurred_on, description, received_at, account_tail)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [userId, fingerprint, bankCode, parsed.notice.direction, parsed.notice.amount, parsed.notice.date, parsed.notice.description, now, accountTail]);
      }
      // Only the latest text that was not recorded is kept, masked, so the owner can see why.
      await db.query('UPDATE bank_notice_connections SET last_at = $2, last_status = $3, last_text = $4 WHERE user_id = $1',
        [userId, now, status, status === 'unreadable' || status === 'promotion' ? maskNumbers(text).slice(0, 500) : null]);
      return status;
    });
  }

  async pending(userId: string): Promise<PendingBankNotice[]> {
    return this.transaction(userId, async (db) => {
      await db.query(`DELETE FROM bank_notices WHERE user_id = $1 AND status <> 'pending' AND received_at < NOW() - INTERVAL '${KEEP_DAYS} days'`, [userId]);
      // Saved financial data is the only proof that an entry was recorded.
      await db.query(`UPDATE bank_notices n SET status = 'saved', description = '' FROM user_data d
        WHERE n.user_id = $1 AND d.user_id = n.user_id AND n.status = 'pending' AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.data->'transactions') = 'array' THEN d.data->'transactions' ELSE '[]'::jsonb END) t
          WHERE starts_with(t->>'bankTransactionId', $2) AND n.id::text = ANY(string_to_array(substr(t->>'bankTransactionId', length($2) + 1), '+')))`, [userId, NOTICE_REFERENCE_PREFIX]);
      const result = await db.query<{ id: string; bank_code: string | null; direction: 'income' | 'expense'; amount: string; occurred_on: string; description: string; received_at: Date; account_tail: string | null }>(
        "SELECT id, account_tail, bank_code, direction, amount, occurred_on, description, received_at FROM bank_notices WHERE user_id = $1 AND status = 'pending' ORDER BY received_at DESC, id", [userId]);
      return result.rows.map((row) => ({ id: row.id, bankCode: row.bank_code, accountTail: row.account_tail, direction: row.direction, amount: Number(row.amount),
        date: row.occurred_on, description: row.description, receivedAt: row.received_at.toISOString() }));
    });
  }

  async dismiss(userId: string, id: string) {
    return this.transaction(userId, async (db) => Boolean((await db.query(
      "UPDATE bank_notices SET status = 'dismissed', description = '' WHERE user_id = $1 AND id = $2 AND status = 'pending'", [userId, id])).rowCount));
  }

  async connection(userId: string, baseUrl: string): Promise<BankNoticeConnection> {
    return this.transaction(userId, async (db) => {
      const row = (await db.query<{ key_id: string; last_at: Date | null; last_status: string | null; last_text: string | null }>(
        'SELECT key_id, last_at, last_status, last_text FROM bank_notice_connections WHERE user_id = $1', [userId])).rows[0];
      return { url: row ? `${baseUrl}/api/bank-notices/in/${this.token(row.key_id)}` : null,
        last: row?.last_at ? { at: row.last_at.toISOString(), status: row.last_status as NonNullable<BankNoticeConnection['last']>['status'], text: row.last_text } : null };
    });
  }

  /** Creating a new key immediately disables the previous one. */
  async connect(userId: string) {
    await this.transaction(userId, (db) => db.query(`INSERT INTO bank_notice_connections (user_id, key_id) VALUES ($1, $2)
      ON CONFLICT (user_id) DO UPDATE SET key_id = EXCLUDED.key_id, last_at = NULL, last_status = NULL, last_text = NULL, created_at = NOW()`, [userId, randomBytes(12).toString('hex')]));
  }

  async disconnect(userId: string) {
    await this.transaction(userId, (db) => db.query('DELETE FROM bank_notice_connections WHERE user_id = $1', [userId]));
  }
}
