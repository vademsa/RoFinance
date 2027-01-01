import React, { useEffect, useState } from 'react';
import { useNavigationState } from '../hooks/useNavigationState';
import { Toast } from './Toast';
import {
  Pencil,
  X,
  CreditCard,
  Plus,
  CheckCircle2,
  AlertCircle,
  Calendar,
  Sparkles,
  ArrowRight,
  TrendingUp,
  Trash2,
  Check,
  RefreshCw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { DebtItem, Jar, Transaction } from '../types';
import { getLinkedDebtPayments } from '../utils/debtPayments';
import { DebtProgress } from './DebtProgress';
import { formatVND } from '../utils/formatters';
import { getDisplayCurrencyCode, getRuntimePreferences } from '../lib/preferences';
import { formatDateVI } from '../utils/formatters';
import {
  calculateMonthsCount,
  calculateDebtPaymentPlan,
  getEffectiveMonthlyDebtPayment,
} from '../utils/debtCalculator';
import { CurrencyInput } from './CurrencyInput';
import { toLocalDateKey } from '../utils/monthlyCycle';
import { fundDebtsFirst, getDebtJarGap, getMonthlyDebtNeed } from '../utils/debtFunding';
import { DebtForm } from './DebtForm';
import { DebtReminderNote } from './DebtReminders';
import { JarChanges } from './JarChanges';
import { createDebtAllocationProposal } from '../utils/debtAllocation';
import { DebtAllocationPreview } from './DebtAllocationPreview';

interface DebtManagementModalProps {
  isOpen: boolean;
  onClose: () => void;
  debtItems: DebtItem[];
  /** Entries that pay the debts down. */
  transactions: Transaction[];
  jars: Jar[];
  monthlyIncome: number;
  /** Used when the current plan has no debt jar. */
  spareDebtJar: Jar;
  onSetIncome: () => void;
  onUpdateDebts: (newDebts: DebtItem[]) => void;
  onApplyNewJarAllocations: (updatedJars: Jar[]) => void;
  isAmountsHidden?: boolean;
}

export const DebtManagementModal: React.FC<DebtManagementModalProps> = ({
  isOpen,
  onClose,
  debtItems,
  transactions,
  jars,
  monthlyIncome,
  spareDebtJar,
  onSetIncome,
  onUpdateDebts,
  onApplyNewJarAllocations,
  isAmountsHidden = false,
}) => {
  const [isAddingNew, setIsAddingNew] = useNavigationState('overlay.debts.add', false);
  const [reallocateStrategy, setReallocateStrategy] = useState<'FFA' | 'PROPORTIONAL'>('PROPORTIONAL');
  const [affectedJarCodes, setAffectedJarCodes] = useState<string[]>(() => jars.filter(jar => jar.code !== 'DEBT').map(jar => jar.code));
  const [lockGiveJar, setLockGiveJar] = useState(false);
  const [fixedGiveAmount, setFixedGiveAmount] = useState<number | ''>(
    () => jars.find((jar) => jar.code === 'GIVE')?.cycleAllocation ?? ''
  );
  const [proposal, setProposal] = useNavigationState<{ key: string; jars: Jar[] } | null>('overlay.debts.proposal', null);
  const [allocationNotice, setAllocationNotice] = useState('');
  const language = getRuntimePreferences().language;
  const t = (vi: string, en: string) => language === 'en' ? en : vi;
  useEffect(() => {
    if (!isOpen) { setProposal(null); setAllocationNotice(''); }
    else {
      const give = jars.find(jar => jar.code === 'GIVE');
      setFixedGiveAmount(give?.cycleAllocation ?? give?.targetBudget ?? '');
      if (!give) setLockGiveJar(false);
      if (!jars.some(jar => jar.code === 'FFA')) setReallocateStrategy('PROPORTIONAL');
    }
  }, [isOpen]);

  const [editingId, setEditingId] = useState<string | null>(null);

  if (!isOpen) return null;

  const english = language === 'en';
  const fundableJars = jars.some((jar) => jar.code === 'DEBT') ? jars : [...jars, spareDebtJar];
  const monthlyNeed = getMonthlyDebtNeed(debtItems);
  const gap = getDebtJarGap(jars, debtItems);
  const funding = gap ? fundDebtsFirst(fundableJars, debtItems, monthlyIncome) : null;
  const isFormOpen = isAddingNew || editingId !== null || debtItems.length === 0;
  const closeForm = () => { setIsAddingNew(false); setEditingId(null); };

  // Active debts calculations
  const activeDebts = debtItems.filter((d) => d.status === 'active' && d.remainingAmount > 0);
  const totalActiveMonthlyPayment = activeDebts.reduce(
    (sum, debt) => sum + getEffectiveMonthlyDebtPayment(debt),
    0
  );
  const totalActiveRemainingAmount = activeDebts.reduce((sum, d) => sum + d.remainingAmount, 0);
  const linkedPayments = getLinkedDebtPayments(transactions);
  const hasDebtJar = jars.some((jar) => jar.code === 'DEBT');

  const computedDebtJarPercent =
    monthlyIncome > 0
      ? Math.max(0, Math.ceil((totalActiveMonthlyPayment / monthlyIncome) * 10000 - 1e-8)) / 100
      : 0;

  const effectiveAffectedJarCodes =
    reallocateStrategy === 'FFA'
      ? jars.filter((jar) => jar.code !== 'DEBT' && !(lockGiveJar && jar.code === 'GIVE'))
          .map((jar) => jar.code)
      : affectedJarCodes.filter((code) => jars.some(jar => jar.code === code && code !== 'DEBT') && !(lockGiveJar && code === 'GIVE'));
  const hasValidAffectedJars =
    hasDebtJar && effectiveAffectedJarCodes.length > 0;
  const reallocationOptions = {
    strategy: reallocateStrategy,
    affectedJarCodes: effectiveAffectedJarCodes,
    fixedAmounts:
      lockGiveJar && fixedGiveAmount !== ''
        ? { GIVE: Math.max(0, fixedGiveAmount) }
        : undefined,
  };
  const allocationResult = lockGiveJar && fixedGiveAmount === ''
    ? { error: 'fixed' as const }
    : createDebtAllocationProposal(jars, debtItems, monthlyIncome, reallocationOptions);
  const allocationPreview = allocationResult.jars || jars;
  const allocationBasisKey = JSON.stringify({ jars, debtItems, monthlyIncome, reallocationOptions });
  const previewTotalPercent = Number(
    allocationPreview.reduce((sum, jar) => sum + jar.percentage, 0).toFixed(2)
  );
  const previewDebtBudget =
    allocationPreview.find((jar) => jar.code === 'DEBT')?.targetBudget || 0;
  const debtBudgetShortfall = Math.max(0, totalActiveMonthlyPayment - previewDebtBudget);

  const toggleAffectedJar = (jarCode: string) => {
    setAffectedJarCodes((current) => {
      if (!current.includes(jarCode)) return [...current, jarCode];
      return current.filter((code) => code !== jarCode);
    });
  };

  const handleSaveDebt = (debt: DebtItem, updatedJars?: Jar[]) => {
    onUpdateDebts(debtItems.some((item) => item.id === debt.id) ? debtItems.map((item) => item.id === debt.id ? debt : item) : [...debtItems, debt]);
    if (updatedJars) onApplyNewJarAllocations(updatedJars);
    // Without an income yet, the empty debt jar makes the income screen reserve the payment.
    else if (!hasDebtJar && debt.repayment === 'monthly') onApplyNewJarAllocations(fundableJars);
    setAllocationNotice(updatedJars ? t('Đã lưu khoản nợ và giữ tiền trả nợ trong hũ.', 'Debt saved and its payment reserved in your jars.') : t('Đã lưu khoản nợ.', 'Debt saved.'));
    closeForm();
  };

  const handleToggleStatus = (debtId: string) => {
    const target = debtItems.find((debt) => debt.id === debtId);
    if (!target) return;
    const isReopening = target.status === 'paid';
    if (isReopening && !target.settled && !target.paidBefore) {
      setAllocationNotice(t('Khoản này đã trả hết bằng các giao dịch. Hãy sửa hoặc xóa giao dịch nếu chưa trả.', 'Entries have paid this debt in full. Edit or delete those entries if it is not paid.'));
      return;
    }
    // Reopening a debt marked by hand brings back what had been paid before the mark.
    const updatedDebts = debtItems.map((debt) => {
      if (debt.id !== debtId) return debt;
      const { settled, ...rest } = debt;
      if (!isReopening) return { ...rest, settled: true as const };
      return settled ? rest : { ...rest, paidBefore: 0, paidAsOf: undefined };
    });

    onUpdateDebts(updatedDebts);

    setAllocationNotice(t('Đã cập nhật khoản nợ.', 'Debt updated.'));
  };

  const handleSetPaid = (debtId: string, paid: number) => {
    onUpdateDebts(debtItems.map((debt) => debt.id === debtId ? {
      ...debt,
      paidBefore: Math.max(0, paid - (linkedPayments.get(debtId) || []).reduce((total, item) => total + item.amount, 0)),
      paidAsOf: toLocalDateKey(new Date()),
    } : debt));
    setAllocationNotice(t('Đã cập nhật số tiền đã trả.', 'Amount paid updated.'));
  };

  const handleDeleteDebt = (debtId: string) => {
    const updatedDebts = debtItems.filter((d) => d.id !== debtId);
    onUpdateDebts(updatedDebts);

    setAllocationNotice(t('Đã xóa khoản nợ.', 'Debt deleted.'));
  };

  const handleTriggerAutoRecalculate = () => {
    if (!allocationResult.jars || !hasValidAffectedJars) return;
    setProposal({ key: allocationBasisKey, jars: allocationResult.jars });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center bg-black/80 sm:backdrop-blur-md sm:p-4 overflow-hidden">
      <div role="dialog" aria-modal="true" aria-labelledby="debt-management-title" className="bg-[#18181b] rounded-none sm:rounded-[32px] shadow-2xl max-w-4xl w-full h-[100dvh] sm:h-auto sm:max-h-[calc(100dvh-2rem)] overflow-hidden border-0 sm:border border-zinc-800 sm:my-4 text-zinc-100 flex flex-col">
        {/* Header */}
        <div className="bg-[#121214] text-white px-4 py-4 sm:p-6 relative border-b border-zinc-800 shrink-0">
          <button
            onClick={onClose}
            aria-label={t('Đóng quản lý nợ', 'Close debt management')}
            className="absolute top-3 right-3 sm:top-5 sm:right-5 text-zinc-400 hover:text-white p-2 rounded-xl hover:bg-zinc-800 transition-colors z-10"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="flex items-start sm:items-center space-x-3 pr-9">
            <div className="hidden sm:block p-3 bg-rose-500/10 rounded-2xl border border-rose-500/20 text-rose-400">
              <CreditCard className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h2 data-no-translate="true" id="debt-management-title" className="text-base sm:text-xl font-black text-white tracking-tight leading-tight">
                  {t('Quản lý nợ', 'Manage debts')}
                </h2>
              </div>
              <p data-no-translate="true" className="hidden sm:block text-xs text-zinc-400 mt-0.5">
                {t('Tiền trả nợ hằng tháng được giữ trước, phần còn lại mới chia cho các hũ.', 'Monthly payments are reserved first; the other jars share the rest.')}
              </p>
            </div>
          </div>
        </div>

        {/* Content */}
        <div className="p-3 sm:p-6 space-y-4 sm:space-y-6 overflow-y-auto overscroll-contain flex-1">
          {allocationNotice && <Toast noTranslate eventKey={allocationNotice} onDismiss={() => setAllocationNotice('')}>{allocationNotice}</Toast>}
          {!isFormOpen && <section data-no-translate="true" aria-label={t('Tổng nợ', 'Total debt')} className="grid grid-cols-2 gap-4 rounded-2xl border border-zinc-800 bg-[#121214] p-4 sm:p-5">
            <div className="min-w-0"><p className="text-sm text-zinc-400">{t('Còn nợ', 'Owed')}</p><p data-debt-total className="mt-1 break-words text-xl font-black tabular-nums text-white sm:text-2xl">{formatVND(totalActiveRemainingAmount, isAmountsHidden)}</p></div>
            <div className="min-w-0"><p className="text-sm text-zinc-400">{t('Mỗi tháng trả', 'Monthly payments')}</p><p className="mt-1 break-words text-xl font-black tabular-nums text-white sm:text-2xl">{formatVND(monthlyNeed, isAmountsHidden)}</p>
              {monthlyNeed > 0 && monthlyIncome > 0 && <p className="text-xs text-zinc-400">{t(`${computedDebtJarPercent}% thu nhập`, `${computedDebtJarPercent}% of income`)}</p>}</div>
          </section>}

          {funding && !isFormOpen && <section data-debt-gap data-no-translate="true" className="space-y-3 rounded-2xl border border-amber-500/40 bg-[#121214] p-4 sm:p-5">
            <h3 className="text-sm font-bold text-white">{gap > 0 ? t(`Hũ Trả nợ đang thiếu ${formatVND(gap, isAmountsHidden)} mỗi tháng`, `The debt jar is short by ${formatVND(gap, isAmountsHidden)} a month`)
              : t(`Hũ Trả nợ đang dư ${formatVND(-gap, isAmountsHidden)} mỗi tháng`, `The debt jar holds ${formatVND(-gap, isAmountsHidden)} more than needed a month`)}</h3>
            <JarChanges jars={jars} funding={funding} need={monthlyNeed} income={monthlyIncome} hidden={isAmountsHidden} english={english} onSetIncome={onSetIncome} />
            {funding.jars && <button type="button" onClick={() => { onApplyNewJarAllocations(funding.jars!); setAllocationNotice(t('Đã chia lại hũ.', 'Jars updated.')); }}
              className="min-h-12 w-full cursor-pointer rounded-2xl bg-indigo-600 px-5 text-sm font-bold text-white hover:bg-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400">{gap > 0 ? t('Giữ đủ tiền trả nợ', 'Reserve the full payment') : t('Trả lại cho các hũ khác', 'Return it to the other jars')}</button>}
          </section>}

          {isFormOpen ? <DebtForm key={editingId || 'new'} debt={debtItems.find((debt) => debt.id === editingId)} debts={debtItems} jars={fundableJars} income={monthlyIncome} hidden={isAmountsHidden}
            english={english} onSetIncome={onSetIncome} onSave={handleSaveDebt} onCancel={debtItems.length ? closeForm : undefined} />
          : <button type="button" data-no-translate="true" onClick={() => setIsAddingNew(true)} className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-5 text-base font-bold text-white hover:bg-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400">
            <Plus className="h-5 w-5" aria-hidden="true" />{t('Thêm khoản nợ', 'Add a debt')}</button>}

          {!isFormOpen && debtItems.some((debt) => debt.status === 'active') && <DebtReminderNote english={english}/>}

          {/* Debt List */}
          <div className="space-y-3" hidden={isFormOpen}>
            {debtItems.map((debt) => {
                const isPaid = debt.status === 'paid' || debt.remainingAmount <= 0;
                const months = calculateMonthsCount(debt.startMonth, debt.endMonth);
                const fee = debt.conversionFee || 0;
                const isOnce = debt.repayment === 'once';
                const effectivePayment = getEffectiveMonthlyDebtPayment(debt);

                return (
                  <div
                    key={debt.id}
                    data-debt-id={debt.id}
                    className={`p-4 rounded-2xl border transition-all ${
                      isPaid
                        ? 'bg-[#121214]/60 border-zinc-800/80 opacity-75'
                        : 'bg-[#121214] border-zinc-800 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`w-2.5 h-2.5 rounded-full ${
                              isPaid ? 'bg-emerald-500' : 'bg-rose-500 animate-pulse'
                            }`}
                          />
                          <h4 data-no-translate="true" className="font-bold text-sm text-white">{debt.name}</h4>
                          <span
                            className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border ${
                              isPaid
                                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                : 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                            }`}
                          >
                            {isPaid ? 'Đã Trả Hết ✓' : 'Đang Trả Nợ'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400">
                          <span className="flex items-center space-x-1">
                            <Calendar className="w-3.5 h-3.5 text-zinc-500" />
                            {isOnce ? <span data-no-translate="true">{t(`Phải trả ngày ${formatDateVI(debt.endMonth)}`, `Due on ${formatDateVI(debt.endMonth)}`)}</span> : <span>
                              {formatDateVI(debt.startMonth)} đến {formatDateVI(debt.endMonth)} ({months} tháng)
                            </span>}
                          </span>
                          {debt.notes && <span data-no-translate="true">• {debt.notes}</span>}
                        </div>
                      </div>

                      {/* Right side stats & action */}
                      <div className="flex items-end sm:items-center justify-between sm:justify-end gap-3 sm:gap-4 w-full sm:w-auto">
                        <div className="text-left sm:text-right min-w-0">
                          <div data-no-translate="true" className="text-[10px] font-bold text-zinc-400 uppercase">
                            {isOnce ? t('Trả một lần', 'One payment') : t('Trả mỗi tháng', 'Monthly payment')}
                          </div>
                          <div className="text-sm font-black font-mono text-rose-300">
                            {formatVND(isOnce ? debt.totalAmount : effectivePayment, isAmountsHidden)}
                          </div>
                          <div className="text-[10px] text-zinc-500 font-mono">
                            Tổng nợ đã gồm lãi & phí: {formatVND(debt.totalAmount, isAmountsHidden)}
                          </div>
                          {fee > 0 && (
                            <div className="text-[10px] text-amber-400">
                              Phí {formatVND(fee, isAmountsHidden)} ·{' '}
                              {isOnce ? 'trả cùng khoản nợ' : debt.conversionFeeMode === 'distributed' ? 'chia theo tháng' : 'thu một lần'}
                            </div>
                          )}
                          {debt.calculationMode === 'calculated' && (debt.interestAmount || 0) > 0 && (
                            <div className="text-[10px] text-indigo-400">
                              Gốc {formatVND(debt.principalAmount || 0, isAmountsHidden)} · Lãi{' '}
                              {formatVND(debt.interestAmount || 0, isAmountsHidden)}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center space-x-1.5">
                          {!isPaid && <button
                            type="button"
                            onClick={() => { setIsAddingNew(false); setEditingId(debt.id); }}
                            aria-label={`${t('Sửa khoản nợ', 'Edit debt')} · ${debt.name}`}
                            title={t('Sửa khoản nợ', 'Edit debt')}
                            className="p-2 rounded-xl border border-zinc-700 text-zinc-300 hover:bg-zinc-800 transition-all"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>}
                          <button
                            onClick={() => handleToggleStatus(debt.id)}
                            aria-label={`${isPaid ? t('Đánh dấu chưa trả hết', 'Mark as unpaid') : t('Đánh dấu đã hoàn thành', 'Mark as paid')} · ${debt.name}`}
                            title={isPaid ? 'Đánh dấu chưa trả hết' : 'Đánh dấu đã hoàn thành'}
                            className={`p-2 rounded-xl border text-xs font-bold transition-all ${
                              isPaid
                                ? 'bg-zinc-800 text-zinc-400 border-zinc-700 hover:text-white'
                                : 'bg-emerald-600/10 text-emerald-400 border-emerald-500/20 hover:bg-emerald-600/20'
                            }`}
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleDeleteDebt(debt.id)}
                            aria-label={`${t('Xóa khoản nợ', 'Delete debt')} · ${debt.name}`}
                            title="Xóa khoản nợ"
                            className="p-2 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20 hover:bg-rose-500/20 transition-all"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                    <DebtProgress debt={debt} linked={linkedPayments.get(debt.id) || []} today={toLocalDateKey(new Date())} hidden={isAmountsHidden}
                      english={language === 'en'} onSetPaid={(paid) => handleSetPaid(debt.id, paid)} />
                  </div>
                );
              })}
          </div>

          {hasDebtJar && !isFormOpen && <details data-debt-advanced className="rounded-2xl border border-zinc-800 bg-[#121214]">
            <summary data-no-translate="true" className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-bold text-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">{t('Tự chỉnh cách chia hũ (nâng cao)', 'Adjust the split yourself (advanced)')}</summary>
            <div className="space-y-4 p-3 pt-0 sm:p-5 sm:pt-0">
            {/* Reallocation Strategy Selector */}
            <div className="pt-2">
              <label data-no-translate="true" className="block text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-2">
                {t('Cách tạo đề xuất phân bổ:', 'Reallocation proposal strategy:')}
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setReallocateStrategy('FFA')}
                  disabled={!jars.some(jar => jar.code === 'FFA')}
                  aria-pressed={reallocateStrategy === 'FFA'}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    reallocateStrategy === 'FFA'
                      ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                      : 'bg-[#1c1c20] border-zinc-800 text-zinc-400 hover:border-zinc-700'
                  }`}
                >
                  <div data-no-translate="true" className="flex items-center space-x-2 font-bold text-xs text-white">
                    <TrendingUp className="w-4 h-4 text-emerald-400" />
                    <span>{t('Ưu tiên điều chỉnh Hũ Tự Do Tài Chính (FFA)', 'Prioritize Financial Freedom (FFA)')}</span>
                  </div>
                  <p data-no-translate="true" className="text-[11px] text-zinc-400 mt-1">
                    {t('Đề xuất chuyển phần dư vào FFA. Nếu nợ tăng, lấy từ FFA trước rồi mới giảm các hũ khác.', 'Propose moving freed allocation to FFA. If debt increases, use FFA before reducing other jars.')}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setReallocateStrategy('PROPORTIONAL')}
                  aria-pressed={reallocateStrategy === 'PROPORTIONAL'}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    reallocateStrategy === 'PROPORTIONAL'
                      ? 'bg-indigo-500/10 border-indigo-500/40 text-indigo-300'
                      : 'bg-[#1c1c20] border-zinc-800 text-zinc-400 hover:border-zinc-700'
                  }`}
                >
                  <div data-no-translate="true" className="flex items-center space-x-2 font-bold text-xs text-white">
                    <Zap className="w-4 h-4 text-indigo-400" />
                    <span>{t('Chia theo tỷ trọng các hũ đã chọn', 'Distribute proportionally across selected jars')}</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-1">
                    Chia phần % còn lại theo tỷ trọng của riêng các hũ bạn cho phép thay đổi.
                  </p>
                </button>
              </div>
            </div>

            <div className="pt-3 border-t border-zinc-800/80 space-y-3">
              {jars.some(jar => jar.code === 'GIVE') && <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#1c1c20] p-3">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lockGiveJar}
                    onChange={(event) => {
                      setLockGiveJar(event.target.checked);
                      if (event.target.checked && fixedGiveAmount === '') {
                        setFixedGiveAmount(
                          jars.find((jar) => jar.code === 'GIVE')?.cycleAllocation ?? 0
                        );
                      }
                    }}
                    className="mt-0.5 accent-emerald-500"
                  />
                  <span>
                    <span className="block text-xs font-bold text-white">
                      Không can thiệp Hũ Cho Đi (GIVE)
                    </span>
                    <span className="block text-[11px] text-zinc-400 mt-0.5">
                      Giữ cố định số tiền của hũ này, hệ thống tự tính lại % theo thu nhập.
                    </span>
                  </span>
                </label>
                {lockGiveJar && (
                  <div className="sm:w-48">
                    <label data-no-translate="true" htmlFor="debt-fixed-give" className="sr-only">{t('Hạn mức cố định hũ Cho đi', 'Fixed giving jar limit')}</label>
                    <CurrencyInput
                      value={fixedGiveAmount}
                      id="debt-fixed-give"
                      onValueChange={setFixedGiveAmount}
                      min={0}
                      hideAmount={isAmountsHidden}
                      placeholder="Số tiền cố định"
                      className="w-full px-3 py-2 bg-[#121214] border border-zinc-700 rounded-lg text-white text-xs font-mono focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                )}
              </div>}

              {reallocateStrategy === 'PROPORTIONAL' && (
                <div>
                  <div className="text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-2">
                    Các hũ được phép thay đổi tỷ lệ
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {jars
                      .filter((jar) => jar.code !== 'DEBT')
                      .map((jar) => {
                        const isGiveLocked = lockGiveJar && jar.code === 'GIVE';
                        const isSelected =
                          affectedJarCodes.includes(jar.code) && !isGiveLocked;
                        return (
                          <button
                            key={jar.code}
                            type="button"
                            disabled={isGiveLocked}
                            aria-pressed={isSelected}
                            data-select-jar={jar.code}
                            onClick={() => toggleAffectedJar(jar.code)}
                            className={`px-3 py-2 rounded-lg border text-xs font-bold transition-all ${
                              isSelected
                                ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-300'
                                : 'bg-[#1c1c20] border-zinc-800 text-zinc-500'
                            } ${isGiveLocked ? 'opacity-50 cursor-not-allowed' : 'hover:border-zinc-600'}`}
                          >
                            {isSelected && <Check className="inline w-3.5 h-3.5 mr-1" />}
                            {jar.name} ({jar.code})
                          </button>
                        );
                      })}
                  </div>
                  <p className="text-[10px] text-zinc-500 mt-2">
                    Hũ không được chọn sẽ giữ nguyên %. Hũ được chọn sẽ chia phần còn lại sau
                    khi trừ DEBT và các hũ cố định.
                  </p>
                  {effectiveAffectedJarCodes.length === 0 && (
                    <p className="text-[11px] font-bold text-amber-400 mt-2">
                      Hãy chọn ít nhất một hũ được phép thay đổi trước khi áp dụng.
                    </p>
                  )}
                </div>
              )}

              <div
                className={`p-3 rounded-xl border text-xs ${
                  allocationResult.error
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                    : 'border-emerald-500/20 bg-emerald-500/5 text-emerald-300'
                }`}
              >
                <div className="font-bold">
                  Tổng tỷ lệ sau phân bổ: {previewTotalPercent}%
                </div>
                {allocationResult.error && <p data-no-translate="true" role="alert" className="mt-2">
                  {allocationResult.error === 'income' ? t('Cần cập nhật thu nhập lớn hơn 0 để tính đề xuất; tỷ lệ hiện tại được giữ nguyên.', 'Set income greater than zero to calculate a proposal; current rates are preserved.')
                    : allocationResult.error === 'selection' ? t('Chọn ít nhất một hũ có thể thay đổi và đảm bảo mẫu có hũ Trả nợ.', 'Select at least one editable jar and use a plan with a debt jar.')
                    : allocationResult.error === 'fixed' ? t('Các hạn mức cố định không hợp lệ hoặc vượt 100%. Hãy điều chỉnh trước khi xem đề xuất.', 'Fixed limits are invalid or exceed 100%. Adjust them before reviewing a proposal.')
                    : t('Hũ trả nợ chưa đủ hạn mức cho các khoản nợ còn lại. Chọn thêm hũ có thể thay đổi hoặc giảm hạn mức cố định.', 'The debt limit cannot cover remaining payments. Allow more jars to change or reduce fixed limits.')}
                </p>}
                {debtBudgetShortfall > 1 && (
                  <div className="mt-1">
                    Các hũ đang khóa chiếm quá nhiều tỷ lệ, Hũ DEBT còn thiếu{' '}
                    {formatVND(debtBudgetShortfall, isAmountsHidden)}/tháng. Hãy chọn thêm hũ
                    được phép thay đổi hoặc giảm số tiền GIVE.
                  </div>
                )}
              </div>
            </div>
          <p data-no-translate="true" className="rounded-xl border border-purple-500/20 bg-purple-500/5 p-3 text-xs leading-relaxed text-zinc-400">
            {t('Bạn có thể nhờ AI gợi ý trong cửa sổ đề xuất, kể cả khi còn nợ. AI chỉ điều chỉnh các hũ được chọn; bạn luôn là người xác nhận cuối cùng.', 'Ask AI for suggestions in the proposal, even with remaining debts. AI only adjusts selected jars; you always give the final confirmation.')}
          </p>

                <button
                  onClick={handleTriggerAutoRecalculate}
                  disabled={!hasValidAffectedJars || !allocationResult.jars}
                  className="w-full md:w-auto justify-center px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl shadow-lg shadow-indigo-600/20 transition-all flex items-center space-x-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span data-no-translate="true">{t('Xem đề xuất phân bổ', 'Review allocation proposal')}</span>
                </button>
            </div>
          </details>}
        </div>

        {/* Footer */}
        {!isFormOpen && <div className="bg-[#121214] p-3 sm:p-5 border-t border-zinc-800 flex items-center justify-between gap-3 shrink-0">
          <div className="hidden sm:flex text-xs text-zinc-400 items-center space-x-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span data-no-translate="true">{t('Tự động lưu', 'Saved automatically')}</span>
          </div>

          <button
            onClick={onClose}
            className="w-full sm:w-auto px-6 py-2.5 rounded-xl sm:rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition-all shadow-lg shadow-indigo-600/20"
          >
            {t('Đóng', 'Close')}
          </button>
        </div>}
      </div>
      {proposal && <DebtAllocationPreview key={proposal.key} currentJars={jars} draftJars={proposal.jars}
        editableCodes={effectiveAffectedJarCodes} income={monthlyIncome} stale={proposal.key !== allocationBasisKey}
        hidden={isAmountsHidden} onClose={() => setProposal(null)} onConfirm={updated => {
          if (proposal.key !== allocationBasisKey) return;
          onApplyNewJarAllocations(updated);
          setProposal(null);
          setAllocationNotice(t('Đã áp dụng tỷ lệ phân bổ bạn xác nhận.', 'Your confirmed allocation has been applied.'));
        }} />}
    </div>
  );
};
