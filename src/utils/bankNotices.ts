import { NOTICE_REFERENCE_PREFIX, type PendingBankNotice } from '../../shared/bankNotice';
import { findPaymentMethodByCode } from '../../shared/banks';
import type { BankAccount, Jar, Transaction, TransactionCategory } from '../types';
import { guessCategory } from './categorySuggestion';
import { getEntryDefaults } from './simpleMode';

const PAIR_MS = 15 * 60_000;
/** Close enough to record a transfer without asking. */
const AUTO_PAIR_MS = 5 * 60_000;
/** Shops whose name already says what was bought. */
const SHOP_HINTS: [RegExp, string][] = [
  [/\b(tap hoa|sieu thi|bach hoa|winmart|co ?op ?mart|lotte mart)\b/, 'default-expense-nec-market'],
  [/\b(petrolimex|xang dau|cay xang|do xang)\b/, 'default-expense-nec-fuel'],
];

export const noticeReference = (id: string) => `${NOTICE_REFERENCE_PREFIX}${id}`;

/** The same payee keeps its name while dates and reference numbers change. */
export const payeeKey = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/đ/g, 'd')
  .replace(/[,;|]/g, ' ').replace(/\S*\d\S*/g, ' ').replace(/[^a-z]+/g, ' ').trim();

/** Words every bank note contains; they do not identify who was paid. */
const NOTE_WORDS = /\b(chuyen|tien|khoan|ck|ckn?|ct|den|tu|toi|cho|thanh|toan|tt|giao|dich|gd|nhanh|napas|qr|ma|so|tai|tk|nhan|mbvcb|ibft|ft|chi|tieu|ca|nhan|thu|nhap|bo|sung)\b/g;
export function payeeName(text: string, holders: string[] = []) {
  let key = ` ${payeeKey(text)} `;
  for (const holder of holders) if (holder.length >= 4) key = key.split(` ${holder} `).join(' ');
  key = key.replace(NOTE_WORDS, ' ').replace(/ +/g, ' ').trim();
  return key.length >= 4 ? key : '';
}

export interface NoticeSuggestion { category: TransactionCategory; sure: boolean }

export function suggestNoticeCategory(notice: PendingBankNotice, transactions: Transaction[], categories: TransactionCategory[], accounts: BankAccount[] = []): NoticeSuggestion | null {
  const find = (tx: Transaction) => categories.find((item) => item.id === tx.categoryId) || categories.find((item) => item.name === tx.category);
  const holders = accounts.map((account) => payeeKey(account.accountHolder));
  const payee = payeeName(notice.description, holders);
  if (payee) {
    const earlier = transactions.filter((tx) => tx.type === notice.direction && !tx.loanId && !tx.cryptoAssetId && !tx.salaryCycleStart && payeeName(tx.description, holders) === payee)
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    for (const tx of earlier) { const category = find(tx); if (category && category.name !== 'Khác') return { category, sure: true }; }
  }
  const shop = notice.direction === 'expense' && SHOP_HINTS.find(([pattern]) => pattern.test(payeeKey(notice.description)));
  const shopCategory = shop && categories.find((item) => item.id === shop[1]);
  if (shopCategory) return { category: shopCategory, sure: true };
  const guess = guessCategory({ type: notice.direction, amount: notice.amount, date: notice.date, time: new Date(notice.receivedAt),
    payee, payeeOf: (tx) => payeeName(tx.description, holders), transactions, categories });
  if (guess) return guess;
  const other = categories.find((item) => item.id === (notice.direction === 'income' ? 'default-income-other' : 'default-expense-nec-other'));
  return other ? { category: other, sure: false } : null;
}

/** Only an unambiguous account is used. */
export function noticeAccount(notice: PendingBankNotice, accounts: BankAccount[]) {
  const tail = notice.accountTail && notice.accountTail.length >= 3 ? notice.accountTail : null;
  const numbered = tail ? accounts.filter((account) => account.accountNumber.replace(/\D/g, '').endsWith(tail)) : [];
  if (numbered.length === 1) return numbered[0];
  const matches = accounts.filter((account) => account.bankCode === notice.bankCode);
  return matches.length === 1 ? matches[0] : undefined;
}

export function noticeWarning(notice: PendingBankNotice, notices: PendingBankNotice[], transactions: Transaction[]): 'recorded' | 'own-transfer' | null {
  if (transactions.some((tx) => tx.type === notice.direction && tx.amount === notice.amount && tx.date === notice.date
    && !tx.bankTransactionId?.startsWith(NOTICE_REFERENCE_PREFIX))) return 'recorded';
  return notices.some((other) => other.direction !== notice.direction && other.amount === notice.amount
    && Math.abs(Date.parse(other.receivedAt) - Date.parse(notice.receivedAt)) <= PAIR_MS) ? 'own-transfer' : null;
}

export interface OwnTransfer { sent: PendingBankNotice; received: PendingBankNotice; from?: BankAccount; to?: BankAccount; auto: boolean }

/** Money leaving one own account and reaching another raises two alerts. They are
 * paired only when neither could belong to a different movement. */
export function findOwnTransfers(notices: PendingBankNotice[], accounts: BankAccount[], transactions: Transaction[]): OwnTransfer[] {
  const gap = (a: PendingBankNotice, b: PendingBankNotice) => Math.abs(Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  const partners = (notice: PendingBankNotice) => notices.filter((other) => other.direction !== notice.direction && other.amount === notice.amount && gap(notice, other) <= PAIR_MS);
  if (accounts.length < 2) return [];
  return notices.filter((notice) => notice.direction === 'expense').flatMap((sent) => {
    const matches = partners(sent);
    if (matches.length !== 1 || partners(matches[0]).length !== 1) return [];
    const received = matches[0];
    const from = noticeAccount(sent, accounts), to = noticeAccount(received, accounts);
    const known = Boolean(from && to && from.id !== to.id);
    // Both alerts naming the same account means at least one of them is mislabelled.
    return [{ sent, received, from, to: known ? to : undefined, auto: known && gap(sent, received) <= AUTO_PAIR_MS
      && [sent, received].every((notice) => noticeWarning(notice, [], transactions) !== 'recorded') }];
  });
}

export function buildTransferTransaction(sent: PendingBankNotice, received: PendingBankNotice, from: BankAccount, to: BankAccount, transactions: Transaction[]): Transaction {
  return { id: noticeTransactionId(sent, transactions), type: 'transfer', jarId: '', amount: sent.amount, bankAccountId: from.id, transferToBankAccountId: to.id,
    category: 'Chuyển khoản nội bộ', date: sent.date, description: 'Chuyển giữa hai tài khoản của tôi', paymentMethodCode: from.bankCode, bankName: from.bankName,
    sourceBankCode: from.bankCode, sourceAccountNumber: from.accountNumber, destinationBankCode: to.bankCode, recipientAccount: to.accountNumber,
    bankTransactionId: `${noticeReference(sent.id)}+${received.id}` };
}

/** The alert's own time lets habit suggestions learn when the money was spent. */
function noticeTransactionId(notice: PendingBankNotice, transactions: Transaction[]) {
  let time = Date.parse(notice.receivedAt);
  const ids = new Set(transactions.map((tx) => tx.id));
  while (ids.has(`tx-${time}`)) time += 1;
  return `tx-${time}`;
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
  return {
    id: noticeTransactionId(notice, transactions), type: notice.direction, amount: notice.amount, jarId: jar?.id || '', bankAccountId: account?.id,
    category: category.name, categoryId: category.id, categoryIcon: category.icon, date: notice.date,
    description: notice.description || (notice.direction === 'income' ? 'Thu nhập bổ sung' : 'Chi tiêu cá nhân'),
    paymentMethodCode: method.code, bankName: method.shortName,
    sourceAccountNumber: account?.accountNumber, bankTransactionId: noticeReference(notice.id),
  };
}
