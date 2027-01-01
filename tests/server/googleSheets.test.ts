import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { GoogleSheets, packFinance, unpackFinance } from '../../server/googleSheets';
import { fakeGoogle } from './fakeGoogle';

const finance = { jars: [{ id: 'j', name: 'Thiết yếu', targetBudget: 100, currentSpent: 5 }], bankAccounts: [{ id: 'b', bankName: 'Techcombank', accountNumber: '0190', balance: 9 }],
  transactions: [{ id: '1', type: 'expense', amount: 22000, jarId: 'j', bankAccountId: 'b', category: 'Ăn sáng', date: '2026-12-07', description: '=IMPORTXML("http://x")' },
    { id: '2', type: 'income', amount: 5, jarId: '', category: 'Khác', date: '2026-12-08T20:00:00.000Z', description: '🍜 bún' }] };
const code = (expected: string) => (error: any) => error.code === expected;
const setup = () => { const google = fakeGoogle(); return { ...google, sheets: new GoogleSheets(async () => ({ clientId: 'c', clientSecret: 's' }), google.http) }; };

mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 27, 5) }); // The tabs depend on today's date.

test('books survive packing exactly and any change to the data tab is noticed', () => {
  const large = { ...finance, transactions: Array.from({ length: 3000 }, (_, i) => ({ ...finance.transactions[1], id: String(i), description: `Phở 🍜 "${i}"\n\u2028\ud800` })) };
  const cells = packFinance(large, '12');
  assert.ok(cells.length > 5 && cells.every((cell) => cell.length <= 40_001 && /^[\x20-\x7e]*$/.test(cell)));
  assert.deepEqual(unpackFinance(cells), { data: JSON.parse(JSON.stringify(large)), revision: '12' });
  for (const broken of [[], cells.slice(0, -1), [cells[0], cells[2], cells[1], ...cells.slice(3)], ['{}'], [cells[0].replace('"12"', '"x"'), ...cells.slice(1)]])
    assert.throws(() => unpackFinance(broken), code('SHEET_DAMAGED'));
});

test('a sheet is created, written, read, and repaired when a readable tab was deleted', async () => {
  const { sheets, state } = setup();
  const id = await sheets.create('refresh');
  await sheets.write('refresh', id, finance, '3');
  assert.deepEqual(await sheets.read('refresh', id), { data: finance, revision: '3' });
  const month = (book = state.files.get(id)!) => book.get(20261201)!;
  assert.equal(month().title, 'Tháng 12/2026');
  const rows = month().cells;
  assert.equal(rows[7][2].userEnteredValue.stringValue, 'Khác'); // Newest first.
  assert.equal(rows[7][0].userEnteredValue.numberValue, Date.UTC(2026, 11, 8) / 86400000 + 25569);
  assert.deepEqual(rows[8].slice(3, 7).map((cell) => cell.userEnteredValue.stringValue ?? cell.userEnteredValue.numberValue), ['=IMPORTXML("http://x")', 'Thiết yếu', 'Techcombank', -22000]);
  assert.equal(state.files.get(id)!.get(900)!.hidden, true);
  // The owner adds a tab and deletes one of ours: ours returns, theirs stays.
  state.files.get(id)!.set(7, { title: 'Ghi chú của tôi', rowCount: 5, columnCount: 5, cells: [] }); state.files.get(id)!.delete(103);
  await sheets.write('refresh', id, finance, '4');
  assert.ok(state.files.get(id)!.has(103) && state.files.get(id)!.has(7));
  const asked = state.calls.filter((call) => call === `GET /v4/spreadsheets/${id}`).length;
  await sheets.write('refresh', id, { ...finance, monthlyIncome: 9 }, '5');
  assert.equal(state.calls.filter((call) => call === `GET /v4/spreadsheets/${id}`).length, asked); // Same tabs: no extra request.
  // A different reset day changes the cycles: old tabs go, the newest comes first.
  await sheets.write('refresh', id, { ...finance, preferences: { monthlyResetDay: 25 } }, '6');
  assert.ok(!state.files.get(id)!.has(20261201) && state.files.get(id)!.has(20261125) && state.files.get(id)!.has(7));
  const cycleIds = [...state.files.get(id)!.keys()].filter((key) => key > 10_000_000);
  assert.deepEqual([...state.files.get(id)!.keys()].slice(1, 1 + cycleIds.length), [...cycleIds].sort((a, b) => b - a));
  assert.equal((await sheets.read('refresh', id)).revision, '6');
  assert.equal(state.calls.filter((call) => call === 'POST /token').length, 1); // The permission is reused.
});

test('a file from the first layout is upgraded, and a refused layout never blocks saving', async () => {
  const { sheets, state } = setup();
  const id = await sheets.create('refresh'), book = state.files.get(id)!;
  for (const [key, title] of [[101, 'Giao dịch'], [102, 'Hũ'], [103, 'Tài khoản'], [104, 'Chu kỳ'], [105, 'Khoản nợ']] as const) book.set(key, { title, rowCount: 50, columnCount: 4, cells: [] });
  await sheets.write('refresh', id, finance, '2');
  assert.deepEqual([...state.files.get(id)!.values()].map((tab) => tab.title), ['Tổng quan', 'Tháng 12/2026', 'Hũ', 'Tài khoản', 'Chu kỳ', 'Khoản nợ', '_RoFinance (không sửa)']);
  state.refuseLooks = true;
  await sheets.write('refresh', id, { ...finance, monthlyIncome: 5 }, '3');
  assert.deepEqual(await sheets.read('refresh', id), { data: { ...finance, monthlyIncome: 5 }, revision: '3' });
});

test('each Google failure is told apart', async () => {
  const { sheets, state } = setup();
  const id = await sheets.create('refresh');
  await assert.rejects(sheets.read('refresh', 'gone'), code('SHEET_MISSING'));
  await assert.rejects(sheets.read('refresh', id), code('SHEET_DAMAGED'));
  state.disabled = true; await assert.rejects(sheets.create('refresh'), code('SHEET_API_DISABLED')); state.disabled = false;
  state.down = true; await assert.rejects(sheets.read('refresh', id), code('SHEET_UNAVAILABLE')); state.down = false;
  state.revoked = true; await assert.rejects(sheets.read('refresh', id), code('SHEET_RECONNECT')); state.revoked = false;
  state.scope = 'openid email'; await assert.rejects(sheets.grant('code', 'https://x'), code('SHEET_DENIED'));
});

test('a refused overview never costs the other tabs', async () => {
  const { sheets, state } = setup(), id = await sheets.create('refresh');
  state.refuseChart = true;
  await sheets.write('refresh', id, finance, '2'); await sheets.write('refresh', id, finance, '3');
  const titles = [...state.files.get(id)!.values()].map((tab) => tab.title);
  assert.ok(!titles.includes('Tổng quan') && titles.includes('Hũ') && titles.includes('Tháng 12/2026'));
  assert.equal((await sheets.read('refresh', id)).revision, '3');
});
