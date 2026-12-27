import assert from 'node:assert/strict';
import test from 'node:test';
import type { Transaction } from '../../src/types';
import { getTransactionCategories } from '../../src/constants/categories';
import { getEntryTime, suggestExpenseCategory } from '../../src/utils/categorySuggestion';

const categories = getTransactionCategories('expense', undefined, []);
const find = (name: string) => categories.find((category) => category.name === name)!;
const entry = (day: number, time: string, amount: number, name = 'Ăn sáng', extra: Partial<Transaction> = {}): Transaction => {
  const [hour, minute] = time.split(':').map(Number);
  return { id: `tx-${new Date(2026, 11, day, hour, minute, amount % 60).getTime()}`, type: 'expense', jarId: 'nec', amount,
    date: `2026-12-${String(day).padStart(2, '0')}`, category: name, categoryId: find(name).id, description: '', ...extra };
};
const breakfasts = [entry(21, '07:45', 10_000), entry(22, '08:30', 22_000), entry(23, '08:00', 10_000), entry(24, '08:10', 22_000)];
const suggest = (time: string, amount: number, transactions = breakfasts, date = '2026-12-27') => {
  const [hour, minute] = time.split(':').map(Number);
  return suggestExpenseCategory({ amount, date, transactions, categories, now: new Date(2026, 11, 27, hour, minute) });
};

test('morning entries of 10k or 22k suggest breakfast, before and after typing the amount', () => {
  for (const amount of [0, 10_000, 22_000, 15_000]) assert.equal(suggest('08:00', amount)?.category.name, 'Ăn sáng');
  const { from, to } = suggest('08:00', 10_000)!;
  assert.deepEqual([from, to], ['07:45', '08:30']);
});

test('another time of day, an unusual amount or a backdated form gives no suggestion', () => {
  assert.equal(suggest('12:00', 22_000), null);
  assert.equal(suggest('08:00', 500_000), null);
  assert.equal(suggest('08:00', 10_000, breakfasts, '2026-12-26'), null);
});

test('one occurrence is not a habit; the same amount on two days is', () => {
  assert.equal(suggest('08:00', 10_000, breakfasts.slice(0, 1)), null);
  assert.equal(suggest('08:00', 0, [breakfasts[0], breakfasts[2]]), null);
  assert.equal(suggest('08:00', 10_000, [breakfasts[0], breakfasts[2]])?.category.name, 'Ăn sáng');
});

test('the amount separates two habits at the same time; an even split stays silent', () => {
  const coffees = [21, 22, 23, 24].map((day) => entry(day, '08:05', 45_000, 'Cafe & Đồ uống'));
  assert.equal(suggest('08:00', 45_000, [...breakfasts, ...coffees])?.category.name, 'Cafe & Đồ uống');
  assert.equal(suggest('08:00', 10_000, [...breakfasts, ...coffees])?.category.name, 'Ăn sáng');
  assert.equal(suggest('08:00', 0, [...breakfasts, ...coffees]), null);
});

test('correcting the category of past entries changes later suggestions', () => {
  const corrected = breakfasts.map((item) => ({ ...item, category: 'Cafe & Đồ uống', categoryId: find('Cafe & Đồ uống').id }));
  assert.equal(suggest('08:00', 10_000, corrected)?.category.name, 'Cafe & Đồ uống');
});

test('habits work across midnight; imports, backdated, linked, old and deleted-category records are ignored', () => {
  const late = [entry(21, '23:50', 30_000), entry(22, '23:55', 30_000), entry(24, '00:05', 30_000)];
  const found = suggest('00:00', 30_000, late)!;
  assert.deepEqual([found.from, found.to], ['23:50', '00:05']);
  assert.equal(getEntryTime({ ...breakfasts[0], id: 'tx-0b7f' }), null);
  assert.equal(getEntryTime({ ...breakfasts[0], date: '2026-12-01' }), null);
  for (const extra of [{ loanId: 'l' }, { cryptoAssetId: 'c' }, { type: 'income' as const }, { categoryId: 'custom-deleted' }]) {
    assert.equal(suggest('08:00', 10_000, breakfasts.map((item) => ({ ...item, ...extra }))), null);
  }
  const old = breakfasts.map((item) => ({ ...item, id: `tx-${Number(item.id.slice(3)) - 120 * 86_400_000}` }))
    .map((item) => { const d = new Date(Number(item.id.slice(3))); return { ...item, date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }; });
  assert.equal(suggest('08:00', 10_000, old), null);
});
