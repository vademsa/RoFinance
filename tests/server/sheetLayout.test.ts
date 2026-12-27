import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sheetCycles, sheetTabs } from '../../server/sheetLayout';

const tx = (id: string, date: string, type: string, amount: number, more = {}) => ({ id, date, type, amount, jarId: '', category: 'Khác', description: '', ...more });

test('each financial cycle has its own tab with the totals the app shows', () => {
  const data = { preferences: { monthlyResetDay: 25 }, monthlyIncome: 0, jars: [], bankAccounts: [{ id: 'b', bankName: 'TCB', balance: -5 }],
    monthlySummaries: [{ id: '2026-10-25', cycleStart: '2026-10-25', cycleEnd: '2026-11-24', income: 900, expense: 400, transactionCount: 12, spendingByJar: [] }],
    transactions: [tx('1', '2026-12-26', 'expense', 30, { bankAccountId: 'b' }), tx('2', '2026-12-25', 'income', 100, { bankAccountId: 'b' }), tx('3', '2026-12-24', 'expense', 7), tx('4', '2026-12-01', 'expense', 8),
      tx('5', '2026-11-01', 'expense', 50), tx('6', '2027-02-01', 'transfer', 5)] };
  const cycles = sheetCycles(data, '2026-12-27');
  assert.deepEqual(cycles.map(({ start, end, income, expense, net }) => [start, end, income, expense, net]), [
    ['2027-01-25', '2027-02-24', 0, 0, 0], ['2026-12-25', '2027-01-24', 100, 30, 70], ['2026-11-25', '2026-12-24', 0, 15, -15],
    ['2026-10-25', '2026-11-24', 900, 400, 500]]); // The saved total is kept when its details are incomplete.
  assert.equal(cycles.flatMap((cycle) => cycle.transactions).length, data.transactions.length);
  const tabs = sheetTabs(data, '2026-12-27');
  assert.deepEqual(tabs.map((tab) => tab.title), ['25/01 – 24/02/2027', '25/12 – 24/01/2027', '25/11 – 24/12/2026', '25/10 – 24/11/2026', 'Hũ', 'Tài khoản', 'Chu kỳ', 'Khoản nợ']);
  assert.deepEqual(tabs.filter((tab) => tab.current).map((tab) => tab.id), [20261225]);
  assert.deepEqual(tabs[1].rows.map((row) => row[6]), [{ value: -30, tone: 'expense' }, { value: 100, tone: 'income' }]);
  assert.equal(tabs[1].note, undefined); assert.ok(tabs[3].note);
});

test('incomplete or empty books still produce a valid file', () => {
  for (const data of [{}, { transactions: [tx('1', 'not a date', 'expense', 1)] }, { transactions: null, jars: [{}], debtItems: [{}], monthlySummaries: [] }]) assert.ok(sheetTabs(data as any, '2026-12-27').length >= 5);
});
