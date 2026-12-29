import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, SlidersHorizontal, Search, Trash2, PlusCircle, Landmark, RefreshCw, WalletCards, CalendarRange, Pencil, FileUp, ListPlus, BarChart3, X } from 'lucide-react';
import { BankAccount, Jar, MonthlyCycleSummary, Transaction, TransactionCategory } from '../types';
import { formatVND, formatDateVI } from '../utils/formatters';
import { CurrencyInput } from './CurrencyInput';
import { Toast } from './Toast';
import {
  deduplicateBankAccounts,
  getBankAccountBalance,
} from '../utils/bankAccounts';
import { CategoryIcon } from './CategoryIcon';
import { findTransactionCategory } from '../constants/categories';
import {
  getCycleTransactions,
  getBackdatableJarIds,
  getFinancialCycleStart,
  getNextFinancialCycleStart,
  getPreviousFinancialCycleStart,
  isDateInCycle,
  parseLocalDate,
  toLocalDateKey,
} from '../utils/monthlyCycle';
import { getChartCategoryTransactions, type CategoryFocus } from '../utils/categoryChartView';
import { localizeText } from './TranslationLayer';
import { groupTransactionsByDate } from '../utils/transactionHistory';
import { getRuntimePreferences } from '../lib/preferences';
import { getHistoricalSummaryForDate } from '../utils/historicalBalances';
import { isBankOnlyIncome, isBankOnlyExpense, isBankOnlyTransaction, isBankTransfer } from '../../shared/transactions';
import { loanTransactionLabel, loanDescription } from '../../shared/lending';


/** One quiet style for every jar, so tags line up and stay readable. */
function JarTag({ color, children }: { color?: string; children: React.ReactNode }) {
  return <span data-jar-tag className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-zinc-700 bg-[#1c1c20] px-2 py-1 text-[11px] font-semibold leading-4 text-zinc-200">
    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color || '#52525b' }} aria-hidden="true"/><span className="min-w-0 truncate">{children}</span></span>;
}

const formatTransactionGroupDate = (dateKey: string) => {
  const date = parseLocalDate(dateKey);
  if (!date) return dateKey;
  const current = new Date();
  const yesterday = new Date(current.getFullYear(), current.getMonth(), current.getDate() - 1);
  const isEnglish = getRuntimePreferences().language === 'en';
  const prefix = dateKey === toLocalDateKey(current)
    ? isEnglish ? 'Today' : 'Hôm nay'
    : dateKey === toLocalDateKey(yesterday)
      ? isEnglish ? 'Yesterday' : 'Hôm qua'
      : new Intl.DateTimeFormat(isEnglish ? 'en-US' : 'vi-VN', { weekday: 'long' }).format(date);
  return `${prefix} · ${formatDateVI(dateKey)}`;
};

interface TransactionListProps {
  transactions: Transaction[];
  jars: Jar[];
  customCategories: TransactionCategory[];
  onDeleteTransaction: (id: string) => void;
  onEditTransaction: (transaction: Transaction) => void;
  onOpenTransactionModal: (initialDate?: string) => void;
  onOpenStatementImport: () => void;
  onOpenBulkEntry: () => void;
  onOpenHistoricalBalance: (date: string) => void;
  onOpenBankAccountsModal?: () => void;
  isAmountsHidden?: boolean;
  bankAccounts: BankAccount[];
  onUpdateBankBalance: (accountId: string, balance: number) => Promise<void>;
  monthlySummaries: MonthlyCycleSummary[];
  resetDay: number;
  activeJarIds: string[];
  categoryFocus?: CategoryFocus | null;
  onClearCategoryFocus?: () => void;
  onBackToAnalytics?: () => void;
}

export const TransactionList: React.FC<TransactionListProps> = ({
  transactions,
  jars,
  customCategories,
  onDeleteTransaction,
  onEditTransaction,
  onOpenTransactionModal,
  onOpenStatementImport,
  onOpenBulkEntry,
  onOpenHistoricalBalance,
  onOpenBankAccountsModal,
  isAmountsHidden = false,
  bankAccounts,
  onUpdateBankBalance,
  monthlySummaries,
  resetDay,
  activeJarIds,
  categoryFocus = null,
  onClearCategoryFocus,
  onBackToAnalytics,
}) => {

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedJarFilter, setSelectedJarFilter] = useState<string>('ALL');
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<string>(categoryFocus?.type || 'ALL');
  const [selectedCycleId, setSelectedCycleId] = useState<string>(
    !categoryFocus || categoryFocus.cycleId === 'CURRENT' ? 'CURRENT_CYCLE' : `CYCLE:${categoryFocus.cycleId}`);
  const focusPanel = useRef<HTMLDivElement>(null);
  // Coming from a chart, land on the filtered rows rather than the account balances.
  useEffect(() => {
    if (!categoryFocus) return;
    const frame = window.requestAnimationFrame(() => {
      focusPanel.current?.scrollIntoView({ block: 'start' });
      focusPanel.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);
  const [showFilters, setShowFilters] = useState(false);
  const [showBalances, setShowBalances] = useState(false);
  const [balanceInputs, setBalanceInputs] = useState<Record<string, number | ''>>({});
  const [savingAccountId, setSavingAccountId] = useState<string | null>(null);
  const [balanceMessage, setBalanceMessage] = useState('');
  const [balanceError, setBalanceError] = useState('');
  const uniqueAccounts = deduplicateBankAccounts(bankAccounts);
  const activeJars = jars.filter((jar) => activeJarIds.includes(jar.id));
  const isEnglish = getRuntimePreferences().language === 'en';

  const unconfirmed = uniqueAccounts.filter((account) => account.balanceReconciled === false).length;
  const totalBalance = uniqueAccounts.reduce((sum, account) => sum + getBankAccountBalance(activeJars, account, transactions), 0);

  const saveBalance = async (account: BankAccount) => {
    const value = balanceInputs[account.id] ?? account.balance;
    if (value === '' || value < 0) return;
    setSavingAccountId(account.id);
    setBalanceMessage('');
    setBalanceError('');
    try {
      await onUpdateBankBalance(account.id, value);
      setBalanceInputs(current => { const next = { ...current }; delete next[account.id]; return next; });
      setBalanceMessage(`Đã cập nhật số dư ${account.bankName}.`);
    } catch (error: any) {
      setBalanceError(error.message || 'Không thể cập nhật số dư tài khoản');
    } finally {
      setSavingAccountId(null);
    }
  };

  const currentCycleStart = getFinancialCycleStart(new Date(), resetDay);
  const currentCycleEnd = getNextFinancialCycleStart(currentCycleStart, resetDay);
  const previousCycleStart = getPreviousFinancialCycleStart(new Date(), resetDay);
  const selectedSummaryId = selectedCycleId.startsWith('CYCLE:')
    ? selectedCycleId.slice('CYCLE:'.length)
    : selectedCycleId;
  const selectedSummary = monthlySummaries.find((item) => item.id === selectedSummaryId);
  const selectedCycleTransactions = selectedCycleId === 'ALL'
    ? transactions
    : selectedCycleId === 'CURRENT_CYCLE'
      ? getCycleTransactions(transactions, currentCycleStart, currentCycleEnd)
      : (() => {
          const start = selectedSummary ? parseLocalDate(selectedSummary.cycleStart) : null;
          const inclusiveEnd = selectedSummary ? parseLocalDate(selectedSummary.cycleEnd) : null;
          if (!start || !inclusiveEnd) return [];
          const end = new Date(inclusiveEnd);
          end.setDate(end.getDate() + 1);
          return getCycleTransactions(transactions, start, end);
        })();

  // Same matching rule as the chart, so the rows always add up to the slice.
  const focusedTransactions = categoryFocus
    ? getChartCategoryTransactions(selectedCycleTransactions, categoryFocus.type, categoryFocus.names)
    : selectedCycleTransactions;
  const localizeCategory = (name: string) => localizeText(name, isEnglish ? 'en' : 'vi');
  const filteredTransactions = focusedTransactions.filter((tx) => {
    const matchesSearch =
      tx.description.toLowerCase().includes(searchTerm.toLowerCase()) ||
      tx.category.toLowerCase().includes(searchTerm.toLowerCase());

    const matchesJar = selectedJarFilter === 'ALL' || tx.jarId === selectedJarFilter;
    const matchesType = selectedTypeFilter === 'ALL' || tx.type === selectedTypeFilter;

    return matchesSearch && matchesJar && matchesType;
  });
  const hiddenFilters = Number(selectedJarFilter !== 'ALL') + Number(selectedTypeFilter !== 'ALL');
  const transactionGroups = groupTransactionsByDate(filteredTransactions);
  const visibleTotals = transactionGroups.reduce(
    (totals, group) => ({
      income: totals.income + group.income,
      expense: totals.expense + group.expense,
      transfer: totals.transfer + group.transfer,
      lent: totals.lent + (group.lent || 0),
      recovered: totals.recovered + (group.recovered || 0),
      count: totals.count + group.transactions.length,
    }),
    { income: 0, expense: 0, transfer: 0, lent: 0, recovered: 0, count: 0 },
  );
  const currentCycleEndInclusive = new Date(currentCycleEnd);
  currentCycleEndInclusive.setDate(currentCycleEndInclusive.getDate() - 1);
  const selectedPeriodLabel = selectedCycleId === 'ALL'
    ? isEnglish ? 'All history' : 'Toàn bộ lịch sử'
    : selectedCycleId === 'CURRENT_CYCLE'
      ? `${isEnglish ? 'Cycle' : 'Chu kỳ'} ${formatDateVI(toLocalDateKey(currentCycleStart))} – ${formatDateVI(toLocalDateKey(currentCycleEndInclusive))}`
      : selectedSummary
        ? `${isEnglish ? 'Cycle' : 'Chu kỳ'} ${formatDateVI(selectedSummary.cycleStart)} – ${formatDateVI(selectedSummary.cycleEnd)}`
        : isEnglish ? 'Selected cycle' : 'Chu kỳ đã chọn';

  return (
    <div data-ui="transactions-panel" className="bg-[#121214] rounded-3xl sm:rounded-[28px] border border-zinc-800 shadow-xl p-3 sm:p-6 space-y-4 sm:space-y-6 text-zinc-100">
      <section className="space-y-2" aria-labelledby="current-account-balances-title">
        <h2 id="current-account-balances-title" className="sr-only">Số Dư Tài Khoản Hiện Tại</h2>
        <button type="button" aria-expanded={showBalances} aria-controls="current-account-balances" onClick={() => setShowBalances((open) => !open)} data-no-translate="true"
          className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-2xl border border-zinc-800 bg-[#18181b] px-3.5 py-2 text-left transition-colors hover:border-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
          <WalletCards className="h-5 w-5 shrink-0 text-indigo-400" aria-hidden="true" />
          <span className="min-w-0 flex-1 text-xs text-zinc-400">{isEnglish ? `Account balances · ${uniqueAccounts.length}` : `Số dư ${uniqueAccounts.length} tài khoản`}
            <strong className="block text-base font-black tabular-nums text-white">{formatVND(totalBalance, isAmountsHidden)}</strong>
            {unconfirmed > 0 && <span className="block font-semibold text-amber-400">{isEnglish ? `${unconfirmed} to confirm` : `${unconfirmed} tài khoản cần đối soát`}</span>}</span>
          <span className="shrink-0 text-xs font-bold text-indigo-300">{showBalances ? (isEnglish ? 'Hide' : 'Thu gọn') : (isEnglish ? 'Show' : 'Xem')}</span>
          <ChevronDown className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform ${showBalances ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        {balanceMessage && <Toast eventKey={balanceMessage} onDismiss={() => setBalanceMessage('')}>{balanceMessage}</Toast>}
        {balanceError && <div role="alert" className="rounded-lg border border-rose-500/30 px-2.5 py-1.5 text-xs text-rose-300">{balanceError}</div>}
        {showBalances && <div id="current-account-balances" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 flex-1 basis-48 text-[11px] leading-relaxed text-zinc-400">{isEnglish ? 'Account balances follow confirmed balances and recorded cash flow. Jar limits are separate.' : 'Số dư theo số đã đối soát và giao dịch thu/chi thực tế. Hạn mức hũ được theo dõi độc lập.'}</p>
            {onOpenBankAccountsModal && <button type="button" onClick={onOpenBankAccountsModal}
              className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-700 bg-[#1c1c20] px-3 text-xs font-semibold text-zinc-200 transition-colors hover:border-indigo-500/50 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
              <Landmark className="h-3.5 w-3.5" aria-hidden="true" /><span>{isEnglish ? 'Manage accounts' : 'Quản lý tài khoản'}</span></button>}
          </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {uniqueAccounts.map((account) => {
            const displayedBalance = getBankAccountBalance(activeJars, account, transactions);
            return (
            <article key={account.id} className="rounded-xl border border-zinc-800 bg-[#18181b] px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-black text-white">
                    <Landmark className="h-3.5 w-3.5 shrink-0 text-indigo-400" aria-hidden="true" />
                    <span className="truncate">{account.bankName}</span>
                  </div>
                  <div data-no-translate="true" className="mt-0.5 truncate font-mono text-[9px] text-zinc-500" title={`${account.accountNumber} · ${account.accountHolder}`}>
                    {account.accountNumber} · {account.accountHolder}
                  </div>
                </div>
                <span className="shrink-0 rounded-md border border-zinc-700 px-1.5 py-0.5 text-[8px] font-bold text-zinc-400">{account.bankCode}</span>
              </div>
                <div className="mt-1.5 flex items-center gap-1.5 border-t border-zinc-800/80 pt-1.5">
                  <CurrencyInput value={balanceInputs[account.id] ?? displayedBalance} onValueChange={(value) => setBalanceInputs((current) => ({ ...current, [account.id]: value }))} min={0} hideAmount={isAmountsHidden} aria-label={`Số dư ${account.bankName}`} className="h-11 min-w-0 flex-1 rounded-lg border border-zinc-700 bg-[#121214] px-2 text-right font-mono text-base font-black text-white" />
                  <button type="button" onClick={() => saveBalance(account)} disabled={savingAccountId === account.id} aria-label={`Lưu số dư ${account.bankName}`} className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-indigo-600 text-white transition-colors hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 disabled:cursor-not-allowed disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${savingAccountId === account.id ? 'animate-spin' : ''}`} /></button>
                </div>
              <div className="mt-1 text-[10px] text-zinc-400">{account.balanceReconciled === false ? (isEnglish ? 'Confirm actual balance: legacy values may have come from jar budgets.' : 'Cần đối soát số dư thực: số cũ có thể được suy ra từ hạn mức hũ.') : (isEnglish ? 'Independent account ledger' : 'Sổ tài khoản độc lập')}</div>
            </article>
            );
          })}
          {uniqueAccounts.length === 0 && <div className="rounded-xl border border-dashed border-zinc-700 p-3 text-center text-[10px] text-zinc-500 sm:col-span-2 lg:col-span-3 xl:col-span-4">{isEnglish ? 'Add a bank account and confirm its actual balance in Manage accounts.' : 'Thêm tài khoản và xác nhận số dư thực trong Quản lý tài khoản.'}</div>}
        </div>
        </div>}
      </section>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div data-ui="transactions-title">
          <h2 className="text-xl font-black text-white tracking-tight">Nhật Ký Giao Dịch Dòng Tiền</h2>
          <p className="hidden sm:block text-xs text-zinc-400 mt-0.5">
            Lịch sử biến động thu chi và phân bổ hũ tài chính được lưu trữ bảo mật
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap [&>button]:min-h-11 max-sm:[&>button]:justify-center max-sm:[&>button]:px-2 max-sm:[&>button]:text-[11px]">
          <button type="button" onClick={() => onOpenHistoricalBalance(selectedSummary?.cycleStart || toLocalDateKey(previousCycleStart))}
            className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-amber-500/40 px-3 py-2.5 text-xs font-bold text-amber-200 transition-colors hover:bg-amber-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500">
            <CalendarRange className="h-4 w-4" />{isEnglish ? 'Past jar balance' : <><span className="sm:hidden">Hũ kỳ trước</span><span className="max-sm:hidden">Số dư hũ quá khứ</span></>}
          </button>
          <button onClick={onOpenStatementImport} className="flex items-center gap-1.5 rounded-xl border border-zinc-600 px-3 py-2.5 text-xs font-bold text-zinc-200 hover:border-indigo-400"><FileUp className="h-4 w-4"/>{isEnglish ? 'Import statement' : 'Nhập sao kê'}</button>
          <button onClick={onOpenBulkEntry} className="flex items-center gap-1.5 rounded-xl border border-zinc-600 px-3 py-2.5 text-xs font-bold text-zinc-200 hover:border-indigo-400"><ListPlus className="h-4 w-4"/>{isEnglish ? 'Bulk entry' : 'Ghi hàng loạt'}</button>
          <button id="new-transaction-button" data-past-cycle={selectedSummary ? 'true' : undefined} onClick={() => onOpenTransactionModal(selectedSummary?.cycleStart)} className="max-sm:order-first max-sm:col-span-3 max-sm:text-sm! flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-lg shadow-indigo-600/20 hover:bg-indigo-500"><PlusCircle className="h-4 w-4"/>{isEnglish ? 'New transaction' : 'Ghi Nhận Giao Dịch Mới'}</button>
        </div>
      </div>

      {categoryFocus && <div ref={focusPanel} tabIndex={-1} role="group" data-no-translate="true" aria-label={isEnglish ? 'Category filter' : 'Lọc theo danh mục'}
        className="flex scroll-mt-36 flex-col gap-3 rounded-2xl border border-indigo-500/40 bg-indigo-500/10 p-3 focus:outline-none sm:flex-row sm:items-center sm:justify-between md:scroll-mt-28">
        <div className="min-w-0 text-xs text-zinc-300">
          {isEnglish ? 'Category' : 'Danh mục'}: <strong className="break-words text-sm text-white [overflow-wrap:anywhere]">{categoryFocus.isCustom ? categoryFocus.label : localizeCategory(categoryFocus.label)}</strong>
          {categoryFocus.names.length > 1 && <p className="mt-1 break-words text-[11px] text-zinc-400">{categoryFocus.names.map(name => customCategories.some(item => item.name === name) ? name : localizeCategory(name)).join(' · ')}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {onBackToAnalytics && <button type="button" onClick={onBackToAnalytics} className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-600 px-3 text-xs font-bold text-zinc-200 transition-colors hover:border-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
            <BarChart3 className="h-4 w-4" aria-hidden="true" />{isEnglish ? 'Back to analytics' : 'Về thống kê'}</button>}
          <button type="button" onClick={onClearCategoryFocus} className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-600 px-3 text-xs font-bold text-zinc-200 transition-colors hover:border-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
            <X className="h-4 w-4" aria-hidden="true" />{isEnglish ? 'Clear category' : 'Bỏ lọc danh mục'}</button>
        </div>
      </div>}

      {/* Filters Bar */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2 sm:gap-3 sm:bg-[#1c1c20] sm:p-3 rounded-2xl sm:border border-zinc-800">
        <div className="relative max-md:col-span-2">
          <CalendarRange className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <label htmlFor="transaction-cycle-filter" className="sr-only">{isEnglish ? 'Select transaction cycle' : 'Chọn chu kỳ giao dịch'}</label>
          <select
            id="transaction-cycle-filter"
            value={selectedCycleId}
            onChange={(event) => setSelectedCycleId(event.target.value)}
            className="min-h-11 w-full py-2 pl-9 pr-3 text-xs font-bold bg-[#121214] border border-zinc-700 rounded-xl text-zinc-200 focus:outline-none focus:border-indigo-500"
          >
            <optgroup label={isEnglish ? 'By financial cycle' : 'Theo chu kỳ tài chính'}>
              <option value="CURRENT_CYCLE">
                {isEnglish ? 'Current ·' : 'Hiện tại ·'} {formatDateVI(toLocalDateKey(currentCycleStart))} – {formatDateVI(toLocalDateKey(currentCycleEndInclusive))}
              </option>
            {[...monthlySummaries]
              .sort((a, b) => b.cycleStart.localeCompare(a.cycleStart))
              .map((summary) => (
                <option key={summary.id} value={`CYCLE:${summary.id}`}>
                  {formatDateVI(summary.cycleStart)} – {formatDateVI(summary.cycleEnd)}
                </option>
              ))}
            </optgroup>
            <option value="ALL">{isEnglish ? 'All history' : 'Toàn bộ lịch sử'}</option>
          </select>
        </div>
        {/* Search */}
        <div className="relative max-md:col-span-2 max-md:mr-[6.5rem]">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Tìm theo nội dung, danh mục..."
            className="min-h-11 w-full pl-9 pr-3 py-2 text-xs font-medium bg-[#121214] border border-zinc-700 rounded-xl text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
          />
          <button type="button" aria-expanded={showFilters} onClick={() => setShowFilters((open) => !open)} data-no-translate="true"
          className="absolute -right-[6.5rem] top-0 inline-flex min-h-11 w-24 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-zinc-700 text-xs font-bold text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 md:hidden">
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />{isEnglish ? 'Filter' : 'Lọc'}{hiddenFilters > 0 && ` · ${hiddenFilters}`}</button>
        </div>

        {/* Jar Filter */}
        <div className={showFilters ? '' : 'max-md:hidden'}>
          <select
            value={selectedJarFilter}
            onChange={(e) => setSelectedJarFilter(e.target.value)}
            className="min-h-11 w-full p-2 text-xs font-bold bg-[#121214] border border-zinc-700 rounded-xl text-zinc-200 focus:outline-none focus:border-indigo-500"
          >
            <option value="ALL">Tất cả Hũ Tài Chính</option>
            {jars.map((j) => (
              <option key={j.id} value={j.id}>
                Hũ {j.name} ({j.code}){activeJarIds.includes(j.id) ? '' : ' · đã lưu trữ'}
              </option>
            ))}
          </select>
        </div>

        {/* Type Filter */}
        <div className={showFilters ? '' : 'max-md:hidden'}>
          <select
            value={selectedTypeFilter}
            onChange={(e) => setSelectedTypeFilter(e.target.value)}
            className="min-h-11 w-full p-2 text-xs font-bold bg-[#121214] border border-zinc-700 rounded-xl text-zinc-200 focus:outline-none focus:border-indigo-500"
          >
            <option value="ALL">Tất cả loại giao dịch</option>
            <option value="expense">Chỉ xem Chi tiêu</option>
            <option value="income">Chỉ xem Thu nhập</option>
            <option value="transfer">Chỉ xem Chuyển tài khoản</option>
          </select>
        </div>
      </div>

      <section aria-live="polite" className="rounded-2xl border border-indigo-500/20 bg-indigo-500/10 p-3 sm:p-3.5">
        <div className="flex flex-col gap-2 sm:gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-xs font-black text-indigo-300">{selectedPeriodLabel}</div>
            <div className="mt-1 hidden text-[10px] text-zinc-400 sm:block">Số liệu phản ánh các bộ lọc đang được chọn bên trên.</div>
          </div>
          <div className="grid grid-cols-2 gap-x-5 gap-y-1.5 text-[11px] sm:flex sm:items-center sm:gap-5">
            <div><span className="text-zinc-500">Giao dịch</span><strong className="ml-1.5 font-mono text-white">{visibleTotals.count}</strong></div>
            <div><span className="text-zinc-500">Thu</span><strong className="ml-1.5 font-mono text-emerald-300">+{formatVND(visibleTotals.income, isAmountsHidden)}</strong></div>
            <div><span className="text-zinc-500">Chi</span><strong className="ml-1.5 font-mono text-rose-300">-{formatVND(visibleTotals.expense, isAmountsHidden)}</strong></div>
            <div><span className="text-zinc-500">Chuyển</span><strong className="ml-1.5 font-mono text-sky-300">{formatVND(visibleTotals.transfer, isAmountsHidden)}</strong></div>
            {visibleTotals.lent > 0 && <div data-no-translate="true" className="text-sky-300">{isEnglish ? 'Lent' : 'Cho vay'} <strong className="font-mono">−{formatVND(visibleTotals.lent, isAmountsHidden)}</strong></div>}
            {visibleTotals.recovered > 0 && <div data-no-translate="true" className="text-sky-300">{isEnglish ? 'Principal recovered' : 'Thu hồi gốc'} <strong className="font-mono">+{formatVND(visibleTotals.recovered, isAmountsHidden)}</strong></div>}
          </div>
        </div>
      </section>

      {/* Table */}
      <div className="border border-zinc-800 rounded-2xl overflow-hidden shadow-lg bg-[#18181b]/50">
        <div className="overflow-x-auto">
          <table role="table" className="w-full text-left border-collapse max-md:block md:min-w-[600px]">
            <thead role="rowgroup" className="max-md:sr-only">
              <tr role="row" className="bg-[#18181b] text-zinc-400 text-[11px] font-bold uppercase tracking-wider border-b border-zinc-800">
                <th role="columnheader" className="p-3.5">Ngày</th>
                <th role="columnheader" className="p-3.5">Nội dung & Danh mục</th>
                <th role="columnheader" className="p-3.5">Hũ Tài Chính</th>
                <th role="columnheader" className="p-3.5">Ngân hàng</th>
                <th role="columnheader" className="p-3.5 text-right">Số tiền</th>
                <th role="columnheader" className="p-3.5 text-center">Thao tác</th>
              </tr>
            </thead>
            <tbody role="rowgroup" className="divide-y divide-zinc-800 text-xs max-md:block">
              {filteredTransactions.length === 0 ? (
                <tr role="row" className="max-md:block">
                  <td role="cell" colSpan={6} className="p-8 max-md:block text-center text-zinc-500 font-medium">
                    Không tìm thấy giao dịch nào phù hợp.
                  </td>
                </tr>
              ) : (
                transactionGroups.map((group) => (
                  <React.Fragment key={group.date}>
                    <tr className="border-y-2 border-indigo-500/25 bg-indigo-500/10 max-md:block max-md:border-y">
                      <td
                        id={`transaction-date-${group.date}`}
                        colSpan={6}
                        role="heading"
                        aria-level={3}
                        className="px-3 py-2 md:px-3.5 md:py-2.5 max-md:block"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                          <div className="flex items-center gap-2">
                            <CalendarRange className="h-4 w-4 text-indigo-300" aria-hidden="true" />
                            <span className="text-xs font-black capitalize text-indigo-300">
                              {formatTransactionGroupDate(group.date)}
                            </span>
                            <span className="rounded-full border border-zinc-700 bg-[#18181b] px-2 py-0.5 text-[9px] font-bold text-zinc-400 max-md:hidden">
                              {group.transactions.length} {isEnglish ? group.transactions.length === 1 ? 'transaction' : 'transactions' : 'giao dịch'}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] font-bold">
                            {group.income > 0 && <span className="text-emerald-300">Thu +{formatVND(group.income, isAmountsHidden)}</span>}
                            {group.expense > 0 && <span className="text-rose-300">Chi -{formatVND(group.expense, isAmountsHidden)}</span>}
                            {group.transfer > 0 && <span className="text-sky-300">Chuyển {formatVND(group.transfer, isAmountsHidden)}</span>}
                          </div>
                        </div>
                      </td>
                    </tr>
                    {group.transactions.map((tx) => {
                  const jar = jars.find((j) => j.id === tx.jarId);
                  const transferToJar = jars.find((j) => j.id === tx.transferToJarId);
                  const isIncome = tx.type === 'income';
                  const isTransfer = tx.type === 'transfer';
                  const isCurrentCycleTransaction = isDateInCycle(
                    tx.date,
                    currentCycleStart,
                    currentCycleEnd,
                  );
                  const bankTransfer = isBankTransfer(tx);
                  const referencesArchivedJar = (!isBankOnlyTransaction(tx) && !bankTransfer && !activeJarIds.includes(tx.jarId)) ||
                    Boolean(tx.transferToJarId && !activeJarIds.includes(tx.transferToJarId)) ||
                    Boolean(tx.allocations?.some((allocation) => !activeJarIds.includes(allocation.jarId)));
                  const isPreviousCycleTransaction = tx.date < toLocalDateKey(currentCycleStart);
                  const historicalIds = getBackdatableJarIds(getHistoricalSummaryForDate(monthlySummaries, tx.date, resetDay));
                  const hasValidPreviousSnapshot = tx.type === 'expense'
                    ? historicalIds.has(tx.jarId)
                    : tx.type === 'income' && Boolean(tx.allocations?.length) &&
                      tx.allocations!.every((allocation) => historicalIds.has(allocation.jarId));
                  const canModify = Boolean(tx.loanId) || !referencesArchivedJar && (!tx.salaryCycleStart || isCurrentCycleTransaction) && (
                    isCurrentCycleTransaction ||
                    (isPreviousCycleTransaction && (tx.type !== 'transfer' || bankTransfer) && (bankTransfer || isBankOnlyTransaction(tx) || hasValidPreviousSnapshot))
                  );
                  const categoryDefinition = tx.type === 'transfer'
                    ? undefined
                    : findTransactionCategory(
                        tx.category,
                        tx.type,
                        jar?.code,
                        customCategories,
                        tx.categoryId,
                      );
                  const categoryIcon = tx.categoryIcon
                    || (tx.type === 'transfer' ? 'rotate-ccw' : categoryDefinition?.icon)
                    || 'tag';
                  const isCustomCategory = tx.categoryId?.startsWith('custom-') || categoryDefinition?.isCustom;

                      return (
                    <tr key={tx.id} role="row" aria-describedby={`transaction-date-${group.date}`} className="transition-colors hover:bg-[#1c1c20] max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-start max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-3 max-md:py-3">
                      <td role="cell" className="p-3.5 font-mono text-zinc-400 max-md:hidden">{formatDateVI(tx.date)}</td>
                      <td role="cell" className="p-3.5 max-md:min-w-0 max-md:p-0">
                        <div data-no-translate="true" className="break-words font-bold text-white max-md:line-clamp-2 max-md:text-sm">{loanDescription(tx, isEnglish)}</div>
                        {tx.loanId && <span data-no-translate="true" className="text-[10px] font-bold text-sky-300">{loanTransactionLabel(tx, isEnglish)}</span>}
                        <div className="text-[11px] text-zinc-400 flex items-center gap-1 mt-0.5 max-md:text-xs">
                          <CategoryIcon name={categoryIcon} className="h-3 w-3 shrink-0 text-zinc-500" />
                          <span data-no-translate={isCustomCategory ? 'true' : undefined}>{tx.category}</span>
                        </div>
                        {tx.counterpartyName && <div className="mt-1 text-[10px] text-zinc-500">Đối tác: <span data-no-translate="true">{tx.counterpartyName}</span></div>}
                      </td>
                      <td role="cell" className="p-3.5 max-md:col-start-1 max-md:row-start-2 max-md:min-w-0 max-md:p-0">
                        {isBankOnlyTransaction(tx) ? <span className={isBankOnlyExpense(tx) ? 'text-xs text-blue-300' : 'text-xs text-emerald-400'}>{isBankOnlyExpense(tx) ? (isEnglish ? 'Outside jars' : 'Ngoài hũ') : (isEnglish ? 'Not allocated' : 'Không phân bổ')}</span> : isIncome && tx.allocations?.length ? (
                          <details className="group/split">
                            <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1 rounded-lg border border-zinc-700 bg-[#1c1c20] px-2 text-[11px] font-semibold text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 [&::-webkit-details-marker]:hidden" data-no-translate="true">
                              {isEnglish ? `Split into ${tx.allocations.length} ${tx.allocations.length === 1 ? 'jar' : 'jars'}` : `Chia vào ${tx.allocations.length} hũ`}<ChevronDown className="h-3 w-3 transition-transform group-open/split:rotate-180" aria-hidden="true"/></summary>
                            <ul className="mt-1.5 w-full max-w-64 space-y-1">{tx.allocations.map((allocation) => {
                              const allocatedJar = jars.find((item) => item.id === allocation.jarId);
                              return <li key={allocation.jarId} className="flex items-center gap-2 text-[11px] text-zinc-300">
                                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: allocatedJar?.color || '#52525b' }} aria-hidden="true"/>
                                <span className="min-w-0 flex-1 truncate">{allocatedJar?.name || '?'}</span><span className="font-mono tabular-nums">{formatVND(allocation.amount, isAmountsHidden)}</span></li>;
                            })}</ul>
                          </details>
                        ) : tx.loanId ? <span data-no-translate="true" className="text-xs text-sky-300">{jar?.name || (isEnglish ? 'Outside jars' : 'Ngoài hũ')}</span> : isTransfer && (jar || transferToJar) ? (
                          <div className="flex flex-wrap items-center gap-1 text-[10px] font-bold">
                            <JarTag color={jar?.color}>{jar?.name || '?'}</JarTag>
                            <span className="text-sky-400">→</span>
                            <JarTag color={transferToJar?.color}>{transferToJar?.name || '?'}</JarTag>
                          </div>
                        ) : jar ? (
                          <JarTag color={jar.color}>{jar.name}</JarTag>
                        ) : bankTransfer ? <span data-no-translate="true" className="text-xs text-sky-300">{isEnglish ? 'Between my accounts' : 'Nội bộ, không tính thu chi'}</span> : (
                          '-'
                        )}
                      </td>
                      <td role="cell" className="p-3.5 font-medium text-zinc-300 max-md:col-start-1 max-md:row-start-3 max-md:min-w-0 max-md:break-words max-md:p-0 max-md:text-[11px] max-md:text-zinc-400">
                        {bankTransfer ? <span data-no-translate="true">{uniqueAccounts.find(a => a.id === tx.bankAccountId)?.bankName} · {uniqueAccounts.find(a => a.id === tx.bankAccountId)?.accountNumber} → {uniqueAccounts.find(a => a.id === tx.transferToBankAccountId)?.bankName} · {uniqueAccounts.find(a => a.id === tx.transferToBankAccountId)?.accountNumber}</span> : isTransfer && (tx.sourceBankCode || tx.destinationBankCode)
                          ? `${tx.sourceBankCode || '?'} → ${tx.destinationBankCode || '?'}`
                          : tx.bankAccountId
                            ? <span data-no-translate="true">{uniqueAccounts.find((account) => account.id === tx.bankAccountId)?.bankName || tx.bankName} · {uniqueAccounts.find((account) => account.id === tx.bankAccountId)?.accountNumber}</span>
                            : tx.bankName || jar?.bankName || '-'}
                      </td>
                      <td role="cell" className="p-3.5 text-right font-black font-mono text-sm tabular-nums max-md:col-start-2 max-md:row-start-1 max-md:whitespace-nowrap max-md:p-0">
                        <span className={isIncome ? 'text-emerald-400' : isTransfer ? 'text-sky-400' : 'text-zinc-100'}>
                          {isIncome || tx.loanComponent === 'principal' ? '+' : tx.loanComponent === 'disbursement' ? '−' : isTransfer ? '↔ ' : '-'}{formatVND(tx.amount, isAmountsHidden)}
                        </span>
                      </td>

                      <td role="cell" className="p-3.5 text-center max-md:col-start-2 max-md:row-span-2 max-md:row-start-2 max-md:self-end max-md:justify-self-end max-md:p-0">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => onEditTransaction(tx)}
                            disabled={!canModify || bankTransfer && !tx.salaryCycleStart}
                            className="cursor-pointer rounded-lg p-1.5 max-md:p-3 max-md:-my-1.5 text-zinc-500 transition-colors hover:bg-indigo-500/10 hover:text-indigo-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-zinc-500"
                            title={canModify ? 'Chỉnh sửa giao dịch' : 'Giao dịch này được khóa để bảo toàn dữ liệu chu kỳ'}
                            aria-label="Chỉnh sửa giao dịch"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteTransaction(tx.id)}
                            disabled={!canModify || Boolean(tx.salaryCycleStart)}
                            className="cursor-pointer rounded-lg p-1.5 max-md:p-3 max-md:-my-1.5 text-zinc-500 transition-colors hover:bg-rose-500/10 hover:text-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-500/50 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-zinc-500"
                            title={canModify
                              ? 'Xóa giao dịch'
                              : referencesArchivedJar
                                ? 'Giao dịch thuộc hũ đã lưu trữ và được khóa để bảo toàn tiền đã chuyển'
                                : 'Giao dịch lịch sử này không có đủ snapshot để tính lại an toàn'}
                            aria-label="Xóa giao dịch"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                      );
                    })}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
