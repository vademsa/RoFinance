import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAccountBooks } from '../../src/lib/accountBooks';
import { createDeviceCopy, type SealedCopy } from '../../src/lib/deviceCopy';

const fail = (code: string) => Object.assign(new Error(code), { code, status: 503 });
const KEY = Buffer.alloc(32, 7).toString('base64');
function setup(storage: 'app' | 'sheet' = 'sheet', key: () => Promise<string> = async () => KEY) {
  const server = { data: { monthlyIncome: 1 } as any, revision: 5, storage, error: null as Error | null, saves: 0 };
  const known = new Map<string, string>(), device = new Map<string, SealedCopy>();
  const remote = {
    revision: (owner: string) => known.get(owner),
    load: async (owner: string) => { if (server.error) throw server.error; known.set(owner, String(server.revision)); return { data: server.data, revision: String(server.revision), storage: server.storage }; },
    save: async (owner: string, data: any) => {
      if (server.error) throw server.error;
      if (known.get(owner) !== String(server.revision)) throw Object.assign(new Error('stale'), { status: 409 });
      server.data = data; server.revision++; server.saves++; known.set(owner, String(server.revision)); return { success: true as const, revision: String(server.revision) };
    },
  };
  const shelf = { get: async (id: string) => device.get(id), put: async (id: string, copy: SealedCopy) => { device.set(id, copy); }, remove: async (id: string) => { device.delete(id); } };
  return { server, device, known, open: (fetchKey = key) => createAccountBooks(remote, createDeviceCopy(shelf, fetchKey)) };
}

test('nothing is kept on the device while saving works, wherever the books live', async () => {
  for (const storage of ['app', 'sheet'] as const) {
    const { server, device, open } = setup(storage), books = open();
    await books.load('u'); await books.save('u', { monthlyIncome: 2 });
    assert.equal(server.data.monthlyIncome, 2); assert.equal(device.size, 0); assert.equal(await books.unsent('u'), null);
  }
  const { server, device, open } = setup('app'), books = open();
  await books.load('u'); server.error = fail('SHEET_UNAVAILABLE'); await assert.rejects(books.save('u', {})); assert.equal(device.size, 0);
});

test('unsent entries are sealed, reopened only with the owner key, sent later and then erased', async () => {
  const { server, device, known, open } = setup(), books = open();
  await books.load('u');
  server.error = fail('SHEET_UNAVAILABLE');
  await books.save('u', { monthlyIncome: 2, transactions: [{ description: 'PRIVATE' }] } as any);
  assert.equal(books.state().problem, 'SHEET_UNAVAILABLE'); assert.equal(await books.unsent('u'), 'waiting');
  assert.ok(!Buffer.from(device.get('u')!.body).toString('latin1').includes('PRIVATE'));
  books.lock('u'); known.clear();
  await assert.rejects(open(async () => { throw new Error('signed out'); }).load('u')); // Exists but cannot be opened: never ignored.
  assert.equal(await open(async () => Buffer.alloc(32, 8).toString('base64')).copy('u'), undefined);
  const reopened = open();
  assert.equal((await reopened.load('u')).data!.monthlyIncome, 2);
  await reopened.save('u', { monthlyIncome: 3 });
  server.error = null; await reopened.retry('u');
  assert.equal(server.data.monthlyIncome, 3); assert.equal(device.size, 0);
  assert.deepEqual(reopened.state(), { sheet: true, problem: null, conflict: false });
});

test('unsent entries never overwrite newer books from another device', async () => {
  const { server, device, open } = setup(), books = open();
  await books.load('u'); server.error = fail('SHEET_RECONNECT'); await books.save('u', { monthlyIncome: 2 });
  server.error = null; server.data = { monthlyIncome: 9 }; server.revision++;
  assert.equal((await books.load('u')).data!.monthlyIncome, 9);
  assert.equal(books.state().conflict, true); assert.equal((await books.unsynced('u'))!.data.monthlyIncome, 2); assert.equal(server.saves, 0);
  assert.equal(await books.unsent('u'), 'conflict');
  await books.erase('u'); assert.equal(device.size, 0);
});

test('when nothing can be sealed, the failure is reported instead of hidden', async () => {
  const { server, device, open } = setup('sheet', async () => { throw new Error('no key'); }), books = open();
  await books.load('u'); server.error = fail('SHEET_UNAVAILABLE');
  await assert.rejects(books.save('u', {})); assert.equal(device.size, 0);
  await assert.rejects(books.load('u')); assert.equal(books.state().sheet, true);
});

test('the owner is told when saves wait on the server for a repaired connection, and no longer once it works', async () => {
  const { server, device } = setup(); let problem: 'SHEET_RECONNECT' | undefined = 'SHEET_RECONNECT', revision = '5';
  const books = createAccountBooks({ revision: () => revision, load: async () => ({ data: server.data, revision, storage: 'sheet', problem }),
    save: async () => ({ success: true, revision: revision = '6', problem }) }, createDeviceCopy({ get: async (id) => device.get(id), put: async (id, copy) => { device.set(id, copy); }, remove: async (id) => { device.delete(id); } }, async () => KEY));
  await books.load('u'); assert.equal(books.state().held, 'SHEET_RECONNECT'); assert.equal(books.state().problem, null);
  await books.save('u', { monthlyIncome: 2 }); assert.equal(books.state().held, 'SHEET_RECONNECT'); assert.equal(device.size, 0); // Kept by the server, not here.
  problem = undefined; await books.load('u'); assert.equal(books.state().held, undefined);
});
