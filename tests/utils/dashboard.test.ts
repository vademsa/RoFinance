import assert from 'node:assert/strict';
import test from 'node:test';
import type { MonthlyCycleSummary, Transaction } from '../../src/types';
import { dashboardDate, fillPeriodGaps, getCycleGrid, getDailyGuide, getDashboardDays, getDashboardPeriods, getDashboardTransactions, getDayLevel, isSavingsContribution } from '../../src/utils/dashboard';

const tx = (id: string, type: Transaction['type'], amount: number, date: string, jarId = 'jar-a', bankAccountId?: string): Transaction =>
  ({ id, type, amount, date, jarId, bankAccountId, category: 'Synthetic custom', description: 'Synthetic' });
const period = { id: '2026-09-25', start: '2026-09-25', end: '2026-10-24', isCurrent: true };

test('dashboard records actual cash flow once; transfers, configured income and invalid amounts do not create income', () => {
  const rows = [tx('one', 'income', 1000, '2026-10-01'), tx('two', 'expense', 200, '2026-10-01'), tx('bank', 'income', 300, '2026-10-02', '', 'bank'),
    tx('transfer', 'transfer', 9999, '2026-10-01'), tx('negative', 'expense', -1, '2026-10-01'), tx('nan', 'expense', NaN, '2026-10-01')];
  rows[0].allocations = [{ jarId: 'jar-a', amount: 600 }, { jarId: 'jar-b', amount: 400 }];
  const before = structuredClone(rows);
  const filtered = getDashboardTransactions(rows, period);
  const days = getDashboardDays(filtered, period);
  assert.equal(days.reduce((sum, day) => sum + day.income, 0), 1300);
  assert.equal(days.reduce((sum, day) => sum + day.expense, 0), 200);
  assert.equal(days.reduce((sum, day) => sum + day.count, 0), 3);
  assert.equal(days.length, 30); assert.deepEqual(rows, before);
  assert.equal(getDashboardDays([], period).reduce((sum, day) => sum + day.income, 0), 0);
});

test('scope and actual account filters do not infer account ownership from jar configuration', () => {
  const rows = [tx('personal-bank', 'expense', 10, '2026-10-01', 'jar-a', 'bank'), tx('business', 'expense', 20, '2026-10-01', '', 'bank'),
    tx('cash', 'expense', 30, '2026-10-01'), tx('allocated', 'income', 40, '2026-10-01', '')];
  rows[3].allocations = [{ jarId: 'jar-a', amount: 40 }];
  assert.deepEqual(getDashboardTransactions(rows, period, 'outside').map(row => row.id), ['business']);
  assert.deepEqual(getDashboardTransactions(rows, period, 'jars', 'bank').map(row => row.id), ['personal-bank']);
  assert.deepEqual(getDashboardTransactions(rows, period, 'jars', '').map(row => row.id), ['allocated', 'cash']);
  assert.deepEqual(getDashboardTransactions(rows, period, 'all', 'another-bank'), []);
});

test('date boundaries and calendar use local saved days without rolling invalid dates into a different month', () => {
  const rows = [tx('before', 'expense', 1, '2026-09-24'), tx('start', 'expense', 2, '2026-09-25'),
    tx('end', 'income', 3, '2026-10-24T23:59:00+07:00'), tx('next', 'expense', 4, '2026-10-25'), tx('invalid', 'expense', 5, '2026-09-31')];
  assert.deepEqual(getDashboardTransactions(rows, period).map(row => row.id), ['end', 'start']);
  assert.equal(dashboardDate('2026-02-30'), null);
  assert.equal(dashboardDate('2026-10-24T23:59:00+07:00'), '2026-10-24');
  const grid = getCycleGrid({ start: '2026-09-25', end: '2026-10-24' });
  assert.equal(grid.indexOf('2026-09-25'), 4); assert.equal(grid.indexOf('2026-10-24') % 7, 5); assert.equal(grid.length, 35);
  assert.equal(grid.filter(Boolean).length, 30); assert.equal(new Set(grid.filter(Boolean)).size, 30);
  assert.ok(getCycleGrid({ start: '2028-02-25', end: '2028-03-24' }).includes('2028-02-29'));
  assert.deepEqual(getCycleGrid({ start: 'invalid', end: '2026-10-24' }), []); assert.deepEqual(getCycleGrid({ start: '2026-10-25', end: '2026-10-24' }), []);
});

test('a day is judged by the spending jars only, against the same guide all cycle long', () => {
  const jars = [{ code: 'NEC', budget: 2_000_000 }, { code: 'PLAY', budget: 1_000_000 }, { code: 'DEBT', budget: 9_000_000 }, { code: 'SAFE', budget: 5_000_000 }];
  const guide = getDailyGuide(jars, { start: '2026-09-25', end: '2026-10-24' });
  assert.equal(guide, 100_000);
  assert.equal(getDailyGuide([{ code: 'NEC', budget: null }], period), null); assert.equal(getDailyGuide([{ code: 'NEC', budget: 0 }], period), null); assert.equal(getDailyGuide([], period), null);
  const level = (...transactions: Transaction[]) => getDayLevel({ transactions }, guide, new Set(['debt']));
  assert.equal(level(), 'plain');
  assert.equal(level(tx('a', 'expense', 100_000, '2026-10-01', 'nec')), 'good'); assert.equal(level(tx('a', 'expense', 100_500, '2026-10-01', 'nec')), 'over');
  assert.equal(level(tx('a', 'expense', 200_000, '2026-10-01', 'nec')), 'over'); assert.equal(level(tx('a', 'expense', 200_500, '2026-10-01', 'nec')), 'high');
  assert.equal(level(tx('a', 'expense', 9_000_000, '2026-10-01', 'debt'), tx('b', 'income', 9_000_000, '2026-10-01', 'nec'), tx('c', 'expense', 9_000_000, '2026-10-01', '')), 'plain');
  assert.equal(level({ ...tx('a', 'expense', 900_000, '2026-10-01', 'nec'), categoryId: 'default-expense-ffa-savings' }, tx('b', 'expense', 5_000, '2026-10-01', 'nec')), 'good');
  const split = (debt: number, nec: number) => level({ ...tx('a', 'expense', debt + nec, '2026-10-01', ''), allocations: [{ jarId: 'debt', amount: debt }, { jarId: 'nec', amount: nec }] });
  assert.equal(split(30_000, 150_000), 'over'); assert.equal(split(750_000, 150_000), 'plain');
  // The colour always fits the total the cell shows.
  assert.equal(level(tx('a', 'expense', 20_000_000, '2026-10-01', 'debt'), tx('b', 'expense', 50_000, '2026-10-01', 'nec')), 'plain');
  assert.equal(level(tx('a', 'expense', 20_000_000, '2026-10-01', 'debt'), tx('b', 'expense', 500_000, '2026-10-01', 'nec')), 'high');
  assert.equal(level(tx('a', 'expense', 100_400, '2026-10-01', 'nec')), 'good'); // Shown as 100k.
  assert.equal(getDailyGuide([{ code: 'NEC', budget: 37_200_000 }], { start: '2026-09-25', end: '2026-10-24' }), 1_200_000);
  assert.equal(getDayLevel({ transactions: [tx('a', 'expense', 5, '2026-10-01', 'nec')] }, null, new Set()), 'plain');
});

test('old bank-only transactions are reviewable without snapshots; existing historical boundaries are retained', () => {
  const summaries: MonthlyCycleSummary[] = [{ id: 'old-snapshot', cycleStart: '2026-08-25', cycleEnd: '2026-09-24', income: 9000,
    expense: 0, transactionCount: 0, spendingByJar: [], createdAt: '2026-09-25' }];
  const rows = [tx('old-bank', 'income', 100, '2026-07-15', '', 'bank'), tx('stored-cycle', 'expense', 200, '2026-09-10')];
  const result = getDashboardPeriods(rows, summaries, 25, new Date(2026, 9, 24));
  assert.deepEqual(result.map(row => row.start), ['2026-09-25', '2026-08-25', '2026-06-25']);
  assert.equal(result[1].id, 'old-snapshot'); assert.equal(result[0].isCurrent, true);
  const changedReset = getDashboardPeriods(rows, summaries, 20, new Date(2026, 9, 24));
  assert.ok(changedReset.some(row => row.id === 'old-snapshot' && row.end === '2026-09-24'));
  assert.deepEqual(summaries[0].income, 9000);
});

test('reset 31 clamps short months and empty days are zero records, not fabricated transactions', () => {
  const [short] = getDashboardPeriods([], [], 31, new Date(2026, 2, 1));
  assert.equal(short.start, '2026-02-28'); assert.equal(short.end, '2026-03-30');
  const days = getDashboardDays([], short);
  assert.equal(days.length, 31); assert.ok(days.every(day => day.count === 0 && day.transactions.length === 0));
});

test('reset-day changes cannot put the same transaction in a saved cycle and an inferred cycle', () => {
  const summary: MonthlyCycleSummary = { id: 'old-reset-25', cycleStart: '2026-08-25', cycleEnd: '2026-09-24', income: 0,
    expense: 100, transactionCount: 1, spendingByJar: [], createdAt: '2026-09-25' };
  const rows = [tx('before-change', 'expense', 100, '2026-09-23'), tx('after-change', 'income', 200, '2026-09-25', '', 'bank'),
    tx('earlier-gap', 'expense', 50, '2026-08-22')];
  const periods = getDashboardPeriods(rows, [summary], 20, new Date(2026, 9, 24));
  assert.deepEqual(periods.find(row => row.start === '2026-09-25'), { id: '2026-09-25', start: '2026-09-25', end: '2026-10-19', isCurrent: false });
  assert.equal(periods.find(row => row.start === '2026-08-20')?.end, '2026-08-24');
  const ids = periods.flatMap(period => getDashboardTransactions(rows, period).map(row => row.id));
  assert.equal(ids.length, rows.length); assert.equal(new Set(ids).size, rows.length);
});

test('savings are a subset of recorded outflows, identified by category rather than jar or description', () => {
  const savings = { ...tx('saving', 'expense', 1000000, '2026-10-01', 'jar-safe'), categoryId: 'default-expense-ffa-savings', category: 'Gửi tiết kiệm' };
  const health = { ...tx('health', 'expense', 100000, '2026-10-01', 'jar-safe'), categoryId: 'default-expense-safe-emergency-health', description: 'Chuyển vào Tikop tiết kiệm', categoryIcon: 'piggy-bank' as const };
  const legacy = { ...tx('old-savings', 'expense', 200000, '2026-10-01', '', 'bank'), category: ' GỬI   TIẾT KIỆM ' };
  const rows = [savings, health, legacy];
  const before = structuredClone(rows);
  const day = getDashboardDays(rows, period).find(day => day.date === '2026-10-01')!;
  assert.equal(day.expense, 1300000);
  assert.equal(day.savings, 1200000);
  assert.equal(day.expense - day.savings, 100000);
  assert.equal(day.count, 3);
  assert.deepEqual(rows, before);
  assert.equal(isSavingsContribution(health), false);
  assert.equal(isSavingsContribution({ ...savings, type: 'income' }), false);
  assert.equal(isSavingsContribution({ ...savings, type: 'transfer' }), false);
  assert.equal(isSavingsContribution({ ...savings, categoryId: 'custom-similar-name' }), false);
  assert.equal(isSavingsContribution({ ...savings, categoryId: undefined, category: 'Savings' }), true);
  assert.equal(getDashboardDays([], period).every(day => day.savings === 0), true);
  assert.equal(getDashboardDays(getDashboardTransactions(rows, period, 'outside'), period).find(day => day.date === '2026-10-01')?.savings, 200000);
  assert.equal(getDashboardDays(getDashboardTransactions(rows, { ...period, end: '2026-09-30' }), period).reduce((sum, day) => sum + day.savings, 0), 0);
});

test('cycles without records are filled in, once and without overlaps', () => {
  const now = new Date(2027, 0, 1);
  for (const [day, resetDay] of [['2026-09-01', 25], ['2024-01-31', 31], ['2026-11-02', 1]] as const) {
    const found = getDashboardPeriods([tx('old', 'expense', 1, day)], [], resetDay, now), all = fillPeriodGaps(found, resetDay);
    assert.ok(all.length > found.length); assert.ok(found.every(period => all.includes(period)));
    for (let i = 1; i < all.length; i++) { const next = new Date(`${all[i].end}T12:00`); next.setDate(next.getDate() + 1); assert.equal(next.toLocaleDateString('sv'), all[i - 1].start); }
  }
  const only = getDashboardPeriods([], [], 25, now); assert.deepEqual(fillPeriodGaps(only, 25), only);
  // A saved cycle from before the reset day changed keeps its dates.
  const saved = [{ ...only[0] }, { id: 'kept', start: '2026-09-10', end: '2026-10-09', isCurrent: false }], all = fillPeriodGaps(saved, 25);
  assert.deepEqual(all.map(period => `${period.start} ${period.end}`), ['2026-12-25 2027-01-24', '2026-11-25 2026-12-24', '2026-10-25 2026-11-24', '2026-10-10 2026-10-24', '2026-09-10 2026-10-09']);
});
