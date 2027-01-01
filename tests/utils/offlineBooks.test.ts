import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAccountBooks, type BooksState } from '../../src/lib/accountBooks';
import { createDeviceCopy, type SealedCopy } from '../../src/lib/deviceCopy';
import { mergeBooks } from '../../src/lib/mergeBooks';

const expense = (id: string, amount = 1000) => ({ id, type: 'expense', amount, jarId: 'nec', category: 'Ăn uống', date: '2027-01-01', description: `PRIVATE ${id}` });
const books = (extra: object = {}): any => ({ monthlyIncome: 10, activeCycleStart: '2026-12-25', activeJarPlanId: 'custom', monthlySummaries: [], preferences: { theme: 'dark' },
  jars: [{ id: 'nec', percentage: 100, currentSpent: 0 }], bankAccounts: [{ id: 'bank', balance: 5, openingBalance: 5 }], debtItems: [], transactions: [expense('old')], ...extra });
const user = { id: 'u', email: 'u@example.com', displayName: 'U', avatarUrl: null };

function phone(storage: 'app' | 'sheet' = 'app') {
  const server = { data: books(), revision: 5, storage, error: null as any, loseAnswer: false, silent: false, saves: 0 };
  const shelf = new Map<string, SealedCopy>(), vault = new Map<string, string>(); let owner: string | undefined;
  /** A new start of the app: everything in memory is gone. */
  const start = () => {
    const known = new Map<string, string>(); let last!: BooksState;
    const copies = createDeviceCopy({ get: async (id) => shelf.get(id), put: async (id, copy) => { shelf.set(id, copy); }, remove: async (id) => { shelf.delete(id); } },
      async (id) => { if (!vault.has(id)) vault.set(id, Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')); return vault.get(id)!; });
    const account = createAccountBooks({
      revision: (id) => known.get(id),
      load: async (id) => { if (server.silent) await new Promise(() => undefined); if (server.error) throw server.error; known.set(id, String(server.revision)); return { data: structuredClone(server.data), revision: String(server.revision), storage: server.storage }; },
      save: async (id, data) => {
        if (server.error) throw server.error;
        if (known.get(id) !== String(server.revision)) throw Object.assign(new Error('stale'), { status: 409 });
        // PostgreSQL returns the keys in another order.
        server.data = Object.fromEntries(Object.entries(structuredClone(data)).reverse()); server.revision++; server.saves++;
        if (server.loseAnswer) { server.loseAnswer = false; throw new TypeError('Failed to fetch'); }
        known.set(id, String(server.revision)); return { success: true as const, revision: String(server.revision) };
      },
    }, { ...copies, offline: true, remember: async (value) => { await copies.put(`${value.id}:user`, value); owner = value.id; },
      remembered: async () => owner ? copies.get(`${owner}:user`) : undefined,
      close: async (id, keep) => { owner = undefined; shelf.delete(`${id}:user`); copies.forgetKey(id); if (!keep) vault.delete(id); } }, (state) => { last = state; }, 50);
    return { account, state: () => last };
  };
  return { server, shelf, vault, start };
}
const offline = () => new TypeError('Failed to fetch');
const ids = (data: any) => data.transactions.map((entry: any) => entry.id).sort();

for (const storage of ['app', 'sheet'] as const) test(`books open and record without a network, then are sent (${storage})`, async () => {
  const { server, shelf, start } = phone(storage), first = start();
  await first.account.load('u'); await first.account.remember(user);
  for (const copy of shelf.values()) assert.ok(!Buffer.from(copy.body).toString('latin1').match(/PRIVATE|example/));
  server.error = offline();
  const second = start(); // Closed and opened again in flight mode.
  assert.deepEqual(await second.account.remembered(), user);
  assert.deepEqual(ids((await second.account.load('u')).data), ['old']);
  assert.equal(second.state().problem, 'OFFLINE'); assert.equal(second.state().sheet, storage === 'sheet');
  await second.account.save('u', books({ transactions: [expense('a'), expense('old')] }));
  const third = start();
  assert.deepEqual(ids((await third.account.load('u')).data), ['a', 'old']);
  await third.account.save('u', books({ transactions: [expense('b'), expense('a'), expense('old')] }));
  assert.equal(await third.account.unsent('u'), 'waiting');
  server.error = null; await third.account.retry('u');
  assert.deepEqual(ids(server.data), ['a', 'b', 'old']); assert.equal(server.saves, 1);
  assert.equal(await third.account.unsent('u'), null); assert.equal(third.state().problem, null);
});

test('entries from both devices are kept when the other one saved first', async () => {
  const { server, start } = phone(), app = start();
  await app.account.load('u'); server.error = offline();
  await app.account.save('u', books({ transactions: [expense('mine'), expense('old')], jars: [{ id: 'nec', percentage: 100, currentSpent: 2000 }] }));
  server.error = null; server.data = books({ transactions: [expense('theirs'), expense('old')], jars: [{ id: 'nec', percentage: 100, currentSpent: 2000 }], preferences: { theme: 'light' } }); server.revision++;
  await app.account.retry('u');
  assert.equal(app.state().moved, true); assert.equal(server.saves, 0);
  const { data } = await app.account.load('u');
  assert.deepEqual(ids(data), ['mine', 'old', 'theirs']); assert.deepEqual(ids(server.data), ['mine', 'old', 'theirs']);
  assert.equal(data!.preferences!.theme, 'light'); assert.equal(app.state().moved, false); assert.equal(app.state().conflict, false);
});

test('the same entry changed on both sides is set aside, never overwritten', async () => {
  const { server, start } = phone(), app = start();
  await app.account.load('u'); server.error = offline();
  await app.account.save('u', books({ transactions: [expense('old', 7)] }));
  server.error = null; server.data = books({ transactions: [expense('old', 9)] }); server.revision++;
  await app.account.retry('u');
  assert.equal((await app.account.load('u')).data!.transactions![0].amount, 9);
  assert.equal(app.state().conflict, true); assert.equal(server.saves, 0);
  assert.equal((await app.account.unsynced('u'))!.data.transactions![0].amount, 7);
});

test('a save whose answer was lost is not mistaken for another device', async () => {
  const { server, start } = phone(), app = start();
  await app.account.load('u'); server.loseAnswer = true;
  await app.account.save('u', books({ transactions: [expense('a'), expense('old')] }));
  await app.account.save('u', books({ transactions: [expense('old', 3)] })); // Also removes the entry that did arrive.
  assert.equal(app.state().moved, true);
  assert.deepEqual(ids((await app.account.load('u')).data), ['old']);
  assert.equal(server.data.transactions[0].amount, 3); assert.equal(app.state().conflict, false);
});

test('books changed elsewhere while this phone only looked are loaded before the next save', async () => {
  const { server, start } = phone(), app = start();
  await app.account.load('u'); app.account.lost(); assert.equal(app.state().problem, 'OFFLINE');
  server.data = books({ transactions: [expense('theirs'), expense('old')] }); server.revision++;
  await app.account.retry('u'); assert.equal(app.state().moved, true);
  await app.account.save('u', books({ transactions: [expense('mine'), expense('old')] }));
  assert.equal(server.saves, 0);
  assert.deepEqual(ids((await app.account.load('u')).data), ['mine', 'old', 'theirs']);
});

test('signing out erases everything; an expired session keeps only unsent entries, closed until sign-in', async () => {
  const one = phone(), app = one.start();
  await app.account.load('u'); await app.account.remember(user); await app.account.lock('u');
  assert.equal(one.shelf.size, 0); assert.equal(one.vault.size, 0);
  const two = phone(), again = two.start();
  await again.account.load('u'); await again.account.remember(user);
  two.server.error = Object.assign(new Error('signed out'), { status: 401 });
  await again.account.save('u', books({ transactions: [expense('a'), expense('old')] }));
  assert.equal(again.state().expired, true);
  await again.account.lock('u');
  assert.deepEqual([...two.shelf.keys()], ['u']); assert.equal(await two.start().account.remembered(), undefined);
  two.server.error = null; await two.start().account.load('u');
  assert.deepEqual(ids(two.server.data), ['a', 'old']); assert.equal(two.shelf.has('u'), false);
});

test('a server that never answers does not hold back the books on the phone', async () => {
  const { server, start } = phone(); await start().account.load('u');
  server.silent = true; const slow = start();
  assert.ok((await slow.account.load('u')).data); assert.equal(slow.state().problem, 'OFFLINE');
});

test('rejected entries are set aside instead of blocking the books', async () => {
  const { server, start } = phone(); await start().account.load('u');
  server.error = offline(); const app = start(); await app.account.load('u');
  await app.account.save('u', books({ transactions: [] }));
  server.error = null; const next = start(); const original = server.data;
  Object.defineProperty(server, 'data', { get: () => original, set: () => { throw Object.assign(new Error('invalid'), { status: 400 }); } });
  assert.deepEqual(ids((await next.account.load('u')).data), ['old']); assert.equal(next.state().conflict, true);
});

test('merging refuses what only a person can decide', () => {
  const base = books(), mine = books({ transactions: [expense('m'), expense('old')] });
  assert.deepEqual(ids(mergeBooks(base, mine, books())), ['m', 'old']);
  assert.equal(mergeBooks(base, mine, books({ jars: [] })), null); // The jar is gone.
  assert.equal(mergeBooks(base, mine, books({ activeCycleStart: '2027-01-25' })), null);
  assert.equal(mergeBooks(base, books({ monthlyIncome: 1 }), books({ monthlyIncome: 2 })), null);
  assert.equal(mergeBooks(base, books({ transactions: [] }), books({ transactions: [expense('old', 2)] })), null);
  const alert = (id: string) => ({ ...expense(id), bankTransactionId: 'FT1' });
  assert.equal(mergeBooks(base, books({ transactions: [alert('m'), expense('old')] }), books({ transactions: [alert('t'), expense('old')] })), null);
  assert.deepEqual(ids(mergeBooks(base, books({ transactions: [] }), books({ transactions: [expense('t'), expense('old')] }))), ['t']);
});
