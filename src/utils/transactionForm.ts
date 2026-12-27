import type { Jar, MonthlyCycleSummary, Transaction } from '../types';
import { getHistoricalSummaryForDate } from './historicalBalances';
import { getFinancialCycleStart, parseLocalDate, toLocalDateKey } from './monthlyCycle';

/** Budget capacity, not money in a bank account. Editing releases the old use
 * only when it belongs to this same jar and salary cycle. */
export function getTransactionJarMaximum(jar: Jar | undefined, date: string, resetDay: number,
  summaries: MonthlyCycleSummary[], previous?: Transaction | null, now = new Date()): number | null {
  const parsed = parseLocalDate(date);
  if (!jar || !parsed || toLocalDateKey(parsed) !== date) return null;
  const cycle = toLocalDateKey(getFinancialCycleStart(parsed, resetDay));
  const current = toLocalDateKey(getFinancialCycleStart(now, resetDay));
  if (cycle > current) return null;
  const snapshot = cycle < current
    ? getHistoricalSummaryForDate(summaries, date, resetDay)?.jarBreakdown?.find(item => item.jarId === jar.id && !item.isArchived)
    : undefined;
  if (cycle < current && !snapshot) return null;
  const available = snapshot ? snapshot.availableBudget : jar.targetBudget;
  const used = snapshot ? snapshot.spent : jar.currentSpent;
  const previousDate = previous && parseLocalDate(previous.date);
  const releasesOldUse = previous && previousDate && previous.jarId === jar.id &&
    (previous.type === 'expense' || previous.type === 'transfer' && !previous.loanId && !previous.transferToBankAccountId) &&
    toLocalDateKey(getFinancialCycleStart(previousDate, resetDay)) === cycle;
  const remaining = available - used + (releasesOldUse ? previous.amount : 0);
  return Number.isFinite(remaining) ? Math.max(0, Math.round(remaining * 100) / 100) : null;
}
