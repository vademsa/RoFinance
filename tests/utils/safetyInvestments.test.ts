import assert from 'node:assert/strict';
import test from 'node:test';
import type { SafetyInvestment } from '../../src/types';
import {
  addSafetyInvestmentWithdrawal,
  calculateSafetyInvestmentReturn,
  getSafetyInvestmentRemaining,
  getSafetyInvestmentWithdrawn,
  addSafetyInvestmentDeposit,
  getSafetyFundPrincipal,
  groupSafetyProducts,
  withdrawSafetyProduct,
  getSafetyInvestmentAvailableAt,
} from '../../src/utils/safetyInvestments';

const investment: SafetyInvestment = {
  id: 'safe-1',
  providerType: 'bank',
  providerName: 'Test Bank',
  productName: 'Tiết kiệm',
  principalAmount: 10_000_000,
  annualInterestRate: 6,
  startDate: '2026-01-01',
  maturityDate: '2027-01-01',
};

test('partial safety withdrawal preserves original principal and reduces remaining capital', () => {
  const updated = addSafetyInvestmentWithdrawal(investment, {
    id: 'withdrawal-1',
    amount: 3_000_000,
    date: '2026-08-29',
    createdAt: '2026-08-29T10:00:00.000Z',
  });
  assert.equal(updated.principalAmount, 10_000_000);
  assert.equal(getSafetyInvestmentWithdrawn(updated), 3_000_000);
  assert.equal(getSafetyInvestmentRemaining(updated), 7_000_000);
  assert.equal(calculateSafetyInvestmentReturn(updated).remainingPrincipal, 7_000_000);
});

test('full withdrawal leaves a zero balance while retaining withdrawal history', () => {
  const updated = addSafetyInvestmentWithdrawal(investment, {
    id: 'withdrawal-full',
    amount: 10_000_000,
    date: '2026-08-29',
    createdAt: '2026-08-29T10:00:00.000Z',
  });
  assert.equal(getSafetyInvestmentRemaining(updated), 0);
  assert.equal(updated.withdrawals?.length, 1);
  assert.equal(calculateSafetyInvestmentReturn(updated).maturityValue, 0);
});

test('withdrawal cannot exceed the remaining safety capital', () => {
  assert.throws(() => addSafetyInvestmentWithdrawal(investment, {
    id: 'withdrawal-too-large',
    amount: 10_000_001,
    date: '2026-08-29',
    createdAt: '2026-08-29T10:00:00.000Z',
  }), /vượt quá vốn còn lại/);
});

const movement = { id: 'deposit-1', amount: 2_000_000, date: '2026-07-01', createdAt: '2026-07-01T00:00:00Z' };

test('top-ups preserve the initial principal/ID, grow remaining savings, and can be withdrawn', () => {
  const topped = addSafetyInvestmentDeposit({ ...investment, includedInSafetyFund: true }, movement);
  assert.equal(topped.id, investment.id);
  assert.equal(topped.principalAmount, investment.principalAmount);
  assert.equal(topped.deposits.length, 1);
  assert.equal(getSafetyInvestmentRemaining(topped), 12_000_000);
  const withdrawn = addSafetyInvestmentWithdrawal(topped, { ...movement, id: 'withdraw-new', amount: 11_000_000, date: '2026-07-02' });
  assert.equal(getSafetyInvestmentRemaining(withdrawn), 1_000_000);
  assert.equal(getSafetyFundPrincipal([withdrawn, { ...investment, id: 'unselected' }]), 1_000_000);
  assert.equal(investment.deposits, undefined);
});

test('new funding does not retroactively cover an earlier withdrawal or earn a whole year of interest', () => {
  const topped = addSafetyInvestmentDeposit(investment, movement);
  assert.throws(() => addSafetyInvestmentWithdrawal(topped, { ...movement, id: 'too-early', date: '2026-06-30', amount: 11_000_000 }), /tại ngày rút/);
  assert.equal(calculateSafetyInvestmentReturn(topped).expectedInterest, Math.round(600_000 + 2_000_000 * .06 * 184 / 365));
  assert.throws(() => addSafetyInvestmentDeposit(topped, movement), /tồn tại/);
  for (const amount of [0, -1, Infinity, NaN, 1e16]) assert.throws(() => addSafetyInvestmentDeposit(investment, { ...movement, amount }));
  assert.throws(() => addSafetyInvestmentDeposit(investment, { ...movement, date: '2026-02-30' }));
});

test('grouping products keeps historical entries and distinct products/providers separate', () => {
  const a = { ...investment, providerName: ' Tikop ', productName: ' Linh hoạt ' };
  const b = { ...a, id: 'old-lot-2', providerName: 'tikop', productName: 'linh   hoạt' };
  const other = { ...a, id: 'other', productName: 'Kỳ hạn 3 tháng' };
  const groups = groupSafetyProducts([a, b, other, { ...a, id: 'bank', providerType: 'other' }]);
  assert.equal(groups.length, 3);
  assert.deepEqual(groups[0].map(item => item.id), [a.id, b.id]);
  assert.equal(getSafetyFundPrincipal([a, b]), 0);
  assert.equal(getSafetyFundPrincipal([{ ...a, includedInSafetyFund: true }, { ...b, includedInSafetyFund: true }]), 20_000_000);
});

test('a product withdrawal spans preserved legacy entries without removing their IDs', () => {
  const records = [investment, { ...investment, id: 'legacy-second' }];
  const updated = withdrawSafetyProduct(records, { ...movement, id: 'group-withdraw', amount: 15000000 });
  assert.deepEqual(updated.map(item => item.id), ['safe-1', 'legacy-second']);
  assert.equal(getSafetyInvestmentRemaining(updated[0]), 0);
  assert.equal(getSafetyInvestmentRemaining(updated[1]), 5000000);
  assert.equal(records[0].withdrawals, undefined);
  assert.equal(updated[0].withdrawals?.[0].amount, 10000000);
  assert.equal(updated[1].withdrawals?.[0].amount, 5000000);
});

test('backdated availability reserves funds already withdrawn before a later top-up', () => {
  const withdrawn = addSafetyInvestmentWithdrawal(investment, { ...movement, id: 'w-june', date: '2026-06-01', amount: 8000000 });
  const restored = addSafetyInvestmentDeposit(withdrawn, { ...movement, amount: 8000000 });
  assert.equal(getSafetyInvestmentRemaining(restored), 10000000);
  assert.equal(getSafetyInvestmentAvailableAt(restored, '2026-05-01'), 2000000);
  assert.throws(() => withdrawSafetyProduct([restored], { ...movement, id: 'w-may', amount: 3000000, date: '2026-05-01' }));
  const updated = withdrawSafetyProduct([restored], { ...movement, id: 'w-may', amount: 2000000, date: '2026-05-01' });
  assert.equal(getSafetyInvestmentRemaining(updated[0]), 8000000);
});
