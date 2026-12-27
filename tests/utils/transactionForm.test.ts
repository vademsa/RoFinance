import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_JARS } from '../../src/constants/defaultData';
import { getTransactionJarMaximum } from '../../src/utils/transactionForm';
import { createMonthlyCycleSummary } from '../../src/utils/monthlyCycle';
import type { Transaction } from '../../src/types';

const now = new Date(2026, 10, 4, 12);
const jar = { ...DEFAULT_JARS[0], targetBudget: 1000000, currentSpent: 300000 };
const expense: Transaction = { id: 'test-expense', type: 'expense', amount: 100000, jarId: jar.id,
  date: '2026-11-01', category: 'Khác', description: '', paymentMethodCode: 'CASH' };

test('Max is remaining budget including carryover, independent of actual bank funds', () => {
  assert.equal(getTransactionJarMaximum(jar, '2026-11-04', 25, [], null, now), 700000);
  assert.equal(getTransactionJarMaximum({ ...jar, currentSpent: 2000000 }, '2026-11-04', 25, [], null, now), 0);
  assert.equal(getTransactionJarMaximum({ ...jar, targetBudget: 10.25, currentSpent: 0.1 }, '2026-11-04', 25, [], null, now), 10.15);
});
test('editing returns only the original use in the same jar and cycle', () => {
  assert.equal(getTransactionJarMaximum(jar, '2026-11-04', 25, [], expense, now), 800000);
  assert.equal(getTransactionJarMaximum(jar, '2026-11-04', 25, [], { ...expense, jarId: 'another' }, now), 700000);
  assert.equal(getTransactionJarMaximum(jar, '2026-11-04', 25, [], { ...expense, date: '2026-09-01' }, now), 700000);
  assert.equal(getTransactionJarMaximum(jar, '2026-11-04', 25, [], { ...expense, type: 'income' }, now), 700000);
  assert.equal(getTransactionJarMaximum(jar, '2026-11-04', 25, [], { ...expense, type: 'transfer', transferToJarId: 'another' }, now), 800000);
});
test('historical Max uses that cycle snapshot, never the current jar', () => {
  const summary = createMonthlyCycleSummary(new Date(2026, 8, 25), new Date(2026, 9, 25), [], [jar], 1000000);
  summary.jarBreakdown![0].availableBudget = 500000;
  summary.jarBreakdown![0].spent = 320000;
  assert.equal(getTransactionJarMaximum(jar, '2026-10-01', 25, [summary], null, now), 180000);
  assert.equal(getTransactionJarMaximum(jar, '2026-10-01', 25, [summary], { ...expense, date: '2026-10-01' }, now), 280000);
  assert.equal(getTransactionJarMaximum(jar, '2026-10-01', 25, [], expense, now), null);
  summary.jarBreakdown![0].isArchived = true;
  assert.equal(getTransactionJarMaximum(jar, '2026-10-01', 25, [summary], null, now), null);
});
test('Max is unavailable for missing jars, invalid dates or future cycles', () => {
  for (const date of ['', 'invalid', '2026-02-31', '2026-12-25']) assert.equal(getTransactionJarMaximum(jar, date, 25, [], null, now), null);
  assert.equal(getTransactionJarMaximum(undefined, '2026-11-04', 25, [], null, now), null);
});
