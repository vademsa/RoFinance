import type { DebtItem, Transaction } from '../types';
import { calculateMonthsCount, getEffectiveMonthlyDebtPayment } from './debtCalculator';
import { parseLocalDate } from './monthlyCycle';

export interface DebtPayment { debtId: string; amount: number }
/** A debt picked for an entry; without an amount, its share is worked out. */
export interface DebtChoice { debtId: string; amount?: number }

/** An instalment is often typed rounded to the nearest thousand. */
const MATCH_TOLERANCE = 1_000;
const money = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0;
const roundCents = (value: number) => Math.round(value * 100) / 100;
const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();

export function getLinkedDebtPayments(transactions: Transaction[]) {
  const linked = new Map<string, { transaction: Transaction; amount: number }[]>();
  for (const transaction of transactions) {
    if (transaction.type !== 'expense') continue;
    for (const payment of transaction.debtPayments || []) {
      const list = linked.get(payment.debtId);
      if (list) list.push({ transaction, amount: payment.amount });
      else linked.set(payment.debtId, [{ transaction, amount: payment.amount }]);
    }
  }
  return linked;
}

const sumAmounts = (items: { amount: number }[] = []) => items.reduce((total, item) => total + money(item.amount), 0);

function remainingAfter(debt: DebtItem, linked: number) {
  const remaining = roundCents(money(debt.totalAmount) - money(debt.paidBefore) - linked);
  // Whole-đồng instalments of a total that does not divide evenly leave a few đồng behind.
  return remaining <= calculateMonthsCount(debt.startMonth, debt.endMonth) ? 0 : remaining;
}

/** What is left of each debt always follows from its payments, so editing or deleting an entry corrects it. */
export function syncDebtPayments(debts: DebtItem[], transactions: Transaction[]): DebtItem[] {
  if (!debts.length) return debts;
  const linked = getLinkedDebtPayments(transactions);
  return debts.map((debt) => {
    const remainingAmount = debt.settled ? 0 : remainingAfter(debt, sumAmounts(linked.get(debt.id)));
    return { ...debt, remainingAmount, status: remainingAmount > 0 ? 'active' as const : 'paid' as const };
  });
}

/** Debts saved before payments were linked, or changed by an app version that does not know about them. */
export function normalizeLoadedDebts(debts: DebtItem[], transactions: Transaction[]): DebtItem[] {
  const linked = getLinkedDebtPayments(transactions);
  return debts.map((debt) => {
    const paidByEntries = sumAmounts(linked.get(debt.id));
    const isPaid = debt.status === 'paid';
    const paidBefore = debt.paidBefore ?? (isPaid ? 0
      : Math.max(0, roundCents(money(debt.totalAmount) - money(debt.remainingAmount) - paidByEntries)));
    const next: DebtItem = { ...debt, paidBefore };
    if (isPaid && (debt.settled || remainingAfter(next, paidByEntries) > 0)) next.settled = true;
    else delete next.settled;
    return next;
  });
}

/** Instalments due by a date according to the debt's own schedule; the first falls on its start date. */
export function getScheduledDebtPayment(debt: DebtItem, today: string) {
  if (debt.repayment === 'once') {
    const isDue = today >= debt.endMonth;
    return { months: 1, due: isDue ? 1 : 0, amount: isDue ? money(debt.totalAmount) : 0 };
  }
  const months = calculateMonthsCount(debt.startMonth, debt.endMonth);
  const start = debt.startMonth.length === 7 ? `${debt.startMonth}-01` : debt.startMonth.slice(0, 10);
  if (today < start) return { months, due: 0, amount: 0 };
  const [year, month, day] = today.split('-').map(Number);
  const lastDay = new Date(year, month, 0).getDate();
  const elapsed = calculateMonthsCount(start, today) - (day < Math.min(Number(start.slice(8, 10)), lastDay) ? 1 : 0);
  const due = Math.min(months, Math.max(0, elapsed));
  const fee = debt.conversionFeeMode === 'upfront' && due > 0 ? money(debt.conversionFee) : 0;
  const amount = due === months ? money(debt.totalAmount) : Math.min(money(debt.totalAmount), Math.round(due * money(debt.monthlyPayment) + fee));
  return { months, due, amount };
}

const DEBT_CATEGORY_IDS = /(^|[-:])(bank-loan|installment|family-loan)$/;
/** Entries that usually pay a debt: money from the debt jar, or a category about repaying. */
export function isDebtExpense(entry: { type: string; category?: string; categoryId?: string }, jarCode?: string) {
  return entry.type === 'expense' && (jarCode === 'DEBT'
    || DEBT_CATEGORY_IDS.test(entry.categoryId || '') || /tra no|tra gop/.test(plain(entry.category || '')));
}

/** One instalment of a debt on a date, never more than what is left. */
function instalment(debt: DebtItem, date: string) {
  if (debt.repayment === 'once') return money(debt.remainingAmount);
  return Math.min(money(debt.remainingAmount), getEffectiveMonthlyDebtPayment(debt, parseLocalDate(date) || new Date()));
}

/**
 * Turns the picked debts into amounts. One debt takes the whole entry; several
 * take one instalment each, scaled down when the entry cannot cover them all.
 * `debts` must hold what was left before this entry.
 */
export function resolveDebtPayments(choices: DebtChoice[], amount: number, date: string, debts: DebtItem[]): DebtPayment[] {
  const picked = choices.flatMap((choice) => {
    const debt = debts.find((item) => item.id === choice.debtId);
    return debt ? [{ choice, debt }] : [];
  });
  const automatic = picked.filter(({ choice }) => choice.amount === undefined);
  const available = Math.max(0, amount - picked.reduce((total, { choice }) => total + (choice.amount || 0), 0));
  const wanted = automatic.map(({ debt }) => instalment(debt, date));
  const wantedTotal = wanted.reduce((total, value) => total + value, 0);
  const closes = Math.abs(wantedTotal - available) <= MATCH_TOLERANCE;
  let left = available;
  const shares = new Map<string, number>();
  automatic.forEach(({ debt }, index) => {
    const isLast = index === automatic.length - 1;
    const share = picked.length === 1 ? available
      : closes && isLast ? left
      : wantedTotal > available ? isLast ? left : Math.round(available * wanted[index] / wantedTotal)
      : Math.round(wanted[index]);
    const capped = Math.max(0, Math.min(share, left, Math.ceil(debt.remainingAmount)));
    shares.set(debt.id, capped);
    left -= capped;
  });
  return picked.map(({ choice, debt }) => ({ debtId: debt.id, amount: choice.amount ?? shares.get(debt.id) ?? 0 }))
    .filter((payment) => payment.amount > 0);
}

/** Trims links so they never add up to more than the entry, keeping the first ones whole. */
export function fitDebtPayments(payments: DebtPayment[], amount: number): DebtPayment[] {
  let left = amount;
  return payments.flatMap((payment) => {
    const share = Math.min(payment.amount, left);
    left -= share;
    return share > 0 ? [{ ...payment, amount: share }] : [];
  });
}

/** Finds which debts an entry pays, from its amount first and its description second. */
export function suggestDebtChoices(
  entry: Pick<Transaction, 'type' | 'amount' | 'date' | 'description' | 'category' | 'categoryId'>,
  jarCode: string | undefined, debts: DebtItem[], transactions: Transaction[],
): DebtChoice[] {
  if (!(entry.amount > 0) || !isDebtExpense(entry, jarCode)) return [];
  const open = debts.filter((debt) => debt.status === 'active' && debt.remainingAmount > 0
    && debt.startMonth.slice(0, 7) <= entry.date.slice(0, 7)
    // Entries older than the day "paid so far" was set are already inside that figure.
    && !(debt.paidAsOf && entry.date < debt.paidAsOf))
    .sort((a, b) => a.endMonth.localeCompare(b.endMonth)).slice(0, 10);
  if (!open.length) return [];
  const month = entry.date.slice(0, 7);
  const linked = getLinkedDebtPayments(transactions);
  const paidThisMonth = open.map((debt) => (linked.get(debt.id) || []).some((item) => item.transaction.date.startsWith(month)));
  const description = plain(entry.description || '');
  const named = open.map((debt) => description.includes(plain(debt.name).trim()));
  const due = open.map((debt) => instalment(debt, entry.date));
  let best: { mask: number; score: number[] } | null = null;
  for (let mask = 1; mask < 1 << open.length; mask += 1) {
    const members = open.map((_, index) => index).filter((index) => mask & 1 << index);
    const total = members.reduce((sum, index) => sum + due[index], 0);
    if (Math.abs(total - entry.amount) > MATCH_TOLERANCE) continue;
    const score = [members.filter((index) => paidThisMonth[index]).length, -members.filter((index) => named[index]).length,
      members.length, members.reduce((sum, index) => sum + index, 0)];
    const isBetter = !best || score.reduce((order, value, index) => order || value - best!.score[index], 0) < 0;
    if (isBetter) best = { mask, score };
  }
  if (best) return open.filter((_, index) => best!.mask & 1 << index).map((debt) => ({ debtId: debt.id }));
  // Nothing to choose between: with one debt, money from the debt jar pays that debt.
  const isOnlyDebt = debts.filter((debt) => debt.status === 'active' && debt.remainingAmount > 0).length === 1;
  return isOnlyDebt && jarCode === 'DEBT' ? [{ debtId: open[0].id }] : [];
}

/** Links a new entry that did not come through the form, such as a bank notice or a statement import. */
export function linkDebtPayments(transaction: Transaction, jarCode: string | undefined, debts: DebtItem[], transactions: Transaction[]): Transaction {
  if (transaction.debtPayments || transaction.loanId || transaction.cryptoAssetId || !debts.length || !isDebtExpense(transaction, jarCode)) return transaction;
  const current = syncDebtPayments(debts, transactions);
  const debtPayments = resolveDebtPayments(suggestDebtChoices(transaction, jarCode, current, transactions), transaction.amount, transaction.date, current);
  return debtPayments.length ? { ...transaction, debtPayments } : transaction;
}
