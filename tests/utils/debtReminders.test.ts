import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DebtItem, Transaction } from '../../src/types';
import { validateAndNormalizeUserData } from '../../server/dataValidation';
import { syncDebtPayments } from '../../src/utils/debtPayments';
import { billsToRemind, confirmBill, debtNotices, unpaidBills } from '../../src/utils/debtReminders';
import { toLocalDateKey } from '../../src/utils/monthlyCycle';

const debt = (extra: Partial<DebtItem> = {}): DebtItem => ({ id: 'gym', name: 'Tập gym', totalAmount: 1_200_000, remainingAmount: 1_200_000, paidBefore: 0, monthlyPayment: 100_000,
  repayment: 'monthly', startMonth: '2027-01-15', endMonth: '2027-12-15', status: 'active', ...extra });
const pay = (date: string, amount = 100_000, debtId = 'gym'): Transaction => ({ id: `${date}-${amount}`, type: 'expense', amount, jarId: 'debt', category: 'Trả góp', date, description: '', debtPayments: [{ debtId, amount }] });
const bills = (debts: DebtItem[], entries: Transaction[] = []) => unpaidBills(syncDebtPayments(debts, entries), entries);
const due = (day: string, debts: DebtItem[], entries: Transaction[] = []) => billsToRemind(bills(debts, entries), day).map((bill) => `${bill.debt.id} ${bill.due}`);
const at = (text: string) => new Date(`${text}:00`);

test('every debt is reminded from its own dates, without anything more to set up', () => {
  const once = debt({ id: 'friend', name: 'Mượn bạn', repayment: 'once', startMonth: '2026-12-01', endMonth: '2027-01-18', monthlyPayment: 0 });
  assert.deepEqual(due('2027-01-09', [debt(), once]), []);
  assert.deepEqual(due('2027-01-10', [debt(), once]), ['gym 2027-01-15']);
  assert.deepEqual(due('2027-01-13', [debt(), once]), ['gym 2027-01-15', 'friend 2027-01-18']);
  assert.deepEqual(due('2027-02-09', [debt()]), ['gym 2027-01-15']); // Still unpaid.
  assert.deepEqual(due('2027-02-10', [debt()]), ['gym 2027-02-15']); // One line for one debt.
});

test('notifications come at 9:00 and 20:00, twice a day even with several debts, without amounts', () => {
  const two = [debt(), debt({ id: 'loan', name: 'Vay', startMonth: '2027-01-17', endMonth: '2027-12-17' })];
  const notices = debtNotices(bills(two), at('2027-01-01T08:00'), false);
  assert.deepEqual(notices.slice(0, 5).map((notice) => `${toLocalDateKey(notice.at)} ${notice.at.getHours()} ${notice.bills.length}`),
    ['2027-01-10 9 1', '2027-01-10 20 1', '2027-01-11 9 1', '2027-01-11 20 1', '2027-01-12 9 2']);
  assert.equal(notices[0].title, 'Tập gym: còn 5 ngày đến hạn'); assert.equal(notices[4].title, '2 khoản nợ cần trả');
  assert.match(notices[4].body, /Tập gym: còn 3 ngày đến hạn\nVay: còn 5 ngày đến hạn/); assert.equal(notices.length, 60);
  assert.ok(notices.every((notice) => !/₫|000/.test(notice.title + notice.body)));
  assert.equal(debtNotices(bills([debt()]), at('2027-01-12T10:00'), false)[0].at.getHours(), 20);
});

test('recording the payment stops the reminder until the next instalment', () => {
  assert.deepEqual(due('2027-01-16', [debt()], [pay('2027-01-12')]), []);
  assert.deepEqual(due('2027-02-10', [debt()], [pay('2027-01-12')]), ['gym 2027-02-15']);
  assert.deepEqual(due('2027-01-16', [debt()], [pay('2027-01-12', 40_000)]), ['gym 2027-01-15']); // Only part of it.
  assert.deepEqual(due('2027-02-12', [debt()], [pay('2027-01-02', 200_000)]), []); // Two instalments at once.
  const once = debt({ repayment: 'once', endMonth: '2027-01-15', monthlyPayment: 0 });
  assert.deepEqual(due('2027-01-12', [once], [pay('2027-01-11', 700_000)]), ['gym 2027-01-15']);
  assert.deepEqual(due('2027-01-12', [once], [pay('2027-01-11', 1_200_000)]), []);
});

test('confirming without an entry lowers the debt and stops the reminder', () => {
  const [bill] = bills([debt()]), paid = syncDebtPayments([confirmBill(debt(), bill, '2027-01-12')], []);
  assert.equal(paid[0].remainingAmount, 1_100_000); assert.deepEqual(due('2027-01-20', paid), []); assert.deepEqual(due('2027-02-10', paid), ['gym 2027-02-15']);
});

test('an older debt whose past was never recorded is not chased for it', () => {
  const old = debt({ startMonth: '2026-04-15', endMonth: '2027-03-15' });
  assert.deepEqual(due('2027-01-05', [old]), []);
  assert.deepEqual(due('2027-01-10', [old]), ['gym 2027-01-15']);
  assert.deepEqual(due('2027-01-16', [old], [pay('2027-01-14')]), []); // Its own entry is enough.
  const confirmed = [confirmBill(old, bills([old])[0], '2027-01-12')];
  assert.deepEqual(due('2027-01-30', confirmed), []); assert.deepEqual(due('2027-02-11', confirmed), ['gym 2027-02-15']);
  assert.deepEqual(due('2027-04-30', [debt({ ...old, status: 'paid', remainingAmount: 0, settled: true })]), []);
});

test('the server keeps the confirmation and refuses a malformed one', () => {
  const problem = (paidThrough: unknown) => (validateAndNormalizeUserData({ debtItems: [{ ...debt(), paidThrough }] } as any, {} as any) as { error?: string }).error;
  assert.equal(problem('soon'), 'Tùy chọn khoản nợ không hợp lệ'); assert.notEqual(problem('2027-01-15'), 'Tùy chọn khoản nợ không hợp lệ');
});
