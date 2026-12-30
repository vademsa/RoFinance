import { useMemo } from 'react';
import { ChevronRight, Plus, Wallet } from 'lucide-react';
import type { BankAccount, Jar, Transaction, TransactionCategory } from '../types';
import { isLoanPrincipal, loanDescription } from '../../shared/lending';
import { findTransactionCategory } from '../constants/categories';
import { getRuntimePreferences } from '../lib/preferences';
import { useNavigationState } from '../hooks/useNavigationState';
import { deduplicateBankAccounts, getBankAccountBalance } from '../utils/bankAccounts';
import { formatVND } from '../utils/formatters';
import { toLocalDateKey } from '../utils/monthlyCycle';
import { getSpendingAllowance } from '../utils/simpleMode';
import { CategoryIcon } from './CategoryIcon';
import { localizeText } from './TranslationLayer';

interface SimpleOverviewProps {
  jars: Jar[]; transactions: Transaction[]; bankAccounts: BankAccount[]; customCategories: TransactionCategory[];
  resetDay: number; isAmountsHidden: boolean;
  onAddTransaction: (date: string, type: 'income' | 'expense') => void;
  onEditTransaction: (transaction: Transaction) => void;
  onManageJars: (jarId?: string) => void; onManageAccounts: () => void; onSetIncome: () => void;
  onViewTransactions: () => void; onShowFull: () => void;
}

const card = 'min-w-0 rounded-3xl border border-zinc-800 bg-[#121214] p-5';
const focus = 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ';

export function SimpleOverview({ jars, transactions, bankAccounts, customCategories, resetDay, isAmountsHidden,
  onAddTransaction, onEditTransaction, onManageJars, onManageAccounts, onSetIncome, onViewTransactions, onShowFull }: SimpleOverviewProps) {
  const language = getRuntimePreferences().language;
  const t = (vi: string, en: string) => language === 'en' ? en : vi;
  const [, setPeriod] = useNavigationState('dashboard.period', 'CURRENT', 'context');
  const today = toLocalDateKey(new Date());
  const allowance = getSpendingAllowance(jars, resetDay);
  const { total } = allowance;
  const hasBudget = total.budget > 0;
  const isOver = total.remaining < 0;
  const used = hasBudget ? Math.min(100, Math.max(0, total.spent / total.budget * 100)) : 0;
  const money = (value: number) => formatVND(value, isAmountsHidden);
  const accounts = useMemo(() => deduplicateBankAccounts(bankAccounts), [bankAccounts]);
  const balance = accounts.reduce((sum, account) => sum + getBankAccountBalance(jars, account, transactions), 0);
  const todays = transactions.filter((tx) => tx.date.slice(0, 10) === today && (tx.type !== 'transfer' || isLoanPrincipal(tx)))
    .sort((a, b) => b.id.localeCompare(a.id));
  const spentToday = todays.reduce((sum, tx) => sum + (tx.type === 'expense' ? tx.amount : 0), 0);
  const openJars = (jarId?: string) => { setPeriod('CURRENT'); onManageJars(jarId); };

  return <div data-no-translate="true" data-ui="simple-overview" className="mx-auto max-w-3xl space-y-4" aria-label={t('Tổng quan', 'Overview')}>
    <h1 className="sr-only">{t('Tổng quan', 'Overview')}</h1>
    <section className="simple-hero relative isolate rounded-3xl p-6 sm:p-8" aria-label={t('Hạn mức hũ còn lại', 'Remaining jar budget')}>
      {/* The whole card opens the jars; the two buttons sit above this layer. */}
      <button type="button" onClick={() => openJars()} aria-label={t('Xem các hũ', 'View jars')} className="absolute inset-0 z-10 cursor-pointer rounded-3xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"/>
      <ChevronRight size={22} className="pointer-events-none absolute right-5 top-6 opacity-80 sm:top-8" aria-hidden="true"/>
      <p className="text-sm font-semibold opacity-90">{isOver ? t('Các hũ đã tiêu quá', 'Jars overspent by') : t('Hạn mức hũ còn lại', 'Remaining jar budget')}</p>
      <p data-metric="budget" className="mt-1 break-words text-4xl font-black tabular-nums tracking-tight sm:text-5xl">{money(Math.abs(total.remaining))}</p>
      {hasBudget
        ? <div className="mt-2 space-y-0.5 text-sm leading-relaxed opacity-90">
          {allowance.reserved.jars.length > 0 && <p>{allowance.remaining < 0 ? t('Phần để chi tiêu đã quá', 'Spending part is over by') : t('Trong đó để chi tiêu', 'Of which for spending')} <strong data-metric="allowance">{money(Math.abs(allowance.remaining))}</strong></p>}
          <p data-metric="per-day">{allowance.remaining < 0
            ? t(`Còn ${allowance.daysLeft} ngày nữa mới sang chu kỳ mới.`, `${allowance.daysLeft} days until the next cycle.`)
            : t(`Khoảng ${money(allowance.perDay)} mỗi ngày · còn ${allowance.daysLeft} ngày`, `About ${money(allowance.perDay)} a day · ${allowance.daysLeft} days left`)}</p></div>
        : <p className="mt-2 text-sm leading-relaxed opacity-90">{t('Nhập thu nhập tháng này để biết bạn còn tiêu được bao nhiêu.', 'Enter this month’s income to see what you can spend.')}</p>}
      {hasBudget && !isAmountsHidden && <div aria-hidden="true" className="simple-hero-track mt-4 h-2 overflow-hidden rounded-full"><div className="simple-hero-fill h-full rounded-full" style={{ width: `${used}%` }}/></div>}
      <div className="pointer-events-none relative z-20 mt-6 flex flex-wrap gap-3 [&>button]:pointer-events-auto">
        <button type="button" onClick={() => onAddTransaction(today, 'expense')} className={focus + 'simple-hero-primary inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-2xl px-5 text-base font-bold'}><Plus size={20} aria-hidden="true"/>{t('Ghi chi', 'Add expense')}</button>
        <button type="button" onClick={() => hasBudget ? onAddTransaction(today, 'income') : onSetIncome()} className={focus + 'simple-hero-secondary inline-flex min-h-12 flex-1 items-center justify-center rounded-2xl px-5 text-base font-bold'}>{hasBudget ? t('Ghi thu', 'Add income') : t('Nhập thu nhập', 'Enter income')}</button>
      </div>
    </section>

    <section className={card} aria-label={t('Hôm nay', 'Today')}>
      <div className="flex items-baseline justify-between gap-3"><h2 className="text-base font-bold text-white">{t('Hôm nay', 'Today')}</h2>
        <p className="text-sm text-zinc-400">{t('Đã tiêu', 'Spent')} <strong data-metric="today" className="tabular-nums text-zinc-200">{money(spentToday)}</strong></p></div>
      {todays.length === 0 ? <p className="py-6 text-center text-sm text-zinc-400">{t('Hôm nay chưa ghi khoản nào.', 'Nothing recorded today.')}</p>
        : <ul className="mt-2">{todays.map((tx) => {
          const category = findTransactionCategory(tx.category, tx.type === 'income' ? 'income' : 'expense', undefined, customCategories, tx.categoryId);
          const name = loanDescription(tx, language === 'en') || (tx.categoryId?.startsWith('custom-') || category?.isCustom ? tx.category : localizeText(tx.category, language));
          const isIn = tx.type === 'income' || tx.loanComponent === 'principal';
          return <li key={tx.id}><button type="button" onClick={() => onEditTransaction(tx)} aria-label={`${t('Sửa', 'Edit')} ${name} ${money(tx.amount)}`}
            className={focus + 'flex min-h-14 w-full items-center gap-3 rounded-2xl px-1 text-left hover:bg-zinc-800'}>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-indigo-300"><CategoryIcon name={tx.categoryIcon || category?.icon || 'tag'} className="h-5 w-5"/></span>
            <span className="min-w-0 flex-1 break-words text-sm font-semibold text-zinc-200">{name}</span>
            <span className={'shrink-0 text-sm font-bold tabular-nums ' + (isIn ? 'text-emerald-400' : 'text-white')}>{isAmountsHidden ? money(0) : (isIn ? '+' : '−') + money(tx.amount)}</span>
          </button></li>;
        })}</ul>}
      <button type="button" onClick={onViewTransactions} className={focus + 'mt-1 inline-flex min-h-11 items-center gap-1 rounded-xl text-sm font-bold text-indigo-300'}>{t('Xem tất cả giao dịch', 'See all transactions')}<ChevronRight size={16} aria-hidden="true"/></button>
    </section>

    {total.jars.length > 0 && <section className={card} aria-label={t('Các hũ', 'Jars')}>
      {[{ title: t('Hũ chi tiêu', 'Spending jars'), group: allowance }, { title: t('Để dành, đầu tư, trả nợ', 'Savings, investing, debt'), group: allowance.reserved }].map(({ title, group }, index) => group.jars.length > 0 && <div key={title} className={index > 0 ? 'mt-5 border-t border-zinc-800 pt-4' : ''}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3"><h2 className="text-base font-bold text-white">{title}</h2>
          <p className="text-sm text-zinc-400">{group.remaining < 0 ? t('Quá', 'Over') : t('Còn', 'Left')} <strong className="tabular-nums text-zinc-200">{money(Math.abs(group.remaining))}</strong></p></div>
        <ul className="mt-3 space-y-1">{group.jars.map((jar) => {
          const rest = jar.targetBudget - jar.currentSpent;
          const ratio = jar.targetBudget > 0 ? Math.min(100, jar.currentSpent / jar.targetBudget * 100) : jar.currentSpent > 0 ? 100 : 0;
          return <li key={jar.id}><button type="button" onClick={() => openJars(jar.id)} className={focus + 'grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-2xl px-1 py-2 text-left hover:bg-zinc-800'}>
            <span className="break-words text-sm font-semibold text-zinc-200">{localizeText(jar.name, language)}</span>
            <span className={'text-sm font-bold tabular-nums ' + (rest < 0 ? 'text-rose-400' : 'text-white')}>{rest < 0 ? t('Quá', 'Over') : t('Còn', 'Left')} {money(Math.abs(rest))}</span>
            {!isAmountsHidden && <span aria-hidden="true" className="col-span-2 h-1.5 overflow-hidden rounded-full bg-zinc-700"><span className="block h-full rounded-full" style={{ width: `${ratio}%`, background: rest < 0 ? '#fb7185' : 'var(--color-indigo-500)' }}/></span>}
          </button></li>;
        })}</ul></div>)}
      <button type="button" onClick={() => openJars()} className={focus + 'mt-1 inline-flex min-h-11 items-center gap-1 rounded-xl text-sm font-bold text-indigo-300'}>{t('Quản lý hũ', 'Manage jars')}<ChevronRight size={16} aria-hidden="true"/></button>
    </section>}

    {accounts.length > 0 && <button type="button" onClick={onManageAccounts} className={focus + card + ' flex w-full items-center gap-3 text-left hover:bg-zinc-800'}>
      <Wallet size={20} className="shrink-0 text-indigo-300" aria-hidden="true"/>
      <span className="min-w-0 flex-1 text-sm text-zinc-400">{t('Tiền trong tài khoản', 'Money in accounts')}<strong className="mt-0.5 block text-lg font-black tabular-nums text-white">{money(balance)}</strong></span>
      <ChevronRight size={18} className="shrink-0 text-zinc-400" aria-hidden="true"/>
    </button>}

    <p className="px-2 text-center text-xs leading-relaxed text-zinc-400">{t('Cần lịch, biểu đồ ngày, đầu tư hoặc cho vay?', 'Need the calendar, daily chart, investments or lending?')}{' '}
      <button type="button" onClick={onShowFull} className={focus + 'min-h-11 font-bold text-indigo-300 underline underline-offset-4'}>{t('Chuyển sang chế độ Đầy đủ', 'Switch to Full mode')}</button></p>
  </div>;
}
