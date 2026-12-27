import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Trash2, X } from 'lucide-react';
import type { BankAccount, Jar, Transaction } from '../types';
import { isBankTransfer } from '../../shared/transactions';
import { getRuntimePreferences } from '../lib/preferences';
import { formatDateVI, formatVND } from '../utils/formatters';
import { localizeText } from './TranslationLayer';

interface Props {
  transaction: Transaction;
  jars: Jar[];
  bankAccounts: BankAccount[];
  isAmountsHidden: boolean;
  onClose: () => void;
  onConfirm: () => string | null;
}

export function DeleteTransactionDialog({ transaction: tx, jars, bankAccounts, isAmountsHidden, onClose, onConfirm }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const outsideDown = useRef(false);
  const submitting = useRef(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const language = getRuntimePreferences().language;
  const t = (vi: string, en: string) => language === 'en' ? en : vi;
  useEffect(() => {
    const element = dialog.current!;
    const previousFocus = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    element.showModal();
    cancel.current?.focus({ preventScroll: true });
    return () => {
      element.close();
      document.body.style.overflow = overflow;
      requestAnimationFrame(() => {
        const target = previousFocus?.isConnected ? previousFocus : document.getElementById('new-transaction-button');
        target?.focus({ preventScroll: true });
      });
    };
  }, []);
  const outside = (event: React.MouseEvent<HTMLDialogElement> | React.PointerEvent<HTMLDialogElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom;
  };
  const confirm = () => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      const failure = onConfirm();
      if (!failure) { onClose(); return; }
      setError(failure);
    } catch {
      setError(t('Không thể xóa giao dịch. Vui lòng thử lại.', 'Could not delete the transaction. Please try again.'));
    }
    submitting.current = false;
    setBusy(false);
  };
  const jarName = (id: string) => {
    const jar = jars.find(item => item.id === id);
    return jar ? `${jar.code} · ${localizeText(jar.name, language)}` : t('Hũ đã lưu trữ', 'Archived jar');
  };
  const accountName = (id?: string) => {
    const account = bankAccounts.find(item => item.id === id);
    if (account) return `${account.bankName} · ${account.accountNumber}`;
    return tx.paymentMethodCode === 'CASH' ? t('Tiền mặt', 'Cash')
      : [tx.bankName || tx.legacyPaymentLabel, tx.sourceAccountNumber].filter(Boolean).join(' · ') || t('Chưa xác định tài khoản', 'Account not recorded');
  };
  const type = tx.type === 'expense' ? t('Khoản chi', 'Expense') : tx.type === 'income' ? t('Khoản thu', 'Income')
    : isBankTransfer(tx) ? t('Chuyển khoản nội bộ', 'Account transfer') : t('Chuyển hạn mức hũ', 'Jar budget transfer');
  const category = tx.categoryId?.startsWith('custom-') ? tx.category : localizeText(tx.category || 'Khác', language);
  const jarIds = [...new Set(tx.allocations?.length ? tx.allocations.map(item => item.jarId) : tx.jarId ? [tx.jarId] : [])];
  const button = 'min-h-11 cursor-pointer rounded-xl px-4 py-2.5 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900 disabled:cursor-not-allowed disabled:opacity-50';
  return createPortal(<dialog ref={dialog} role="alertdialog" aria-modal="true" data-no-translate="true"
    aria-labelledby="delete-transaction-title" aria-describedby="delete-transaction-warning"
    className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-1.5rem)] max-w-md overflow-y-auto overscroll-contain rounded-3xl border border-zinc-700 bg-[#18181b] p-0 text-zinc-100 shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-sm"
    onCancel={event => { event.preventDefault(); if (!submitting.current) onClose(); }}
    onPointerDown={event => { outsideDown.current = event.target === event.currentTarget && outside(event); }}
    onClick={event => { if (!submitting.current && outsideDown.current && event.target === event.currentTarget && outside(event)) onClose(); }}>
    <header className="flex items-start justify-between gap-3 border-b border-zinc-800 p-4 sm:p-5">
      <div className="flex items-center gap-3"><span className="rounded-xl bg-rose-500/10 p-2.5 text-rose-400"><Trash2 size={20} aria-hidden="true" /></span>
        <h2 id="delete-transaction-title" className="text-base font-black text-white">{t('Xóa giao dịch này?', 'Delete this transaction?')}</h2></div>
      <button type="button" disabled={busy} aria-label={t('Đóng xác nhận xóa', 'Close delete confirmation')} onClick={onClose}
        className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"><X size={20} aria-hidden="true" /></button>
    </header>
    <div className="space-y-4 p-4 sm:p-5">
      <div className="rounded-2xl border border-zinc-700 bg-[#121214] p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="text-xs font-semibold text-zinc-400">{type}</span>
          <strong data-delete-amount className={'break-words font-mono text-lg font-black ' + (tx.type === 'income' ? 'text-emerald-400' : tx.type === 'expense' ? 'text-rose-400' : 'text-sky-400')}>
            {tx.type === 'income' ? '+' : tx.type === 'expense' ? '−' : '↔ '}{formatVND(tx.amount, isAmountsHidden)}</strong></div>
        <p className="mt-3 max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-sm font-semibold text-white">{tx.description || t('Không có diễn giải', 'No description')}</p>
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
          <dt className="text-zinc-400">{t('Ngày', 'Date')}</dt><dd className="break-words text-zinc-200">{formatDateVI(tx.date)}</dd>
          <dt className="text-zinc-400">{t('Danh mục', 'Category')}</dt><dd className="break-words text-zinc-200">{category}</dd>
          <dt className="text-zinc-400">{t('Hũ', 'Jar')}</dt><dd className="break-words text-zinc-200">{jarIds.length ? jarIds.map(jarName).join(' · ') : t('Ngoài hũ', 'Outside jars')}{tx.transferToJarId ? ` → ${jarName(tx.transferToJarId)}` : ''}</dd>
          {tx.type !== 'transfer' || isBankTransfer(tx) ? <><dt className="text-zinc-400">{tx.type === 'income' ? t('Tài khoản nhận', 'Receiving account') : t('Tài khoản chi', 'Paying account')}</dt>
            <dd className="break-words text-zinc-200">{accountName(tx.bankAccountId)}{tx.transferToBankAccountId ? ` → ${accountName(tx.transferToBankAccountId)}` : ''}</dd></> : null}
        </dl>
      </div>
      <p id="delete-transaction-warning" className="text-xs leading-relaxed text-zinc-400">{t('Chỉ xóa bản ghi trong RoFinance, không hủy giao dịch tại ngân hàng. Số dư và hạn mức liên quan sẽ được tính lại. Thao tác này không thể hoàn tác.', 'This only deletes the RoFinance record; it does not reverse a bank transaction. Related balances and budgets will be recalculated. This cannot be undone.')}</p>
      {error && <p role="alert" className="rounded-xl border border-rose-500/30 p-3 text-xs text-rose-300">{error}</p>}
      <footer className="flex justify-end gap-2">
        <button ref={cancel} type="button" autoFocus disabled={busy} onClick={onClose} className={button + ' border border-zinc-700 text-zinc-200 hover:bg-zinc-800 focus-visible:ring-indigo-500'}>{t('Hủy', 'Cancel')}</button>
        <button type="button" disabled={busy} onClick={confirm} className={button + ' bg-rose-600 text-white hover:bg-rose-500 focus-visible:ring-rose-500'}>{t('Xóa giao dịch', 'Delete transaction')}</button>
      </footer>
    </div>
  </dialog>, document.body);
}
