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
  assert.deepEqual(tabs.map((tab) => tab.title), ['Tổng quan', '25/01 – 24/02/2027', '25/12 – 24/01/2027', '25/11 – 24/12/2026', '25/10 – 24/11/2026', 'Hũ', 'Tài khoản', 'Chu kỳ', 'Khoản nợ']);
  assert.deepEqual(tabs.filter((tab) => tab.current).map((tab) => tab.id), [20261225]);
  assert.deepEqual(tabs[2].rows.map((row) => row[6]), [{ value: -30, tone: 'expense' }, { value: 100, tone: 'income' }]);
  assert.equal(tabs[2].note, undefined); assert.ok(tabs[4].note);
});

test('incomplete or empty books still produce a valid file', () => {
  for (const data of [{}, { transactions: [tx('1', 'not a date', 'expense', 1)] }, { transactions: null, jars: [{}], debtItems: [{}], monthlySummaries: [] }]) assert.ok(sheetTabs(data as any, '2026-12-27').length >= 5);
});

test('the overview comes first and agrees with the app and the other tabs', () => {
  const jar = (id: string, code: string, targetBudget: number, currentSpent: number) => ({ id, code, name: code, targetBudget, currentSpent });
  const data = { preferences: { monthlyResetDay: 25 }, monthlyIncome: 1000, jars: [jar('n', 'NEC', 600, 30), jar('s', 'SAFE', 400, 0)],
    bankAccounts: [{ id: 'b', bankCode: 'TCB', bankName: '=HYPERLINK("x")', accountNumber: '1', accountHolder: 'A', balance: 5, openingBalance: 200, lastSynced: '' }],
    debtItems: [{ id: 'd', name: 'Nợ', totalAmount: 90, remainingAmount: 60, monthlyPayment: 10 }],
    transactions: [tx('1', '2026-12-26', 'expense', 30, { jarId: 'n', bankAccountId: 'b', category: 'Ăn' })] };
  const tabs = sheetTabs(data, '2026-12-27'), rows = (tabs[0].custom!.content[1] as any).updateCells.rows.map((row: any) => row.values.map((cell: any) => cell.userEnteredValue?.numberValue ?? cell.userEnteredValue?.stringValue));
  const beside = (label: string, skip = 0) => { const at = rows.findIndex((row: any[], index: number) => index >= skip && row.includes(label)), column = rows[at].indexOf(label); return [rows[at][column + 1], rows[at + 1]?.[column], at]; };
  assert.equal(beside('HẠN MỨC HŨ CÒN LẠI')[1], 970); assert.equal(beside('TRONG ĐÓ ĐỂ CHI TIÊU')[1], 570);
  assert.equal(beside('TIỀN TRONG TÀI KHOẢN')[1], 170); // 200 to begin with, 30 spent; not the stale 5.
  assert.equal(tabs.find((tab) => tab.id === 103)!.total![3].value, 170);
  assert.equal(beside('NỢ CÒN PHẢI TRẢ')[1], 60); assert.equal(beside('TỔNG CHI CHU KỲ NÀY')[1], 30); assert.equal(beside('Ăn')[0], 30);
  assert.deepEqual(tabs.find((tab) => tab.id === 105)!.rows[0].slice(1).map((cell) => cell.value), [90, 30, 60, 1 / 3, 10]);
  assert.ok(!JSON.stringify(tabs[0].custom).includes('formulaValue'));
  // Every link leads to a tab that exists, and nothing falls outside the grid.
  const links = [...JSON.stringify(tabs[0].custom).matchAll(/#gid=(\d+)/g)].map((match) => Number(match[1]));
  assert.ok(links.length >= 4 && links.every((id) => tabs.some((tab) => tab.id === id)));
  assert.ok(rows.length <= tabs[0].custom!.gridProperties.rowCount && rows.every((row: any[]) => row.length === tabs[0].custom!.gridProperties.columnCount));
});
