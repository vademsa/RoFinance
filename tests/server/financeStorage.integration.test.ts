import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import pg from 'pg';
import { FINANCE_SHEET_SCHEMA_SQL, FinanceStorage } from '../../server/financeStorage';
import { GoogleSheets } from '../../server/googleSheets';
import { fakeGoogle } from './fakeGoogle';

const url = process.env.FINANCE_STORAGE_TEST_DATABASE_URL;
const code = (expected: string) => (error: any) => error.code === expected;

// Every table is TEMPORARY and shadows the real one, so no stored data can be touched.
test('books move to a sheet and back without loss, and every failure keeps them', { skip: !url }, async () => {
  const db = new pg.Client({ connectionString: url }); await db.connect();
  const owner = randomUUID(), google = fakeGoogle(), { state } = google;
  try {
    await db.query(`CREATE TEMP TABLE users (id UUID PRIMARY KEY); CREATE TEMP TABLE auth_identities (user_id UUID, provider TEXT, provider_subject TEXT);
      CREATE TEMP TABLE user_data (user_id UUID PRIMARY KEY, data JSONB NOT NULL, revision BIGINT NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TEMP TABLE bank_notices (id UUID, user_id UUID, status TEXT, description TEXT);`);
    await db.query(FINANCE_SHEET_SCHEMA_SQL.replace('CREATE TABLE IF NOT EXISTS', 'CREATE TEMP TABLE'));
    const temporary = await db.query("SELECT relname FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND relkind='r'");
    assert.deepEqual(temporary.rows.map((row) => row.relname).sort(), ['auth_identities', 'bank_notices', 'finance_sheets', 'user_data', 'users']);
    const client = { query: db.query.bind(db), release: () => undefined };
    const storage = new FinanceStorage({ connect: async () => client } as any, 'x'.repeat(40), new GoogleSheets(async () => ({ clientId: 'c', clientSecret: 's' }), google.http));
    const read = () => storage.locked(owner, (tx) => storage.read(tx, owner));
    const write = (data: Record<string, unknown>) => storage.locked(owner, (tx) => storage.write(tx, owner, data));
    const stored = async () => (await db.query('SELECT data,revision FROM user_data WHERE user_id=$1', [owner])).rows[0];
    const grant = { refreshToken: 'refresh', accessToken: 'access', subject: 'g-1', email: 'owner@example.com' };
    const notice = randomUUID();
    const books = { monthlyIncome: 100, jars: [], transactions: [], bankAccounts: [], customCategories: [] };
    await db.query('INSERT INTO users VALUES ($1)', [owner]);
    await db.query("INSERT INTO auth_identities VALUES ($1,'google','g-1')", [owner]);
    await db.query("INSERT INTO bank_notices VALUES ($1,$2,'pending','x')", [notice, owner]);
    assert.equal(await write(books), '1'); assert.equal((await read()).storage, 'app');

    await assert.rejects(storage.connect(owner, { ...grant, subject: 'someone-else' }), code('SHEET_WRONG_ACCOUNT'));
    state.corrupt = true; await assert.rejects(storage.connect(owner, grant), code('SHEET_DAMAGED')); state.corrupt = false;
    state.disabled = true; await assert.rejects(storage.connect(owner, grant), code('SHEET_API_DISABLED')); state.disabled = false;
    assert.deepEqual((await stored()).data, books); assert.equal(state.files.size, 0); // Nothing moved, no file left behind.

    await storage.connect(owner, grant);
    assert.deepEqual((await stored()).data, {});
    assert.deepEqual(await read(), { data: books, revision: '2', storage: 'sheet' });
    const row = (await db.query('SELECT refresh_token FROM finance_sheets')).rows[0];
    assert.ok(!Buffer.from(row.refresh_token, 'base64').toString('latin1').includes('refresh'));

    const next = { ...books, transactions: [{ id: 't', amount: 1, type: 'expense', bankTransactionId: `notice:${notice}` }] };
    assert.equal(await write(next), '3');
    assert.equal((await db.query('SELECT status FROM bank_notices')).rows[0].status, 'saved');
    assert.deepEqual((await stored()).data, {});
    state.loseAnswer = true; assert.equal(await write(books), '4'); // Applied, only the answer was lost.
    state.down = true; await assert.rejects(write(next), code('SHEET_UNAVAILABLE')); await assert.rejects(storage.useApp(owner, { empty: true }), code('SHEET_UNAVAILABLE')); state.down = false;
    assert.deepEqual((await read()).data, books);
    assert.equal((await storage.status(owner, true)).url, 'https://docs.google.com/spreadsheets/d/book1/edit');

    state.revoked = true; await assert.rejects(read(), code('SHEET_RECONNECT')); await assert.rejects(storage.useApp(owner), code('SHEET_RECONNECT')); state.revoked = false;
    await storage.connect(owner, { ...grant, refreshToken: 'renewed' });
    assert.deepEqual((await read()).data, books); assert.equal(state.files.size, 1); // Same file after reconnecting.

    await storage.useApp(owner);
    const back = await stored(); assert.equal(back.data.monthlyIncome, 100); assert.equal(back.revision, '5');
    assert.equal((await read()).storage, 'app'); assert.equal(state.files.size, 1);

    await storage.connect(owner, grant); state.files.clear();
    await assert.rejects(storage.useApp(owner), code('SHEET_MISSING'));
    await storage.useApp(owner, { data: { ...books, monthlyIncome: 7 } });
    assert.equal((await stored()).data.monthlyIncome, 7);
  } finally { await db.end(); }
});
