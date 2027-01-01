import type { MonthlyCycleSummary, Transaction } from '../types';
import { getFinancialCycleStart, getNextFinancialCycleStart, parseLocalDate, toLocalDateKey } from './monthlyCycle';
import { isLoanPrincipal } from '../../shared/lending';
import { isReservedJar } from './simpleMode';

export interface DashboardPeriod { id: string; start: string; end: string; isCurrent: boolean }
export type DashboardScope = 'all' | 'jars' | 'outside';
export interface DashboardDay { date: string; income: number; expense: number; savings: number; lent?: number; recovered?: number; count: number; transactions: Transaction[] }

/** A display breakdown only: savings remain part of recorded account outflows. */
export function isSavingsContribution(tx: Transaction) {
  if (tx.type !== 'expense') return false;
  if (tx.categoryId) return tx.categoryId === 'default-expense-ffa-savings';
  if (typeof tx.category !== 'string') return false;
  // Support old records without IDs, but never infer savings from jar, icon or description.
  return ['gửi tiết kiệm', 'savings', 'savings deposit'].includes(tx.category.trim().normalize('NFC').replace(/\s+/g, ' ').toLowerCase());
}

/** Saved date prefix, interpreted locally, never converted through UTC. */
export function dashboardDate(value: string): string | null {
  const key = String(value || '').slice(0, 10);
  const parsed = parseLocalDate(key);
  return /^\d{4}-\d{2}-\d{2}$/.test(key) && parsed && toLocalDateKey(parsed) === key ? key : null;
}

function periodForDate(date: Date, resetDay: number): DashboardPeriod {
  const start = getFinancialCycleStart(date, resetDay);
  const end = getNextFinancialCycleStart(start, resetDay);
  end.setDate(end.getDate() - 1);
  return { id: toLocalDateKey(start), start: toLocalDateKey(start), end: toLocalDateKey(end), isCurrent: false };
}

export function getDashboardPeriods(transactions: Transaction[], summaries: MonthlyCycleSummary[], resetDay: number, now = new Date()): DashboardPeriod[] {
  const today = toLocalDateKey(now);
  const current = { ...periodForDate(now, resetDay), isCurrent: true };
  const periods: DashboardPeriod[] = [current];
  // Preserve stored historical boundaries if the reset day has since changed.
  for (const summary of [...summaries].sort((a, b) => b.cycleStart.localeCompare(a.cycleStart))) {
    const start = dashboardDate(summary.cycleStart), end = dashboardDate(summary.cycleEnd);
    if (!start || !end || start > end || end >= current.start || periods.some(row => row.start === start)) continue;
    periods.push({ id: summary.id, start, end, isCurrent: false });
  }
  // Bank-only backdates may have no jar snapshot. They must still be reviewable.
  for (const tx of transactions) {
    const date = dashboardDate(tx.date);
    if (!date || date > today || periods.some(row => date >= row.start && date <= row.end)) continue;
    const period = periodForDate(parseLocalDate(date)!, resetDay);
    // A later reset-day change may make an inferred range overlap an older
    // saved boundary. Fill only the uncovered gap, never count a date twice.
    for (const known of periods) {
      if (known.end < date && known.end >= period.start) {
        const next = parseLocalDate(known.end)!; next.setDate(next.getDate() + 1); period.start = toLocalDateKey(next);
      }
      if (known.start > date && known.start <= period.end) {
        const previous = parseLocalDate(known.start)!; previous.setDate(previous.getDate() - 1); period.end = toLocalDateKey(previous);
      }
    }
    period.id = period.start;
    if (!periods.some(row => row.start === period.start)) periods.push(period);
  }
  return periods.sort((a, b) => b.start.localeCompare(a.start));
}

/** Adds the cycles without any record, so that stepping back never jumps over one. */
export function fillPeriodGaps(periods: DashboardPeriod[], resetDay: number): DashboardPeriod[] {
  const shift = (date: string, days: number) => { const day = parseLocalDate(date)!; day.setDate(day.getDate() + days); return toLocalDateKey(day); };
  const filled: DashboardPeriod[] = [];
  for (const period of periods) { // Newest first.
    for (let end = filled.length ? shift(filled[filled.length - 1].start, -1) : ''; end > period.end && filled.length < 600; end = shift(filled[filled.length - 1].start, -1)) {
      const { start } = periodForDate(parseLocalDate(end)!, resetDay), from = start > period.end ? start : shift(period.end, 1);
      filled.push({ id: from, start: from, end, isCurrent: false });
    }
    filled.push(period);
  }
  return filled;
}

export function isDashboardJarTransaction(tx: Transaction) {
  return Boolean(tx.jarId?.trim() || tx.allocations?.some(allocation => allocation.jarId?.trim()));
}

export function getDashboardTransactions(transactions: Transaction[], period: DashboardPeriod, scope: DashboardScope = 'all', accountId?: string): Transaction[] {
  return transactions.filter(tx => {
    const date = dashboardDate(tx.date);
    if (!date || date < period.start || date > period.end || !Number.isFinite(tx.amount) || tx.amount <= 0
      || (tx.type !== 'income' && tx.type !== 'expense' && !isLoanPrincipal(tx))) return false;
    const inJar = isDashboardJarTransaction(tx);
    if ((scope === 'jars' && !inJar) || (scope === 'outside' && inJar)) return false;
    // undefined = all, '' = cash / account not recorded. Never guess an account
    // from a jar's configured bank details (those are only allocation metadata).
    return accountId === undefined || (tx.bankAccountId || '') === accountId;
  }).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

export function getDashboardDays(transactions: Transaction[], period: DashboardPeriod): DashboardDay[] {
  const byDate = new Map<string, DashboardDay>();
  for (const tx of transactions) {
    const date = dashboardDate(tx.date);
    if (!date || date < period.start || date > period.end || !Number.isFinite(tx.amount) || tx.amount <= 0
      || (tx.type !== 'income' && tx.type !== 'expense' && !isLoanPrincipal(tx))) continue;
    const day = byDate.get(date) || { date, income: 0, expense: 0, savings: 0, count: 0, transactions: [] };
    if (isSavingsContribution(tx)) day.savings += tx.amount;
    if (isLoanPrincipal(tx)) {
      if (tx.loanComponent === 'disbursement') day.lent = (day.lent || 0) + tx.amount;
      else day.recovered = (day.recovered || 0) + tx.amount;
    } else if (tx.type === 'income' || tx.type === 'expense') day[tx.type] += tx.amount;
    day.count++; day.transactions.push(tx); byDate.set(date, day);
  }
  const start = parseLocalDate(period.start), end = parseLocalDate(period.end);
  if (!start || !end || start > end) return [];
  const days: DashboardDay[] = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
    const date = toLocalDateKey(cursor);
    days.push(byDate.get(date) || { date, income: 0, expense: 0, savings: 0, count: 0, transactions: [] });
  }
  return days;
}

/** The precision a calendar cell shows, so a colour never contradicts the number beside it. */
export function roundForCell(amount: number) {
  const step = amount >= 10_000_000 ? 1_000_000 : amount >= 1_000_000 ? 100_000 : amount >= 1000 ? 1000 : 1;
  return Math.round(amount / step) * step;
}

/** What one day of a cycle may cost: the spending jars' money spread evenly, so it does not shift as the cycle goes on. */
export function getDailyGuide(jars: { code: string; budget: number | null }[], period: Pick<DashboardPeriod, 'start' | 'end'>): number | null {
  const spending = jars.filter(jar => !isReservedJar(jar.code));
  const start = parseLocalDate(period.start), end = parseLocalDate(period.end);
  if (!start || !end || spending.some(jar => jar.budget === null)) return null;
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  const exact = spending.reduce((sum, jar) => sum + jar.budget!, 0) / days;
  return exact > 0 ? Math.max(1, roundForCell(exact)) : null;
}

export type DayLevel = 'good' | 'over' | 'high' | 'plain';
/** Only spending from the spending jars is judged: paying a debt or saving is not overspending. */
export function getDayLevel(day: Pick<DashboardDay, 'transactions'>, guide: number | null, reservedJarIds: ReadonlySet<string>): DayLevel {
  if (guide === null) return 'plain';
  const everyday = (jarId?: string) => Boolean(jarId?.trim()) && !reservedJarIds.has(jarId!);
  const spending = day.transactions.filter(tx => tx.type === 'expense' && !isSavingsContribution(tx) && !isLoanPrincipal(tx));
  const level = (amount: number): DayLevel => amount <= 0 ? 'plain' : roundForCell(amount) <= guide ? 'good' : roundForCell(amount) <= guide * 2 ? 'over' : 'high';
  const judged = level(spending.reduce((sum, tx) => sum + (tx.allocations?.length ? tx.allocations.reduce((part, item) => part + (everyday(item.jarId) ? item.amount : 0), 0) : everyday(tx.jarId) ? tx.amount : 0), 0));
  // The cell shows all spending. A big debt payment next to a cheap lunch must not read "20tr, within guide".
  return judged === level(spending.reduce((sum, tx) => sum + tx.amount, 0)) ? judged : 'plain';
}

/** Whole weeks, Monday first, that hold one cycle; null where a day belongs to another cycle. */
export function getCycleGrid(period: Pick<DashboardPeriod, 'start' | 'end'>): (string | null)[] {
  const start = parseLocalDate(period.start), end = parseLocalDate(period.end);
  if (!start || !end || start > end) return [];
  const cells: (string | null)[] = Array((start.getDay() + 6) % 7).fill(null);
  for (const day = new Date(start); day <= end; day.setDate(day.getDate() + 1)) cells.push(toLocalDateKey(day));
  while (cells.length % 7) cells.push(null);
  return cells;
}
