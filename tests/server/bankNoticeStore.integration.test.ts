import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import pg from 'pg';
import { BANK_NOTICE_SCHEMA_SQL, BankNoticeStore } from '../../server/bankNoticeStore';

const url = process.env.FINANCE_STORAGE_TEST_DATABASE_URL;

// Every table is TEMPORARY and shadows the real one, so no stored data can be touched.
test('one saved transfer closes both alerts, and the alert text decides the bank', { skip: !url }, async () => {
  const db = new pg.Client({ connectionString: url }); await db.connect();
  const owner = randomUUID();
  try {
    await db.query('CREATE TEMP TABLE users (id UUID PRIMARY KEY); CREATE TEMP TABLE user_data (user_id UUID PRIMARY KEY, data JSONB NOT NULL);');
    await db.query(BANK_NOTICE_SCHEMA_SQL.replace(/CREATE TABLE IF NOT EXISTS/g, 'CREATE TEMP TABLE').replace('ALTER TABLE bank_notices', 'ALTER TABLE pg_temp.bank_notices').replace('ON bank_notices(', 'ON pg_temp.bank_notices(').replace('INDEX IF NOT EXISTS', 'INDEX'));
    const temporary = await db.query("SELECT relname FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND relkind='r'");
    assert.deepEqual(temporary.rows.map((row) => row.relname).sort(), ['bank_notice_connections', 'bank_notices', 'user_data', 'users']);
    await db.query('INSERT INTO users VALUES ($1)', [owner]);
    const store = new BankNoticeStore({ connect: async () => ({ query: db.query.bind(db), release: () => undefined }) } as never, 'x'.repeat(40));
    await store.connect(owner);
    const now = new Date();
    assert.equal(await store.receive(owner, '- VND 10,000\nTài khoản: 19012345678888\nSố dư: VND 5,000,000\nchuyen tien', 'TCB', now), 'saved');
    assert.equal(await store.receive(owner, 'Số dư TK VCB 0123456212 +10,000 VND. Số dư 15,000 VND. Ref MBVCB.1.chuyen tien', 'TCB', now), 'saved');
    assert.equal(await store.receive(owner, '-7,000 VND TAP HOA', 'TCB', now), 'saved');
    const pending = await store.pending(owner), of = (amount: number, direction: string) => pending.find((item) => item.amount === amount && item.direction === direction)!;
    const sent = of(10000, 'expense'), received = of(10000, 'income');
    assert.deepEqual([[sent.bankCode, sent.accountTail], [received.bankCode, received.accountTail], of(7000, 'expense').accountTail], [['TCB', '8888'], ['VCB', '6212'], null]);
    await db.query('INSERT INTO user_data VALUES ($1,$2)', [owner, { transactions: [{ bankTransactionId: `notice:${sent.id}+${received.id}` }, { bankTransactionId: 'SMS-1' }, {}] }]);
    assert.deepEqual((await store.pending(owner)).map((item) => item.amount), [7000]);
  } finally { await db.end(); }
});
