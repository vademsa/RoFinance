import React, { useEffect, useMemo, useState } from 'react';
import { X, Plus, AlertTriangle, AlertCircle, ArrowUpRight, ArrowDownLeft, RefreshCw, Calendar, Tag, Building2, Sparkles } from 'lucide-react';
import { BankAccount, DebtItem, Jar, MonthlyCycleSummary, Transaction, TransactionCategory } from '../types';
import { isBankOnlyIncome, isBankOnlyExpense } from '../../shared/transactions';
import { formatVND } from '../utils/formatters';
import { getDisplayCurrencyCode, getRuntimePreferences } from '../lib/preferences';
import { CurrencyInput } from './CurrencyInput';
import {
  getFinancialCycleStart,
  getBackdatableJarIds,
  getNextFinancialCycleStart,
  isDateInCycle,
  toLocalDateKey,
} from '../utils/monthlyCycle';
import { getHistoricalSummaryForDate } from '../utils/historicalBalances';
import { getTransactionCategories } from '../constants/categories';
import { CategoryPicker } from './CategoryPicker';
import { CategoryIcon } from './CategoryIcon';
import {
  CASH_PAYMENT_METHOD,
  findPaymentMethodByCode,
  PAYMENT_METHOD_OPTIONS,
} from '../../shared/banks';
import { getDynamicAmountSuggestions } from '../utils/amountSuggestions';
import { getJarTransactionAccountId } from '../utils/bankAccounts';
import { getTransactionJarMaximum } from '../utils/transactionForm';
import { suggestExpenseCategory } from '../utils/categorySuggestion';
import { getEntryDefaults, getFrequentCategories } from '../utils/simpleMode';
import { localizeText } from './TranslationLayer';
import { DebtPaymentFields } from './DebtPaymentFields';
import { type DebtChoice, fitDebtPayments, isDebtExpense, resolveDebtPayments, suggestDebtChoices, syncDebtPayments } from '../utils/debtPayments';
const EMPTY_BANK_ACCOUNTS: BankAccount[] = [];
const EMPTY_TRANSACTIONS: Transaction[] = [];
const EMPTY_DEBTS: DebtItem[] = [];

/** A payment of one debt, filled in from its schedule. */
export interface DebtEntryStart { debtId: string; name: string; amount: number; once: boolean }

/** An expense that was just paid by QR. */
export interface PaidEntryStart { amount: number; description: string; accountId?: string }

interface TransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  jars: Jar[];
  bankAccounts?: BankAccount[];
  /** History used to suggest a category from the user's own habits. */
  transactions?: Transaction[];
  /** Debts an expense can pay down. */
  debts?: DebtItem[];
  onAddTransaction: (newTx: Omit<Transaction, 'id'>) => boolean | void;
  onUpdateTransaction: (id: string, transaction: Omit<Transaction, 'id'>) => boolean | void;
  customCategories: TransactionCategory[];
  onAddCategory: (category: TransactionCategory) => void;
  onUpdateCategory: (category: TransactionCategory) => void;
  initialJarId?: string | null;
  resetDay: number;
  monthlySummaries: MonthlyCycleSummary[];
  initialDate?: string;
  initialType?: 'expense' | 'income';
  editingTransaction?: Transaction | null;
  debtEntry?: DebtEntryStart | null;
  paidEntry?: PaidEntryStart | null;
  /** Why the last attempt to save was refused. */
  saveError?: string;
  isAmountsHidden?: boolean;
  /** New expenses ask only for amount and category until details are opened. */
  quickEntry?: boolean;
}

export const TransactionModal: React.FC<TransactionModalProps> = ({
  isOpen,
  onClose,
  jars,
  bankAccounts = EMPTY_BANK_ACCOUNTS,
  transactions = EMPTY_TRANSACTIONS,
  debts = EMPTY_DEBTS,
  onAddTransaction,
  onUpdateTransaction,
  customCategories,
  onAddCategory,
  onUpdateCategory,
  initialJarId,
  resetDay,
  monthlySummaries,
  initialDate,
  initialType = 'expense',
  editingTransaction,
  debtEntry: debtStart = null,
  paidEntry = null,
  saveError = '',
  isAmountsHidden = false,
  quickEntry = false,
}) => {
  const [type, setType] = useState<'expense' | 'income' | 'transfer'>('expense');
  const [amount, setAmount] = useState<number>(0);
  const [amountError, setAmountError] = useState('');
  const [dateError, setDateError] = useState('');
  const [isRefused, setIsRefused] = useState(false);
  const [debtSelection, setDebtSelection] = useState<DebtChoice[] | null>(null);
  const [debtError, setDebtError] = useState('');
  const [jarId, setJarId] = useState<string>(jars[0]?.id || '');
  const [chosenCategory, setCategorySelection] = useState<Pick<TransactionCategory, 'name' | 'icon'> & { id?: string }>({ name: 'Ăn sáng', icon: 'utensils' });
  const [isCategoryManual, setIsCategoryManual] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [isPickingOther, setIsPickingOther] = useState(false);
  const [categoryError, setCategoryError] = useState('');
  const [openedAt, setOpenedAt] = useState(() => new Date());
  const selectCategory = (next?: TransactionCategory, fallback = 'Khác') => setCategorySelection({ name: next?.name || fallback, id: next?.id, icon: next?.icon || 'tag' });
  const [date, setDate] = useState<string>(toLocalDateKey(new Date()));
  const [description, setDescription] = useState<string>('');
  const suggestion = useMemo(() => isOpen && !editingTransaction && type === 'expense'
    ? suggestExpenseCategory({ amount, date, transactions, now: openedAt,
        categories: getTransactionCategories('expense', undefined, customCategories) })
    : null, [isOpen, editingTransaction, type, amount, date, transactions, openedAt, customCategories]);
  // A suggestion only stands in for the default; it never replaces the user's own choice.
  const appliedSuggestion = isCategoryManual ? null : suggestion;
  const categorySelection = appliedSuggestion
    ? { name: appliedSuggestion.category.name, id: appliedSuggestion.category.id, icon: appliedSuggestion.category.icon }
    : chosenCategory;
  const category = categorySelection.name;
  const [paymentMethodCode, setPaymentMethodCode] = useState<string>(CASH_PAYMENT_METHOD.code);
  const [incomeJarIds, setIncomeJarIds] = useState<string[]>([]);
  const [incomeDestination, setIncomeDestination] = useState<'jars' | 'bank'>('jars');
  const [expenseDestination, setExpenseDestination] = useState<'jar' | 'bank'>('jar');
  const [receivingAccountId, setReceivingAccountId] = useState('');
  const [personalAccountId, setPersonalAccountId] = useState('CASH');
  const [transferToJarId, setTransferToJarId] = useState<string>(jars[1]?.id || '');
  const selectJarAccount = (selected: Jar[]) => {
    if (paidEntry?.accountId) return; // The money has already left this account.
    const linkedId = getJarTransactionAccountId(selected, bankAccounts);
    // An unconfigured jar has no authority to replace an actual account choice.
    setPersonalAccountId(current => linkedId === 'CASH' ? current : linkedId);
  };

  const isQuick = quickEntry && !editingTransaction && type === 'expense' && !detailsOpen;

  useEffect(() => {
    if (!isOpen) return;
    const nextType = editingTransaction?.type || initialType;
    setType(nextType);
    setOpenedAt(new Date());
    setIsCategoryManual(false);
    setDetailsOpen(false);
    setIsPickingOther(false);
    setCategoryError('');
    setIncomeDestination(editingTransaction && isBankOnlyIncome(editingTransaction) ? 'bank' : 'jars');
    setExpenseDestination(editingTransaction && isBankOnlyExpense(editingTransaction) ? 'bank' : 'jar');
    setReceivingAccountId(editingTransaction?.bankAccountId || bankAccounts[0]?.id || '');
    setAmount(editingTransaction?.amount || debtStart?.amount || paidEntry?.amount || 0);
    setIsRefused(false);
    setAmountError('');
    setDateError('');
    setDebtSelection(debtStart ? [{ debtId: debtStart.debtId }] : null);
    setDebtError('');
    const nextDate = editingTransaction?.date || initialDate || toLocalDateKey(new Date());
    setDate(nextDate);
    setDescription(editingTransaction?.description || (debtStart ? `${getRuntimePreferences().language === 'en' ? 'Payment' : 'Trả nợ'}: ${debtStart.name}` : paidEntry?.description || ''));
    const isHistoricalDate = nextDate < toLocalDateKey(getFinancialCycleStart(new Date(), resetDay));
    const eligibleIds = isHistoricalDate
      ? getBackdatableJarIds(getHistoricalSummaryForDate(monthlySummaries, nextDate, resetDay))
      : new Set(jars.map((jar) => jar.id));
    const eligibleJars = jars.filter((jar) => eligibleIds.has(jar.id));
    const initialJar = eligibleJars.find((jar) => jar.id === editingTransaction?.jarId)
      || eligibleJars.find((jar) => jar.id === initialJarId)
      || eligibleJars[0];
    setJarId(initialJar?.id || '');
    setPaymentMethodCode(
      findPaymentMethodByCode(editingTransaction?.paymentMethodCode)?.code
      || findPaymentMethodByCode(initialJar?.bankCode)?.code
      || CASH_PAYMENT_METHOD.code
    );
    const editableAllocationIds = editingTransaction?.allocations
      ?.map((allocation) => allocation.jarId)
      .filter((id) => eligibleIds.has(id));
    setIncomeJarIds(editableAllocationIds?.length ? editableAllocationIds : initialJar ? [initialJar.id] : []);
    setPersonalAccountId(editingTransaction
      ? editingTransaction.bankAccountId || (editingTransaction.paymentMethodCode && editingTransaction.paymentMethodCode !== 'CASH' ? 'LEGACY' : 'CASH')
      : paidEntry?.accountId || getJarTransactionAccountId(initialJar ? [initialJar] : [], bankAccounts));
    const destination = jars.find((jar) => jar.id === editingTransaction?.transferToJarId)
      || jars.find((jar) => jar.id !== initialJar?.id);
    if (destination) setTransferToJarId(destination.id);
    const initialCategories = getTransactionCategories(
      nextType === 'income' ? 'income' : 'expense',
      initialJar?.code,
      customCategories,
    );
    const initialCategory = editingTransaction
      ? initialCategories.find(category => category.id === editingTransaction.categoryId)
        || initialCategories.find(category => category.name === editingTransaction.category)
      : initialCategories[0];
    setCategorySelection({ name: editingTransaction?.category || initialCategory?.name || 'Khác',
      id: editingTransaction?.categoryId || initialCategory?.id,
      icon: editingTransaction?.categoryIcon || initialCategory?.icon || 'tag' });
    if (debtStart && !editingTransaction) {
      const kind = /thẻ|credit|visa|master/i.test(debtStart.name) ? 'credit-card' : debtStart.once ? 'bank-loan' : 'installment';
      const debtCategory = getTransactionCategories('expense', undefined, customCategories).find((item) => item.id === `default-expense-debt-${kind}`);
      if (debtCategory) { setCategorySelection({ name: debtCategory.name, id: debtCategory.id, icon: debtCategory.icon }); setIsCategoryManual(true); setDetailsOpen(true); }
    }
  }, [editingTransaction, initialJarId, initialDate, initialType, isOpen, jars, monthlySummaries, resetDay, bankAccounts, debtStart, paidEntry]);

  const hasQuickCategory = isCategoryManual || Boolean(appliedSuggestion);
  const frequentCategories = useMemo(() => isOpen && quickEntry
    ? getFrequentCategories(transactions, getTransactionCategories('expense', undefined, customCategories), 7) : [],
  [isOpen, quickEntry, transactions, customCategories]);

  // Quick entry files a category where it was filed last time. A jar chosen by
  // the user (opened from its card, or in details) is never replaced.
  useEffect(() => {
    if (!isOpen || !isQuick || !hasQuickCategory || initialJarId) return;
    const isHistoricalDate = date < toLocalDateKey(getFinancialCycleStart(new Date(), resetDay));
    const eligibleIds = isHistoricalDate ? getBackdatableJarIds(getHistoricalSummaryForDate(monthlySummaries, date, resetDay)) : null;
    const eligibleJars = eligibleIds ? jars.filter((jar) => eligibleIds.has(jar.id)) : jars;
    const known = getEntryDefaults(categorySelection, transactions, eligibleJars, bankAccounts);
    if (known?.destination === 'bank') {
      setExpenseDestination('bank');
      setReceivingAccountId(paidEntry?.accountId || known.accountId);
      return;
    }
    const defaultJarCode = getTransactionCategories('expense', undefined, customCategories)
      .find((item) => item.id === categorySelection.id)?.jarCode;
    const jar = eligibleJars.find((item) => item.id === known?.jarId)
      || eligibleJars.find((item) => item.code === defaultJarCode) || eligibleJars[0];
    if (!jar) return;
    setExpenseDestination('jar');
    setJarId(jar.id);
    setPersonalAccountId(paidEntry?.accountId || known?.accountId || getJarTransactionAccountId([jar], bankAccounts));
  }, [isOpen, isQuick, hasQuickCategory, initialJarId, categorySelection.id, categorySelection.name, date, jars, bankAccounts, transactions, customCategories, monthlySummaries, resetDay, paidEntry]);

  // Errors about the date, jar or account belong to fields that quick entry hides.
  useEffect(() => { if (dateError) setDetailsOpen(true); }, [dateError]);
  useEffect(() => {
    if (isOpen && isQuick) document.getElementById('transaction-amount')?.focus({ preventScroll: true });
  }, [isOpen]);

  if (!isOpen) return null;

  const now = new Date();
  const todayKey = toLocalDateKey(now);
  const currentCycleStart = getFinancialCycleStart(now, resetDay);
  const currentCycleEnd = getNextFinancialCycleStart(currentCycleStart, resetDay);
  const isPreviousCycleDate = type !== 'transfer' && Boolean(date && date < toLocalDateKey(currentCycleStart));
  const historicalSummary = isPreviousCycleDate ? getHistoricalSummaryForDate(monthlySummaries, date, resetDay) : undefined;
  const previousCycleJarIds = getBackdatableJarIds(historicalSummary);
  const previousCycleJars = jars.filter((jar) => previousCycleJarIds.has(jar.id));
  const canBackdateTransaction = Boolean(historicalSummary && previousCycleJars.length > 0);
  const expenseJars = isPreviousCycleDate ? previousCycleJars : jars;
  const incomeJars = isPreviousCycleDate ? previousCycleJars : jars;
  const selectableJars = type === 'expense' ? expenseJars : type === 'income' ? incomeJars : jars;
  const selectedJar = selectableJars.find((j) => j.id === jarId) || selectableJars[0];
  const selectedDestinationJar = jars.find((j) => j.id === transferToJarId);
  const bankOnly = type === 'income' && incomeDestination === 'bank';
  const bankOnlyExpense = type === 'expense' && expenseDestination === 'bank';
  const receivingAccount = bankAccounts.find((account) => account.id === receivingAccountId);
  const personalAccount = bankAccounts.find(account => account.id === personalAccountId);
  const isEnglish = getRuntimePreferences().language === 'en';
  const t = (vi: string, en: string) => isEnglish ? en : vi;
  const maximum = getTransactionJarMaximum(selectedJar, date, resetDay, monthlySummaries, editingTransaction);
  const showJarMaximum = type === 'transfer' || type === 'expense' && !bankOnlyExpense;
  const actualAccount = bankOnly || bankOnlyExpense ? receivingAccount : personalAccount;
  const accountLabel = (account: BankAccount, includeHolder = false) =>
    `${account.bankName} · ${account.accountNumber}${includeHolder ? ` · ${account.accountHolder}` : ''} · ${t('Số dư', 'Balance')}: ${formatVND(account.balance, isAmountsHidden)}${account.balanceReconciled === false ? ` · ${t('Chưa đối soát', 'Unreconciled')}` : ''}`;
  const balanceHint = type !== 'transfer' && actualAccount ? <p data-transaction-account-balance data-no-translate="true"
    className="transaction-account-balance rounded-xl border border-zinc-700 bg-[#121214] px-3 py-2 text-xs text-zinc-200">
    {t('Số dư tài khoản hiện tại', 'Current account balance')}: <strong className="font-mono">{formatVND(actualAccount.balance, isAmountsHidden)}</strong>
    <span className="mt-1 block text-[11px]">{actualAccount.balanceReconciled === false
      ? t('Chưa đối soát số dư thực. Đây không phải hạn mức hũ.', 'Not reconciled against the bank yet. This is not a jar budget.')
      : t('Theo sổ tài khoản đã ghi nhận, không phải hạn mức hũ.', 'From the recorded account ledger, not the jar budget.')}</span>
  </p> : null;
  const categories = getTransactionCategories(
    type === 'income' ? 'income' : 'expense',
    bankOnly || bankOnlyExpense ? undefined : selectedJar?.code,
    customCategories,
  );
  const selectedPaymentMethod = bankOnly || bankOnlyExpense
    ? findPaymentMethodByCode(receivingAccount?.bankCode) || CASH_PAYMENT_METHOD
    : type === 'transfer'
    ? findPaymentMethodByCode(selectedJar?.bankCode) || CASH_PAYMENT_METHOD
    : personalAccount ? findPaymentMethodByCode(personalAccount.bankCode) || CASH_PAYMENT_METHOD
    : personalAccountId === 'LEGACY' ? findPaymentMethodByCode(paymentMethodCode) || CASH_PAYMENT_METHOD : CASH_PAYMENT_METHOD;

  const jarCodeOf = (entry: Pick<Transaction, 'jarId'>) => jars.find((jar) => jar.id === entry.jarId)?.code;
  const debtEntry = { type, amount, date, description, category, categoryId: categorySelection.id };
  const debtJarCode = bankOnlyExpense ? undefined : selectedJar?.code;
  const paysDebt = type === 'expense' && debts.length > 0 && (isDebtExpense(debtEntry, debtJarCode) || Boolean(debtSelection?.length) || Boolean(editingTransaction?.debtPayments?.length));
  const otherTransactions = paysDebt && editingTransaction ? transactions.filter((item) => item.id !== editingTransaction.id) : transactions;
  const debtsBefore = paysDebt ? syncDebtPayments(debts, otherTransactions) : EMPTY_DEBTS;
  const payableDebts = debtsBefore.filter((debt) => debt.remainingAmount > 0);
  const showsDebts = payableDebts.length > 0;
  // Untouched, an entry keeps its own links; an older entry without any is not guessed at.
  const initialDebtChoices: DebtChoice[] = editingTransaction?.debtPayments
    ? editingTransaction.debtPayments.map((payment) => amount === editingTransaction.amount ? payment : { debtId: payment.debtId })
    : editingTransaction && isDebtExpense(editingTransaction, jarCodeOf(editingTransaction)) ? []
    : suggestDebtChoices(debtEntry, debtJarCode, debtsBefore, otherTransactions);
  const debtChoices = (debtSelection || initialDebtChoices).filter((choice) => payableDebts.some((debt) => debt.id === choice.debtId));
  const debtPayments = resolveDebtPayments(debtChoices, amount, date, payableDebts);
  // Links to debts that are closed or deleted are not offered, but must survive an edit.
  const hiddenDebtPayments = (editingTransaction?.debtPayments || []).filter((payment) => !payableDebts.some((debt) => debt.id === payment.debtId));

  // Budget alert simulation before submission
  const projectedSpent = (selectedJar?.currentSpent || 0) + (type === 'expense' && !bankOnlyExpense ? amount : 0);
  const projectedPercentage = selectedJar?.targetBudget > 0 ? (projectedSpent / selectedJar.targetBudget) * 100 : 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (amount <= 0) {
      setAmountError('Vui lòng nhập số tiền lớn hơn 0.');
      return;
    }
    if (isQuick && !hasQuickCategory) {
      setCategoryError(t('Hãy chọn một danh mục.', 'Choose a category.'));
      return;
    }
    const belongsToCurrentCycle = isDateInCycle(date, currentCycleStart, currentCycleEnd);
    const belongsToPreviousCycle = date < toLocalDateKey(currentCycleStart);
    const allowedDate = date <= todayKey && (
      belongsToCurrentCycle ||
      (type !== 'transfer' && (bankOnly || bankOnlyExpense || canBackdateTransaction) && belongsToPreviousCycle)
    );
    if (!allowedDate) {
      setDateError(type === 'transfer'
        ? 'Chuyển hũ chỉ được ghi trong chu kỳ hiện tại.'
        : 'Chu kỳ cũ cần có số dư đầu kỳ của hũ trước khi ghi thu hoặc chi.');
      return;
    }
    if ((bankOnly || bankOnlyExpense) && !receivingAccount) {
      setDateError('Hãy chọn một tài khoản ngân hàng đã lưu.');
      return;
    }
    if (!bankOnly && !bankOnlyExpense && type !== 'transfer' && !['CASH', 'LEGACY'].includes(personalAccountId) && !personalAccount) {
      setDateError('Hãy chọn một tài khoản ngân hàng đã lưu.'); return;
    }
    const invalidPreviousIncomeAllocation = type === 'income' && !bankOnly && belongsToPreviousCycle && (
      incomeJarIds.length === 0 || incomeJarIds.some((id) => !previousCycleJarIds.has(id))
    );
    if ((!bankOnly && !bankOnlyExpense && !selectedJar) ||
      (type === 'expense' && !bankOnlyExpense && belongsToPreviousCycle && !previousCycleJarIds.has(selectedJar!.id)) ||
      invalidPreviousIncomeAllocation) {
      setDateError('Hũ này không tồn tại trong dữ liệu tổng kết của chu kỳ đã chọn.');
      return;
    }
    if (showsDebts) {
      if (debtPayments.reduce((total, payment) => total + payment.amount, 0) > amount) {
        setDebtError(t('Tổng số trừ vào nợ đang lớn hơn số tiền của giao dịch.', 'The debt deductions add up to more than this entry.')); return;
      }
      const excess = payableDebts.find((debt) => (debtPayments.find((payment) => payment.debtId === debt.id)?.amount || 0) > Math.ceil(debt.remainingAmount));
      if (excess) { setDebtError(t(`Số trừ vào “${excess.name}” lớn hơn số còn nợ.`, `The deduction for “${excess.name}” is more than what is owed.`)); return; }
    }
    if (type === 'transfer' && (!selectedDestinationJar || selectedDestinationJar.id === selectedJar?.id)) return;

    const preserveExistingAllocations = type === 'income' &&
      editingTransaction?.type === 'income' &&
      editingTransaction.amount === amount &&
      editingTransaction.allocations?.length === incomeJarIds.length &&
      editingTransaction.allocations.every((allocation, index) => (
        allocation.jarId === incomeJarIds[index]
      ));
    const incomeAllocations = type === 'income' && !bankOnly
      ? preserveExistingAllocations
        ? editingTransaction.allocations?.map((allocation) => ({ ...allocation }))
        : incomeJarIds.map((selectedJarId, index) => {
            const baseAmount = Math.floor(amount / incomeJarIds.length);
            return {
              jarId: selectedJarId,
              amount:
                index === incomeJarIds.length - 1
                  ? amount - baseAmount * (incomeJarIds.length - 1)
                  : baseAmount,
            };
          })
      : undefined;
    const transactionData: Omit<Transaction, 'id'> = {
      type,
      amount,
      jarId: (bankOnly || bankOnlyExpense) ? '' : type === 'income' ? (incomeJarIds[0] || jarId) : jarId,
      bankAccountId: type === 'transfer' ? undefined : (bankOnly || bankOnlyExpense) ? receivingAccount?.id : personalAccount?.id,
      category: type === 'transfer' ? 'Chuyển khoản nội bộ' : category,
      categoryId: type === 'transfer' ? undefined : categorySelection.id,
      categoryIcon: type === 'transfer' ? 'rotate-ccw' : categorySelection.icon,
      date,
      description: description || (type === 'expense'
        ? (bankOnlyExpense ? 'Chi tiêu tài khoản ngân hàng' : 'Chi tiêu cá nhân')
        : type === 'income' ? 'Thu nhập bổ sung' : `Chuyển từ ${selectedJar?.name} sang ${selectedDestinationJar?.name}`),
      paymentMethodCode: selectedPaymentMethod.code,
      bankName: selectedPaymentMethod.shortName,
      transferToJarId: type === 'transfer' ? selectedDestinationJar?.id : undefined,
      sourceAccountNumber: editingTransaction?.bankTransactionId
        ? editingTransaction.sourceAccountNumber
        : type === 'transfer' ? selectedJar?.accountNumber : undefined,
      bankTransactionId: editingTransaction?.bankTransactionId,
      recipientAccount: type === 'transfer' ? selectedDestinationJar?.accountNumber : undefined,
      sourceBankCode: type === 'transfer' ? selectedJar?.bankCode : undefined,
      destinationBankCode: type === 'transfer' ? selectedDestinationJar?.bankCode : undefined,
      allocations: incomeAllocations,
      debtPayments: type === 'expense' && (debtPayments.length || debtSelection || editingTransaction?.debtPayments)
        ? fitDebtPayments([...debtPayments, ...hiddenDebtPayments], amount) : undefined,
    };
    const wasSaved = editingTransaction
      ? onUpdateTransaction(editingTransaction.id, transactionData)
      : onAddTransaction(transactionData);
    setIsRefused(wasSaved === false);
    if (wasSaved === false) return;

    // Reset form
    setAmount(0);
    setAmountError('');
    setDescription('');
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    onClose();
  };

  const handleSuggestedAmount = (suggestedAmount: number) => {
    setAmountError('');
    setAmount(suggestedAmount);
  };

  const debtFields = showsDebts && <DebtPaymentFields debts={payableDebts} amount={amount} choices={debtChoices} payments={debtPayments} error={debtError} hidden={isAmountsHidden}
            english={isEnglish} onChange={(next) => { setDebtSelection(next); setDebtError(''); }} />;

  const amountSuggestions = getDynamicAmountSuggestions(amount);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 overflow-y-auto"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="transaction-modal-title" className="bg-[#18181b] rounded-[32px] shadow-2xl max-w-lg w-full overflow-hidden border border-zinc-800 my-8 text-zinc-100">
        {/* Header */}
        <div className="bg-[#121214] text-white p-5 flex items-center justify-between border-b border-zinc-800">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 bg-indigo-500/10 text-indigo-400 rounded-2xl border border-indigo-500/20">
              <Plus className="w-5 h-5" />
            </div>
            <h2 id="transaction-modal-title" className="text-lg font-black tracking-tight">
              {editingTransaction ? 'Chỉnh Sửa Giao Dịch' : 'Thêm Giao Dịch Mới'}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="text-zinc-400 hover:text-white p-1.5 rounded-xl hover:bg-zinc-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form data-transaction-form onSubmit={handleSubmit} className="p-6 space-y-5">
          {/* Type Selector Tabs */}
          <div className="grid grid-cols-3 gap-2 bg-[#121214] p-1.5 rounded-2xl border border-zinc-800">
            <button
              type="button"
              onClick={() => {
                setType('expense');
                setDateError('');
                setExpenseDestination('jar');
                if (type !== 'expense') selectJarAccount(selectedJar ? [selectedJar] : []);
                if (isPreviousCycleDate && !previousCycleJarIds.has(jarId) && previousCycleJars[0]) {
                  setJarId(previousCycleJars[0].id);
                }
                const expenseCategories = getTransactionCategories('expense', selectedJar?.code, customCategories);
                selectCategory(expenseCategories[0]);
              }}
              className={`py-2 text-xs font-bold rounded-xl transition-all flex items-center justify-center space-x-1.5 ${
                type === 'expense'
                  ? 'bg-rose-600 text-white shadow-md shadow-rose-600/20'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
              }`}
            >
              <ArrowUpRight className="w-4 h-4" />
              <span>Chi Tiêu</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setType('income');
                if (type !== 'income') selectJarAccount(incomeJars.filter(jar => incomeJarIds.includes(jar.id)));
                setDateError('');
                if (isPreviousCycleDate) {
                  const retainedIds = incomeJarIds.filter((id) => previousCycleJarIds.has(id));
                  const nextIds = retainedIds.length
                    ? retainedIds
                    : previousCycleJars[0]
                      ? [previousCycleJars[0].id]
                      : [];
                  setIncomeJarIds(nextIds);
                  if (!previousCycleJarIds.has(jarId) && nextIds[0]) setJarId(nextIds[0]);
                }
                selectCategory(getTransactionCategories('income', undefined, customCategories)[0], 'Thu nhập khác');
                if (incomeJarIds.length === 0 && selectedJar) setIncomeJarIds([selectedJar.id]);
              }}
              className={`py-2 text-xs font-bold rounded-xl transition-all flex items-center justify-center space-x-1.5 ${
                type === 'income'
                  ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
              }`}
            >
              <ArrowDownLeft className="w-4 h-4" />
              <span>Thu Nhập</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setType('transfer');
                if (date < toLocalDateKey(currentCycleStart)) setDate(todayKey);
                setDateError('');
                selectCategory(undefined, 'Chuyển khoản nội bộ');
                setPaymentMethodCode(findPaymentMethodByCode(selectedJar?.bankCode)?.code || CASH_PAYMENT_METHOD.code);
                if (!transferToJarId || transferToJarId === selectedJar?.id) {
                  setTransferToJarId(jars.find((jar) => jar.id !== selectedJar?.id)?.id || '');
                }
              }}
              className={`py-2 text-xs font-bold rounded-xl transition-all flex items-center justify-center space-x-1.5 ${
                type === 'transfer'
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
              }`}
            >
              <RefreshCw className="w-4 h-4" />
              <span>Chuyển Hũ</span>
            </button>
          </div>

          {/* Amount Field */}
          <div className="space-y-2">
            <label htmlFor="transaction-amount" className="block text-xs font-bold uppercase tracking-wider text-zinc-400">
              Số Tiền ({getDisplayCurrencyCode()})
            </label>
            <div className="relative">
              <CurrencyInput
                id="transaction-amount"
                value={amount}
                hideAmount={isAmountsHidden}
                onValueChange={(value) => {
                  setAmount(value === '' ? 0 : value);
                  setAmountError('');
                }}
                placeholder="0"
                required
                min={1000}
                className={`w-full pl-4 pr-16 py-3.5 text-2xl font-black font-mono text-white bg-[#121214] border rounded-2xl focus:outline-none transition-all ${amountError ? 'border-rose-500 focus:border-rose-400' : 'border-zinc-700 focus:border-indigo-500'}`}
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-black text-zinc-400">
                {getDisplayCurrencyCode()}
              </span>
            </div>

            {showJarMaximum && !isQuick && <div data-no-translate="true" className="flex items-center justify-between gap-3">
              <p id="transaction-max-hint" className="min-w-0 text-xs text-zinc-300">
                {t('Hạn mức hũ còn khả dụng', 'Remaining jar budget')}: <strong className="font-mono">{maximum === null ? '—' : formatVND(maximum, isAmountsHidden)}</strong>
              </p>
              <button id="transaction-max" type="button" disabled={maximum === null || maximum <= 0}
                aria-label={t('Điền toàn bộ hạn mức hũ còn khả dụng', 'Use the full remaining jar budget')} aria-describedby="transaction-max-hint"
                onClick={() => { if (maximum !== null && maximum > 0) { setAmount(maximum); setAmountError(''); } }}
                className="min-h-11 shrink-0 cursor-pointer rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-4 text-sm font-bold text-indigo-200 transition-colors hover:bg-indigo-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40">Max</button>
            </div>}

            {amountError && <p role="alert" className="text-[11px] font-semibold text-rose-400">{amountError}</p>}

            {!isAmountsHidden && amountSuggestions.length > 0 && !(isQuick && amount >= 1000) && (
              <div className="pt-1" aria-label="Gợi ý số tiền theo giá trị đang nhập">
                <div className="mb-1.5 text-[10px] font-semibold text-zinc-500">Gợi ý theo số đang nhập</div>
                <div className="flex flex-wrap gap-1.5">
                  {amountSuggestions.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => handleSuggestedAmount(suggestion)}
                      className={`cursor-pointer rounded-xl border px-2.5 py-1 font-mono text-xs font-bold transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/50 ${
                        amount === suggestion
                          ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                          : 'border-zinc-800 bg-[#1c1c20] text-zinc-300 hover:bg-zinc-800'
                      }`}
                    >
                      {formatVND(suggestion, isAmountsHidden)}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {isQuick && <div data-quick-entry data-no-translate="true" className="space-y-3">
            <p id="quick-category-label" className="text-sm font-bold text-zinc-200">{t('Chi cho việc gì?', 'What was it for?')}</p>
            <div role="group" aria-labelledby="quick-category-label" className="flex flex-wrap gap-2">
              {(hasQuickCategory && !frequentCategories.some((item) => item.id === categorySelection.id)
                ? [{ ...categorySelection, id: categorySelection.id || categorySelection.name, isCustom: categorySelection.id?.startsWith('custom-') }, ...frequentCategories.slice(0, -1)]
                : frequentCategories).map((item) => {
                const selected = hasQuickCategory && item.id === (categorySelection.id || categorySelection.name);
                return <button key={item.id} type="button" aria-pressed={selected}
                  onClick={() => { const next = categories.find((option) => option.id === item.id); if (next) { setIsCategoryManual(true); selectCategory(next); } setCategoryError(''); setIsPickingOther(false); }}
                  className={'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ' +
                    (selected ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-zinc-700 bg-[#121214] text-zinc-200 hover:bg-zinc-800')}>
                  <CategoryIcon name={item.icon} className="h-4 w-4 shrink-0" />{item.isCustom ? item.name : localizeText(item.name, isEnglish ? 'en' : 'vi')}
                </button>;
              })}
              <button type="button" aria-expanded={isPickingOther} onClick={() => setIsPickingOther((value) => !value)}
                className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-dashed border-zinc-600 px-3.5 text-sm font-semibold text-indigo-300 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">{t('Mục khác…', 'More…')}</button>
            </div>
            {isPickingOther && <CategoryPicker required key="quick" categories={categories} customCategories={customCategories}
              value={category} valueId={categorySelection.id} valueIcon={categorySelection.icon} type="expense"
              onChange={(next) => { setIsCategoryManual(true); selectCategory(next); setCategoryError(''); setIsPickingOther(false); }}
              onAddCategory={onAddCategory} onUpdateCategory={onUpdateCategory} />}
            {categoryError && <p role="alert" className="text-xs font-semibold text-rose-400">{categoryError}</p>}
            {appliedSuggestion && <p role="status" data-category-suggestion className="flex items-start gap-1.5 text-xs text-indigo-300">
              <Sparkles className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />{t('Chọn sẵn theo thói quen của bạn vào giờ này.', 'Preselected from your habits at this time of day.')}</p>}
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-[#121214] px-4 py-3">
              <p data-quick-summary className="min-w-0 break-words text-xs leading-relaxed text-zinc-400">
                {(bankOnlyExpense ? [t('Ngoài hũ', 'Outside jars'), receivingAccount?.bankName] : [selectedJar && localizeText(selectedJar.name, isEnglish ? 'en' : 'vi'), personalAccount?.bankName || t('Tiền mặt', 'Cash')])
                  .concat(date === todayKey ? t('Hôm nay', 'Today') : date.split('-').reverse().join('/')).filter(Boolean).join(' · ')}</p>
              <button type="button" onClick={() => { if (appliedSuggestion) { selectCategory(appliedSuggestion.category); setIsCategoryManual(true); } setDetailsOpen(true); }}
                className="min-h-11 shrink-0 cursor-pointer rounded-xl px-2 text-xs font-bold text-indigo-300 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">{t('Thêm chi tiết', 'More details')}</button>
            </div>
          </div>}

          {isQuick && debtFields}

          {/* Jar / Bank Selection */}
          {isQuick ? null : type === 'income' ? (
            <div className="space-y-2">
              <label htmlFor="income-destination" className="block text-xs font-bold uppercase tracking-wider text-zinc-400">Cách nhận tiền</label>
              <select id="income-destination" required value={incomeDestination} onChange={(event) => {
                setIncomeDestination(event.target.value as 'jars' | 'bank'); setDateError('');
              }} className="w-full p-3 bg-[#121214] border border-zinc-700 rounded-2xl font-semibold text-xs text-white focus:outline-none focus:border-indigo-500">
                <option value="jars">Phân bổ khoản thu vào các hũ</option>
                <option value="bank">Nhận vào tài khoản, không phân bổ hũ</option>
              </select>
              {bankOnly ? <div className="space-y-2">
                <label htmlFor="income-bank-account" className="block text-xs font-bold uppercase tracking-wider text-zinc-400">Tài khoản ngân hàng nhận tiền</label>
                <select id="income-bank-account" value={receivingAccountId} onChange={(event) => { setReceivingAccountId(event.target.value); setDateError(''); }} required
                  className="w-full p-3 bg-[#121214] border border-zinc-700 rounded-2xl font-semibold text-xs text-white focus:outline-none focus:border-indigo-500">
                  <option value="">Chọn tài khoản đã lưu</option>
                  {bankAccounts.map((account) => <option data-no-translate="true" key={account.id} value={account.id}>{accountLabel(account, true)}</option>)}
                </select>
                {balanceHint}
                <p className="text-xs text-zinc-400">Tiền chỉ cộng vào tài khoản đã chọn. Số dư và tỷ lệ các hũ không thay đổi.</p>
                {bankAccounts.length === 0 && <p role="status" className="text-xs text-amber-400">Chưa có tài khoản ngân hàng. Hãy thêm tài khoản trong mục Ngân hàng trước.</p>}
              </div> : <>
              <label id="income-jars-label" className="block text-xs font-bold uppercase tracking-wider text-zinc-400">
                Phân bổ khoản thu vào các hũ
              </label>
              <div role="group" aria-labelledby="income-jars-label" aria-required="true" className="grid grid-cols-2 gap-2">
                {incomeJars.map((jar) => {
                  const selected = incomeJarIds.includes(jar.id);
                  const allocation = selected
                    ? Math.floor(amount / Math.max(1, incomeJarIds.length))
                    : 0;
                  return (
                    <button
                      key={jar.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        const next = selected ? incomeJarIds.length > 1 ? incomeJarIds.filter(id => id !== jar.id) : incomeJarIds : [...incomeJarIds, jar.id];
                        if (next === incomeJarIds) return;
                        setIncomeJarIds(next);
                        setJarId(next[0] || '');
                        selectJarAccount(incomeJars.filter(item => next.includes(item.id)));
                        setDateError('');
                      }}
                      className={`p-2.5 rounded-xl border text-left ${
                        selected
                          ? 'border-emerald-500/40 bg-emerald-500/10'
                          : 'border-zinc-800 bg-[#121214] text-zinc-500'
                      }`}
                    >
                      <span className="block text-xs font-bold text-white">{jar.name}</span>
                      <span className="block mt-1 text-[10px] font-mono text-emerald-400">
                        {selected ? formatVND(allocation, isAmountsHidden) : 'Không phân bổ'}
                      </span>
                    </button>
                  );
                })}
              </div>
              </> }
            </div>
          ) : type === 'transfer' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase tracking-wider text-zinc-400">Từ hũ</label>
                <select required value={jarId} onChange={(event) => {
                  const sourceId = event.target.value;
                  setJarId(sourceId);
                  const source = jars.find((jar) => jar.id === sourceId);
                  if (source) setPaymentMethodCode(findPaymentMethodByCode(source.bankCode)?.code || CASH_PAYMENT_METHOD.code);
                  if (transferToJarId === sourceId) setTransferToJarId(jars.find((jar) => jar.id !== sourceId)?.id || '');
                }} className="w-full rounded-2xl border border-zinc-700 bg-[#121214] p-3 text-xs font-bold text-white outline-none focus:border-indigo-500">
                  {jars.map((jar) => <option key={jar.id} value={jar.id}>{jar.name} ({jar.code})</option>)}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase tracking-wider text-zinc-400">Đến hũ</label>
                <select required value={transferToJarId} onChange={(event) => setTransferToJarId(event.target.value)} className="w-full rounded-2xl border border-zinc-700 bg-[#121214] p-3 text-xs font-bold text-white outline-none focus:border-indigo-500">
                  {jars.filter((jar) => jar.id !== jarId).map((jar) => <option key={jar.id} value={jar.id}>{jar.name} ({jar.code})</option>)}
                </select>
              </div>
              <div className="sm:col-span-2 rounded-xl border border-indigo-500/20 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">Đây là điều chuyển hạn mức giữa hai hũ, không phải chuyển tiền ngân hàng.</div>
            </div>
          ) : (
          <div className="space-y-2">
            <label htmlFor="expense-destination" className="block text-xs font-bold uppercase tracking-wider text-zinc-400">Ghi chi tiêu vào</label>
            <select
              id="expense-destination"
              required
              value={expenseDestination}
              onChange={(event) => {
                setExpenseDestination(event.target.value as 'jar' | 'bank');
                setDateError('');
                if (event.target.value === 'bank') {
                  setReceivingAccountId(bankAccounts[0]?.id || '');
                }
              }}
              className="w-full p-3 bg-[#121214] border border-zinc-700 rounded-2xl font-semibold text-xs text-white focus:outline-none focus:border-indigo-500"
            >
              <option value="jar">Hũ tài chính</option>
              <option value="bank">Tài khoản ngân hàng (không qua hũ)</option>
            </select>
            {bankOnlyExpense ? (
              <div className="space-y-2">
                <label htmlFor="expense-bank-account" className="block text-xs font-bold uppercase tracking-wider text-zinc-400">Tài khoản ngân hàng chi tiêu</label>
                <select
                  id="expense-bank-account"
                  value={receivingAccountId}
                  onChange={(event) => { setReceivingAccountId(event.target.value); setDateError(''); }}
                  required
                  className="w-full p-3 bg-[#121214] border border-zinc-700 rounded-2xl font-semibold text-xs text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="">Chọn tài khoản đã lưu</option>
                  {bankAccounts.map((account) => (
                    <option data-no-translate="true" key={account.id} value={account.id}>
                      {accountLabel(account, true)}
                    </option>
                  ))}
                </select>
                {balanceHint}
                <div className="flex items-start gap-2 rounded-xl border border-blue-500/20 bg-blue-500/5 px-3 py-2 text-xs text-blue-200">
                  <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>Chi tiêu này được ghi nhận vào tài khoản ngân hàng. Số dư hũ tài chính <strong>không thay đổi</strong> và giao dịch sẽ được thống kê riêng.</span>
                </div>
                {bankAccounts.length === 0 && <p role="status" className="text-xs text-amber-400">Chưa có tài khoản ngân hàng. Hãy thêm tài khoản trong mục Ngân hàng trước.</p>}
              </div>
            ) : (
            <div className="space-y-1.5">
              <label htmlFor="transaction-jar" className="block text-xs font-bold uppercase tracking-wider text-zinc-400">
                Hũ Tài Chính Liên Kết
              </label>
              <select
                id="transaction-jar"
                required
                value={jarId}
                onChange={(e) => {
                  setJarId(e.target.value);
                  const newJar = jars.find((j) => j.id === e.target.value);
                  selectJarAccount(newJar ? [newJar] : []);
                  setDateError('');
                  if (newJar) {
                    setPaymentMethodCode(findPaymentMethodByCode(newJar.bankCode)?.code || CASH_PAYMENT_METHOD.code);
                  }
                }}
                className="w-full p-3 bg-[#121214] border border-zinc-700 rounded-2xl font-bold text-xs text-white focus:outline-none focus:border-indigo-500"
              >
                {expenseJars.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.name} ({j.code}) - Hạn mức {formatVND(j.targetBudget, isAmountsHidden)}
                  </option>
                ))}
              </select>
            </div>
            )}
          </div>
          )}

          {!isQuick && debtFields}

          {/* Live Warning Banner if Expense > 80% or > 100% */}
          {type === 'expense' && !bankOnlyExpense && !isPreviousCycleDate && selectedJar?.code === 'NEC' && projectedPercentage >= 80 && (
            <div
              className={`p-3.5 rounded-2xl border flex items-start space-x-2.5 text-xs ${
                projectedPercentage > 100
                  ? 'bg-rose-950/30 border-rose-500/50 text-rose-200'
                  : 'bg-amber-950/30 border-amber-500/50 text-amber-200'
              }`}
            >
              {projectedPercentage > 100 ? (
                <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-bold">
                  {projectedPercentage > 100
                    ? 'CẢNH BÁO: Giao dịch này sẽ vượt quá hạn mức hũ!'
                    : 'Nhắc nhở: Hũ này đã sử dụng hơn 80% hạn mức tháng'}
                </div>
                <div className="mt-0.5 opacity-90 font-mono">
                  Dự kiến tổng chi: {formatVND(projectedSpent, isAmountsHidden)} / Hạn mức: {formatVND(selectedJar?.targetBudget || 0, isAmountsHidden)} (
                  {projectedPercentage.toFixed(1)}%)
                </div>
              </div>
            </div>
          )}

          {/* Category & Bank Row */}
          {!isQuick && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <label className="block text-xs font-bold uppercase tracking-wider text-zinc-400">Danh Mục</label>
              {type === 'transfer' ? (
                <div className="flex items-center gap-2 rounded-2xl border border-zinc-800 bg-[#121214] p-3 text-xs font-semibold text-zinc-300">
                  <CategoryIcon name="rotate-ccw" className="h-4 w-4 text-indigo-300" />
                  Chuyển khoản nội bộ
                </div>
              ) : (
                <CategoryPicker
                  required
                  key={type}
                  categories={categories}
                  customCategories={customCategories}
                  value={category}
                  valueId={categorySelection.id}
                  valueIcon={categorySelection.icon}
                  type={type}
                  onChange={(next) => { setIsCategoryManual(true); selectCategory(next); }}
                  onAddCategory={onAddCategory}
                  onUpdateCategory={onUpdateCategory}
                />
              )}
              {appliedSuggestion && <p role="status" data-category-suggestion data-no-translate="true" className="flex items-start gap-1.5 text-[11px] text-indigo-300">
                <Sparkles className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{t(`Gợi ý theo thói quen: bạn thường ghi “${category}” lúc ${appliedSuggestion.from}–${appliedSuggestion.to}. Chưa đúng thì chọn lại.`,
                  `Suggested from your habits: you usually record “${appliedSuggestion.category.isCustom ? category : localizeText(category, 'en')}” at ${appliedSuggestion.from}–${appliedSuggestion.to}. Pick another if it is wrong.`)}</span>
              </p>}
            </div>

            {!bankOnly && !bankOnlyExpense && <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="transaction-payment-method" className="block text-xs font-bold uppercase tracking-wider text-zinc-400">
                {type === 'expense' ? 'Tài khoản chi' : type === 'income' ? 'Tài khoản nhận' : 'Ngân hàng hũ nguồn'}
              </label>
              <select
                id="transaction-payment-method"
                required={type !== 'transfer'}
                value={type === 'transfer' ? selectedPaymentMethod.code : personalAccountId}
                onChange={(event) => setPersonalAccountId(event.target.value)}
                disabled={type === 'transfer'}
                className="w-full p-3 bg-[#121214] border border-zinc-700 rounded-2xl font-semibold text-xs text-white focus:outline-none focus:border-indigo-500"
              >
                {type !== 'transfer' ? <>
                  <option value="" disabled>Chọn tài khoản đã lưu hoặc tiền mặt</option>
                  <option value="CASH">Tiền mặt · không tác động tài khoản ngân hàng</option>
                  {editingTransaction && personalAccountId === 'LEGACY' && <option value="LEGACY">Giao dịch cũ · chưa xác định tài khoản</option>}
                  {bankAccounts.map(account => <option data-no-translate="true" key={account.id} value={account.id}>{accountLabel(account)}</option>)}
                </> : PAYMENT_METHOD_OPTIONS.map((method) => (
                  <option key={method.code} value={method.code}>
                    {method.code === CASH_PAYMENT_METHOD.code
                      ? method.shortName
                      : `${method.shortName} (${method.code})`}
                  </option>
                ))}
              </select>
              {balanceHint}
              {type !== 'transfer' && <p className="text-[10px] text-zinc-400">Hũ chỉ theo dõi hạn mức. Tài khoản được chọn mới ghi nhận dòng tiền thực tế.</p>}
              {type !== 'transfer' && !personalAccountId && <p role="status" className="text-xs text-amber-400">Không xác định được một tài khoản chung cho các hũ đã chọn. Hãy chọn tài khoản thực tế của giao dịch.</p>}
              {type === 'transfer' && (
                <p className="text-[10px] text-zinc-500">
                  Phương thức được lấy tự động từ ngân hàng của hũ nguồn.
                </p>
              )}
            </div>}
          </div>}

          {/* Date & Description */}
          {!isQuick && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="transaction-date" className="block text-xs font-bold uppercase tracking-wider text-zinc-400">
                Ngày Giao Dịch
              </label>
              <input
                id="transaction-date"
                required
                type="date"
                value={date}
                min={type === 'transfer' ? toLocalDateKey(currentCycleStart) : undefined}
                max={todayKey}
                onChange={(event) => {
                  const nextDate = event.target.value;
                  setDate(nextDate);
                  setDateError('');
                  const nextIsPreviousCycle = type !== 'transfer' && nextDate < toLocalDateKey(currentCycleStart);
                  const nextIds = getBackdatableJarIds(nextIsPreviousCycle
                    ? getHistoricalSummaryForDate(monthlySummaries, nextDate, resetDay) : undefined);
                  const nextJars = nextIsPreviousCycle ? jars.filter((jar) => nextIds.has(jar.id)) : jars;
                  if (type === 'income') {
                    const retainedIds = incomeJarIds.filter((id) => nextJars.some((jar) => jar.id === id));
                    const selectedIds = retainedIds.length ? retainedIds : nextJars[0] ? [nextJars[0].id] : [];
                    setIncomeJarIds(selectedIds);
                    if (!bankOnly && selectedIds.join('|') !== incomeJarIds.join('|')) {
                      selectJarAccount(nextJars.filter(jar => selectedIds.includes(jar.id)));
                    }
                  }
                  if (!nextJars.some((jar) => jar.id === jarId) && nextJars[0]) {
                    const nextJar = nextJars[0];
                    setJarId(nextJar.id);
                    if (type === 'expense' && !bankOnlyExpense) selectJarAccount([nextJar]);
                    setPaymentMethodCode(findPaymentMethodByCode(nextJar.bankCode)?.code || CASH_PAYMENT_METHOD.code);
                  }
                }}
                aria-invalid={Boolean(dateError)}
                className={`w-full p-3 bg-[#121214] border rounded-2xl font-medium text-xs text-white focus:outline-none ${dateError ? 'border-rose-500 focus:border-rose-400' : 'border-zinc-700 focus:border-indigo-500'}`}
              />
              {dateError && <p role="alert" className="text-[11px] font-semibold text-rose-400">{dateError}</p>}
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-zinc-400">
                Ghi Chú Nội Dung
              </label>
              <input
                type="text"
                value={description}
                maxLength={500}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="VD: Cà phê sáng cùng khách hàng"
                className="w-full p-3 bg-[#121214] border border-zinc-700 rounded-2xl font-medium text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>}

          {isPreviousCycleDate && !bankOnly && !bankOnlyExpense && (
            <div className="flex items-start gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
              <Calendar className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {canBackdateTransaction
                  ? `Đang ghi ${type === 'income' ? 'khoản thu' : 'khoản chi'} cho chu kỳ cũ. Số dư sẽ được tính lại qua các chu kỳ có dữ liệu liên tục.`
                  : 'Chu kỳ này chưa có số dư hũ đầu kỳ. Hãy đối soát số dư ở mục Giao dịch trước khi ghi.'}
              </span>
            </div>
          )}

          {isRefused && saveError && <p role="alert" data-save-error className="flex items-start gap-2 rounded-2xl border border-rose-500/50 bg-rose-950/30 px-3 py-2.5 text-sm font-semibold text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true"/><span>{saveError}</span></p>}

          {/* Actions */}
          <div className="pt-3 flex items-center justify-end space-x-3 border-t border-zinc-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-2xl border border-zinc-700 text-zinc-300 font-bold text-xs hover:bg-zinc-800 transition-colors"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={(bankOnly || bankOnlyExpense) && !receivingAccount}
              className="px-6 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition-all shadow-lg shadow-indigo-600/20 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {editingTransaction ? 'Lưu Thay Đổi' : 'Lưu Giao Dịch'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
