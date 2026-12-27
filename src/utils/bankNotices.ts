import { NOTICE_REFERENCE_PREFIX, type PendingBankNotice } from '../../shared/bankNotice';
import { findPaymentMethodByCode } from '../../shared/banks';
import type { BankAccount, Jar, Transaction, TransactionCategory } from '../types';
import { suggestExpenseCategory } from './categorySuggestion';
import { getEntryDefaults } from './simpleMode';

const PAIR_MS = 15 * 60_000;
/** Shops whose name already says what was bought. */
const SHOP_HINTS: [RegExp, string][] = [
  [/\b(tap hoa|sieu thi|bach hoa|winmart|co ?op ?mart|lotte mart)\b/, 'default-expense-nec-market'],
  [/\b(petrolimex|xang dau|cay xang|do xang)\b/, 'default-expense-nec-fuel'],
];

export const noticeReference = (id: string) => `${NOTICE_REFERENCE_PREFIX}${id}`;

/** The same payee keeps its name while dates and reference numbers change. */
export const payeeKey = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/đ/g, 'd')
  .replace(/\S*\d\S*/g, ' ').replace(/[^a-z]+/g, ' ').trim();

export function suggestNoticeCategory(notice: PendingBankNotice, transactions: Transaction[], categories: TransactionCategory[]): TransactionCategory | null {
  const find = (tx: Transaction) => categories.find((item) => item.id === tx.categoryId) || (tx.categoryId ? undefined : categories.find((item) => item.name === tx.category));
  const key = payeeKey(notice.description);
  if (key.length >= 4) {
    const earlier = transactions.filter((tx) => tx.type === notice.direction && !tx.loanId && !tx.cryptoAssetId && !tx.salaryCycleStart && payeeKey(tx.description) === key)
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    for (const tx of earlier) { const category = find(tx); if (category && category.name !== 'Khác') return category; }
  }
  if (notice.direction === 'income') return null;
  const shop = SHOP_HINTS.find(([pattern]) => pattern.test(key));
  if (shop) return categories.find((item) => item.id === shop[1]) || null;
  return suggestExpenseCategory({ amount: notice.amount, date: notice.date, transactions, categories, now: new Date(notice.receivedAt) })?.category || null;
}

/** Only an unambiguous account is used. */
export function noticeAccount(notice: PendingBankNotice, accounts: BankAccount[]) {
  const matches = accounts.filter((account) => account.bankCode === notice.bankCode);
  return matches.length === 1 ? matches[0] : undefined;
}

export function noticeWarning(notice: PendingBankNotice, notices: PendingBankNotice[], transactions: Transaction[]): 'recorded' | 'own-transfer' | null {
  if (transactions.some((tx) => tx.type === notice.direction && tx.amount === notice.amount && tx.date === notice.date
    && !tx.bankTransactionId?.startsWith(NOTICE_REFERENCE_PREFIX))) return 'recorded';
  return notices.some((other) => other.direction !== notice.direction && other.amount === notice.amount
    && Math.abs(Date.parse(other.receivedAt) - Date.parse(notice.receivedAt)) <= PAIR_MS) ? 'own-transfer' : null;
}

export function buildNoticeTransaction({ notice, category, account, transactions, eligibleJars, accounts }: {
  notice: PendingBankNotice; category: TransactionCategory; account?: BankAccount; transactions: Transaction[]; eligibleJars: Jar[]; accounts: BankAccount[];
}): Transaction | null {
  const method = findPaymentMethodByCode(account?.bankCode || notice.bankCode);
  // An income needs a real account; an expense also needs to know which bank paid.
  if (!method || (notice.direction === 'income' && !account)) return null;
  const defaults = notice.direction === 'expense' ? getEntryDefaults(category, transactions, eligibleJars, accounts) : null;
  const outsideJars = notice.direction === 'income' || Boolean(account && defaults?.destination === 'bank');
  const jar = outsideJars ? undefined : eligibleJars.find((item) => item.id === defaults?.jarId)
    || eligibleJars.find((item) => item.code === category.jarCode) || eligibleJars[0];
  if (!outsideJars && !jar) return null;
  // The alert's own time lets habit suggestions learn when the money was spent.
  let time = Date.parse(notice.receivedAt);
  const ids = new Set(transactions.map((tx) => tx.id));
  while (ids.has(`tx-${time}`)) time += 1;
  return {
    id: `tx-${time}`, type: notice.direction, amount: notice.amount, jarId: jar?.id || '', bankAccountId: account?.id,
    category: category.name, categoryId: category.id, categoryIcon: category.icon, date: notice.date,
    description: notice.description || (notice.direction === 'income' ? 'Thu nhập bổ sung' : 'Chi tiêu cá nhân'),
    paymentMethodCode: method.code, bankName: method.shortName,
    sourceAccountNumber: account?.accountNumber, bankTransactionId: noticeReference(notice.id),
  };
}
