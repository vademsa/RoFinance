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
    const write = (data: Record<string, unknown>) => storage.saving(owner, true, () => storage.locked(owner, (tx) => storage.write(tx, owner, data, { direct: true }))); // As the phone saves.
    const web = (data: Record<string, unknown>) => storage.locked(owner, (tx) => storage.write(tx, owner, data));
    const pending = async () => (await db.query('SELECT pending_books,pending_revision,pending_problem FROM finance_sheets WHERE user_id=$1', [owner])).rows[0];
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
    assert.equal((await storage.status(owner, true)).url, `https://docs.google.com/spreadsheets/d/${[...state.files.keys()][0]}/edit`);

    state.revoked = true; await assert.rejects(read(), code('SHEET_RECONNECT')); await assert.rejects(storage.useApp(owner), code('SHEET_RECONNECT')); state.revoked = false;
    await storage.connect(owner, { ...grant, refreshToken: 'renewed' });
    assert.deepEqual((await read()).data, books); assert.equal(state.files.size, 1); // Same file after reconnecting.

    // A save on the web waits here, encrypted, and is erased once the sheet has it.
    assert.equal((await pending()).pending_books, null); // The phone's saves never waited here.
    state.down = true; const secret = { ...books, monthlyIncome: 424242 };
    assert.equal(await web(secret), '5');
    const kept = (await pending()).pending_books; assert.ok(kept && !Buffer.from(kept, 'base64').toString('latin1').includes('424242') && !kept.includes('424242'));
    assert.deepEqual((await read()).data, secret); // Readable at once, without Google.
    await assert.rejects(storage.flush(owner), code('SHEET_UNAVAILABLE')); assert.ok((await pending()).pending_books); assert.equal((await read()).problem, undefined);
    assert.equal(await web({ ...secret, monthlyIncome: 5 }), '6'); state.down = false; // Only the newest is sent.
    assert.equal((await storage.status(owner, true)).waiting, true);
    await storage.flush(owner);
    assert.deepEqual(await pending(), { pending_books: null, pending_revision: null, pending_problem: null });
    assert.deepEqual(await read(), { data: { ...secret, monthlyIncome: 5 }, revision: '6', storage: 'sheet' });
    // Books saved while an earlier version is on its way are not erased with it.
    await web({ ...secret, monthlyIncome: 6 }); state.pause = () => web({ ...secret, monthlyIncome: 7 });
    await storage.flush(owner); assert.equal((await pending()).pending_revision, '8'); assert.equal((await read()).data!.monthlyIncome, 7);
    await storage.flush(owner); assert.equal((await pending()).pending_books, null);
    // A phone save right after a web save includes it, and nothing older overwrites the sheet later.
    await web({ ...secret, monthlyIncome: 8 }); await write({ ...(await read()).data!, monthlyIncome: 9 }); await storage.flush(owner);
    assert.equal((await pending()).pending_books, null); assert.equal((await read()).data!.monthlyIncome, 9);
    // The permission ended: the owner is told, nothing is lost, and reconnecting sends it.
    await web({ ...secret, monthlyIncome: 10 }); state.revoked = true;
    await assert.rejects(storage.flush(owner), code('SHEET_RECONNECT')); assert.equal((await read()).problem, 'SHEET_RECONNECT'); assert.equal((await read()).data!.monthlyIncome, 10);
    state.revoked = false; await storage.connect(owner, grant); await storage.flush(owner); assert.equal((await read()).problem, undefined); assert.equal((await pending()).pending_books, null);
    // Moving back to the server takes the newest books, even when Google does not answer.
    await web(books); state.down = true;

    await storage.useApp(owner); state.down = false;
    const back = await stored(); assert.equal(back.data.monthlyIncome, 100); assert.equal(back.revision, '13');
    assert.equal((await read()).storage, 'app'); assert.equal(state.files.size, 1);

    // Going back and forth keeps using one file, in RoFinance's own folder.
    const sheet = () => db.query('SELECT spreadsheet_id FROM finance_sheets').then(({ rows }) => rows[0]?.spreadsheet_id);
    const folders = () => [...state.drive].filter(([, item]) => item.mimeType.endsWith('folder'));
    const first = [...state.files.keys()][0];
    for (let i = 0; i < 3; i++) { await storage.connect(owner, grant); assert.equal(await sheet(), first); await storage.useApp(owner); }
    assert.equal(state.files.size, 1); assert.equal(folders().length, 1); assert.deepEqual(state.drive.get(first)!.parents, [folders()[0][0]]);
    assert.ok(!state.calls.includes('POST /revoke')); // Google hides the file from an app whose permission was revoked.
    // Where the owner moved it is respected.
    state.drive.get(first)!.parents = ['mine']; await storage.connect(owner, grant); await storage.useApp(owner); assert.deepEqual(state.drive.get(first)!.parents, ['mine']);
    // An older layout is brought up to date in the same file.
    state.files.get(first)!.set(101, { title: 'Giao dịch', rowCount: 50, columnCount: 4, cells: [] });
    await storage.connect(owner, grant); assert.equal(await sheet(), first); assert.ok(!state.files.get(first)!.has(101)); await storage.useApp(owner);
    // Google not answering never leads to another file.
    state.down = true; await assert.rejects(storage.connect(owner, grant), code('SHEET_UNAVAILABLE')); state.down = false; assert.equal(state.files.size, 1);
    // A file of someone else's RoFinance account is never used.
    const mine = { ...state.drive.get(first)!.appProperties }; state.drive.get(first)!.appProperties.rofinanceOwner = 'other';
    await storage.connect(owner, grant); const second = await sheet(); assert.notEqual(second, first); await storage.useApp(owner);
    state.drive.get(first)!.appProperties = mine; state.drive.get(first)!.trashed = true;
    // A file without its data tab is replaced but not deleted; one in the trash is replaced too.
    state.files.get(second)!.delete(900); await storage.connect(owner, grant); const third = await sheet();
    assert.ok(third !== second && state.files.has(second)); await storage.useApp(owner);
    state.drive.get(second)!.trashed = true; state.drive.get(third)!.trashed = true;
    await storage.connect(owner, grant); assert.ok(![first, second, third].includes(await sheet())); assert.equal(folders().length, 1);
    // A file from before the folder is moved by the next save.
    const old = state.drive.get(await sheet())!; old.parents = ['root']; old.appProperties = {};
    const later = new FinanceStorage({ connect: async () => client } as any, 'x'.repeat(40), new GoogleSheets(async () => ({ clientId: 'c', clientSecret: 's' }), google.http));
    await later.locked(owner, (tx) => later.write(tx, owner, books, { direct: true })); await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(old.parents, [folders()[0][0]]); assert.ok(old.appProperties.rofinanceOwner);

    state.files.clear();
    await assert.rejects(storage.useApp(owner), code('SHEET_MISSING'));
    await storage.useApp(owner, { data: { ...books, monthlyIncome: 7 } });
    assert.equal((await stored()).data.monthlyIncome, 7);
  } finally { await db.end(); }
});
