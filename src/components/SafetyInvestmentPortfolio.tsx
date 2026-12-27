import React, { useEffect, useMemo, useState } from 'react';
import { useNavigationState } from '../hooks/useNavigationState';
import {
  ArrowDownToLine,
  Building2,
  CalendarDays,
  Edit2,
  Landmark,
  Plus,
  ShieldCheck,
  Smartphone,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import type { SafetyInvestment } from '../types';
import { formatDateVI, formatVND } from '../utils/formatters';
import { getDisplayCurrencyCode, getRuntimePreferences } from '../lib/preferences';
import { CurrencyInput } from './CurrencyInput';
import { localizeText } from './TranslationLayer';
import { toLocalDateKey } from '../utils/monthlyCycle';
import {
  calculateSafetyInvestmentReturn,
  getSafetyInvestmentRemaining,
  getSafetyInvestmentWithdrawn,
  addSafetyInvestmentDeposit,
  getSafetyInvestmentDeposited,
  groupSafetyProducts,
  safetyProductKey,
  validateSafetyInvestmentCashflow,
  withdrawSafetyProduct,
  getSafetyInvestmentAvailableAt,
} from '../utils/safetyInvestments';

const today = () => toLocalDateKey(new Date());
const oneYearFromToday = () => {
  const date = new Date();
  date.setFullYear(date.getFullYear() + 1);
  return toLocalDateKey(date);
};

interface SafetyInvestmentPortfolioProps {
  investments: SafetyInvestment[];
  onAddInvestment: (investment: Omit<SafetyInvestment, 'id'>) => void;
  onUpdateInvestment: (investment: SafetyInvestment) => void;
  onDeleteInvestment: (id: string) => void;
  isAmountsHidden: boolean;
}

export const SafetyInvestmentPortfolio: React.FC<SafetyInvestmentPortfolioProps> = ({
  investments,
  onAddInvestment,
  onUpdateInvestment,
  onDeleteInvestment,
  isAmountsHidden,
}) => {
  const [isFormOpen, setIsFormOpen] = useNavigationState('overlay.safetyForm', false);
  const [editingInvestmentId, setEditingInvestmentId] = useNavigationState<string | null>('safety.editing', null, 'context');
  const editingInvestment = investments.find(item => item.id === editingInvestmentId) || null;
  const setEditingInvestment = (item: SafetyInvestment | null) => setEditingInvestmentId(item?.id || null);
  const [providerType, setProviderType] = useState<SafetyInvestment['providerType']>('tikop');
  const [providerName, setProviderName] = useState('Tikop');
  const [productName, setProductName] = useState('Tích lũy linh hoạt');
  const [principalAmount, setPrincipalAmount] = useState<number | ''>('');
  const [annualInterestRate, setAnnualInterestRate] = useState<number | ''>('');
  const [startDate, setStartDate] = useState(today);
  const [maturityDate, setMaturityDate] = useState(oneYearFromToday);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');
  const [withdrawingInvestmentId, setWithdrawingInvestmentId] = useNavigationState<string | null>('overlay.safetyWithdrawal', null);
  const withdrawingInvestment = investments.find(item => item.id === withdrawingInvestmentId) || null;
  const setWithdrawingInvestment = (item: SafetyInvestment | null) => setWithdrawingInvestmentId(item?.id || null);
  const [withdrawalAmount, setWithdrawalAmount] = useState<number | ''>('');
  const [withdrawalDate, setWithdrawalDate] = useState(today);
  const [withdrawalNotes, setWithdrawalNotes] = useState('');
  const [withdrawalError, setWithdrawalError] = useState('');
  const [depositingInvestmentId, setDepositingInvestmentId] = useNavigationState<string | null>('overlay.safetyDeposit', null);
  const depositingInvestment = investments.find(item => item.id === depositingInvestmentId) || null;
  const setDepositingInvestment = (item: SafetyInvestment | null) => setDepositingInvestmentId(item?.id || null);
  const [depositAmount, setDepositAmount] = useState<number | ''>('');
  const [depositDate, setDepositDate] = useState(today);
  const [depositNotes, setDepositNotes] = useState('');
  const [depositError, setDepositError] = useState('');
  const [includedInSafetyFund, setIncludedInSafetyFund] = useState(false);
  const en = getRuntimePreferences().language === 'en';
  const t = (vi: string, english: string) => en ? english : vi;
  const matchingProduct = investments.find(item => item.id !== editingInvestment?.id &&
    safetyProductKey(item) === safetyProductKey({ providerType, providerName, productName }));
  const withdrawalGroup = withdrawingInvestment ? investments.filter(item => safetyProductKey(item) === safetyProductKey(withdrawingInvestment)) : [];
  const withdrawalAvailable = withdrawalGroup.reduce((sum, item) => sum + getSafetyInvestmentAvailableAt(item, withdrawalDate), 0);
  const openDepositForm = (investment: SafetyInvestment) => {
    setDepositingInvestment(investment); setDepositAmount(''); setDepositDate(today()); setDepositNotes(''); setDepositError('');
  };
  const handleDeposit = (event: React.FormEvent) => {
    event.preventDefault();
    const current = investments.find(item => item.id === depositingInvestment?.id);
    if (!current) { setDepositError(t('Sản phẩm không còn tồn tại.', 'This product no longer exists.')); return; }
    if (depositDate > today()) { setDepositError(t('Ngày nạp không được trong tương lai.', 'Deposit date cannot be in the future.')); return; }
    try {
      onUpdateInvestment(addSafetyInvestmentDeposit(current, {
        id: `safe-deposit-${crypto.randomUUID()}`, amount: depositAmount || 0, date: depositDate,
        notes: depositNotes.trim(), createdAt: new Date().toISOString(),
      }));
      setDepositingInvestment(null);
    } catch (error) { setDepositError(error instanceof Error ? localizeText(error.message, en ? 'en' : 'vi') : t('Không thể nạp tiền.', 'Unable to record deposit.')); }
  };
  useEffect(() => {
    if (withdrawingInvestment) {
      document.getElementById('safety-withdrawal-amount')?.focus();
    }
  }, [withdrawingInvestment]);
  useEffect(() => {
    if (!depositingInvestment) return;
    const previous = document.activeElement as HTMLElement | null;
    document.getElementById('safety-deposit-amount')?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setDepositingInvestment(null); }
      if (event.key !== 'Tab') return;
      const modal = document.querySelector('[aria-labelledby="safety-deposit-title"]');
      const fields = modal?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled)');
      if (!fields?.length) return;
      const first = fields[0]; const last = fields[fields.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('keydown', escape); if (previous?.isConnected) previous.focus(); };
  }, [depositingInvestment]);

  const totals = useMemo(
    () =>
      investments.reduce(
        (result, investment) => {
          const calculated = calculateSafetyInvestmentReturn(investment);
          result.principal += calculated.remainingPrincipal;
          result.interest += calculated.expectedInterest;
          result.maturity += calculated.maturityValue;
          return result;
        },
        { principal: 0, interest: 0, maturity: 0 }
      ),
    [investments]
  );

  const resetForm = () => {
    setEditingInvestment(null);
    setProviderType('tikop');
    setProviderName('Tikop');
    setProductName('Tích lũy linh hoạt');
    setPrincipalAmount('');
    setAnnualInterestRate('');
    setStartDate(today());
    setMaturityDate(oneYearFromToday());
    setNotes('');
    setFormError('');
    setIncludedInSafetyFund(false);
  };

  const openAddForm = () => {
    resetForm();
    setIsFormOpen(true);
  };

  const openEditForm = (investment: SafetyInvestment) => {
    setEditingInvestment(investment);
    setProviderType(investment.providerType);
    setProviderName(investment.providerName);
    setProductName(investment.productName);
    setPrincipalAmount(investment.principalAmount);
    setAnnualInterestRate(investment.annualInterestRate);
    setStartDate(investment.startDate);
    setMaturityDate(investment.maturityDate);
    setNotes(investment.notes || '');
    setIncludedInSafetyFund(investment.includedInSafetyFund === true);
    setFormError('');
    setIsFormOpen(true);
  };

  const openWithdrawalForm = (investment: SafetyInvestment) => {
    setWithdrawingInvestment(investment);
    setWithdrawalAmount('');
    setWithdrawalDate(today());
    setWithdrawalNotes('');
    setWithdrawalError('');
  };

  const closeWithdrawalForm = () => {
    setWithdrawingInvestment(null);
    setWithdrawalAmount('');
    setWithdrawalNotes('');
    setWithdrawalError('');
  };

  const handleWithdrawal = (event: React.FormEvent) => {
    event.preventDefault();
    const current = investments.find(item => item.id === withdrawingInvestment?.id);
    if (!current) return;
    const amount = withdrawalAmount === '' ? 0 : withdrawalAmount;
    if (withdrawalDate > today()) {
      setWithdrawalError('Ngày rút không được nằm trong tương lai.');
      return;
    }
    try {
      const updated = withdrawSafetyProduct(withdrawalGroup, {
        id: `safe-withdrawal-${crypto.randomUUID()}`,
        amount,
        date: withdrawalDate,
        notes: withdrawalNotes.trim(),
        createdAt: new Date().toISOString(),
      });
      updated.forEach((item, index) => { if (item !== withdrawalGroup[index]) onUpdateInvestment(item); });
      closeWithdrawalForm();
    } catch (error) {
      setWithdrawalError(error instanceof Error ? error.message : 'Không thể ghi nhận khoản rút.');
    }
  };

  const handleProviderTypeChange = (value: SafetyInvestment['providerType']) => {
    setProviderType(value);
    if (value === 'tikop') setProviderName('Tikop');
    if (value === 'bank') setProviderName('');
    if (value === 'other') setProviderName('');
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (editingInvestmentId && !editingInvestment) {
      setFormError(t('Khoản gửi này không còn tồn tại. Hãy đóng form và mở lại.', 'This product no longer exists. Close the form and reopen it.')); return;
    }
    const principal = principalAmount === '' ? 0 : principalAmount;
    const interestRate = annualInterestRate === '' ? 0 : annualInterestRate;
    if (!providerName.trim() || !productName.trim() || principal <= 0) {
      setFormError('Vui lòng nhập đơn vị gửi, sản phẩm và số tiền hợp lệ.');
      return;
    }
    if (!startDate || !maturityDate || maturityDate < startDate || interestRate < 0) {
      setFormError('Kỳ hạn hoặc lãi suất chưa hợp lệ.');
      return;
    }
    if (!editingInvestment && matchingProduct) {
      setIsFormOpen(false);
      openDepositForm(matchingProduct);
      setDepositAmount(principal);
      setDepositDate(startDate);
      setDepositNotes(notes.trim().slice(0, 500));
      return;
    }
    const value: Omit<SafetyInvestment, 'id'> = {
      providerType,
      providerName: providerName.trim(),
      productName: productName.trim(),
      principalAmount: principal,
      annualInterestRate: interestRate,
      startDate,
      maturityDate,
      notes: notes.trim(),
      withdrawals: editingInvestment?.withdrawals || [],
      deposits: editingInvestment?.deposits || [],
      includedInSafetyFund,
    };
    try { validateSafetyInvestmentCashflow({ ...value, id: editingInvestment?.id || 'preview' }); }
    catch (error) { setFormError(error instanceof Error ? error.message : 'Số vốn không hợp lệ.'); return; }
    if (editingInvestment) {
      onUpdateInvestment({ ...value, id: editingInvestment.id });
    } else {
      onAddInvestment(value);
    }
    setIsFormOpen(false);
    resetForm();
  };

  return (
    <div className="space-y-5">
      <section className="relative overflow-hidden rounded-[32px] border border-zinc-800 bg-[#121214] p-5 shadow-2xl sm:p-6">
        <div className="pointer-events-none absolute right-0 top-0 h-64 w-64 rounded-full bg-cyan-500/10 blur-3xl" />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-500/20 bg-cyan-500/10 text-cyan-400">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-xl font-black text-white">Quỹ An Toàn Sinh Lãi</h2>
              <p className="mt-1 text-xs text-zinc-400">
                Theo dõi tiền gửi tại Tikop, ngân hàng hoặc nền tảng tích lũy an toàn
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={openAddForm}
            className="flex items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 py-2.5 text-xs font-bold text-white shadow-lg shadow-cyan-600/20 transition-colors hover:bg-cyan-500"
          >
            <Plus className="h-4 w-4" />
            <span>Thêm Khoản Gửi</span>
          </button>
        </div>

        <div className="relative mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <SummaryCard label="Tổng vốn còn lại" value={formatVND(totals.principal, isAmountsHidden)} />
          <SummaryCard
            label="Lãi dự kiến"
            value={formatVND(totals.interest, isAmountsHidden)}
            tone="emerald"
          />
          <SummaryCard
            label="Giá trị khi đáo hạn"
            value={formatVND(totals.maturity, isAmountsHidden)}
            tone="cyan"
          />
        </div>
      </section>

      {investments.length === 0 ? (
        <section className="rounded-[28px] border border-dashed border-zinc-700 bg-[#121214] px-6 py-12 text-center">
          <ShieldCheck className="mx-auto h-10 w-10 text-cyan-400" />
          <h3 className="mt-3 text-sm font-black text-white">Chưa có khoản gửi an toàn</h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
            Thêm khoản gửi Tikop hoặc tiền gửi ngân hàng để theo dõi kỳ hạn và lãi dự kiến.
          </p>
          <button
            type="button"
            onClick={openAddForm}
            className="mt-4 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2 text-xs font-bold text-cyan-400 hover:bg-cyan-500/20"
          >
            Thêm Khoản Gửi Đầu Tiên
          </button>
        </section>
      ) : (
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {groupSafetyProducts(investments).map((group) => <div key={safetyProductKey(group[0])} data-safety-product className="min-w-0">
            {group.length > 1 && <div data-no-translate="true" className="mb-3 rounded-2xl border border-cyan-500/30 bg-[#121214] p-4">
              <h3 className="text-sm font-black text-white">{group[0].productName} · {group[0].providerName}</h3>
              <p className="mt-2 text-xs text-zinc-300">{t('Tổng vốn sản phẩm', 'Product principal')}: {formatVND(group.reduce((sum, item) => sum + getSafetyInvestmentRemaining(item), 0), isAmountsHidden)}</p>
              <button type="button" onClick={() => openDepositForm(group[0])} className="mt-3 min-h-11 cursor-pointer rounded-xl bg-cyan-600 px-4 text-xs font-bold text-white">{t('Nạp tiền', 'Deposit')}</button>
              <button type="button" onClick={() => openWithdrawalForm(group[0])} disabled={group.every(item => getSafetyInvestmentRemaining(item) <= 0)} className="ml-2 mt-3 min-h-11 cursor-pointer rounded-xl border border-amber-500/30 px-4 text-xs font-bold text-amber-300 disabled:opacity-50">{t('Rút tiền', 'Withdraw')}</button>
            </div>}
            <details open={group.length === 1} className="space-y-3">
              <summary hidden={group.length === 1} data-no-translate="true" className="cursor-pointer py-2 text-xs text-zinc-300">{t(`${group.length} khoản ghi cũ · giữ nguyên lịch sử`, `${group.length} legacy entries · history preserved`)}</summary>
          {group.map((investment) => {
            const calculated = calculateSafetyInvestmentReturn(investment);
            const isMatured = investment.maturityDate < today();
            const withdrawnAmount = getSafetyInvestmentWithdrawn(investment);
            const isFullyWithdrawn = calculated.remainingPrincipal <= 0;
            return (
              <article
                key={investment.id}
                className="rounded-[24px] border border-zinc-800 bg-[#121214] p-5 shadow-lg"
                data-safety-investment={investment.id}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-400">
                      {investment.providerType === 'tikop' ? (
                        <Smartphone className="h-5 w-5" />
                      ) : investment.providerType === 'bank' ? (
                        <Landmark className="h-5 w-5" />
                      ) : (
                        <Building2 className="h-5 w-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h3
                        data-no-translate="true"
                        className="truncate text-sm font-black text-white"
                      >
                        {investment.productName}
                      </h3>
                      <p
                        data-no-translate="true"
                        className="truncate text-xs text-zinc-400"
                      >
                        {investment.providerName}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditForm(investment)}
                      aria-label="Sửa khoản gửi"
                      className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                    >
                      <Edit2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteInvestment(investment.id)}
                      aria-label="Xóa khoản gửi"
                      className="rounded-lg p-2 text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <label data-no-translate="true" className="mt-4 flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
                  <input type="checkbox" checked={investment.includedInSafetyFund === true}
                    onChange={event => { const included = event.target.checked; group.forEach(item => onUpdateInvestment({ ...item, includedInSafetyFund: included })); }} />
                  {t('Tính vào hũ An toàn', 'Include in Safety jar')}
                </label>

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <Metric label="Vốn còn lại" value={formatVND(calculated.remainingPrincipal, isAmountsHidden)} />
                  <Metric label="Lãi suất năm" value={`${investment.annualInterestRate}%`} />
                  <Metric label="Lãi dự kiến" value={formatVND(calculated.expectedInterest, isAmountsHidden)} tone="emerald" />
                  <Metric label="Khi đáo hạn" value={formatVND(calculated.maturityValue, isAmountsHidden)} tone="cyan" />
                </div>
                {getSafetyInvestmentDeposited(investment) > 0 && <div data-no-translate="true" className="mt-3 rounded-xl border border-cyan-500/20 p-3 text-xs text-cyan-300">
                  <p>{t('Đã nạp thêm', 'Additional deposits')}: {formatVND(getSafetyInvestmentDeposited(investment), isAmountsHidden)}</p>
                  <div className="max-h-40 overflow-y-auto">{[...(investment.deposits || [])].sort((a, b) => b.date.localeCompare(a.date)).map(deposit =>
                    <p key={deposit.id} className="mt-2 break-words text-[11px]">{formatDateVI(deposit.date)} · +{formatVND(deposit.amount, isAmountsHidden)} {deposit.notes && `· ${deposit.notes}`}</p>)}
                  </div>
                </div>}
                {withdrawnAmount > 0 && (
                  <div className="mt-3 rounded-xl border border-amber-500/20 bg-amber-500/10 p-3">
                    <div className="flex items-center justify-between gap-3 text-[11px]">
                      <span className="font-bold text-amber-300">Đã rút</span>
                      <span className="font-mono font-black text-amber-200">{formatVND(withdrawnAmount, isAmountsHidden)}</span>
                    </div>
                    <div className="mt-2 space-y-1.5">
                      {[...(investment.withdrawals || [])]
                        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
                        .slice(0, 3)
                        .map((withdrawal) => (
                          <div key={withdrawal.id} className="flex items-center justify-between gap-3 text-[10px] text-zinc-400">
                            <span>{formatDateVI(withdrawal.date)}{withdrawal.notes && <> · <span data-no-translate="true">{withdrawal.notes}</span></>}</span>
                            <span className="shrink-0 font-mono text-amber-300">-{formatVND(withdrawal.amount, isAmountsHidden)}</span>
                          </div>
                        ))}
                    </div>
                    {(investment.withdrawals?.length || 0) > 3 && (
                      <div className="mt-2 text-[10px] font-semibold text-zinc-500">
                        +{(investment.withdrawals?.length || 0) - 3} lần rút trước đó
                      </div>
                    )}
                  </div>
                )}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 pt-3 text-[11px] text-zinc-400">
                  <span className="flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5" />
                    {formatDateVI(investment.startDate)} → {formatDateVI(investment.maturityDate)}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-1 font-bold ${
                      isFullyWithdrawn
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                        : isMatured
                        ? 'border-zinc-700 bg-zinc-800 text-zinc-300'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                    }`}
                  >
                    {isFullyWithdrawn ? 'Đã rút hết' : isMatured ? 'Đã đáo hạn' : `${calculated.durationDays} ngày`}
                  </span>
                </div>
                <button type="button" data-no-translate="true" onClick={() => openDepositForm(investment)}
                  className="mt-3 flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs font-bold text-cyan-300 hover:bg-cyan-500/20">
                  <Plus className="h-4 w-4" />{t('Nạp tiền', 'Deposit')}
                </button>
                <button
                  type="button"
                  onClick={() => openWithdrawalForm(investment)}
                  disabled={isFullyWithdrawn}
                  className="mt-3 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs font-bold text-amber-300 transition-colors hover:bg-amber-500/20 focus:outline-none focus:ring-2 focus:ring-amber-500/50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ArrowDownToLine className="h-4 w-4" />
                  <span>{isFullyWithdrawn ? 'Khoản gửi đã rút hết' : 'Rút tiền'}</span>
                </button>
              </article>
            );
          })}</details></div>)}
        </section>
      )}

      {isFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-md" onMouseDown={event => { if (event.target === event.currentTarget) setIsFormOpen(false); }}>
          <form
            onSubmit={handleSubmit}
            role="dialog" aria-modal="true" aria-label={editingInvestment ? 'Chỉnh Sửa Khoản Gửi' : 'Thêm Khoản Gửi An Toàn'}
            className="my-4 w-full max-w-xl overflow-hidden rounded-[28px] border border-zinc-800 bg-[#18181b] text-zinc-100 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-zinc-800 bg-[#121214] px-5 py-4">
              <div>
                <h3 className="text-base font-black text-white">
                  {editingInvestment ? 'Chỉnh Sửa Khoản Gửi' : 'Thêm Khoản Gửi An Toàn'}
                </h3>
                <p data-no-translate="true" className="mt-0.5 text-[11px] text-zinc-400">{t('Tự chọn sản phẩm nào được tính vào hũ An toàn.', 'Choose which products count toward the Safety jar.')}</p>
              </div>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                aria-label="Đóng"
                className="rounded-xl p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[calc(100dvh-10rem)] space-y-4 overflow-y-auto p-5">
              {!editingInvestment && matchingProduct && <p data-no-translate="true" role="status" className="rounded-xl border border-cyan-500/30 p-3 text-xs text-cyan-300">{t('Sản phẩm đã tồn tại. Tiếp tục để xác nhận nạp thêm; lãi suất và kỳ hạn hiện tại được giữ nguyên.', 'This product already exists. Continue to confirm a top-up; its existing interest rate and term will be retained.')}</p>}
              {(editingInvestment || !matchingProduct) && <label data-no-translate="true" className="flex cursor-pointer items-center gap-2 text-xs text-zinc-200"><input type="checkbox" checked={includedInSafetyFund} onChange={event => setIncludedInSafetyFund(event.target.checked)} />{t('Tính vào hũ An toàn', 'Include in Safety jar')}</label>}
              {formError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs font-bold text-rose-300">
                  {formError}
                </div>
              )}
              <div>
                <label className="mb-2 block text-xs font-bold text-zinc-300">Nơi gửi tiền</label>
                <div className="grid grid-cols-3 gap-2">
                  {([
                    ['tikop', 'Tikop'],
                    ['bank', 'Ngân hàng'],
                    ['other', 'Khác'],
                  ] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => handleProviderTypeChange(value)}
                      className={`rounded-xl border px-2 py-2.5 text-xs font-bold ${
                        providerType === value
                          ? 'border-cyan-500 bg-cyan-600 text-white'
                          : 'border-zinc-700 bg-[#121214] text-zinc-400 hover:border-zinc-600'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField label="Tên đơn vị / ngân hàng">
                  <input
                    required value={providerName}
                    maxLength={100}
                    onChange={(event) => setProviderName(event.target.value)}
                    placeholder="VD: Tikop, Techcombank"
                    className="form-input"
                  />
                </FormField>
                <FormField label="Tên sản phẩm">
                  <input
                    required value={productName}
                    maxLength={100}
                    onChange={(event) => setProductName(event.target.value)}
                    placeholder="VD: Tích lũy linh hoạt"
                    className="form-input"
                  />
                </FormField>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField label={`Số tiền gửi (${getDisplayCurrencyCode()})`}>
                  <CurrencyInput
                    required value={principalAmount}
                    onValueChange={setPrincipalAmount}
                    min={0}
                    hideAmount={isAmountsHidden}
                    placeholder={isAmountsHidden ? '••••••••' : '10.000.000'}
                    className="form-input font-mono"
                  />
                </FormField>
                <FormField label="Lãi suất (%/năm)">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={annualInterestRate}
                    onChange={(event) =>
                      setAnnualInterestRate(
                        event.target.value === '' ? '' : Math.max(0, Number(event.target.value))
                      )
                    }
                    placeholder="5.5"
                    className="form-input font-mono"
                  />
                </FormField>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField label="Ngày bắt đầu">
                  <input
                    type="date"
                    required value={startDate}
                    onChange={(event) => setStartDate(event.target.value)}
                    className="form-input"
                  />
                </FormField>
                <FormField label="Ngày đáo hạn">
                  <input
                    type="date"
                    required value={maturityDate}
                    min={startDate}
                    onChange={(event) => setMaturityDate(event.target.value)}
                    className="form-input"
                  />
                </FormField>
              </div>

              <FormField label="Ghi chú">
                <textarea
                  value={notes}
                  maxLength={1000}
                  onChange={(event) => setNotes(event.target.value)}
                  rows={3}
                  placeholder="Điều kiện rút trước hạn, mã hợp đồng..."
                  className="form-input resize-none"
                />
              </FormField>

              {principalAmount !== '' && annualInterestRate !== '' && (
                <div className="rounded-2xl border border-cyan-500/20 bg-cyan-500/10 p-3 text-xs">
                  <div className="flex items-center gap-2 font-bold text-cyan-300">
                    <TrendingUp className="h-4 w-4" />
                    Dự tính khi đáo hạn
                  </div>
                  <div className="mt-2 flex items-center justify-between text-zinc-300">
                    <span>Tổng nhận:</span>
                    <strong className="font-mono text-white">
                      {formatVND(
                        calculateSafetyInvestmentReturn({
                          id: 'preview',
                          providerType,
                          providerName,
                          productName,
                          principalAmount,
                          annualInterestRate,
                          startDate,
                          maturityDate,
                        }).maturityValue,
                        isAmountsHidden,
                      )}
                    </strong>
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-zinc-800 bg-[#121214] px-5 py-4">
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="rounded-xl border border-zinc-700 px-4 py-2.5 text-xs font-bold text-zinc-300 hover:bg-zinc-800"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="rounded-xl bg-cyan-600 px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-cyan-600/20 hover:bg-cyan-500"
              >
                {editingInvestment ? 'Lưu Thay Đổi' : 'Lưu Khoản Gửi'}
              </button>
            </div>
          </form>
        </div>
      )}

      {depositingInvestment && <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-md" onMouseDown={event => { if (event.target === event.currentTarget) setDepositingInvestment(null); }}>
        <form data-no-translate="true" role="dialog" aria-modal="true" aria-labelledby="safety-deposit-title" onSubmit={handleDeposit}
          className="my-auto w-full max-w-lg overflow-hidden rounded-[28px] border border-zinc-800 bg-[#18181b] text-zinc-100 shadow-2xl">
          <header className="flex items-start justify-between gap-3 border-b border-zinc-800 p-5">
            <div><h3 id="safety-deposit-title" className="font-black text-white">{t('Nạp tiền vào sản phẩm', 'Deposit into product')}</h3><p className="mt-1 break-words text-xs text-zinc-400">{depositingInvestment.productName} · {depositingInvestment.providerName}</p></div>
            <button type="button" onClick={() => setDepositingInvestment(null)} aria-label={t('Đóng', 'Close')} className="cursor-pointer rounded-xl p-2 hover:bg-zinc-800"><X size={20}/></button>
          </header>
          <div className="max-h-[65dvh] space-y-4 overflow-y-auto p-5">
            {depositError && <p role="alert" className="rounded-xl border border-rose-500/30 p-3 text-xs text-rose-300">{depositError}</p>}
            <label className="block space-y-2 text-xs font-bold"><span>{t('Số tiền nạp', 'Deposit amount')} ({getDisplayCurrencyCode()})</span>
              <CurrencyInput id="safety-deposit-amount" required value={depositAmount} onValueChange={setDepositAmount} min={0} hideAmount={isAmountsHidden} placeholder="0" className="form-input font-mono" /></label>
            <label className="block space-y-2 text-xs font-bold"><span>{t('Ngày nạp', 'Deposit date')}</span><input id="safety-deposit-date" type="date" required min={depositingInvestment.startDate} max={today()} value={depositDate} onChange={event => setDepositDate(event.target.value)} className="form-input" /></label>
            <label className="block space-y-2 text-xs font-bold"><span>{t('Ghi chú', 'Notes')}</span><textarea id="safety-deposit-notes" value={depositNotes} onChange={event => setDepositNotes(event.target.value)} maxLength={500} className="form-input" /></label>
            <p className="rounded-xl border border-cyan-500/20 p-3 text-xs text-cyan-300">{t('Ghi nhận nạp thêm vào sản phẩm, giữ nguyên vốn gốc ban đầu và lịch sử. Không tự tạo giao dịch ngân hàng hoặc tăng hạn mức hũ.', 'Records a top-up while preserving initial principal and history. Does not create a bank transaction or increase jar limits.')}</p>
          </div>
          <footer className="flex justify-end gap-2 border-t border-zinc-800 p-5"><button type="button" onClick={() => setDepositingInvestment(null)} className="min-h-11 cursor-pointer rounded-xl border border-zinc-700 px-4 text-xs font-bold">{t('Hủy', 'Cancel')}</button><button type="submit" disabled={!depositAmount || depositAmount <= 0} className="min-h-11 cursor-pointer rounded-xl bg-cyan-600 px-4 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">{t('Xác nhận nạp tiền', 'Confirm deposit')}</button></footer>
        </form>
      </div>}

      {withdrawingInvestment && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-md" onMouseDown={event => { if (event.target === event.currentTarget) closeWithdrawalForm(); }}>
          <form
            onSubmit={handleWithdrawal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="safety-withdrawal-title"
            className="my-4 w-full max-w-lg overflow-hidden rounded-[28px] border border-zinc-800 bg-[#18181b] text-zinc-100 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-zinc-800 bg-[#121214] px-5 py-4">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-300">
                  <ArrowDownToLine className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 id="safety-withdrawal-title" className="text-base font-black text-white">Rút Tiền Khỏi Khoản Gửi</h3>
                  <p data-no-translate="true" className="mt-0.5 truncate text-[11px] text-zinc-400">
                    {withdrawingInvestment.productName} · {withdrawingInvestment.providerName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeWithdrawalForm}
                aria-label="Đóng rút tiền"
                className="cursor-pointer rounded-xl p-2 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[calc(100dvh-10rem)] space-y-4 overflow-y-auto p-5">
              <div className="grid grid-cols-2 gap-3">
                <Metric label="Tiền gốc ban đầu" value={formatVND(withdrawalGroup.reduce((sum, item) => sum + item.principalAmount, 0), isAmountsHidden)} />
                <Metric label="Vốn còn lại" value={formatVND(withdrawalAvailable, isAmountsHidden)} tone="cyan" />
              </div>

              {withdrawalError && (
                <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs font-bold text-rose-300">
                  {withdrawalError}
                </div>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <label htmlFor="safety-withdrawal-amount" className="text-xs font-bold text-zinc-300">
                    Số tiền muốn rút ({getDisplayCurrencyCode()})
                  </label>
                  <button
                    type="button"
                    onClick={() => setWithdrawalAmount(withdrawalAvailable)}
                    className="cursor-pointer text-[10px] font-black text-amber-300 transition-colors hover:text-amber-200 focus:outline-none focus:underline"
                  >
                    Rút toàn bộ
                  </button>
                </div>
                <CurrencyInput
                  id="safety-withdrawal-amount" required
                  value={withdrawalAmount}
                  onValueChange={setWithdrawalAmount}
                  min={0}
                  hideAmount={isAmountsHidden}
                  placeholder="0"
                  className="form-input font-mono text-lg font-black"
                />
                <p className="mt-1.5 text-[10px] text-zinc-500">
                  Tối đa {formatVND(withdrawalAvailable, isAmountsHidden)}
                </p>
              </div>

              <div>
                <label htmlFor="safety-withdrawal-date" className="mb-2 block text-xs font-bold text-zinc-300">Ngày rút</label>
                <input
                  id="safety-withdrawal-date" required
                  type="date"
                  value={withdrawalDate}
                  min={withdrawalGroup.reduce((min, item) => item.startDate < min ? item.startDate : min, withdrawingInvestment.startDate)}
                  max={today()}
                  onChange={(event) => setWithdrawalDate(event.target.value)}
                  className="form-input"
                />
              </div>

              <div>
                <label htmlFor="safety-withdrawal-notes" className="mb-2 block text-xs font-bold text-zinc-300">Ghi chú</label>
                <textarea
                  id="safety-withdrawal-notes"
                  value={withdrawalNotes}
                  onChange={(event) => setWithdrawalNotes(event.target.value)}
                  rows={3}
                  maxLength={500}
                  placeholder="VD: Rút trước hạn, chuyển về tài khoản chính..."
                  className="form-input resize-none"
                />
              </div>

              <div data-no-translate="true" className="rounded-xl border border-cyan-500/20 bg-cyan-500/10 p-3 text-[11px] leading-relaxed text-cyan-200">
                {t('Thao tác này cập nhật vốn còn lại và tổng tiết kiệm của các sản phẩm đã chọn cho hũ SAFE. Không tự tạo giao dịch ngân hàng hoặc thay đổi hạn mức hũ.', 'Updates remaining principal and savings in selected Safety jar products. Does not create a bank transaction or change jar limits.')}
              </div>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-zinc-800 bg-[#121214] px-5 py-4 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeWithdrawalForm}
                className="cursor-pointer rounded-xl border border-zinc-700 px-4 py-2.5 text-xs font-bold text-zinc-300 transition-colors hover:bg-zinc-800"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={withdrawalAmount === '' || withdrawalAmount <= 0}
                className="cursor-pointer rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-black text-zinc-950 transition-colors hover:bg-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-300/70 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Xác nhận rút tiền
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

const SummaryCard = ({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  tone?: 'neutral' | 'emerald' | 'cyan';
}) => (
  <div className="rounded-2xl border border-zinc-800 bg-[#1c1c20] p-4">
    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">{label}</div>
    <div
      className={`mt-1 break-words font-mono text-lg font-black ${
        tone === 'emerald'
          ? 'text-emerald-400'
          : tone === 'cyan'
            ? 'text-cyan-400'
            : 'text-white'
      }`}
    >
      {value}
    </div>
  </div>
);

const Metric = ({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  tone?: 'neutral' | 'emerald' | 'cyan';
}) => (
  <div className="rounded-xl border border-zinc-800 bg-[#1c1c20] p-3">
    <div className="text-[10px] font-bold uppercase text-zinc-500">{label}</div>
    <div
      className={`mt-1 break-words font-mono text-xs font-black ${
        tone === 'emerald'
          ? 'text-emerald-400'
          : tone === 'cyan'
            ? 'text-cyan-400'
            : 'text-white'
      }`}
    >
      {value}
    </div>
  </div>
);

const FormField = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block">
    <span className="mb-1.5 block text-xs font-bold text-zinc-300">{label}</span>
    {children}
  </label>
);
