import assert from 'node:assert/strict';
import test from 'node:test';
import type { DebtItem, Transaction } from '../../src/types';
import { fitDebtPayments, getScheduledDebtPayment, linkDebtPayments, normalizeLoadedDebts, resolveDebtPayments, suggestDebtChoices, syncDebtPayments } from '../../src/utils/debtPayments';

const debt = (id: string, totalAmount: number, monthlyPayment: number, extra: Partial<DebtItem> = {}): DebtItem => ({
  id, name: `Debt ${id}`, totalAmount, remainingAmount: totalAmount, monthlyPayment, startMonth: '2026-04-15', endMonth: '2027-03-15', status: 'active', paidBefore: 0, ...extra });
const pay = (id: string, amount: number, date = '2026-12-05', extra: Partial<Transaction> = {}): Transaction => ({
  id, type: 'expense', amount, jarId: 'jar-debt', category: 'Trả góp', date, description: '', ...extra });
const a = debt('a', 5_000_000, 416_666.67), b = debt('b', 6_600_000, 550_000), c = debt('c', 11_780_000, 981_666.67);
const ids = (entry: Transaction, debts: DebtItem[], history: Transaction[] = []) => suggestDebtChoices(entry, 'DEBT', debts, history).map((item) => item.debtId);

test('linked entries lower a debt, and removing one restores it', () => {
  const entries = [pay('1', 550_000, '2026-11-05', { debtPayments: [{ debtId: 'b', amount: 550_000 }] }), pay('2', 550_000, '2026-12-05', { debtPayments: [{ debtId: 'b', amount: 550_000 }] })];
  assert.equal(syncDebtPayments([b], entries)[0].remainingAmount, 5_500_000);
  assert.equal(syncDebtPayments([b], entries.slice(1))[0].remainingAmount, 6_050_000);
  assert.equal(syncDebtPayments([{ ...b, paidBefore: 4_400_000 }], entries)[0].remainingAmount, 1_100_000);
});

test('rounded instalments close the debt, and it reopens when one is removed', () => {
  const entries = Array.from({ length: 12 }, (_, index) => pay(String(index), 416_666, '2026-12-05', { debtPayments: [{ debtId: 'a', amount: 416_666 }] }));
  assert.deepEqual(syncDebtPayments([a], entries).map((item) => [item.status, item.remainingAmount]), [['paid', 0]]);
  assert.equal(syncDebtPayments(syncDebtPayments([a], entries), entries.slice(1))[0].status, 'active');
});

test('a debt marked paid by hand stays paid until the mark is removed', () => {
  const settled = { ...b, paidBefore: 1_100_000, settled: true as const };
  assert.equal(syncDebtPayments([settled], [])[0].remainingAmount, 0);
  assert.equal(syncDebtPayments([{ ...settled, settled: undefined }], [])[0].remainingAmount, 5_500_000);
});

test('debts saved by older versions keep exactly what they showed', () => {
  const old = [{ ...a, paidBefore: undefined }, { ...b, paidBefore: undefined, remainingAmount: 2_000_000 }, { ...c, paidBefore: undefined, status: 'paid' as const, remainingAmount: 0 }];
  const loaded = syncDebtPayments(normalizeLoadedDebts(old, []), []);
  assert.deepEqual(loaded.map((item) => [item.status, item.remainingAmount]), [['active', 5_000_000], ['active', 2_000_000], ['paid', 0]]);
  // An entry-paid debt must not come back as "marked by hand" after a reload.
  const entries = [pay('1', 6_600_000, '2026-12-05', { debtPayments: [{ debtId: 'b', amount: 6_600_000 }] })];
  const reloaded = normalizeLoadedDebts(syncDebtPayments([b], entries), entries);
  assert.equal(reloaded[0].settled, undefined);
  assert.equal(syncDebtPayments(reloaded, [])[0].remainingAmount, 6_600_000);
});

test('an instalment finds its debt, alone or combined, and skips one already paid this month', () => {
  assert.deepEqual(ids(pay('x', 550_000), [a, b, c]), ['b']);
  assert.deepEqual(ids(pay('x', 981_667), [a, b, c]), ['c']);
  assert.deepEqual(ids(pay('x', 966_667), [a, b, c]).sort(), ['a', 'b']);
  assert.deepEqual(ids(pay('x', 11_355_188), [a, b, c]), []);
  const twin = { ...c, id: 'd', name: 'Gym card', endMonth: '2027-04-03' };
  assert.deepEqual(ids(pay('x', 981_667), [twin, c]), ['c']);
  assert.deepEqual(ids(pay('x', 981_667), [twin, c], [pay('1', 981_667, '2026-12-01', { debtPayments: [{ debtId: 'c', amount: 981_667 }] })]), ['d']);
  assert.deepEqual(ids(pay('x', 981_667, '2026-12-05', { description: 'tra GYM CARD thang 12' }), [twin, c]), ['d']);
});

test('only debt spending is matched, and entries already counted are left alone', () => {
  assert.deepEqual(suggestDebtChoices(pay('x', 550_000, '2026-12-05', { category: 'Ăn uống' }), 'NEC', [b], []), []);
  assert.deepEqual(ids(pay('x', 550_000, '2026-12-05'), [{ ...b, paidAsOf: '2027-01-01' }]), []);
  assert.deepEqual(ids(pay('x', 550_000, '2027-01-01'), [{ ...b, paidAsOf: '2027-01-01' }]), ['b']);
  assert.deepEqual(ids(pay('x', 300_000), [b]), ['b']);
  assert.deepEqual(ids(pay('x', 550_000, '2026-02-05'), [b]), []);
});

test('shares cover the entry exactly and never exceed what is owed', () => {
  const split = resolveDebtPayments([{ debtId: 'a' }, { debtId: 'b' }], 966_667, '2026-12-05', [a, b]);
  assert.equal(split.reduce((sum, item) => sum + item.amount, 0), 966_667);
  assert.deepEqual(resolveDebtPayments([{ debtId: 'b' }], 9_000_000, '2026-12-05', [{ ...b, remainingAmount: 400_000 }]), [{ debtId: 'b', amount: 400_000 }]);
  const lump = resolveDebtPayments([{ debtId: 'a' }, { debtId: 'b' }], 5_000_000, '2026-12-05', [a, b]);
  assert.deepEqual(lump.map((item) => item.amount), [416_667, 550_000]);
  assert.equal(resolveDebtPayments([{ debtId: 'a' }, { debtId: 'b' }], 500_000, '2026-12-05', [a, b]).reduce((sum, item) => sum + item.amount, 0), 500_000);
  assert.deepEqual(resolveDebtPayments([{ debtId: 'a', amount: 100_000 }, { debtId: 'b' }], 650_000, '2026-12-05', [a, b]).map((item) => item.amount), [100_000, 550_000]);
  assert.deepEqual(fitDebtPayments([{ debtId: 'a', amount: 60 }, { debtId: 'b', amount: 60 }], 100), [{ debtId: 'a', amount: 60 }, { debtId: 'b', amount: 40 }]);
});

test('entries saved outside the form are linked once, and an explicit choice of none is kept', () => {
  assert.deepEqual(linkDebtPayments(pay('x', 550_000), 'DEBT', [b], []).debtPayments, [{ debtId: 'b', amount: 550_000 }]);
  const none = pay('x', 550_000, '2026-12-05', { debtPayments: [] });
  assert.equal(linkDebtPayments(none, 'DEBT', [b], []), none);
  const lunch = pay('x', 550_000, '2026-12-05', { category: 'Ăn uống' });
  assert.equal(linkDebtPayments(lunch, 'NEC', [b], []), lunch);
});

test('the schedule counts an instalment on its own day, including the last and short months', () => {
  assert.deepEqual(getScheduledDebtPayment(b, '2027-01-01'), { months: 12, due: 9, amount: 4_950_000 });
  assert.equal(getScheduledDebtPayment(b, '2026-12-14').due, 8);
  assert.equal(getScheduledDebtPayment(b, '2026-04-14').due, 0);
  assert.deepEqual(getScheduledDebtPayment(a, '2028-01-01'), { months: 12, due: 12, amount: 5_000_000 });
  assert.equal(getScheduledDebtPayment({ ...b, startMonth: '2026-01-31', endMonth: '2026-12-31' }, '2026-02-28').due, 2);
  assert.equal(getScheduledDebtPayment({ ...b, conversionFee: 100_000, conversionFeeMode: 'upfront', monthlyPayment: 541_667 }, '2026-04-15').amount, 641_667);
});
