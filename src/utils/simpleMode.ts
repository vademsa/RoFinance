import type { BankAccount, Jar, Transaction, TransactionCategory } from '../types';
import type { JarPlanDefinition } from '../constants/jarPlans';
import { applyCurrentCycleSpending, getFinancialCycleStart, getNextFinancialCycleStart, parseLocalDate, setJarCycleAllocation, toLocalDateKey } from './monthlyCycle';
import { allocateWholeUnits, switchJarPlan } from './jarPlans';

/** Money set aside for safety, investing or debt is never offered as spending money. */
const RESERVED_JAR_CODES = new Set(['SAFE', 'FFA', 'DEBT']);
export const isReservedJar = (code: string) => RESERVED_JAR_CODES.has(code);
const HISTORY_DAYS = 90;

export interface JarTotals { jars: Jar[]; budget: number; spent: number; remaining: number }
export interface SpendingAllowance {
  /** Every jar: the same figure Full mode and the jars page show. */
  total: JarTotals;
  reserved: JarTotals;
  jars: Jar[];
  budget: number;
  spent: number;
  remaining: number;
  /** Includes today. */
  daysLeft: number;
  /** Rounded down to whole thousands: it is a guide, not a balance. */
  perDay: number;
}

const sumJars = (jars: Jar[]): JarTotals => {
  const budget = jars.reduce((sum, jar) => sum + jar.targetBudget, 0);
  const spent = jars.reduce((sum, jar) => sum + jar.currentSpent, 0);
  return { jars, budget, spent, remaining: budget - spent };
};

export function getSpendingAllowance(jars: Jar[], resetDay: number, now = new Date()): SpendingAllowance {
  const spendable = sumJars(jars.filter((jar) => !isReservedJar(jar.code)));
  const end = getNextFinancialCycleStart(getFinancialCycleStart(now, resetDay), resetDay);
  const today = parseLocalDate(toLocalDateKey(now))!;
  const daysLeft = Math.max(1, Math.round((end.getTime() - today.getTime()) / 86_400_000));
  const perDay = Math.max(0, Math.floor(spendable.remaining / daysLeft));
  return { ...spendable, total: sumJars(jars), reserved: sumJars(jars.filter((jar) => isReservedJar(jar.code))), daysLeft, perDay: perDay >= 1000 ? Math.floor(perDay / 1000) * 1000 : perDay };
}

/** Ordinary expenses typed by the user, newest first. */
function personalExpenses(transactions: Transaction[]) {
  return transactions
    .filter((tx) => tx.type === 'expense' && !tx.loanId && !tx.cryptoAssetId && !tx.salaryCycleStart)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

const isSameCategory = (tx: Transaction, category: { id?: string; name: string }) =>
  tx.categoryId && category.id ? tx.categoryId === category.id : tx.category === category.name;

export function getFrequentCategories(transactions: Transaction[], categories: TransactionCategory[], limit: number, now = new Date()) {
  const oldest = new Date(now);
  oldest.setDate(oldest.getDate() - HISTORY_DAYS);
  const oldestKey = toLocalDateKey(oldest);
  const byId = new Map(categories.map((category) => [category.id, category]));
  const byName = new Map([...categories].reverse().map((category) => [category.name, category]));
  const counts = new Map<TransactionCategory, number>();
  for (const tx of personalExpenses(transactions)) {
    if (tx.date < oldestKey) break;
    const category = (tx.categoryId && byId.get(tx.categoryId)) || byName.get(tx.category);
    // "Other" is what people pick when they give up; it stays reachable in the full list.
    if (category && category.name !== 'Khác') counts.set(category, (counts.get(category) || 0) + 1);
  }
  const used = [...counts].sort((a, b) => b[1] - a[1]).map(([category]) => category);
  return [...used, ...categories.filter((category) => !counts.has(category) && category.name !== 'Khác')].slice(0, limit);
}

export interface EntryDefaults { destination: 'jar' | 'bank'; jarId: string; accountId: string }

/** Where this category was recorded last time. Records whose real account is
 * unknown are skipped instead of guessed. */
export function getEntryDefaults(category: { id?: string; name: string }, transactions: Transaction[], eligibleJars: Jar[], accounts: BankAccount[]): EntryDefaults | null {
  const jarIds = new Set(eligibleJars.map((jar) => jar.id));
  const accountIds = new Set(accounts.map((account) => account.id));
  for (const tx of personalExpenses(transactions)) {
    if (!isSameCategory(tx, category)) continue;
    const accountId = tx.bankAccountId
      ? accountIds.has(tx.bankAccountId) ? tx.bankAccountId : ''
      : !tx.paymentMethodCode || tx.paymentMethodCode === 'CASH' ? 'CASH' : '';
    if (!accountId) continue;
    if (!tx.jarId) {
      if (accountId !== 'CASH') return { destination: 'bank', jarId: '', accountId };
      continue;
    }
    if (jarIds.has(tx.jarId)) return { destination: 'jar', jarId: tx.jarId, accountId };
  }
  return null;
}

/** First setup of an empty account: plan, income and cycle are applied together. */
export function buildWelcomeSetup({ jars, archivedJars, plan, income, resetDay, now = new Date() }: {
  jars: Jar[]; archivedJars: Jar[]; plan: JarPlanDefinition; income: number; resetDay: number; now?: Date;
}) {
  const switched = switchJarPlan({ currentJars: jars, archivedJars, targetPlan: plan, transactions: [], resetDay, now });
  const amounts = allocateWholeUnits(income, switched.activeJars.map((jar) => jar.percentage));
  return {
    jars: applyCurrentCycleSpending(switched.activeJars.map((jar, index) => setJarCycleAllocation(jar, amounts[index])), [], resetDay, now),
    archivedJars: switched.archivedJars,
    activeCycleStart: toLocalDateKey(getFinancialCycleStart(now, resetDay)),
  };
}
