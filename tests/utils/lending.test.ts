import assert from 'node:assert/strict';
import test from 'node:test';
import { type Loan, type LoanEvent, buildLoanTransactions, loanBalance, loanStatus, replaceLoan, validateLendingData } from '../../shared/lending';
import { validateAndNormalizeUserData } from '../../server/dataValidation';
import { getAccountTransactionNet } from '../../src/utils/bankAccounts';
import { applyCurrentCycleSpending, createMonthlyCycleSummary, getFinancialCycleStart, getNextFinancialCycleStart, toLocalDateKey } from '../../src/utils/monthlyCycle';
import { buildAnalyticsCycles, getCategoryTotals } from '../../src/utils/analytics';
import { getDashboardDays } from '../../src/utils/dashboard';
import { replayHistoricalBalances } from '../../src/utils/historicalBalances';
import { buildExportReportData, buildExcelWorkbook } from '../../src/utils/exporter';
import { migrateTransactionPaymentMethods } from '../../src/utils/paymentMethods';
import { syncBankTransactionSummaries } from '../../src/utils/bankIncome';
import type { BankAccount, Jar, Transaction } from '../../src/types';

const jar: Jar = { id: 'jar-ffa', code: 'FFA', name: 'Synthetic investing', percentage: 100, bankName: '', bankCode: '', accountNumber: '', accountName: '', color: '#6366f1', description: '', targetBudget: 10000000, cycleAllocation: 10000000, currentSpent: 0, carryovers: [] };
const bank: BankAccount = { id: 'bank-one', bankCode: 'TCB', bankName: 'Techcombank', accountNumber: '123456789', accountHolder: 'SYNTHETIC', balance: 10000000, openingBalance: 10000000, balanceReconciled: true, status: 'connected', lastSynced: '' };
const base: Loan = { id: 'loan-one', borrower: 'Synthetic borrower', title: 'Test loan', startDate: '2026-01-01', interestTerms: '', notes: '', events: [] };
const disburse: LoanEvent = { id: 'first-disbursement', kind: 'disbursement', date: '2026-01-01', principal: 5000000, interest: 0, bankAccountId: bank.id, notes: '' };
const repay: LoanEvent = { id: 'first-repayment', kind: 'repayment', date: '2026-01-02', principal: 2000000, interest: 100000, bankAccountId: bank.id, notes: '' };
const snapshot = (loan: Loan, tx = buildLoanTransactions(loan, [bank])) => ({ jars: [jar], bankAccounts: [bank], transactions: tx, loans: [loan] });

test('no agreed due date is optional, never overdue; partial and final repayments derive status', () => {
  const loan = { ...base, events: [disburse, repay] };
  assert.equal(loanBalance(loan), 3000000);
  assert.equal(loanStatus(loan, '2030-01-01'), 'active');
  assert.equal(loanStatus({ ...loan, dueDate: '2026-01-02' }, '2026-01-03'), 'overdue');
  assert.equal(loanStatus({ ...loan, dueDate: '2026-01-02' }, '2026-01-02'), 'active');
  assert.equal(loanStatus({ ...loan, events: [...loan.events, { ...repay, id: 'final', principal: 3000000 }] }), 'settled');
});

test('disburse 5m, recover 2m + 100k interest: bank falls by 2.9m, remaining principal 3m, no fabricated income', () => {
  const loan = { ...base, events: [disburse, repay] };
  const data = snapshot(loan);
  const result = validateAndNormalizeUserData(data);
  assert.equal(result.error, undefined);
  assert.equal((result.value!.bankAccounts as BankAccount[])[0].balance, 7100000);
  assert.equal(getAccountTransactionNet(data.transactions, bank.id), -2900000);
  assert.equal(getCategoryTotals(data.transactions, 'income')[0].amount, 100000);
  assert.deepEqual(getCategoryTotals(data.transactions, 'expense'), []);
  const summary = createMonthlyCycleSummary(new Date(2026, 0, 1), new Date(2026, 1, 1), data.transactions, [jar], 0);
  assert.equal(summary.income, 100000); assert.equal(summary.expense, 0);
  assert.equal(validateAndNormalizeUserData(result.value!, result.value!).error, undefined);
  const migrated = migrateTransactionPaymentMethods(data.transactions, [jar]);
  assert.equal(migrated.migratedItems[0].paymentMethodCode, 'TCB');
  assert.equal(validateAndNormalizeUserData({ ...data, transactions: migrated.migratedItems }, data).error, undefined);
  assert.equal((validateAndNormalizeUserData(result.value!, result.value!).value!.bankAccounts as BankAccount[])[0].balance, 7100000);
  const changed = replaceLoan([loan], data.transactions, { ...loan, events: [disburse, { ...repay, principal: 1000000 }] }, loan.id, [jar], [bank]);
  assert.equal(getAccountTransactionNet(changed.transactions, bank.id), -3900000);
  const removed = replaceLoan(changed.loans, changed.transactions, null, loan.id, [jar], [bank]);
  assert.deepEqual(removed.transactions, []); assert.deepEqual(removed.loans, []);
});

test('opening receivables and cash interest never invent historical account withdrawals', () => {
  const loan = { ...base, events: [{ ...disburse, kind: 'opening' as const, bankAccountId: undefined }, { ...repay, bankAccountId: undefined }] };
  const data = snapshot(loan);
  assert.equal(data.transactions.length, 2);
  assert.equal(validateAndNormalizeUserData(data).error, undefined);
  assert.equal(getAccountTransactionNet(data.transactions, bank.id), 0);
  assert.equal(loanBalance(loan), 3000000);
  const summary = createMonthlyCycleSummary(new Date(2026, 0, 1), new Date(2026, 1, 1), data.transactions, [jar], 0);
  assert.equal(summary.income, 100000);
});

test('editing loan metadata preserves event IDs, money, ownership and unrelated transactions', () => {
  const loan = { ...base, dueDate: '2026-01-03', events: [disburse, repay] };
  const unrelated: Transaction = { id: 'unrelated-expense', type: 'expense', jarId: jar.id, amount: 50000, date: '2026-01-01', category: 'Khác', description: 'Unrelated cash expense', paymentMethodCode: 'CASH', bankName: 'Tiền mặt' };
  const before = [...buildLoanTransactions(loan, [bank]), unrelated];
  const edited = { ...loan, borrower: 'Updated borrower', title: 'Updated title', startDate: '2025-12-31', dueDate: undefined, notes: 'Updated notes', interestTerms: 'Agreed separately' };
  const after = replaceLoan([loan], before, edited, loan.id, [jar], [bank]);
  assert.deepEqual(after.loans[0].events, loan.events);
  assert.equal(after.transactions.length, before.length);
  const financialFields = (txs: Transaction[]) => txs.map(({ description: _description, ...tx }) => tx);
  assert.deepEqual(financialFields(after.transactions), financialFields(before));
  assert.deepEqual(after.transactions.find(tx => tx.id === unrelated.id), unrelated);
  assert.equal(getAccountTransactionNet(after.transactions, bank.id), getAccountTransactionNet(before, bank.id));
  assert.equal(loanBalance(after.loans[0]), 3000000);
  assert.equal(loanStatus(after.loans[0], '2030-01-01'), 'active');
  const normalized = validateAndNormalizeUserData({ ...snapshot(edited, after.transactions) }, snapshot(loan, before));
  assert.equal(normalized.error, undefined);
  assert.equal((normalized.value!.bankAccounts as BankAccount[])[0].balance, 7100000);
  assert.throws(() => replaceLoan(after.loans, after.transactions, { ...edited, startDate: '2026-01-02' }, loan.id, [jar], [bank]));
});

test('linking an existing expense keeps its ID and bank movement, reclassifies principal without charging twice', () => {
  const original: Transaction = { id: 'statement-existing', type: 'expense', amount: 5000000, jarId: jar.id, bankAccountId: bank.id,
    paymentMethodCode: 'TCB', bankName: 'Techcombank', category: 'Khác', description: 'Synthetic old expense', date: '2026-01-01', bankTransactionId: 'synthetic-statement' };
  const loan = { ...base, events: [{ ...disburse, jarId: jar.id, linkedTransactionId: original.id }] };
  const result = replaceLoan([], [original], loan, loan.id, [jar], [bank]);
  assert.equal(result.transactions.length, 1); assert.equal(result.transactions[0].id, original.id);
  assert.equal(result.transactions[0].bankTransactionId, original.bankTransactionId);
  assert.equal(getAccountTransactionNet(result.transactions, bank.id), -5000000);
  assert.equal(validateAndNormalizeUserData(snapshot(loan, result.transactions), { jars: [jar], bankAccounts: [bank], transactions: [original] }).error, undefined);
  assert.throws(() => replaceLoan([], [], loan, loan.id, [jar], [bank]));
});

test('optional jar budget is consumed, but principal never becomes consumption, including snapshots, charts and exports', () => {
  const start = getFinancialCycleStart(new Date(), 25), end = getNextFinancialCycleStart(start, 25);
  const date = toLocalDateKey(start);
  const loan = { ...base, startDate: date, events: [{ ...disburse, date, jarId: jar.id }] };
  const txs = buildLoanTransactions(loan, [bank]);
  const updated = applyCurrentCycleSpending([jar], txs, 25);
  assert.equal(updated[0].currentSpent, 5000000);
  const summary = createMonthlyCycleSummary(start, end, txs, [jar], 10000000);
  assert.equal(summary.expense, 0); assert.equal(summary.jarBreakdown![0].remaining, 5000000);
  const cycles = buildAnalyticsCycles({ jars: updated, jarRegistry: updated, transactions: txs, summaries: [], monthlyIncome: 10000000, resetDay: 25 });
  assert.equal(cycles[0].expense, 0); assert.equal(cycles[0].jars[0].remaining, 5000000);
  assert.equal(buildExportReportData(updated, txs, 10000000, updated, cycles[0]).totalSpent, 0);
  const workbook = buildExcelWorkbook(updated, txs, 10000000, updated, cycles[0], [bank]);
  const overview = workbook.Sheets[workbook.SheetNames[0]];
  for (const address of ['B8', 'B9', 'B10', 'B11']) {
    assert.equal(overview[address].t, 'n'); assert.match(overview[address].z!, /₫/);
  }
  assert.equal(overview.B8.v, 5000000);
  const jarSheet = workbook.Sheets[workbook.SheetNames[1]];
  assert.equal(jarSheet.H3.v, 5000000); assert.equal(jarSheet.I3.v, 5000000);
  const day = getDashboardDays(txs, { id: 'test', start: date, end: date, isCurrent: true })[0];
  assert.equal(day.expense, 0); assert.equal(day.income, 0); assert.equal(day.lent, 5000000); assert.equal(day.count, 1);
});

test('backdated jar lending replays carryovers while leaving historic consumption unchanged', () => {
  const start = new Date(2026, 0, 1), end = new Date(2026, 1, 1);
  const summary = createMonthlyCycleSummary(start, end, [], [jar], 10000000);
  const loan = { ...base, events: [{ ...disburse, jarId: jar.id }] };
  const txs = buildLoanTransactions(loan, [bank]);
  const replay = replayHistoricalBalances([summary], txs, [jar], 1, new Map([['2026-01-01', { jarIds: new Set([jar.id]), loanByJarDelta: { [jar.id]: 5000000 }, transactionCountDelta: 1 }]]), new Date(2026, 1, 1));
  assert.equal(replay.summaries[0].expense, 0); assert.equal(replay.summaries[0].jarBreakdown![0].spent, 5000000);
  assert.equal(replay.summaries[0].jarBreakdown![0].remaining, 5000000);
});

test('bank-only backdated lending creates a reviewable historical cycle without fake income or expense', () => {
  const loan = { ...base, events: [disburse, repay] }, txs = buildLoanTransactions(loan, [bank]);
  const summaries = syncBankTransactionSummaries([], [], txs, 1, new Date(2026, 1, 1));
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].expense, 0); assert.equal(summaries[0].income, 100000);
  assert.equal(summaries[0].transactionCount, 3);
  assert.equal(summaries[0].cycleStart, '2026-01-01');
});

test('backend rejects malformed loans, foreign references, overpayments and repayment dates before lending', () => {
  const loan = { ...base, events: [disburse, repay] };
  for (const patch of [{ dueDate: '' }, { dueDate: null }, { dueDate: '2026-02-30' }, { dueDate: '2020-01-01' }, { borrower: '' }, { startDate: '2099-01-01' }, { events: [disburse, disburse] }]) {
    assert.ok(validateAndNormalizeUserData(snapshot({ ...loan, ...patch } as Loan)).error, JSON.stringify(patch));
  }
  for (const patch of [{ principal: 6000000 }, { principal: -1 }, { principal: NaN }, { interest: Infinity }, { bankAccountId: 'foreign' }, { jarId: 'foreign' }, { date: '2025-12-31' }, { kind: 'forged' }, { kind: ['opening'] }, { principal: '1000000' }]) {
    const changed = { ...loan, events: [disburse, { ...repay, ...patch }] } as Loan;
    assert.ok(validateAndNormalizeUserData(snapshot(changed)).error, JSON.stringify(patch));
  }
  const earlier = { ...loan, startDate: '2025-01-01', events: [disburse, { ...repay, date: '2025-12-31' }] };
  assert.ok(validateAndNormalizeUserData(snapshot(earlier)).error);
});

test('backend rejects partial financial edits, orphan links, duplicated transactions and reassignment', () => {
  const loan = { ...base, events: [disburse, repay] }, data = snapshot(loan);
  assert.ok(validateAndNormalizeUserData({ ...data, loans: [] }, data).error);
  assert.ok(validateAndNormalizeUserData({ ...data, transactions: [] }, data).error);
  for (const patch of [{ amount: 1 }, { loanId: 'foreign' }, { loanEventId: 'foreign' }, { loanComponent: 'interest' }, { bankAccountId: undefined }, { date: '2026-01-03' }, { allocations: [] }, { cryptoAssetId: 'forged' }, { categoryIcon: 'forged' }, { category: 'Fake income' }, { categoryId: 'custom-foreign' }]) {
    assert.ok(validateAndNormalizeUserData({ ...data, transactions: [{ ...data.transactions[0], ...patch }, ...data.transactions.slice(1)] }, data).error, JSON.stringify(patch));
  }
  assert.ok(validateLendingData([loan], [...data.transactions, data.transactions[0]], [jar], [bank]));
  assert.equal(validateAndNormalizeUserData({ ...data, loans: [], transactions: [] }, data).error, undefined);
  const stripped = data.transactions.map(tx => ({ ...tx, loanId: undefined, loanEventId: undefined, loanComponent: undefined, type: 'expense', jarId: jar.id }));
  assert.ok(validateAndNormalizeUserData({ ...data, loans: [], transactions: stripped }, data).error);
});

test('fractional amounts use exact cents and reject even one-cent excess repayment', () => {
  const loan = { ...base, events: [{ ...disburse, principal: .1 }, { ...disburse, id: 'second', principal: .2 }, { ...repay, principal: .3, interest: 0 }] };
  assert.equal(validateAndNormalizeUserData(snapshot(loan)).error, undefined);
  assert.ok(validateAndNormalizeUserData(snapshot({ ...loan, events: [...loan.events.slice(0, 2), { ...repay, principal: .31, interest: 0 }] })).error);
  assert.ok(validateAndNormalizeUserData(snapshot({ ...base, events: [{ ...disburse, principal: .001 }] })).error);
});
