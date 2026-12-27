import assert from 'node:assert/strict';
import test from 'node:test';
import type { PendingBankNotice } from '../../shared/bankNotice';
import { validateAndNormalizeUserData } from '../../server/dataValidation';
import { DEFAULT_JARS } from '../../src/constants/defaultData';
import { getTransactionCategories } from '../../src/constants/categories';
import type { BankAccount, Transaction } from '../../src/types';
import { buildNoticeTransaction, noticeWarning, payeeKey, suggestNoticeCategory } from '../../src/utils/bankNotices';

const categories = getTransactionCategories('expense', undefined, []);
const accounts = [{ id: 'tcb', bankCode: 'TCB', bankName: 'Techcombank', accountNumber: '19012345678', accountHolder: 'TEST', balance: 1000000, openingBalance: 1000000, lastSynced: '', status: 'connected', isManuallyAdded: true }] as BankAccount[];
const notice = (extra: Partial<PendingBankNotice> = {}): PendingBankNotice => ({ id: '11111111-1111-4111-8111-111111111111', bankCode: 'TCB', direction: 'expense', amount: 22000, date: '2026-12-27', description: 'LE THI X chuyen tien', receivedAt: '2026-12-27T01:00:00.000Z', ...extra });
const tx = (extra: Partial<Transaction>): Transaction => ({ id: 'tx-old', type: 'expense', amount: 1, jarId: 'jar-play', date: '2026-12-01', description: 'LE THI X chuyen tien FT123', category: 'Cafe & Đồ uống', categoryId: 'default-expense-nec-coffee', ...extra });

test('a known payee keeps its category; shop names help new ones; strangers are not guessed', () => {
  assert.equal(payeeKey('LÊ THỊ X chuyen tien FT2612345'), 'le thi x chuyen tien');
  assert.equal(suggestNoticeCategory(notice(), [tx({})], categories)?.name, 'Cafe & Đồ uống');
  assert.equal(suggestNoticeCategory(notice({ description: 'TAP HOA CO BA' }), [], categories)?.name, 'Đi chợ & Siêu thị');
  assert.equal(suggestNoticeCategory(notice(), [], categories), null);
  assert.equal(suggestNoticeCategory(notice(), [tx({ category: 'Khác', categoryId: 'default-expense-nec-other' })], categories), null);
});

test('saved entries pass server validation, inside and outside jars', () => {
  const coffee = categories.find((item) => item.name === 'Cafe & Đồ uống')!;
  const salary = getTransactionCategories('income', undefined, [])[0];
  const expense = buildNoticeTransaction({ notice: notice(), category: coffee, account: accounts[0], transactions: [tx({ paymentMethodCode: 'CASH' })], eligibleJars: DEFAULT_JARS, accounts })!;
  const income = buildNoticeTransaction({ notice: notice({ id: '2', direction: 'income' }), category: salary, account: accounts[0], transactions: [expense], eligibleJars: DEFAULT_JARS, accounts })!;
  const noAccount = buildNoticeTransaction({ notice: notice({ id: '3' }), category: coffee, transactions: [expense, income], eligibleJars: DEFAULT_JARS, accounts: [] })!;
  assert.deepEqual([expense.jarId, expense.bankAccountId, income.jarId, income.bankAccountId, noAccount.bankAccountId, noAccount.paymentMethodCode], ['jar-play', 'tcb', '', 'tcb', undefined, 'TCB']);
  assert.equal(new Set([expense.id, income.id, noAccount.id]).size, 3);
  const result = validateAndNormalizeUserData({ jars: DEFAULT_JARS, bankAccounts: accounts, transactions: [expense, income, noAccount] } as never, {});
  assert.ok(result.value, result.error);
  assert.deepEqual((result.value.transactions as Transaction[]).map((item) => item.bankTransactionId), ['notice:11111111-1111-4111-8111-111111111111', 'notice:2', 'notice:3']);
  assert.equal(buildNoticeTransaction({ notice: notice({ direction: 'income' }), category: salary, transactions: [], eligibleJars: DEFAULT_JARS, accounts }), null);
});

test('warns about entries typed by hand and transfers between own accounts', () => {
  assert.equal(noticeWarning(notice(), [], [tx({ amount: 22000, date: '2026-12-27' })]), 'recorded');
  assert.equal(noticeWarning(notice(), [], [tx({ amount: 22000, date: '2026-12-27', bankTransactionId: 'notice:9' })]), null);
  assert.equal(noticeWarning(notice(), [notice(), notice({ id: '2', direction: 'income', receivedAt: '2026-12-27T01:01:00.000Z' })], []), 'own-transfer');
});
