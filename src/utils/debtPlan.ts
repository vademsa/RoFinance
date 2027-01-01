import type { DebtItem } from '../types';
import { calculateDebtPaymentPlan, calculateMonthsCount } from './debtCalculator';
import { parseLocalDate, toLocalDateKey } from './monthlyCycle';

export interface DebtPlanForm {
  name: string;
  repayment: 'monthly' | 'once';
  amount: number;
  months: number;
  /** First instalment, for a debt paid monthly. */
  firstDate: string;
  /** For a debt paid once: interest runs from the day it was borrowed to the day it is due. */
  borrowedDate: string;
  dueDate: string;
  interestRate: number;
  interestRatePeriod: 'annual' | 'monthly';
  fee: number;
  feeUnit: 'amount' | 'percent';
  feeMode: 'upfront' | 'distributed';
}

export function addMonths(dateKey: string, count: number) {
  const date = parseLocalDate(dateKey)!;
  const target = new Date(date.getFullYear(), date.getMonth() + count, 1);
  target.setDate(Math.min(date.getDate(), new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()));
  return toLocalDateKey(target);
}

/** Started months count in full, the way lenders charge them. */
function monthsBetween(from: string, to: string) {
  const inclusive = calculateMonthsCount(from, to);
  return Math.max(1, inclusive - (Number(to.slice(8, 10)) > Number(from.slice(8, 10)) ? 0 : 1));
}

export type DebtPlanError = 'amount' | 'months' | 'date' | 'rate' | 'fee';

export function validateDebtPlan(form: DebtPlanForm): DebtPlanError | null {
  if (!(form.amount > 0) || form.amount > 1_000_000_000_000) return 'amount';
  if (form.repayment === 'monthly' && !(Number.isInteger(form.months) && form.months >= 1 && form.months <= 600)) return 'months';
  if (form.repayment === 'monthly' ? !parseLocalDate(form.firstDate)
    : !parseLocalDate(form.borrowedDate) || !parseLocalDate(form.dueDate) || form.dueDate <= form.borrowedDate) return 'date';
  if (!(form.interestRate >= 0 && form.interestRate <= 1_000)) return 'rate';
  if (!(form.fee >= 0) || (form.feeUnit === 'percent' ? form.fee > 100 : form.fee > form.amount)) return 'fee';
  return null;
}

/** Works out interest, fees and the monthly payment; `form` must be valid. */
export function buildDebt(form: DebtPlanForm, id: string, existing?: DebtItem): DebtItem {
  const isMonthly = form.repayment === 'monthly';
  const termMonths = isMonthly ? form.months : monthsBetween(form.borrowedDate, form.dueDate);
  const interestAmount = Math.round(form.amount * form.interestRate / 100 * (form.interestRatePeriod === 'annual' ? termMonths / 12 : termMonths));
  const conversionFee = Math.round(form.feeUnit === 'percent' ? form.amount * form.fee / 100 : form.fee);
  const conversionFeeMode = isMonthly ? form.feeMode : 'distributed';
  const totalAmount = form.amount + interestAmount + conversionFee;
  const plan = calculateDebtPaymentPlan({ calculationMode: 'total', totalDebt: totalAmount, principalAmount: 0, interestRate: 0, interestRatePeriod: 'annual',
    conversionFee, conversionFeePercent: 0, conversionFeeMode, months: termMonths });
  return { ...existing, id, name: form.name.trim(), totalAmount, remainingAmount: totalAmount, paidBefore: existing?.paidBefore ?? 0, repayment: form.repayment,
    startMonth: isMonthly ? form.firstDate : form.borrowedDate, endMonth: isMonthly ? addMonths(form.firstDate, form.months - 1) : form.dueDate,
    // Whole đồng, rounded up so the instalments always cover the debt.
    monthlyPayment: isMonthly ? Math.ceil(plan.regularPayment - 0.005) : 0,
    conversionFee, conversionFeeMode, calculationMode: 'calculated', principalAmount: form.amount, interestRate: form.interestRate,
    interestRatePeriod: form.interestRatePeriod, interestAmount, conversionFeePercent: form.feeUnit === 'percent' ? form.fee : undefined, status: 'active' };
}

export function debtPlanForm(debt: DebtItem | undefined, today: string): DebtPlanForm {
  const nextMonth = addMonths(today, 1);
  if (!debt) return { name: '', repayment: 'monthly', amount: 0, months: 12, firstDate: nextMonth, borrowedDate: today, dueDate: addMonths(today, 6),
    interestRate: 0, interestRatePeriod: 'annual', fee: 0, feeUnit: 'amount', feeMode: 'distributed' };
  const full = (date: string) => date.length === 7 ? `${date}-01` : date.slice(0, 10);
  const isCalculated = debt.calculationMode === 'calculated' && debt.principalAmount;
  const byPercent = Boolean(isCalculated && debt.conversionFeePercent);
  return { name: debt.name, repayment: debt.repayment || 'monthly',
    amount: isCalculated ? debt.principalAmount! : Math.max(0, debt.totalAmount - (debt.conversionFee || 0)),
    months: calculateMonthsCount(debt.startMonth, debt.endMonth), firstDate: full(debt.startMonth), borrowedDate: full(debt.startMonth), dueDate: full(debt.endMonth),
    interestRate: isCalculated ? debt.interestRate || 0 : 0, interestRatePeriod: debt.interestRatePeriod || 'annual',
    fee: byPercent ? debt.conversionFeePercent! : debt.conversionFee || 0, feeUnit: byPercent ? 'percent' : 'amount', feeMode: debt.conversionFeeMode || 'upfront' };
}
