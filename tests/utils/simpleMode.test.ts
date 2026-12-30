import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_JARS } from '../../src/constants/defaultData';
import { getTransactionCategories } from '../../src/constants/categories';
import { JAR_PLAN_DEFINITIONS } from '../../src/constants/jarPlans';
import type { BankAccount, Transaction } from '../../src/types';
import { buildWelcomeSetup, getEntryDefaults, getFrequentCategories, getSpendingAllowance } from '../../src/utils/simpleMode';

const now = new Date(2026, 11, 27, 9);
const tx = (id: string, extra: Partial<Transaction>): Transaction => ({ id, type: 'expense', amount: 10000, jarId: 'jar-nec', category: 'Ăn sáng',
  categoryId: 'default-expense-nec-breakfast', date: '2026-12-20', description: '', paymentMethodCode: 'CASH', ...extra });
const breakfast = { id: 'default-expense-nec-breakfast', name: 'Ăn sáng' };
const accounts = [{ id: 'mb' }] as BankAccount[];

test('allowance leaves out safety, investing and debt money and counts today', () => {
  const jars = DEFAULT_JARS.map((jar) => ({ ...jar, targetBudget: 1_000_000, currentSpent: jar.code === 'NEC' ? 100_000 : 0 }));
  const result = getSpendingAllowance(jars, 25, now);
  assert.deepEqual(result.jars.map((jar) => jar.code), ['NEC', 'PLAY', 'GIVE', 'EDU']);
  assert.equal(result.remaining, 3_900_000);
  assert.equal(result.total.remaining, 6_900_000);
  assert.equal(result.reserved.remaining, 3_000_000);
  assert.equal(result.remaining + result.reserved.remaining, result.total.remaining);
  assert.equal(result.daysLeft, 29); // 27/12 to 24/01, both included.
  assert.equal(result.perDay, 134_000); // 134,482 rounded down.
  assert.equal(getSpendingAllowance(jars, 28, now).daysLeft, 1);
});

test('overspending is reported but never becomes a negative daily amount', () => {
  const result = getSpendingAllowance([{ ...DEFAULT_JARS[0], targetBudget: 100, currentSpent: 300 }], 25, now);
  assert.equal(result.remaining, -200);
  assert.equal(result.perDay, 0);
});

test('an expense defaults to the jar and account last used for its category', () => {
  const history = [tx('tx-1', { bankAccountId: 'mb', date: '2026-12-01' }), tx('tx-2', { jarId: 'jar-play', date: '2026-12-22' }),
    tx('tx-3', { categoryId: 'other', category: 'Khác', jarId: 'jar-give', date: '2026-12-26' })];
  assert.deepEqual(getEntryDefaults(breakfast, history, DEFAULT_JARS, accounts), { destination: 'jar', jarId: 'jar-play', accountId: 'CASH' });
  assert.deepEqual(getEntryDefaults(breakfast, history, DEFAULT_JARS.filter((jar) => jar.code === 'NEC'), accounts), { destination: 'jar', jarId: 'jar-nec', accountId: 'mb' });
  assert.deepEqual(getEntryDefaults(breakfast, [tx('tx-4', { jarId: '', bankAccountId: 'mb' })], DEFAULT_JARS, accounts), { destination: 'bank', jarId: '', accountId: 'mb' });
});

test('records with an unknown or deleted account, and linked records, are not used as defaults', () => {
  const history = [tx('tx-1', { paymentMethodCode: 'MB' }), tx('tx-2', { bankAccountId: 'gone' }), tx('tx-3', { loanId: 'loan' }), tx('tx-4', { cryptoAssetId: 'coin' })];
  assert.equal(getEntryDefaults(breakfast, history, DEFAULT_JARS, accounts), null);
});

test('frequent categories come first, without old records or the catch-all', () => {
  const categories = getTransactionCategories('expense', undefined, []);
  const fuel = { categoryId: 'default-expense-nec-fuel', category: 'Xăng xe' };
  const result = getFrequentCategories([tx('1', fuel), tx('2', fuel), tx('3', {}), tx('4', { categoryId: 'default-expense-nec-other', category: 'Khác' }),
    ...[5, 6, 7].map((id) => tx(String(id), { categoryId: 'default-expense-nec-water', category: 'Tiền nước', date: '2026-01-01' }))], categories, 4, now);
  assert.deepEqual(result.map((category) => category.name), ['Xăng xe', 'Ăn sáng', 'Ăn trưa', 'Ăn tối']);
});

test('first setup allocates exactly the entered income for every plan', () => {
  for (const plan of JAR_PLAN_DEFINITIONS) {
    const result = buildWelcomeSetup({ jars: DEFAULT_JARS, archivedJars: [], plan, income: 9_999_999, resetDay: 25, now });
    assert.deepEqual(result.jars.map((jar) => jar.code), plan.allocations.map((item) => item.code));
    assert.equal(result.jars.reduce((sum, jar) => sum + jar.targetBudget, 0), 9_999_999);
    assert.equal(result.activeCycleStart, '2026-12-25');
  }
});
