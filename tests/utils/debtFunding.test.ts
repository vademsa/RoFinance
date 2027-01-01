import assert from 'node:assert/strict';
import test from 'node:test';
import type { DebtItem, Jar } from '../../src/types';
import { addMonths, buildDebt, debtPlanForm, validateDebtPlan, type DebtPlanForm } from '../../src/utils/debtPlan';
import { createDebtJar, fundDebtsFirst, getDebtJarGap } from '../../src/utils/debtFunding';

const income = 10_000_000;
const jars = (rates: Record<string, number>, extra: Partial<Jar> = {}): Jar[] => Object.entries(rates).map(([code, percentage]) => ({ id: code, code, name: code, percentage, bankName: '', bankCode: '', accountNumber: '', accountName: '',
  color: '', description: '', cycleAllocation: percentage * income / 100, targetBudget: percentage * income / 100, currentSpent: 0, ...extra }) as Jar);
const base = { NEC: 50, SAFE: 15, FFA: 15, PLAY: 10, EDU: 7, GIVE: 3, DEBT: 0 };
const debt = (monthlyPayment: number, extra: Partial<DebtItem> = {}): DebtItem => ({ id: 'd', name: 'd', totalAmount: monthlyPayment * 12, remainingAmount: monthlyPayment * 12, monthlyPayment, startMonth: '2026-01-05', endMonth: '2026-12-05', status: 'active', ...extra });
const now = new Date(2026, 5, 10);
const rates = (list: Jar[]) => Object.fromEntries(list.map((jar) => [jar.code, jar.percentage]));
const fund = (list: Jar[], payment: number) => { const result = fundDebtsFirst(list, payment ? [debt(payment)] : [], income, now); assert.ok(result.jars, result.error); assert.equal(result.jars.reduce((sum, jar) => sum + Math.round(jar.percentage * 100), 0), 10_000); return result; };

test('investing and giving pay first, then fun, then safety and education, and essentials last', () => {
  assert.deepEqual(rates(fund(jars(base), 900_000).jars), { NEC: 50, SAFE: 15, FFA: 7.5, PLAY: 10, EDU: 7, GIVE: 1.5, DEBT: 9 });
  assert.deepEqual(rates(fund(jars(base), 2_300_000).jars), { NEC: 50, SAFE: 15, FFA: 0, PLAY: 5, EDU: 7, GIVE: 0, DEBT: 23 });
  const third = fund(jars(base), 3_900_000);
  assert.deepEqual(rates(third.jars), { NEC: 50, SAFE: 7.5, FFA: 0, PLAY: 0, EDU: 3.5, GIVE: 0, DEBT: 39 });
  assert.equal(third.cutsEssentials, false);
  const last = fund(jars(base), 6_000_000);
  assert.deepEqual(rates(last.jars), { NEC: 40, SAFE: 0, FFA: 0, PLAY: 0, EDU: 0, GIVE: 0, DEBT: 60 });
  assert.equal(last.cutsEssentials, true);
});

test('finishing debts returns exactly what each jar gave, essentials first', () => {
  const cut = fund(jars(base), 6_000_000).jars;
  const partly = fund(cut, 4_500_000).jars;
  assert.equal(rates(partly).NEC, 50); assert.equal(rates(partly).FFA, 0);
  assert.deepEqual(rates(fund(partly, 0).jars), base);
  assert.ok(fund(partly, 0).jars.every((jar) => jar.debtCut === undefined));
});

test('a debt rate that was never needed is shared among the other jars', () => {
  const result = fund(jars({ NEC: 50, FFA: 25, DEBT: 25 }), 1_000_000);
  assert.deepEqual(rates(result.jars), { NEC: 60, FFA: 30, DEBT: 10 });
});

test('uneven payments stay fully funded, and limits keep carryovers', () => {
  const list = jars(base).map((jar) => ({ ...jar, carryovers: [{ sourceCycleStart: '2026-04-01', sourceCycleEnd: '2026-04-30', amount: 500 }], targetBudget: jar.targetBudget + 500 }));
  const result = fund(list, 981_667).jars;
  for (const jar of result) assert.equal(jar.targetBudget, jar.cycleAllocation! + 500);
  assert.ok(result.find((jar) => jar.code === 'DEBT')!.cycleAllocation! >= 981_667);
  assert.equal(getDebtJarGap(result, [debt(981_667)], now), 0);
});

test('no income, no debt jar and payments above income change nothing', () => {
  assert.deepEqual(fundDebtsFirst(jars(base), [debt(1)], 0, now), { error: 'income' });
  assert.deepEqual(fundDebtsFirst(jars({ NEC: 100 }), [debt(1)], income, now), { error: 'jar' });
  assert.deepEqual(fundDebtsFirst(jars(base), [debt(10_000_001)], income, now), { error: 'shortfall' });
});

test('a plan without a debt jar gets one, and a debt due once needs nothing monthly', () => {
  const jar = createDebtJar([], new Set(['jar-debt']));
  assert.equal(jar.id, 'jar-debt-2');
  assert.deepEqual(rates(fund([...jars({ NEC: 80, FFA: 20 }), jar], 1_000_000).jars), { NEC: 80, FFA: 10, DEBT: 10 });
  const once = debt(0, { repayment: 'once', totalAmount: 5_000_000, remainingAmount: 5_000_000 });
  assert.deepEqual(rates((fundDebtsFirst(jars(base), [once], income, now) as { jars: Jar[] }).jars), base);
  assert.equal(getDebtJarGap(jars(base), [once], now), 0);
});

test('the gap reports a shortage, a surplus, and ignores money already paid this cycle', () => {
  assert.equal(getDebtJarGap(jars({ NEC: 95, DEBT: 5 }), [debt(900_000)], now), 400_000);
  assert.equal(getDebtJarGap(jars({ NEC: 90, DEBT: 10 }), [], now), -1_000_000);
  assert.equal(getDebtJarGap(jars({ NEC: 90, DEBT: 10 }, { currentSpent: 1_000_000 }), [], now), 0);
  const paid = fundDebtsFirst(jars({ NEC: 90, DEBT: 10 }, { currentSpent: 1_000_000 }), [], income, now);
  assert.equal(rates(paid.jars!).DEBT, 10);
});

const form: DebtPlanForm = { ...debtPlanForm(undefined, '2026-01-31'), name: 'Xe', amount: 12_000_000 };
test('the debt form turns plain answers into a payment plan', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  const monthly = buildDebt(form, 'x');
  assert.deepEqual([monthly.totalAmount, monthly.monthlyPayment, monthly.startMonth, monthly.endMonth], [12_000_000, 1_000_000, '2026-02-28', '2027-01-28']);
  const costly = buildDebt({ ...form, interestRate: 12, fee: 2, feeUnit: 'percent', feeMode: 'upfront' }, 'x');
  assert.deepEqual([costly.interestAmount, costly.conversionFee, costly.totalAmount, costly.monthlyPayment], [1_440_000, 240_000, 13_680_000, 1_120_000]);
  const once = buildDebt({ ...form, repayment: 'once', borrowedDate: '2026-01-10', dueDate: '2026-07-10', interestRate: 1, interestRatePeriod: 'monthly' }, 'x');
  assert.deepEqual([once.interestAmount, once.totalAmount, once.monthlyPayment, once.endMonth], [720_000, 12_720_000, 0, '2026-07-10']);
  assert.equal(buildDebt({ ...form, amount: 10_000_000, months: 3 }, 'x').monthlyPayment, 3_333_334);
});

test('editing starts from the saved plan, and impossible answers are refused', () => {
  const saved = buildDebt({ ...form, interestRate: 12, fee: 2, feeUnit: 'percent', feeMode: 'upfront' }, 'x');
  const again = buildDebt(debtPlanForm(saved, '2026-05-01'), 'x', { ...saved, paidBefore: 5 });
  assert.deepEqual(again, { ...saved, paidBefore: 5 });
  const old = debt(1_000_000, { conversionFee: 600_000, conversionFeeMode: 'upfront', calculationMode: 'total', totalAmount: 12_600_000 });
  assert.equal(buildDebt(debtPlanForm(old, '2026-05-01'), 'd', old).totalAmount, 12_600_000);
  for (const [change, error] of [[{ amount: 0 }, 'amount'], [{ months: 0 }, 'months'], [{ firstDate: '' }, 'date'], [{ repayment: 'once', dueDate: '2025-01-01' }, 'date'], [{ interestRate: -1 }, 'rate'], [{ fee: 101, feeUnit: 'percent' }, 'fee']] as const)
    assert.equal(validateDebtPlan({ ...form, ...change }), error);
  assert.equal(validateDebtPlan(form), null);
});
