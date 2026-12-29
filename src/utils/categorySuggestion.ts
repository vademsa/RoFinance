import type { Transaction, TransactionCategory } from '../types';
import { parseLocalDate, toLocalDateKey } from './monthlyCycle';

const WINDOW_MINUTES = 45;
const HISTORY_DAYS = 90;
const MIN_DAYS = 3;
const MIN_DAYS_SAME_AMOUNT = 2;
const MIN_SHARE = 0.6;
/** Amounts a little outside the usual range still belong to the same habit. */
const RANGE_TOLERANCE = 0.3;
const DAY_MINUTES = 24 * 60;

export interface CategorySuggestion {
  category: TransactionCategory;
  /** Earliest and latest matching entry times, as HH:mm. */
  from: string;
  to: string;
}

/** Manually entered records carry their save time in the ID (`tx-<epoch ms>`).
 * Backdated entries are ignored: their save time says nothing about the habit. */
export function getEntryTime(transaction: Transaction): Date | null {
  const match = /^tx-(\d{13})$/.exec(transaction.id);
  if (!match) return null;
  const time = new Date(Number(match[1]));
  return toLocalDateKey(time) === transaction.date.slice(0, 10) ? time : null;
}

const clock = (minutes: number) => {
  const value = (minutes + DAY_MINUTES) % DAY_MINUTES;
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
};

/** Suggest the expense category usually recorded around this time of day.
 * An entered amount must also fit what that category normally costs. */
export function suggestExpenseCategory({ amount, date, transactions, categories, now }: {
  amount: number; date: string; transactions: Transaction[]; categories: TransactionCategory[]; now: Date;
}): CategorySuggestion | null {
  if (date !== toLocalDateKey(now)) return null;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const oldest = parseLocalDate(date)!;
  oldest.setDate(oldest.getDate() - HISTORY_DAYS);
  const oldestKey = toLocalDateKey(oldest);
  const byId = new Map(categories.map((category) => [category.id, category]));
  const byName = new Map(categories.map((category) => [category.name, category]));
  const habits = new Map<string, { category: TransactionCategory; entries: { day: string; amount: number; offset: number }[] }>();

  for (const transaction of transactions) {
    if (transaction.type !== 'expense' || transaction.date < oldestKey ||
      transaction.loanId || transaction.cryptoAssetId || transaction.salaryCycleStart) continue;
    const time = getEntryTime(transaction);
    if (!time || time > now) continue;
    // Signed distance around midnight, so 23:50 and 00:10 are 20 minutes apart.
    const offset = ((time.getHours() * 60 + time.getMinutes() - nowMinutes + DAY_MINUTES * 1.5) % DAY_MINUTES) - DAY_MINUTES / 2;
    if (Math.abs(offset) > WINDOW_MINUTES) continue;
    const category = transaction.categoryId ? byId.get(transaction.categoryId) : byName.get(transaction.category);
    if (!category) continue;
    const habit = habits.get(category.id) || { category, entries: [] };
    habit.entries.push({ day: transaction.date.slice(0, 10), amount: transaction.amount, offset });
    habits.set(category.id, habit);
  }

  const days = (entries: { day: string }[]) => new Set(entries.map((entry) => entry.day)).size;
  const candidates = [...habits.values()].flatMap(({ category, entries }) => {
    const same = amount > 0 ? days(entries.filter((entry) => entry.amount === amount)) : 0;
    if (amount > 0) {
      const amounts = entries.map((entry) => entry.amount);
      if (amount < Math.min(...amounts) * (1 - RANGE_TOLERANCE) || amount > Math.max(...amounts) * (1 + RANGE_TOLERANCE)) return [];
    }
    const total = days(entries);
    // The exact amount is much stronger evidence than the time alone.
    return [{ category, entries, reliable: total >= MIN_DAYS || same >= MIN_DAYS_SAME_AMOUNT, score: total + same * 3 }];
  }).sort((left, right) => right.score - left.score);
  const best = candidates[0];
  if (!best?.reliable || best.score / candidates.reduce((sum, item) => sum + item.score, 0) < MIN_SHARE) return null;
  const offsets = best.entries.map((entry) => entry.offset);
  return { category: best.category, from: clock(nowMinutes + Math.min(...offsets)), to: clock(nowMinutes + Math.max(...offsets)) };
}

const GUESS_DAYS = 180;
/** Placeholder categories say nothing about what was bought. */
const UNINFORMATIVE = new Set(['Khác', 'Chi tiêu ngân hàng', 'Thu nhập khác']);
/** Everyday spending for someone without a history yet: [from, to, min, max, category id]. */
const EVERYDAY: [number, number, number, number, string][] = [
  [6 * 60, 9 * 60 + 30, 8_000, 60_000, 'default-expense-nec-breakfast'],
  [10 * 60 + 45, 13 * 60 + 30, 20_000, 100_000, 'default-expense-nec-lunch'],
  [18 * 60 + 30, 21 * 60, 25_000, 200_000, 'default-expense-nec-dinner'],
];
/** Fuel is paid in round notes, usually on the way home. */
const isFuelStop = (minutes: number, amount: number) => minutes >= 17 * 60 + 45 && minutes <= 18 * 60 + 30 && [50_000, 60_000, 70_000, 80_000, 100_000].includes(amount);

/** Best guess from payee, amount and time together. Unlike suggestExpenseCategory it
 * accepts weak evidence, so use it only where the person confirms every entry. */
export function guessCategory({ type, amount, date, time, payee, payeeOf, transactions, categories }: {
  type: 'income' | 'expense'; amount: number; date: string; time: Date | null; payee: string; payeeOf: (transaction: Transaction) => string;
  transactions: Transaction[]; categories: TransactionCategory[];
}): { category: TransactionCategory; sure: boolean } | null {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const byName = new Map(categories.map((category) => [category.name, category]));
  const minutes = time ? time.getHours() * 60 + time.getMinutes() : null;
  const today = parseLocalDate(date)?.getTime();
  if (!today) return null;
  const scores = new Map<TransactionCategory, number>();
  const learned = new Map<TransactionCategory, number>();
  const add = (category: TransactionCategory | undefined, score: number) => { if (category) scores.set(category, (scores.get(category) || 0) + score); };
  for (const tx of transactions) {
    if (tx.type !== type || !(tx.amount > 0) || tx.loanId || tx.cryptoAssetId || tx.salaryCycleStart || UNINFORMATIVE.has(tx.category)) continue;
    const day = parseLocalDate(tx.date.slice(0, 10))?.getTime();
    if (!day || day > today || today - day > GUESS_DAYS * 86_400_000) continue;
    const category = (tx.categoryId ? byId.get(tx.categoryId) : undefined) || byName.get(tx.category);
    const recency = 0.5 ** ((today - day) / 86_400_000 / 60);
    const near = Math.exp(-Math.abs(Math.log(tx.amount / amount)) / 0.25) * (tx.amount === amount ? 1.5 : 1);
    const at = getEntryTime(tx);
    // An unknown time is weak support, neither proof nor contradiction.
    let habit = 0.5;
    if (at && minutes !== null) {
      const gap = Math.abs(at.getHours() * 60 + at.getMinutes() - minutes);
      habit = Math.exp(-((Math.min(gap, DAY_MINUTES - gap) / 60) ** 2));
    }
    const score = recency * (near * habit + (payee && payeeOf(tx) === payee ? 4 : 0));
    add(category, score);
    if (category) learned.set(category, (learned.get(category) || 0) + score);
  }
  if (type === 'expense' && minutes !== null) {
    if (isFuelStop(minutes, amount)) add(byId.get('default-expense-nec-fuel'), 0.8);
    for (const [from, to, min, max, id] of EVERYDAY) if (minutes >= from && minutes <= to && amount >= min && amount <= max) add(byId.get(id), 0.4);
  }
  const [best] = [...scores].sort((left, right) => right[1] - left[1]);
  if (!best || best[1] < 0.25) return null;
  // On real entries a clear winner was right about three times in four, others one in three.
  return { category: best[0], sure: (learned.get(best[0]) || 0) >= 0.5 && best[1] / [...scores.values()].reduce((sum, score) => sum + score, 0) >= MIN_SHARE };
}
