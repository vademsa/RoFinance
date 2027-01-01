import { useMemo } from 'react';
import { ChevronRight, CreditCard, Plus, QrCode, Wallet } from 'lucide-react';
import type { BankAccount, DebtItem, Jar, MonthlyCycleSummary, Transaction, TransactionCategory } from '../types';
import { loanDescription } from '../../shared/lending';
import { findTransactionCategory } from '../constants/categories';
import { getRuntimePreferences } from '../lib/preferences';
import { useNavigationState } from '../hooks/useNavigationState';
import { deduplicateBankAccounts, getBankAccountBalance } from '../utils/bankAccounts';
import { formatDateVI, formatVND } from '../utils/formatters';
import { buildAnalyticsCycles } from '../utils/analytics';
import { fillPeriodGaps, getDashboardDays, getDashboardPeriods, getDashboardTransactions } from '../utils/dashboard';
import { parseLocalDate, toLocalDateKey } from '../utils/monthlyCycle';
import { getDebtJarGap, getMonthlyDebtNeed } from '../utils/debtFunding';
import { getSpendingAllowance } from '../utils/simpleMode';
import { CategoryIcon } from './CategoryIcon';
import { CycleCalendar } from './CycleCalendar';
import { localizeText } from './TranslationLayer';

interface SimpleOverviewProps {
  jars: Jar[]; jarRegistry: Jar[]; summaries: MonthlyCycleSummary[]; monthlyIncome: number; transactions: Transaction[]; bankAccounts: BankAccount[]; customCategories: TransactionCategory[];
  resetDay: number; isAmountsHidden: boolean;
  onAddTransaction: (date: string, type: 'income' | 'expense') => void;
  onEditTransaction: (transaction: Transaction) => void;
  onManageJars: (jarId?: string) => void; onManageAccounts: () => void; onSetIncome: () => void;
  debts: DebtItem[]; onManageDebts: () => void;
  onViewTransactions: () => void; onShowFull: () => void;
  /** Phone app only. */
  onPayByQr?: () => void;
}

const card = 'min-w-0 rounded-3xl border border-zinc-800 bg-[#121214] p-5';
const focus = 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ';

export function SimpleOverview({ jars, jarRegistry, summaries, monthlyIncome, transactions, bankAccounts, customCategories, resetDay, isAmountsHidden, debts, onManageDebts,
  onAddTransaction, onEditTransaction, onManageJars, onManageAccounts, onSetIncome, onViewTransactions, onShowFull, onPayByQr }: SimpleOverviewProps) {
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
  const [periodId, setPeriodId] = useNavigationState('simple.period', '', 'context');
  const [day, setDay] = useNavigationState('simple.day', '', 'context'); // Empty means today, also after midnight.
  const periods = useMemo(() => fillPeriodGaps(getDashboardPeriods(transactions, summaries, resetDay), resetDay), [transactions, summaries, resetDay, today]);
  const period = periods.find((row) => row.id === periodId) || periods.find((row) => row.isCurrent)!;
  const days = useMemo(() => getDashboardDays(getDashboardTransactions(transactions, period), period), [transactions, period]);
  const cycle = useMemo(() => buildAnalyticsCycles({ jars, jarRegistry, transactions, summaries, monthlyIncome, resetDay }), [jars, jarRegistry, transactions, summaries, monthlyIncome, resetDay, today])
    .find((row) => row.start === period.start && row.end === period.end);
  const selectedDate = day && day >= period.start && day <= period.end ? day : period.isCurrent ? today : period.end;
  const selectedDay = days.find((row) => row.date === selectedDate);
  const dayEntries = [...(selectedDay?.transactions || [])].sort((a, b) => b.id.localeCompare(a.id));
  const daySpent = (selectedDay?.expense || 0) - (selectedDay?.savings || 0);
  const dayTitle = selectedDate === today ? t('Hôm nay', 'Today')
    : new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'vi-VN', { weekday: 'long', day: 'numeric', month: 'long' }).format(parseLocalDate(selectedDate)!);
  const owed = debts.reduce((sum, debt) => sum + (debt.status === 'active' ? debt.remainingAmount : 0), 0);
  const monthlyDebt = getMonthlyDebtNeed(debts);
  const debtGap = getDebtJarGap(jars, debts);
  const nextDue = debts.filter((debt) => debt.status === 'active' && debt.repayment === 'once').map((debt) => debt.endMonth).sort()[0];
  const openJars = (jarId?: string) => { setPeriod('CURRENT'); onManageJars(jarId); };

  return <div data-no-translate="true" data-ui="simple-overview" className="mx-auto max-w-3xl space-y-4" aria-label={t('Tổng quan', 'Overview')}>
    <h1 className="sr-only">{t('Tổng quan', 'Overview')}</h1>
    <section className="simple-hero look-feature relative isolate rounded-3xl p-6 sm:p-8" aria-label={t('Hạn mức hũ còn lại', 'Remaining jar budget')}>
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
        {onPayByQr && <button type="button" onClick={onPayByQr} className={focus + 'simple-hero-secondary inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-5 text-base font-bold'}><QrCode size={20} aria-hidden="true"/>{t('Quét QR trả tiền', 'Pay by QR')}</button>}
      </div>
    </section>

    <section className={card + ' px-4 sm:px-5'} aria-label={t('Lịch giao dịch', 'Transaction calendar')}>
      <CycleCalendar days={days} period={period} periods={periods} cycle={cycle} jarRegistry={jarRegistry} selected={selectedDate} today={today} isAmountsHidden={isAmountsHidden}
        onSelect={(date) => setDay(date === today ? '' : date)} onPeriod={(row) => { setPeriodId(row.isCurrent ? '' : row.id); setDay(''); }}/>
      <div data-ui="calendar-day" className="mt-4 border-t border-zinc-800 pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3"><h2 aria-live="polite" className="text-base font-bold text-white">{dayTitle}</h2>
        <p className="text-sm text-zinc-400">{t('Đã tiêu', 'Spent')} <strong data-metric="today" className="tabular-nums text-zinc-200">{money(daySpent)}</strong></p></div>
      {(selectedDay?.savings || 0) > 0 && <p data-day-savings className="mt-1 text-sm text-zinc-400">{t('Chuyển vào tiết kiệm', 'Transfer to savings')} <strong className="tabular-nums text-zinc-200">{money(selectedDay!.savings)}</strong></p>}
      {dayEntries.length === 0 ? <p className="py-6 text-center text-sm text-zinc-400">{selectedDate > today ? t('Ngày này chưa tới.', 'This day has not come yet.') : selectedDate === today ? t('Hôm nay chưa ghi khoản nào.', 'Nothing recorded today.') : t('Ngày này chưa ghi khoản nào.', 'Nothing recorded on this day.')}</p>
        : <ul className="mt-2">{dayEntries.map((tx) => {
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
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4"><button type="button" onClick={onViewTransactions} className={focus + 'inline-flex min-h-11 items-center gap-1 rounded-xl text-sm font-bold text-indigo-300'}>{t('Xem tất cả giao dịch', 'See all transactions')}<ChevronRight size={16} aria-hidden="true"/></button>
        {selectedDate < today && <button type="button" onClick={() => onAddTransaction(selectedDate, 'expense')} className={focus + 'inline-flex min-h-11 items-center gap-1 rounded-xl text-sm font-bold text-indigo-300'}><Plus size={16} aria-hidden="true"/>{t('Ghi bù ngày này', 'Add to this day')}</button>}</div>
      </div>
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

    <button type="button" data-debt-card onClick={onManageDebts} className={focus + card + ' flex w-full items-center gap-3 text-left hover:bg-zinc-800'}>
      <CreditCard size={20} className="shrink-0 text-indigo-300" aria-hidden="true"/>
      <span className="min-w-0 flex-1 text-sm text-zinc-400">{owed > 0 ? <>{t('Còn nợ', 'Owed')}<strong className="mt-0.5 block text-lg font-black tabular-nums text-white">{money(owed)}</strong>
        {debtGap > 0 ? <span className="mt-0.5 block font-semibold text-amber-300">{t(`Hũ Trả nợ đang thiếu ${money(debtGap)} mỗi tháng`, `Debt jar is short by ${money(debtGap)} a month`)}</span>
          : monthlyDebt > 0 ? <span className="mt-0.5 block">{t(`Mỗi tháng trả ${money(monthlyDebt)}, đã giữ trong hũ`, `${money(monthlyDebt)} a month, reserved in your jar`)}</span>
          : nextDue && <span className="mt-0.5 block">{t(`Phải trả ngày ${formatDateVI(nextDue)}`, `Due on ${formatDateVI(nextDue)}`)}</span>}</>
        : <><strong className="block text-base text-white">{t('Bạn có khoản nợ nào không?', 'Do you have any debts?')}</strong><span className="mt-0.5 block">{t('Thêm vào để app giữ sẵn tiền trả mỗi tháng.', 'Add them and the app reserves each payment.')}</span></>}</span>
      <ChevronRight size={18} className="shrink-0 text-zinc-400" aria-hidden="true"/>
    </button>

    {accounts.length > 0 && <button type="button" onClick={onManageAccounts} className={focus + card + ' flex w-full items-center gap-3 text-left hover:bg-zinc-800'}>
      <Wallet size={20} className="shrink-0 text-indigo-300" aria-hidden="true"/>
      <span className="min-w-0 flex-1 text-sm text-zinc-400">{t('Tiền trong tài khoản', 'Money in accounts')}<strong className="mt-0.5 block text-lg font-black tabular-nums text-white">{money(balance)}</strong></span>
      <ChevronRight size={18} className="shrink-0 text-zinc-400" aria-hidden="true"/>
    </button>}

    <p className="px-2 text-center text-xs leading-relaxed text-zinc-400">{t('Cần biểu đồ ngày, đầu tư hoặc cho vay?', 'Need the daily chart, investments or lending?')}{' '}
      <button type="button" onClick={onShowFull} className={focus + 'min-h-11 font-bold text-indigo-300 underline underline-offset-4'}>{t('Chuyển sang chế độ Đầy đủ', 'Switch to Full mode')}</button></p>
  </div>;
}
