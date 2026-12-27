import assert from 'node:assert/strict';
import test from 'node:test';
import type { Jar, MonthlyCycleSummary, Transaction } from '../../src/types';
import { buildAnalyticsCycles, getCategoryTotals, getCategoryTransactions, getRecentCycleTotals } from '../../src/utils/analytics';
import { createMonthlyCycleSummary } from '../../src/utils/monthlyCycle';
import { replayHistoricalBalances } from '../../src/utils/historicalBalances';

const jar: Jar = {
  id: 'nec',
  code: 'NEC',
  name: 'Thiết yếu',
  percentage: 100,
  bankName: '',
  bankCode: '',
  accountNumber: '',
  accountName: '',
  color: '#22c55e',
  description: '',
  targetBudget: 6_000,
  cycleAllocation: 5_000,
  carryovers: [{ sourceCycleStart: '2026-08-25', sourceCycleEnd: '2026-09-24', amount: 1_000 }],
  currentSpent: 0,
};

const transaction = (id: string, type: Transaction['type'], date: string, value: number, category: string): Transaction => ({
  id,
  type,
  date,
  amount: value,
  category,
  jarId: 'nec',
  description: '',
});

const summary: MonthlyCycleSummary = {
  id: '2026-08-25',
  cycleStart: '2026-08-25',
  cycleEnd: '2026-09-24',
  income: 7_000,
  expense: 1_000,
  transactionCount: 1,
  spendingByJar: [{ jarId: 'nec', amount: 1_000 }],
  jarBreakdown: [{
    jarId: 'nec',
    jarCode: 'NEC',
    jarName: 'Thiết yếu',
    openingCarryover: 500,
    cycleAllocation: 9_000,
    availableBudget: 9_500,
    spent: 1_000,
    remaining: 8_500,
    closingCarryovers: [],
  }],
  carriedForward: 8_500,
  createdAt: '2026-09-25T00:00:00.000Z',
};

test('analytics uses financial-cycle boundaries and historical budgets without counting transfers as expenses', () => {
  const transactions = [
    transaction('old-expense', 'expense', '2026-09-24', 1_000, 'Ăn uống'),
    transaction('new-expense', 'expense', '2026-09-25', 800, 'Cà phê'),
    transaction('transfer', 'transfer', '2026-09-26', 2_000, 'Chuyển hũ'),
  ];
  const cycles = buildAnalyticsCycles({
    jars: [jar],
    jarRegistry: [jar],
    transactions,
    summaries: [summary],
    monthlyIncome: 5_000,
    resetDay: 25,
    now: new Date(2026, 8, 28),
  });

  assert.equal(cycles.length, 2);
  assert.deepEqual([cycles[0].start, cycles[0].end, cycles[0].budget, cycles[0].expense],
    ['2026-08-25', '2026-09-24', 9_500, 1_000]);
  assert.deepEqual([cycles[1].start, cycles[1].end, cycles[1].budget, cycles[1].expense],
    ['2026-09-25', '2026-10-24', 6_000, 800]);
  assert.equal(cycles[1].net, 4_200);
  assert.equal(cycles[1].carryover, 5_200);
  assert.equal(cycles[1].jars[0].spent, 800);
  assert.equal(cycles[1].jars[0].closingCarryovers[0].amount, 200);
});

test('old summaries without jar snapshots do not borrow the current jar budget', () => {
  const cycles = buildAnalyticsCycles({
    jars: [jar],
    jarRegistry: [jar],
    transactions: [],
    summaries: [{ ...summary, jarBreakdown: undefined, carriedForward: undefined }],
    monthlyIncome: 5_000,
    resetDay: 25,
    now: new Date(2026, 8, 28),
  });
  assert.equal(cycles[0].budget, null);
  assert.equal(cycles[0].carryover, null);
  assert.equal(cycles[0].jars[0].budget, null);
});

test('recent-cycle totals and income categories use only recorded transaction types', () => {
  const transactions = [
    transaction('income-1', 'income', '2026-09-25', 2_000, 'Lương'),
    transaction('income-2', 'income', '2026-09-26', 500, 'Làm thêm'),
    transaction('expense', 'expense', '2026-09-27', 300, 'Ăn uống'),
    transaction('transfer', 'transfer', '2026-09-27', 900, 'Chuyển hũ'),
  ];
  assert.deepEqual(getCategoryTotals(transactions, 'income').map((item) => [item.name, item.amount]), [
    ['Lương', 2_000],
    ['Làm thêm', 500],
  ]);
  const cycles = buildAnalyticsCycles({
    jars: [jar],
    jarRegistry: [jar],
    transactions,
    summaries: [summary],
    monthlyIncome: 5_000,
    resetDay: 25,
    now: new Date(2026, 8, 28),
  });
  assert.deepEqual(getRecentCycleTotals(cycles), {
    cycles,
    income: 12_000,
    expense: 1_300,
    net: 10_700,
    averageExpense: 650,
    retentionRate: 10_700 / 12_000,
  });
});

test('custom categories retain their saved names and totals beyond the top six', () => {
  const expenses = Array.from({ length: 9 }, (_, i) => ({
    ...transaction(`custom-expense-${i}`, 'expense', '2026-09-25', (i + 1) * 100, `Chi riêng ${i}`),
    categoryId: `custom-${i}`,
  }));
  const income = { ...transaction('custom-income', 'income', '2026-09-25', 900, 'Thu riêng'), categoryId: 'custom-income' };
  const before = structuredClone(expenses);
  const rows = getCategoryTotals([...expenses, income, { ...expenses[0], id: 'another-expense' }], 'expense');
  assert.equal(rows.length, 9);
  assert.equal(rows.reduce((sum, row) => sum + row.amount, 0), 4600);
  assert.equal(rows.find(row => row.name === 'Chi riêng 0')?.count, 2);
  assert.ok(rows.every(row => row.isCustom));
  assert.ok(rows.every(row => /^Chi riêng \d$/.test(row.name)));
  assert.deepEqual(expenses, before);
  assert.deepEqual(getCategoryTotals([income], 'income').map(row => row.name), ['Thu riêng']);
});

test('category drilldown matches category counts, keeps types separate and sorts by transaction date without mutating data', () => {
  const transactions = [
    transaction('older', 'expense', '2026-09-25', 100, 'Riêng'),
    transaction('newer', 'expense', '2026-10-01', 200, ' Riêng '),
    transaction('receipt', 'income', '2026-10-02', 500, 'Riêng'),
    transaction('other', 'expense', '2026-10-03', 300, 'Khác'),
    transaction('zero', 'expense', '2026-10-03', 0, 'Riêng'),
    transaction('invalid', 'expense', '2026-10-03', NaN, 'Riêng'),
    transaction('transfer', 'transfer', '2026-10-03', 1000, 'Riêng'),
  ];
  const before = structuredClone(transactions);
  const rows = getCategoryTransactions(transactions, 'expense', 'Riêng');
  assert.deepEqual(rows.map(row => row.id), ['newer', 'older']);
  assert.equal(rows.length, getCategoryTotals(transactions, 'expense').find(row => row.name === 'Riêng')?.count);
  assert.deepEqual(getCategoryTransactions(transactions, 'income', 'Riêng').map(row => row.id), ['receipt']);
  assert.deepEqual(transactions, before);
});

test('custom names are protected after rename/deletion and legacy categories can be recognized by saved name', () => {
  const saved = { ...transaction('saved', 'expense', '2026-09-25', 100, 'Khác của tôi'), categoryId: 'custom-deleted' };
  const legacy = transaction('legacy', 'expense', '2026-09-25', 200, 'Tiền điện riêng');
  const definitions = [{ id: 'custom-new', type: 'expense' as const, icon: 'tag' as const, name: 'Tiền điện riêng', isCustom: true }];
  const rows = getCategoryTotals([saved, legacy], 'expense', definitions);
  assert.deepEqual(rows.map(row => row.name), ['Tiền điện riêng', 'Khác của tôi']);
  assert.ok(rows.every(row => row.isCustom));
  // A genuinely recorded Other category is still shown; no synthetic category is invented.
  assert.deepEqual(getCategoryTotals([transaction('other', 'expense', '2026-09-25', 50, 'Khác')], 'expense').map(row => row.name), ['Khác']);
});

test('completed-cycle trend follows detailed expenses when a saved summary is stale', () => {
  const previousExpense = transaction('old-expense', 'expense', '2026-09-01', 1_000, 'Ăn uống');
  const build = (value: number) => buildAnalyticsCycles({
    jars: [jar],
    jarRegistry: [jar],
    transactions: [{ ...previousExpense, amount: value }],
    summaries: [summary],
    monthlyIncome: 0,
    resetDay: 25,
    now: new Date(2026, 8, 28),
  })[0];

  const increased = build(2_500);
  assert.equal(increased.income, 7_000);
  assert.equal(increased.expense, 2_500);
  assert.equal(increased.net, 4_500);
  assert.equal(increased.jars[0].spent, 2_500);
  assert.equal(increased.jars[0].remaining, 7_000);

  const reduced = build(500);
  assert.equal(reduced.expense, 500);
  assert.equal(reduced.net, 6_500);
});

test('completed-cycle trend retains a historical total when transaction details are incomplete', () => {
  const cycles = buildAnalyticsCycles({
    jars: [jar],
    jarRegistry: [jar],
    transactions: [transaction('one-of-two', 'expense', '2026-09-01', 300, 'Ăn uống')],
    summaries: [{ ...summary, transactionCount: 2 }],
    monthlyIncome: 0,
    resetDay: 25,
    now: new Date(2026, 8, 28),
  });
  assert.equal(cycles[0].expense, 1_000);
  assert.equal(cycles[0].net, 6_000);
});

test('backdated rows for one jar never zero the saved spending of jars without transaction details', () => {
  const other = { ...jar, id: 'other-jar', code: 'PLAY', name: 'Other' };
  const saved = createMonthlyCycleSummary(new Date(2026, 7, 25), new Date(2026, 8, 25), [
    transaction('a', 'expense', '2026-09-01', 100, 'Ăn uống'),
    { ...transaction('b', 'expense', '2026-09-02', 200, 'Ăn uống'), jarId: other.id },
  ], [jar, other], 7_000);
  const imported = transaction('imported', 'expense', '2026-09-03', 50, 'Ăn uống');
  const replayed = replayHistoricalBalances([{ ...saved, transactionCount: 0 }], [imported], [jar, other], 25,
    new Map([['2026-08-25', { jarIds: new Set([jar.id]), expenseByJarDelta: { [jar.id]: 50 }, transactionCountDelta: 1 }]]),
    new Date(2026, 8, 28));
  const [cycle] = buildAnalyticsCycles({ jars: [jar, other], jarRegistry: [jar, other], transactions: [imported],
    summaries: replayed.summaries, monthlyIncome: 0, resetDay: 25, now: new Date(2026, 8, 28) });
  assert.deepEqual(cycle.jars.map((row) => row.spent), [150, 200]);
  assert.equal(cycle.expense, 350);
});

test('current-cycle trend responds to income and expense changes without counting transfers', () => {
  const inputs = {
    jars: [jar],
    jarRegistry: [jar],
    summaries: [summary],
    resetDay: 25,
    now: new Date(2026, 8, 28),
  };
  const before = buildAnalyticsCycles({
    ...inputs,
    transactions: [transaction('expense', 'expense', '2026-09-26', 600, 'Ăn uống')],
    monthlyIncome: 5_000,
  }).at(-1)!;
  const after = buildAnalyticsCycles({
    ...inputs,
    transactions: [
      transaction('expense', 'expense', '2026-09-26', 1_200, 'Ăn uống'),
      transaction('transfer', 'transfer', '2026-09-27', 3_000, 'Chuyển hũ'),
    ],
    monthlyIncome: 8_000,
  }).at(-1)!;

  assert.deepEqual([before.income, before.expense, before.net], [5_000, 600, 4_400]);
  assert.deepEqual([after.income, after.expense, after.net], [8_000, 1_200, 6_800]);
});
