// Habits are read in the phone's own time zone.
process.env.TZ = 'Asia/Ho_Chi_Minh';
import assert from 'node:assert/strict';
import test from 'node:test';
import { noticeIds, type PendingBankNotice } from '../../shared/bankNotice';
import { validateAndNormalizeUserData } from '../../server/dataValidation';
import { DEFAULT_JARS } from '../../src/constants/defaultData';
import { getTransactionCategories } from '../../src/constants/categories';
import type { BankAccount, Transaction } from '../../src/types';
import { buildNoticeTransaction, buildTransferTransaction, findOwnTransfers, noticeAccount, noticeWarning, payeeKey, payeeName, suggestNoticeCategory } from '../../src/utils/bankNotices';

const categories = getTransactionCategories('expense', undefined, []);
const accounts = [{ id: 'tcb', bankCode: 'TCB', bankName: 'Techcombank', accountNumber: '19012345678', accountHolder: 'TEST', balance: 1000000, openingBalance: 1000000, lastSynced: '', status: 'connected', isManuallyAdded: true }] as BankAccount[];
const notice = (extra: Partial<PendingBankNotice> = {}): PendingBankNotice => ({ id: '11111111-1111-4111-8111-111111111111', bankCode: 'TCB', direction: 'expense', amount: 22000, date: '2026-12-27', description: 'LE THI X chuyen tien', receivedAt: '2026-12-27T01:00:00.000Z', ...extra });
const tx = (extra: Partial<Transaction>): Transaction => ({ id: 'tx-old', type: 'expense', amount: 1, jarId: 'jar-play', date: '2026-12-01', description: 'LE THI X chuyen tien FT123', category: 'Cafe & Đồ uống', categoryId: 'default-expense-nec-coffee', ...extra });

test('a known payee keeps its category; shop names help new ones; strangers are not guessed', () => {
  assert.equal(payeeKey('LÊ THỊ X chuyen tien FT2612345'), 'le thi x chuyen tien');
  assert.equal(suggestNoticeCategory(notice(), [tx({})], categories)?.category.name, 'Cafe & Đồ uống');
  assert.deepEqual([suggestNoticeCategory(notice({ description: 'TAP HOA CO BA' }), [], categories)].map((item) => [item?.category.name, item?.sure]), [['Đi chợ & Siêu thị', true]]);
  assert.equal(suggestNoticeCategory(notice(), [], categories)?.category.name, 'Ăn sáng'); // 08:00, 22.000đ
  assert.equal(suggestNoticeCategory(notice(), [tx({ category: 'Khác', categoryId: 'default-expense-nec-other' })], categories)?.category.name, 'Ăn sáng');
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

const two = [accounts[0], { ...accounts[0], id: 'vcb', bankCode: 'VCB', bankName: 'Vietcombank', accountNumber: '0123456212', accountHolder: 'NGUYEN VAN AN' }] as BankAccount[];
const inbound = (extra: Partial<PendingBankNotice> = {}) => notice({ id: '22222222-2222-4222-8222-222222222222', bankCode: 'VCB', direction: 'income', receivedAt: '2026-12-27T01:00:02.000Z', ...extra });

test('two alerts of one transfer become a single entry that is neither income nor spending', () => {
  const [found] = findOwnTransfers([notice(), inbound()], two, []);
  assert.deepEqual([found.from?.id, found.to?.id, found.auto], ['tcb', 'vcb', true]);
  const entry = buildTransferTransaction(found.sent, found.received, found.from!, found.to!, []);
  const result = validateAndNormalizeUserData({ jars: DEFAULT_JARS, bankAccounts: two, transactions: [entry] } as never, {});
  assert.ok(result.value, result.error);
  const [saved] = result.value.transactions as Transaction[];
  assert.deepEqual([saved.type, saved.bankAccountId, saved.transferToBankAccountId, noticeIds(saved.bankTransactionId)], ['transfer', 'tcb', 'vcb', [notice().id, inbound().id]]);
  assert.deepEqual((result.value.bankAccounts as BankAccount[]).map((item) => item.balance), [978000, 1022000]);
});

test('unclear pairs are never recorded without asking', () => {
  const auto = (list: PendingBankNotice[], banks = two, saved: Transaction[] = []) => findOwnTransfers(list, banks, saved).map((item) => item.auto);
  assert.deepEqual(auto([notice(), inbound({ bankCode: 'TCB' })]), [false]); // both alerts name one account
  assert.deepEqual(auto([notice(), inbound({ receivedAt: '2026-12-27T01:09:00.000Z' })]), [false]);
  assert.deepEqual(auto([notice(), inbound({ receivedAt: '2026-12-27T01:30:00.000Z' })]), []);
  assert.deepEqual(auto([notice(), inbound({ amount: 22001 })]), []);
  assert.deepEqual(auto([notice(), inbound(), inbound({ id: '3' })]), []);
  assert.deepEqual(auto([notice(), inbound()], [two[0]]), []);
  assert.deepEqual(auto([notice(), inbound()], two, [tx({ amount: 22000, date: '2026-12-27' })]), [false]); // already typed by hand
});

test('the account number in the alert beats the address it came through', () => {
  assert.equal(noticeAccount(notice({ bankCode: 'TCB', accountTail: '6212' }), two)?.id, 'vcb');
  assert.equal(noticeAccount(notice({ bankCode: 'TCB', accountTail: '9999' }), two)?.id, 'tcb');
});

test('the owner name and filler words do not count as the payee', () => {
  assert.equal(payeeName('MS00P12,NGUYEN THI NGAN,NGUYEN VAN AN chuyen tien', ['nguyen van an']), 'nguyen thi ngan');
  assert.equal(payeeName('NGUYEN VAN AN chuyen tien', ['nguyen van an']), '');
  assert.equal(payeeName('Chi tiêu cá nhân'), '');
  const own = notice({ description: 'NGUYEN VAN AN chuyen tien', amount: 60000, receivedAt: '2026-12-27T11:00:00.000Z' });
  const earlier = tx({ description: 'NGUYEN VAN AN chuyen tien', amount: 4500000 });
  assert.equal(suggestNoticeCategory(own, [earlier], categories, two)?.category.name, 'Xăng xe'); // 18:00, a round note
});

test('history outweighs the everyday defaults, and unknown entries still get a category', () => {
  const laundry = [1, 2, 3].map((day) => tx({ id: `tx-${Date.parse(`2026-12-2${day}T01:05:00Z`)}`, date: `2026-12-2${day}`, amount: 23000, description: 'x', category: 'Tiền nước', categoryId: 'default-expense-nec-water' }));
  assert.deepEqual([suggestNoticeCategory(notice({ description: '' }), laundry, categories)].map((item) => [item?.category.name, item?.sure]), [['Tiền nước', true]]);
  assert.deepEqual([suggestNoticeCategory(notice({ description: '', amount: 3000000 }), [], categories)].map((item) => [item?.category.name, item?.sure]), [['Khác', false]]);
  assert.equal(suggestNoticeCategory(inbound(), [], getTransactionCategories('income', undefined, []))?.category.name, 'Thu nhập khác');
});
