import React, { useMemo, useState } from 'react';
import { useNavigationState } from '../hooks/useNavigationState';
import { isLoanPrincipal, loanTransactionLabel, loanDescription } from '../../shared/lending';
import { ArrowDownLeft, ArrowUpRight, Building2, ChevronLeft, ChevronRight, HandCoins, QrCode, Pencil, Plus, Wallet } from 'lucide-react';
import { FlowChart } from './FlowChart';
import type { BankAccount, Jar, MonthlyCycleSummary, Transaction, TransactionCategory, SafetyInvestment } from '../types';
import { getSafetyFundPrincipal } from '../utils/safetyInvestments';
import { buildAnalyticsCycles } from '../utils/analytics';
import { deduplicateBankAccounts, getBankAccountBalance } from '../utils/bankAccounts';
import { fillPeriodGaps, getDashboardDays, getDashboardPeriods, getDashboardTransactions, isDashboardJarTransaction, isSavingsContribution, type DashboardScope } from '../utils/dashboard';
import { parseLocalDate, toLocalDateKey } from '../utils/monthlyCycle';
import { isReservedJar } from '../utils/simpleMode';
import { formatDateVI, formatShortVND, formatVND } from '../utils/formatters';
import { getRuntimePreferences } from '../lib/preferences';
import { CategoryIcon } from './CategoryIcon';
import { CycleCalendar } from './CycleCalendar';
import { findTransactionCategory } from '../constants/categories';
import { localizeText } from './TranslationLayer';

interface OverviewDashboardProps {
  safetyInvestments?: SafetyInvestment[];
  jars: Jar[]; jarRegistry: Jar[]; transactions: Transaction[]; bankAccounts: BankAccount[];
  summaries: MonthlyCycleSummary[]; monthlyIncome: number; resetDay: number; customCategories: TransactionCategory[];
  isAmountsHidden: boolean; onManageJars: (jarId?: string) => void; onManageAccounts: () => void;
  onAddTransaction: (date: string, type: 'income' | 'expense') => void; onEditTransaction: (transaction: Transaction) => void;
  onRecordLoan?: (date: string) => void;
  /** Phone app only. */
  onPayByQr?: () => void;
}

const card = 'min-w-0 rounded-2xl border border-zinc-800 bg-[#121214]';
const button = 'inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40';
const select = 'min-h-11 min-w-0 rounded-xl border border-zinc-700 bg-[#121214] px-3 py-2 text-base text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 sm:text-xs';
const PAGE_SIZE = 5;

export function OverviewDashboard({ jars, jarRegistry, transactions, bankAccounts, summaries, monthlyIncome, resetDay, customCategories, safetyInvestments = [],
  isAmountsHidden, onManageJars, onManageAccounts, onAddTransaction, onEditTransaction, onRecordLoan, onPayByQr }: OverviewDashboardProps) {
  const language = getRuntimePreferences().language;
  const t = (vi: string, en: string) => language === 'en' ? en : vi;
  const today = toLocalDateKey(new Date());
  const [periodId, setPeriodId] = useNavigationState('dashboard.period', 'CURRENT', 'context');
  const [scope, setScope] = useNavigationState<DashboardScope>('dashboard.scope', 'all', 'context');
  const [account, setAccount] = useNavigationState('dashboard.account', 'ALL', 'context');
  const [dayDraft, setDayDraft] = useNavigationState('dashboard.day', '', 'context');
  const [pageDraft, setPageDraft] = useNavigationState('dashboard.page', { key: '', page: 0 }, 'context');
  const periods = useMemo(() => fillPeriodGaps(getDashboardPeriods(transactions, summaries, resetDay), resetDay), [transactions, summaries, resetDay, today]);
  const period = periods.find(row => periodId === 'CURRENT' ? row.isCurrent : row.id === periodId) || periods.find(row => row.isCurrent)!;
  const accounts = useMemo(() => deduplicateBankAccounts(bankAccounts), [bankAccounts]);
  const selectedAccount = account === 'ALL' || account === 'NONE' || accounts.some(row => `account:${row.id}` === account) ? account : 'ALL';
  const filtered = useMemo(() => getDashboardTransactions(transactions, period, scope,
    selectedAccount === 'ALL' ? undefined : selectedAccount === 'NONE' ? '' : selectedAccount.slice(8)), [transactions, period, scope, selectedAccount]);
  const days = useMemo(() => getDashboardDays(filtered, period), [filtered, period]);
  const income = days.reduce((sum, day) => sum + day.income, 0);
  const expense = days.reduce((sum, day) => sum + day.expense, 0);
  const savings = days.reduce((sum, day) => sum + day.savings, 0);
  const selectedDate = dayDraft >= period.start && dayDraft <= period.end ? dayDraft : period.end < today ? period.end : today;
  const selectedDay = days.find(day => day.date === selectedDate);
  const dailyTransactions = selectedDay?.transactions || [];
  const pageKey = `${period.id}/${selectedDate}/${scope}/${selectedAccount}`;
  const pages = Math.max(1, Math.ceil(dailyTransactions.length / PAGE_SIZE));
  const page = Math.min(pageDraft.key === pageKey ? pageDraft.page : 0, pages - 1);
  const analyticsCycles = useMemo(() => buildAnalyticsCycles({ jars, jarRegistry, transactions, summaries, monthlyIncome, resetDay }),
    [jars, jarRegistry, transactions, summaries, monthlyIncome, resetDay, today]);
  // Only jar budget snapshots are reused. AnalyticsCycle.income is an allocation
  // baseline, NOT the transaction income displayed by this dashboard.
  const budgetCycle = analyticsCycles.find(row => row.start === period.start && row.end === period.end);
  const budgetRows = budgetCycle?.jars || [];
  const budgetsKnown = budgetRows.length > 0 && budgetRows.every(row => row.budget !== null);
  const remaining = budgetsKnown ? budgetRows.reduce((sum, row) => sum + row.budget! - row.spent, 0) : null;
  // The same split Simple mode shows, so both screens explain one figure.
  const spendable = budgetsKnown && budgetRows.some(row => isReservedJar(row.code)) ? budgetRows.reduce((sum, row) => sum + (isReservedJar(row.code) ? 0 : row.budget! - row.spent), 0) : null;
  const bankBalance = accounts.reduce((sum, row) => sum + getBankAccountBalance(jars, row, transactions), 0);
  const needsReconciliation = accounts.some(row => row.balanceReconciled === false);
  const locale = language === 'en' ? 'en-US' : 'vi-VN';
  const fullDate = (date: string) => new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(parseLocalDate(date)!);
  const dateRange = `${formatDateVI(period.start)} – ${formatDateVI(period.end)}`;
  // Today is stored as "no choice", so a page left open overnight moves on to the new day.
  const changeDate = (date: string) => { setDayDraft(date === today ? '' : date); setPageDraft({ key: '', page: 0 }); };
  const changePeriod = (id: string) => {
    setPeriodId(id);
    const next = periods.find(row => id === 'CURRENT' ? row.isCurrent : row.id === id)!;
    const date = next.isCurrent ? today : next.end;
    changeDate(date);
  };
  const chartData = days.map(day => ({ ...day, label: `${day.date.slice(8)}/${day.date.slice(5, 7)}` }));
  const needsAttention = (row: typeof budgetRows[number]) => row.budget !== null && row.spent > 0 && row.spent >= row.budget;
  const visibleJars = [...budgetRows].sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a))).slice(0, 4);

  return <div data-no-translate="true" className="space-y-4" aria-label={t('Tổng quan tài chính', 'Financial overview')}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-xl font-black tracking-tight text-white sm:text-2xl">{t('Tổng quan', 'Overview')}</h1>
        <p className="mt-1 text-xs text-zinc-400">{t('Tình hình thu chi trong chu kỳ của bạn', 'Your recorded cash flow this financial cycle')}</p></div>
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
        <label className="sr-only" htmlFor="dashboard-cycle">{t('Chu kỳ tổng quan', 'Overview cycle')}</label>
        <select id="dashboard-cycle" className={select + ' w-full sm:w-auto sm:max-w-72'} value={period.isCurrent ? 'CURRENT' : period.id} onChange={event => changePeriod(event.target.value)}>
          {periods.map(row => <option key={row.id} value={row.isCurrent ? 'CURRENT' : row.id}>{row.isCurrent ? t('Hiện tại · ', 'Current · ') : ''}{formatDateVI(row.start)} – {formatDateVI(row.end)}</option>)}
        </select>
        <button type="button" disabled={selectedDate > today} title={formatDateVI(selectedDate)} className={button + ' flex-1 border-indigo-500 bg-indigo-600 text-white hover:bg-indigo-500 sm:flex-none'} onClick={() => onAddTransaction(selectedDate, 'expense')}><Plus size={15} aria-hidden="true"/>{t('Ghi chi', 'Add expense')}</button>
        <button type="button" disabled={selectedDate > today} title={formatDateVI(selectedDate)} className={button + ' flex-1 sm:flex-none'} onClick={() => onAddTransaction(selectedDate, 'income')}><Plus size={15} aria-hidden="true"/>{t('Ghi thu', 'Add income')}</button>
        {onRecordLoan && <button type="button" disabled={selectedDate > today} title={t('Ghi khoản cho vay · ', 'Record lending · ') + formatDateVI(selectedDate)} className={button + ' flex-1 sm:flex-none'} onClick={() => onRecordLoan(selectedDate)}><HandCoins size={15} aria-hidden="true"/>{t('Ghi nợ', 'Record loan')}</button>}
        {onPayByQr && <button type="button" className={button + ' w-full sm:w-auto'} onClick={onPayByQr}><QrCode size={15} aria-hidden="true"/>{t('Quét QR trả tiền', 'Pay by QR')}</button>}
      </div>
    </div>

    <section aria-label={t('Tóm tắt chu kỳ', 'Cycle summary')} className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
      <div data-ui="remaining-budget-card" className={card + ' look-feature relative col-span-2 border-indigo-500/40 p-4 transition-colors hover:border-indigo-500/70 sm:p-5'}>
        <p className="flex items-center gap-2 text-sm font-semibold text-zinc-200"><Wallet size={18} className="shrink-0 text-indigo-300" aria-hidden="true"/>{t('Hạn mức hũ còn lại', 'Remaining jar budget')}</p>
        <p className="mt-2 break-words font-mono text-3xl font-black leading-tight tracking-tight text-white sm:text-4xl" data-metric="budget">{isAmountsHidden ? formatVND(0, true) : remaining === null ? '—' : formatVND(remaining)}</p>
        {spendable !== null && <p className="mt-2 text-sm text-zinc-300">{spendable < 0 ? t('Phần để chi tiêu đã quá', 'Spending part is over by') : t('Trong đó để chi tiêu', 'Of which for spending')} <strong data-metric="allowance" className="text-white">{formatVND(Math.abs(spendable), isAmountsHidden)}</strong></p>}
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">{remaining === null ? t('Chưa có ảnh chụp hạn mức của chu kỳ này.', 'No saved budget snapshot for this cycle.') : t('Hạn mức chi tiêu của các hũ trong kỳ · không phải số dư ngân hàng.', 'Jar spending limits for this cycle · not your bank balance.')}</p>
        <button type="button" className={button + ' mt-3 w-full border-indigo-500 bg-indigo-600 text-white after:absolute after:inset-0 after:rounded-2xl hover:bg-indigo-500 sm:w-auto'} onClick={() => onManageJars()}>{t('Quản lý hũ', 'Manage jars')}<ChevronRight size={16} aria-hidden="true"/></button>
      </div>
      <button type="button" onClick={onManageAccounts} data-ui="account-balance-card" className={card + ' col-span-2 flex min-h-24 w-full cursor-pointer items-center gap-3 p-4 text-left transition-colors hover:border-zinc-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 sm:p-5'}>
        <span className="min-w-0 flex-1"><span className="flex items-center gap-2 text-xs font-semibold text-zinc-200"><Building2 size={16} className="shrink-0 text-indigo-300" aria-hidden="true"/>{t('Số dư tất cả tài khoản hiện tại', 'Current balance of all accounts')}</span>
          <strong className="mt-2 block break-words font-mono text-2xl font-black text-white" data-metric="bank">{formatVND(bankBalance, isAmountsHidden)}</strong>
          <span className="mt-2 block text-xs leading-relaxed text-zinc-400">{accounts.length} {t('tài khoản', accounts.length === 1 ? 'account' : 'accounts')} · {t('Tách biệt hạn mức hũ và chu kỳ đang xem', 'Separate from jar budgets and the cycle being viewed')}{needsReconciliation ? t(' · Có số dư cần xác nhận', ' · Some balances need confirmation') : ''}</span>
        </span><ChevronRight size={18} className="shrink-0 text-zinc-400" aria-hidden="true"/>
      </button>
      <div className={card + ' p-3 sm:p-4 lg:col-span-2'}><p className="flex items-center gap-2 text-xs text-zinc-400"><ArrowDownLeft size={16} className="text-emerald-400" aria-hidden="true"/>{t('Thu đã ghi trong kỳ', 'Recorded income')}</p>
        <p className="mt-2 break-all font-mono text-lg font-black text-emerald-400 sm:text-xl" data-metric="income">{isAmountsHidden ? formatVND(0, true) : '+' + formatVND(income)}</p></div>
      <div className={card + ' p-3 sm:p-4 lg:col-span-2'}><p className="flex items-center gap-2 text-xs text-zinc-400"><ArrowUpRight size={16} className="text-rose-400" aria-hidden="true"/>{t('Chi đã ghi trong kỳ', 'Recorded expenses')}</p>
        <p className="mt-2 break-all font-mono text-lg font-black text-rose-400 sm:text-xl" data-metric="expense">{isAmountsHidden ? formatVND(0, true) : '−' + formatVND(expense)}</p>
        {savings > 0 && <p className="mt-2 text-[10px] text-cyan-300">{t('Trong đó chuyển vào tiết kiệm', 'Includes transfers to savings')}: {formatVND(savings, isAmountsHidden)}</p>}</div>
    </section>

    <div className="flex flex-wrap items-center justify-between gap-2">
      <div role="group" aria-label={t('Phạm vi giao dịch', 'Transaction scope')} className="flex max-w-full flex-wrap gap-1.5">
        {(['all', 'jars', 'outside'] as const).map(value => <button key={value} type="button" aria-pressed={scope === value} onClick={() => { setScope(value); setPageDraft({ key: '', page: 0 }); }}
          className={button + (scope === value ? ' border-indigo-500 bg-indigo-600 text-white hover:bg-indigo-500' : '')}>{value === 'all' ? t('Tất cả', 'All') : value === 'jars' ? t('Trong hũ', 'Inside jars') : t('Ngoài hũ', 'Outside jars')}</button>)}
      </div>
      <label className="flex w-full items-center gap-2 text-xs text-zinc-400 sm:w-auto"><Building2 size={16} aria-hidden="true"/><span className="sr-only">{t('Tài khoản lọc giao dịch', 'Transaction account filter')}</span>
        <select className={select + ' w-full sm:max-w-64'} value={selectedAccount} onChange={event => { setAccount(event.target.value); setPageDraft({ key: '', page: 0 }); }}>
          <option value="ALL">{t('Tất cả tài khoản', 'All accounts')}</option>
          <option value="NONE">{t('Tiền mặt / Chưa ghi tài khoản', 'Cash / Account not recorded')}</option>
          {accounts.map(row => <option key={row.id} value={`account:${row.id}`}>{row.bankName} · {row.accountNumber.slice(-4)}</option>)}
        </select></label>
    </div>

    <p className="text-[11px] leading-relaxed text-zinc-400">{t('Thu/chi chỉ tính giao dịch đã ghi, không tính phân bổ hạn mức hoặc chuyển tiền. Dữ liệu cũ thiếu giao dịch chi tiết sẽ không được tự suy diễn.', 'Income/expenses use recorded transactions only, excluding budget allocation and transfers. Missing historical transaction details are not inferred.')}</p>

    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
      <section className={card + ' p-3 sm:p-4'} aria-label={t('Thu chi theo ngày', 'Daily cash flow')}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-bold text-white">{t('Thu chi theo ngày', 'Daily cash flow')}</h2></div>
        {isAmountsHidden ? <p className="flex h-56 items-center justify-center text-center text-xs text-zinc-400">{t('Tắt chế độ ẩn tiền để xem biểu đồ.', 'Show amounts to view this chart.')}</p>
          : <><FlowChart data={chartData} chartLabel={t('Biểu đồ thu và chi theo từng ngày của chu kỳ', 'Income and expense chart for each day of the cycle')} height="h-56" axisWidth={52} dense maxBarSize={22}
            hint={t('Chạm vào cột để xem số tiền.', 'Point at or tap a column to see its amounts.')} titleOf={day => formatDateVI(day.date)} formatAxis={value => formatShortVND(value).replace(/\s*₫$/, '').replace(/(\.\d*[1-9])0+(?=\s|$)|\.0+(?=\s|$)/, '$1').replace(' triệu', '\u00a0tr')}
            formatValue={(value, key) => (value === 0 ? '' : key === 'income' ? '+' : '−') + formatVND(value)}
            noteOf={day => <>{day.savings > 0 && <span className="text-cyan-300">{t('Trong đó chuyển vào tiết kiệm', 'Includes transfers to savings')}: {formatVND(day.savings)}</span>}<span>{day.count} {t('giao dịch', 'transactions')}</span></>}
            series={[{ key: 'income', name: t('Thu', 'Income'), colour: 'var(--chart-income)' }, { key: 'expense', name: t('Chi', 'Expenses'), colour: 'var(--chart-expense)' }]} />{filtered.length === 0 && <p className="mt-1 text-center text-[11px] text-zinc-400">{t('Chưa có giao dịch thu/chi phù hợp bộ lọc.', 'No recorded income/expenses match these filters.')}</p>}</>}
      </section>

      <section className={card + ' hidden p-3 sm:p-4 lg:block'} aria-label={t('Hũ tài chính thu gọn', 'Compact financial jars')}>
        <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-bold text-white">{t('Hũ tài chính', 'Financial jars')}</h2>
          <button type="button" className={button + ' border-0 px-2 text-indigo-300'} onClick={() => onManageJars()}>{t('Xem tất cả hũ', 'View all jars')}<ChevronRight size={14} aria-hidden="true"/></button></div>
        <p className="text-[10px] text-zinc-400">{period.isCurrent ? t('Hạn mức, không phải số dư ngân hàng', 'Spending limits, not bank balances') : t('Ảnh chụp hạn mức chu kỳ đang xem', 'Budget snapshot for the selected cycle')}</p>
        <ul className="mt-2 divide-y divide-zinc-800">
          {visibleJars.map(row => {
            const savings = period.isCurrent && jars.find(jar => jar.id === row.jarId)?.code === 'SAFE';
            const rest = row.budget === null ? null : row.budget - row.spent;
            const ratio = row.budget && row.budget > 0 ? Math.min(100, row.spent / row.budget * 100) : row.spent > 0 ? 100 : 0;
            const content = <><span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-zinc-200"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: row.color }} aria-hidden="true"/><span className="break-words">{localizeText(row.name, language)}</span></span>
              <span className="shrink-0 font-mono text-xs text-white">{savings ? t('Tiết kiệm', 'Savings') : t('Còn', 'Left')} {savings ? formatVND(getSafetyFundPrincipal(safetyInvestments), isAmountsHidden) : isAmountsHidden ? formatVND(0, true) : rest === null ? '—' : formatVND(rest)}</span>
              {!isAmountsHidden && row.budget !== null && <span aria-hidden="true" className="col-span-2 h-1 overflow-hidden rounded-full bg-zinc-800"><span className="block h-full rounded-full" style={{ width: `${ratio}%`, background: rest !== null && rest < 0 ? 'var(--chart-expense)' : row.color }}/></span>}
              {!isAmountsHidden && rest !== null && rest < 0 && <span className="col-span-2 text-[10px] text-rose-400">{t('Vượt hạn mức', 'Over budget')}</span>}</>;
            return <li key={row.jarId}>{period.isCurrent ? <button type="button" onClick={() => onManageJars(row.jarId)} className="grid min-h-11 w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-lg py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 hover:bg-zinc-800/40">{content}</button>
              : <div className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 py-2">{content}</div>}</li>;
          })}
        </ul>
        {budgetRows.length === 0 && <p className="py-8 text-center text-xs text-zinc-400">{t('Chưa có ảnh chụp hũ của chu kỳ này.', 'No jar snapshot for this cycle.')}</p>}
        {budgetRows.length > 4 && <p className="mt-2 text-[10px] text-zinc-400">{t(`Hiển thị 4/${budgetRows.length} hũ · mở Quản lý hũ để xem tất cả hũ của chu kỳ này.`, `Showing 4/${budgetRows.length} jars · open Manage jars to see every jar in this cycle.`)}</p>}
      </section>
    </div>

    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <section className={card + ' p-4 sm:p-5'} aria-label={t('Lịch giao dịch', 'Transaction calendar')}>
        <CycleCalendar days={days} period={period} periods={periods} cycle={budgetCycle} jarRegistry={jarRegistry} selected={selectedDate} today={today} isAmountsHidden={isAmountsHidden} partial={scope === 'outside' || selectedAccount !== 'ALL'}
          onSelect={changeDate} onPeriod={row => changePeriod(row.isCurrent ? 'CURRENT' : row.id)}/>
      </section>

      <section className={card + ' p-3 sm:p-4'} aria-label={t('Giao dịch trong ngày', 'Selected day transactions')}>
        <header><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-bold text-white"><time dateTime={selectedDate}>{fullDate(selectedDate)}</time></h2><span className="rounded-lg bg-zinc-800 px-2 py-1 text-[10px] text-zinc-300">{dailyTransactions.length} {t('giao dịch', 'transactions')}</span></div>
          <p className="mt-2 flex flex-wrap gap-x-2 gap-y-1 text-xs"><span className="text-emerald-400">{t('Thu', 'Income')} {formatVND(selectedDay?.income || 0, isAmountsHidden)}</span><span className="text-rose-400">{t('Chi tiêu', 'Spending')} {formatVND((selectedDay?.expense || 0) - (selectedDay?.savings || 0), isAmountsHidden)}</span>{(selectedDay?.savings || 0) > 0 && <span data-day-savings className="text-cyan-300">{t('Chuyển vào tiết kiệm', 'Transfer to savings')} {formatVND(selectedDay!.savings, isAmountsHidden)}</span>}</p></header>
        <ul className="mt-3 divide-y divide-zinc-800">
          {dailyTransactions.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(tx => {
            const category = findTransactionCategory(tx.category, tx.type === 'income' ? 'income' : 'expense', undefined, customCategories, tx.categoryId);
            const name = tx.categoryId?.startsWith('custom-') || category?.isCustom ? tx.category : localizeText(tx.category || t('Chưa phân loại', 'Uncategorized'), language);
            const source = accounts.find(row => row.id === tx.bankAccountId);
            const saving = isSavingsContribution(tx);
            const lending = isLoanPrincipal(tx);
            return <li key={tx.id} className="flex min-w-0 items-start gap-2 py-3">
              <span className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-800 text-indigo-300"><CategoryIcon name={tx.categoryIcon || category?.icon || 'tag'} className="h-4 w-4"/></span>
              <div className="min-w-0 flex-1"><p className="break-words text-xs font-semibold text-zinc-200">{loanDescription(tx, language === 'en') || name}</p><p className="mt-1 break-words text-[10px] text-zinc-400">{tx.loanId ? loanTransactionLabel(tx, language === 'en') : name} · {isDashboardJarTransaction(tx) ? t('Trong hũ', 'Inside jars') : t('Ngoài hũ', 'Outside jars')}</p>
                <p className="mt-1 text-[10px] text-zinc-400">{source?.bankName || (tx.paymentMethodCode === 'CASH' ? t('Tiền mặt', 'Cash') : t('Chưa ghi tài khoản', 'Account not recorded'))}</p></div>
              <div className="max-w-[45%] text-right">{lending && <span data-lending-label className="mb-1 block text-[10px] font-bold text-sky-300">{loanTransactionLabel(tx, language === 'en')}</span>}{saving && <span data-savings-label className="mb-1 block rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-[10px] font-semibold text-cyan-300">{t('Chuyển vào tiết kiệm', 'Transfer to savings')}</span>}<strong className={'block break-all font-mono text-xs ' + (lending ? 'text-sky-300' : saving ? 'text-cyan-300' : tx.type === 'income' ? 'text-emerald-400' : 'text-rose-400')}>{isAmountsHidden ? formatVND(0, true) : (saving ? '→ ' : tx.type === 'income' || tx.loanComponent === 'principal' ? '+' : '−') + formatVND(tx.amount)}</strong>
                <button type="button" aria-label={`${t('Chỉnh sửa giao dịch', 'Edit transaction')} · ${tx.description || name}`} className={button + ' mt-1 min-w-11 border-0 px-2'} onClick={() => onEditTransaction(tx)}><Pencil size={13} aria-hidden="true"/><span className="sr-only">{t('Chỉnh sửa', 'Edit')}</span></button></div>
            </li>;
          })}
        </ul>
        {dailyTransactions.length === 0 && <p className="py-8 text-center text-xs leading-relaxed text-zinc-400">{t('Chưa có ghi chép thu/chi phù hợp ngày và bộ lọc này.', 'No income/expense records match this date and these filters.')}</p>}
        {pages > 1 && <nav className="mb-3 flex items-center justify-between gap-2" aria-label={t('Phân trang giao dịch ngày', 'Daily transaction pages')}>
          <button type="button" className={button} disabled={page === 0} aria-label={t('Giao dịch trước', 'Previous transactions')} onClick={() => setPageDraft({ key: pageKey, page: page - 1 })}><ChevronLeft size={16}/></button>
          <span className="text-xs text-zinc-400" aria-live="polite">{page + 1}/{pages}</span>
          <button type="button" className={button} disabled={page === pages - 1} aria-label={t('Giao dịch tiếp theo', 'Next transactions')} onClick={() => setPageDraft({ key: pageKey, page: page + 1 })}><ChevronRight size={16}/></button></nav>}
        <button type="button" disabled={selectedDate > today} className={button + ' w-full text-indigo-300'} onClick={() => onAddTransaction(selectedDate, 'expense')}><Plus size={15} aria-hidden="true"/>{t('Ghi giao dịch ngày này', 'Add transaction on this day')}</button>
        <p className="mt-2 text-[10px] text-zinc-400">{dateRange}</p>
      </section>
    </div>
  </div>;
}
