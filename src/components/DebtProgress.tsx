import React, { useState } from 'react';
import type { DebtItem, Transaction } from '../types';
import { getScheduledDebtPayment } from '../utils/debtPayments';
import { formatDateVI, formatVND } from '../utils/formatters';
import { CurrencyInput } from './CurrencyInput';

const linkButton = 'min-h-11 cursor-pointer rounded-xl px-3 text-xs font-bold text-indigo-300 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';

/** How much of a debt is paid, which entries paid it, and a way to record what was paid before. */
export function DebtProgress({ debt, linked, today, hidden, english, onSetPaid }: {
  debt: DebtItem; linked: { transaction: Transaction; amount: number }[]; today: string;
  hidden: boolean; english: boolean; onSetPaid: (paid: number) => void;
}) {
  const t = (vi: string, en: string) => english ? en : vi;
  const [draft, setDraft] = useState<number | '' | null>(null);
  const [error, setError] = useState('');
  const [showsEntries, setShowsEntries] = useState(false);
  const paid = Math.max(0, debt.totalAmount - debt.remainingAmount);
  const percent = debt.totalAmount > 0 ? Math.min(100, Math.floor(paid / debt.totalAmount * 100)) : 0;
  const isPaid = debt.remainingAmount <= 0;
  const schedule = getScheduledDebtPayment(debt, today);
  // Less than half an instalment behind is rounding, not a missing payment.
  const isBehind = !isPaid && schedule.amount - paid > debt.monthlyPayment / 2;
  const linkedTotal = linked.reduce((total, item) => total + item.amount, 0);
  const allPaid = t(`Đã trả đủ ${schedule.due} kỳ`, schedule.due === 1 ? 'Paid 1 instalment' : `Paid all ${schedule.due}`);
  const save = () => {
    const value = draft || 0;
    if (value > debt.totalAmount) { setError(t('Số đã trả không được lớn hơn tổng nợ.', 'The amount paid cannot exceed the total debt.')); return; }
    if (value < Math.floor(linkedTotal)) { setError(t(`Các giao dịch đã trừ ${formatVND(linkedTotal, hidden)}. Hãy sửa giao dịch nếu muốn giảm.`, `Entries already deducted ${formatVND(linkedTotal, hidden)}. Edit those entries to lower it.`)); return; }
    onSetPaid(value); setDraft(null); setError('');
  };
  return <div data-debt-progress data-no-translate="true" className="mt-3 space-y-2 border-t border-zinc-800 pt-3">
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-zinc-400">
      <span>{t('Đã trả', 'Paid')} <strong data-debt-paid className="font-mono text-sm text-emerald-400">{formatVND(paid, hidden)}</strong></span>
      <span>{t('Còn nợ', 'Owed')} <strong data-debt-remaining className="font-mono text-sm text-white">{formatVND(debt.remainingAmount, hidden)}</strong></span>
    </div>
    <div role="progressbar" aria-label={`${t('Tiến độ trả', 'Repayment progress')} · ${debt.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
      className="h-2 overflow-hidden rounded-full bg-zinc-800"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${percent}%` }} /></div>
    {isBehind && draft === null && <div data-debt-catch-up className="flex flex-col gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 sm:flex-row sm:items-center sm:justify-between">
      <span>{t(`Theo lịch đã đến ${schedule.due}/${schedule.months} kỳ, tức ${formatVND(schedule.amount, hidden)}. Nếu bạn đã trả đủ, bấm để ghi lại.`,
        `${schedule.due} of ${schedule.months} instalments are due, ${formatVND(schedule.amount, hidden)} in total. If you have paid them all, record it here.`)}</span>
      <button type="button" aria-label={`${allPaid} · ${debt.name}`} onClick={() => onSetPaid(Math.max(schedule.amount, linkedTotal))}
        className="min-h-11 shrink-0 cursor-pointer rounded-xl bg-indigo-600 px-4 font-bold text-white hover:bg-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">{allPaid}</button>
    </div>}
    {draft !== null ? <form onSubmit={(event) => { event.preventDefault(); save(); }} className="space-y-2">
      <label htmlFor={`debt-paid-${debt.id}`} className="block text-xs font-semibold text-zinc-300">{t('Tổng đã trả đến hôm nay', 'Total paid up to today')}</label>
      <div className="flex gap-2">
        <CurrencyInput id={`debt-paid-${debt.id}`} value={draft} onValueChange={(value) => { setDraft(value); setError(''); }}
          className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-700 bg-[#1c1c20] px-3 font-mono text-sm font-bold text-white focus:border-indigo-500 focus:outline-none" />
        <button type="submit" className="min-h-11 shrink-0 cursor-pointer rounded-xl bg-indigo-600 px-4 text-xs font-bold text-white hover:bg-indigo-500">{t('Lưu', 'Save')}</button>
        <button type="button" onClick={() => { setDraft(null); setError(''); }} className={linkButton}>{t('Hủy', 'Cancel')}</button>
      </div>
      {error && <p role="alert" className="text-xs font-semibold text-rose-400">{error}</p>}
    </form> : <div className="-mx-3 flex flex-wrap">
      {!isPaid && <button type="button" aria-label={`${t('Sửa số đã trả', 'Edit amount paid')} · ${debt.name}`} onClick={() => setDraft(Math.round(paid))} className={linkButton}>{t('Sửa số đã trả', 'Edit amount paid')}</button>}
      {linked.length > 0 && <button type="button" aria-expanded={showsEntries} onClick={() => setShowsEntries((value) => !value)} className={linkButton}>
        {t(`${linked.length} giao dịch đã trừ`, `${linked.length} linked ${linked.length === 1 ? 'entry' : 'entries'}`)}</button>}
    </div>}
    {showsEntries && <ul data-debt-entries className="divide-y divide-zinc-800 rounded-xl border border-zinc-800 px-3">
      {[...linked].sort((a, b) => b.transaction.date.localeCompare(a.transaction.date)).map(({ transaction, amount }) => <li key={transaction.id} className="flex items-center justify-between gap-3 py-2 text-xs">
        <span className="min-w-0 text-zinc-400"><span className="block">{formatDateVI(transaction.date)}</span><span className="block break-words text-zinc-300">{transaction.description}</span></span>
        <strong className="shrink-0 font-mono text-zinc-200">{formatVND(amount, hidden)}</strong></li>)}
    </ul>}
  </div>;
}
