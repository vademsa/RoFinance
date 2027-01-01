import type { DebtItem, Transaction } from '../types';
import { addMonths } from './debtPlan';
import { calculateMonthsCount, getEffectiveMonthlyDebtPayment } from './debtCalculator';
import { getLinkedDebtPayments, getScheduledDebtPayment } from './debtPayments';
import { parseLocalDate, toLocalDateKey } from './monthlyCycle';

export const REMIND_DAYS = 5;
export const REMIND_HOURS = [9, 20] as const;
/** Payments due before reminders existed were never asked about; they are not chased now. */
const REMINDERS_START = '2027-01-01';
/** An iPhone keeps at most 64 scheduled notifications for one app. */
const MOST = 60, DAYS_AHEAD = 400;
/** An entry this long before a due date still pays that instalment, not the previous one. */
const EARLY_DAYS = 10, ROUNDING = 1_000;

export interface DebtBill { debt: DebtItem; due: string; amount: number }
const shift = (key: string, days: number) => { const date = parseLocalDate(key)!; date.setDate(date.getDate() + days); return toLocalDateKey(date); };
const full = (date: string) => date.length === 7 ? `${date}-01` : date.slice(0, 10);
export const daysUntil = (due: string, today: string) => Math.round((parseLocalDate(due)!.getTime() - parseLocalDate(today)!.getTime()) / 86_400_000);
export const remindFrom = (due: string) => shift(due, -REMIND_DAYS);

function dueDates(debt: DebtItem): string[] {
  if (debt.repayment === 'once') return [full(debt.endMonth)];
  const first = full(debt.startMonth);
  return Array.from({ length: Math.min(600, calculateMonthsCount(debt.startMonth, debt.endMonth)) }, (_, index) => addMonths(first, index));
}
/** Every instalment that still has to be paid, oldest first. Recording the payment is enough to settle one. */
export function unpaidBills(debts: DebtItem[], transactions: Transaction[]): DebtBill[] {
  const linked = getLinkedDebtPayments(transactions);
  return debts.flatMap((debt) => {
    if (debt.status !== 'active' || !(debt.remainingAmount > 0)) return [];
    const paid = debt.totalAmount - debt.remainingAmount, entries = linked.get(debt.id) || [];
    return dueDates(debt).flatMap((due, index) => {
      const isOnce = debt.repayment === 'once', instalment = isOnce ? debt.remainingAmount : getEffectiveMonthlyDebtPayment(debt, parseLocalDate(due)!);
      const amount = Math.round(Math.min(debt.remainingAmount, instalment));
      const isPaid = due < REMINDERS_START || debt.paidThrough !== undefined && debt.paidThrough >= due || !(amount > 0)
        || paid + ROUNDING * (index + 1) >= getScheduledDebtPayment(debt, due).amount
        // Older instalments may never have been recorded; this one still counts as paid when its own entry exists.
        || !isOnce && entries.filter(({ transaction }) => transaction.date >= shift(due, -EARLY_DAYS) && transaction.date < shift(due, 31 - EARLY_DAYS)).reduce((sum, item) => sum + item.amount, 0) >= instalment - ROUNDING;
      return isPaid ? [] : [{ debt, due, amount }];
    });
  }).sort((a, b) => a.due.localeCompare(b.due));
}
/** What to remind about on a day: one instalment for each debt, the latest whose reminder has started. */
export function billsToRemind(bills: DebtBill[], day: string): DebtBill[] {
  const latest = new Map<string, DebtBill>();
  for (const bill of bills) if (remindFrom(bill.due) <= day) latest.set(bill.debt.id, bill);
  return [...latest.values()].sort((a, b) => a.due.localeCompare(b.due));
}
export function dueText(due: string, today: string, english: boolean) {
  const days = daysUntil(due, today);
  if (days > 0) return english ? `due in ${days} ${days === 1 ? 'day' : 'days'}` : `còn ${days} ngày đến hạn`;
  if (days === 0) return english ? 'due today' : 'hôm nay đến hạn';
  return english ? `${-days} ${days === -1 ? 'day' : 'days'} overdue` : `quá hạn ${-days} ngày`;
}

export interface DebtNotice { at: Date; bills: { debtId: string; due: string }[]; title: string; body: string }
/** Two notifications a day, each covering every debt to be paid. Without amounts: a locked screen may show them. */
export function debtNotices(bills: DebtBill[], now: Date, english: boolean): DebtNotice[] {
  const notices: DebtNotice[] = [], today = toLocalDateKey(now);
  if (!bills.length) return notices;
  for (let day = 0; day < DAYS_AHEAD && notices.length < MOST; day += 1) {
    const key = shift(today, day), open = billsToRemind(bills, key);
    if (!open.length) continue;
    const line = (bill: DebtBill) => `${bill.debt.name}: ${dueText(bill.due, key, english)}`;
    for (const hour of REMIND_HOURS) {
      const at = parseLocalDate(key)!; at.setHours(hour, 0, 0, 0);
      if (at <= now || notices.length >= MOST) continue;
      const [year, month, date] = open[0].due.split('-');
      notices.push({ at, bills: open.map((bill) => ({ debtId: bill.debt.id, due: bill.due })),
        title: open.length === 1 ? line(open[0]) : english ? `${open.length} debts to pay` : `${open.length} khoản nợ cần trả`,
        body: open.length > 1 ? open.map(line).join('\n')
          : english ? `Payment date ${month}/${date}/${year}. Tap "Paid" once you have paid.` : `Ngày trả ${date}/${month}/${year}. Bấm "Đã thanh toán" khi trả xong.` });
    }
  }
  return notices;
}
/** Confirms an instalment that gets no entry of its own: the debt goes down and the reminder stops. */
export function confirmBill(debt: DebtItem, bill: Pick<DebtBill, 'due' | 'amount'>, today: string): DebtItem {
  return { ...debt, paidBefore: (debt.paidBefore || 0) + bill.amount, paidAsOf: today, paidThrough: bill.due };
}
