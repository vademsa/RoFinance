import React, { useEffect, useRef, useState } from 'react';
import { useNavigationState } from '../hooks/useNavigationState';
import { Plus, X, Pencil, Trash2, HandCoins } from 'lucide-react';
import { type Loan, type LoanEvent, lendingToday, loanBalance, loanStatus } from '../../shared/lending';
import type { BankAccount, Jar, Transaction } from '../types';
import { getRuntimePreferences, getDisplayCurrencyCode } from '../lib/preferences';
import { formatDateVI, formatVND } from '../utils/formatters';
import { CurrencyInput } from './CurrencyInput';
import { getJarTransactionAccountId } from '../utils/bankAccounts';

const btn = 'min-h-11 cursor-pointer rounded-xl border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:cursor-not-allowed disabled:opacity-40';
const field = 'mt-1 w-full rounded-xl border border-zinc-700 bg-[#121214] px-3 py-3 text-base text-zinc-100 focus:outline-2 focus:outline-indigo-500';
function LoanDialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    node?.showModal();
    return () => {
      node?.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={ref} data-no-translate="true" aria-label={title} onCancel={onClose} onClick={e => {
    if (e.target !== e.currentTarget) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) onClose();
  }} className="m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto rounded-2xl border border-zinc-700 bg-[#18181b] p-4 text-zinc-100 shadow-2xl backdrop:bg-black/70 sm:p-6">
    <header className="mb-4 flex items-center justify-between gap-3"><h2 className="text-lg font-black text-white">{title}</h2><button type="button" aria-label={getRuntimePreferences().language === 'en' ? 'Close' : 'Đóng'} className={btn} onClick={onClose}><X size={18}/></button></header>{children}
  </dialog>;
}

interface Props {
  loans: Loan[]; transactions: Transaction[]; jars: Jar[]; bankAccounts: BankAccount[]; hidden: boolean;
  onChange: (next: Loan | null, id: string) => string | null;
  quickEntryDate?: string;
  onQuickEntryClose?: () => void;
}
const newLoan = (date: string): Loan => ({ id: crypto.randomUUID(), borrower: '', title: '', startDate: date, interestTerms: '', notes: '', events: [] });
const newEvent = (date: string, kind: LoanEvent['kind'] = 'disbursement'): LoanEvent => ({ id: crypto.randomUUID(), kind, date, principal: 0, interest: 0, notes: '' });

export function LendingPanel({ loans, transactions, jars, bankAccounts, hidden, onChange, quickEntryDate, onQuickEntryClose }: Props) {
  const en = getRuntimePreferences().language === 'en'; const t = (vi: string, english: string) => en ? english : vi;
  const today = lendingToday();
  const quickMode = quickEntryDate !== undefined;
  const [query, setQuery] = useState(''), [filter, setFilter] = useState('all'), [page, setPage] = useState(0);
  const scope = quickMode ? 'quickLoan' : 'lending';
  const [selected, setSelected] = useNavigationState(scope + '.selected', '', 'overlay', !quickMode), [historyPage, setHistoryPage] = useState(0);
  const [mode, setMode] = useNavigationState<'' | 'new' | 'terms' | 'event'>(scope + '.mode', () => quickMode ? 'new' : '', 'overlay', !quickMode);
  const [draft, setDraft] = useNavigationState<Loan | null>(scope + '.draft', () => quickMode ? newLoan(quickEntryDate) : null, 'context', !quickMode);
  const [event, setEvent] = useNavigationState<LoanEvent | null>(scope + '.event', () => quickMode ? newEvent(quickEntryDate) : null, 'context', !quickMode);
  const [entryMode, setEntryMode] = useNavigationState(scope + '.entryMode', 'disbursement', 'context', !quickMode);
  const [hasDueDate, setHasDueDate] = useNavigationState(scope + '.hasDueDate', false, 'context', !quickMode);
  const [error, setError] = useState(''), [confirm, setConfirm] = useState('');
  const [accountNeedsChoice, setAccountNeedsChoice] = useState(false);
  const busy = useRef(false);
  const chosen = loans.find(loan => loan.id === selected);
  const emptyEvent = (kind: LoanEvent['kind'] = 'disbursement') => newEvent(today, kind);
  const setLoan = (patch: Partial<Loan>) => setDraft(old => old && ({ ...old, ...patch }));
  const setMovement = (patch: Partial<LoanEvent>) => setEvent(old => old && ({ ...old, ...patch }));
  const closeForm = () => { setMode(''); setError(''); setAccountNeedsChoice(false); onQuickEntryClose?.(); };
  const openNew = () => {
    setAccountNeedsChoice(false);
    setDraft(newLoan(today));
    setEvent(emptyEvent()); setHasDueDate(false); setEntryMode('disbursement'); setError(''); setMode('new');
  };
  const openTerms = (loan: Loan) => { setDraft(structuredClone(loan)); setHasDueDate(!!loan.dueDate); setError(''); setMode('terms'); };
  const openEvent = (loan: Loan, existing?: LoanEvent, kind: LoanEvent['kind'] = 'disbursement') => {
    setAccountNeedsChoice(false);
    setDraft(structuredClone(loan)); setEvent(existing ? { ...existing } : emptyEvent(kind));
    setEntryMode(existing?.kind || kind); setError(''); setMode('event');
  };
  const friendly = (message: string) => en ? englishError(message) : message;
  const apply = (next: Loan | null, id: string) => {
    if (busy.current) return false;
    busy.current = true;
    try { const result = onChange(next, id); if (result) { setError(friendly(result)); return false; } setError(''); setConfirm(''); return true; }
    finally { busy.current = false; }
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault(); if (!draft) return;
    const currentLoan = loans.find(loan => loan.id === draft.id);
    if ((mode === 'new' && currentLoan) || (mode !== 'new' && !currentLoan) ||
      (mode === 'event' && JSON.stringify(currentLoan?.events) !== JSON.stringify(draft.events))) {
      setError(t('Khoản vay đã thay đổi. Hãy đóng form và mở lại từ danh sách hiện tại.', 'This loan has changed. Close the form and reopen it from the current list.'));
      return;
    }
    if (mode !== 'terms' && event?.kind !== 'opening' && entryMode !== 'link' && accountNeedsChoice) {
      setError(t('Hãy chọn tài khoản thực tế hoặc tiền mặt.', 'Select the actual account or cash.')); return;
    }
    let next = { ...draft, borrower: draft.borrower.trim(), title: draft.title.trim(), dueDate: hasDueDate ? draft.dueDate : undefined };
    if (mode === 'terms' && currentLoan) next = { ...next, events: currentLoan.events };
    if (mode === 'event' && chosen) next = { ...draft, dueDate: chosen.dueDate };
    if (mode !== 'terms' && event) {
      const movement = { ...event, principal: Math.round(event.principal * 100) / 100, interest: Math.round(event.interest * 100) / 100, kind: entryMode === 'link' ? 'disbursement' as const : event.kind,
        date: mode === 'new' ? draft.startDate : event.date };
      next.events = [...draft.events.filter(old => old.id !== event.id), movement];
    }
    if (hasDueDate && mode !== 'event' && !next.dueDate) { setError(t('Hãy chọn ngày hẹn trả hoặc chọn chưa xác định.', 'Choose a due date or select no agreed date.')); return; }
    if (apply(next, next.id)) { if (!quickMode) setSelected(next.id); closeForm(); }
  };
  const outstanding = loans.reduce((sum, loan) => sum + loanBalance(loan), 0);
  const overdue = loans.filter(loan => loanStatus(loan, today) === 'overdue');
  const soon = loans.filter(loan => loanStatus(loan, today) === 'active' && loan.dueDate && loan.dueDate <= new Date(Date.parse(today + 'T00:00:00Z') + 7 * 86400000).toISOString().slice(0, 10));
  const interest = loans.reduce((sum, loan) => sum + loan.events.reduce((amount, e) => amount + e.interest, 0), 0);
  const filtered = [...loans].filter(loan => `${loan.borrower} ${loan.title}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()) &&
    (filter === 'all' || filter === loanStatus(loan, today) || filter === 'undated' && !loan.dueDate && loanStatus(loan, today) !== 'settled'))
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  const pages = Math.max(1, Math.ceil(filtered.length / 8)), current = Math.min(page, pages - 1);
  const eventRows = chosen ? [...chosen.events].sort((a, b) => b.date.localeCompare(a.date)) : [];
  const historyPages = Math.max(1, Math.ceil(eventRows.length / 6)), hp = Math.min(historyPage, historyPages - 1);
  const eventName = (kind: string) => kind === 'opening' ? t('Số gốc cũ còn phải thu', 'Opening receivable') : kind === 'disbursement' ? t('Giải ngân', 'Disbursement') : t('Nhận tiền trả', 'Repayment');
  const accountName = (id?: string) => { const account = bankAccounts.find(item => item.id === id); return account ? `${account.bankName} · ${account.accountNumber}` : t('Tiền mặt', 'Cash'); };
  const eligible = transactions.filter(tx => tx.type === 'expense' && !tx.loanId && !tx.cryptoAssetId && !tx.salaryCycleStart);
  const latestStartDate = mode === 'terms' && draft ? draft.events.reduce((date, e) => e.date < date ? e.date : date, today) : today;

  return <section data-no-translate="true" aria-label={t('Quản lý cho vay', 'Lending management')} className="space-y-4">
    {!quickMode && <>
    <header className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="flex items-center gap-2 text-xl font-black text-white"><HandCoins size={22}/>{t('Cho vay & thu hồi', 'Lending & repayments')}</h1><p className="mt-1 max-w-xl text-xs leading-relaxed text-zinc-400">{t('Gốc cho vay không phải chi tiêu; thu hồi gốc không phải thu nhập mới. Không tự thay đổi tỷ lệ phân bổ hũ.', 'Loan principal is not spending; principal recovered is not new income. Jar allocation rates remain unchanged.')}</p></div><button className={btn + ' border-indigo-500 bg-indigo-600 text-white hover:bg-indigo-500'} onClick={openNew}><Plus size={16} className="mr-1 inline"/>{t('Thêm khoản cho vay', 'Add loan')}</button></header>
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">{[
      [t('Gốc còn phải thu', 'Principal outstanding'), outstanding], [t('Đến hạn trong 7 ngày', 'Due within 7 days'), soon.reduce((s, l) => s + loanBalance(l), 0)],
      [t('Gốc quá hạn', 'Overdue principal'), overdue.reduce((s, l) => s + loanBalance(l), 0)], [t('Lãi đã nhận', 'Interest received'), interest],
    ].map(([label, value]) => <div key={label} className="rounded-2xl border border-zinc-800 bg-[#18181b] p-3"><p className="text-xs text-zinc-400">{label}</p><p className="mt-2 break-all font-mono text-lg font-black text-white">{formatVND(Number(value), hidden)}</p></div>)}</div>
    {(overdue.length > 0 || soon.length > 0) && <p role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">{t(`Có ${overdue.length} khoản quá hạn và ${soon.length} khoản sắp đến hạn. Chỉ nhắc trong ứng dụng, không gửi tin cho người vay.`, `${overdue.length} overdue and ${soon.length} upcoming loans. Reminders stay in the app; no messages are sent to borrowers.`)}</p>}
    <div className="flex flex-wrap gap-2"><label className="min-w-0 flex-1 text-xs text-zinc-400">{t('Tìm người vay / khoản vay', 'Search borrower / loan')}<input className={field} value={query} onChange={e => { setQuery(e.target.value); setPage(0); }}/></label><label className="text-xs text-zinc-400">{t('Trạng thái', 'Status')}<select className={field} value={filter} onChange={e => { setFilter(e.target.value); setPage(0); }}>{[['all', t('Tất cả', 'All')], ['active', t('Đang cho vay', 'Active')], ['overdue', t('Quá hạn', 'Overdue')], ['settled', t('Đã tất toán', 'Settled')], ['undated', t('Chưa hẹn ngày trả', 'No agreed due date')]].map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label></div>
    <div className="space-y-2">{filtered.slice(current * 8, current * 8 + 8).map(loan => <article key={loan.id} data-loan={loan.id} className="rounded-2xl border border-zinc-800 bg-[#18181b] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={() => { setSelected(loan.id); setHistoryPage(0); setError(''); }} className="min-w-0 cursor-pointer text-left">
          <h2 className="break-words font-bold text-white">{loan.borrower} · {loan.title}</h2>
          <p className="mt-1 text-xs text-zinc-400">{loan.dueDate ? `${t('Hẹn trả', 'Due')}: ${formatDateVI(loan.dueDate)}` : t('Chưa hẹn ngày trả', 'No agreed due date')} · {loanStatus(loan) === 'settled' ? t('Đã tất toán', 'Settled') : loanStatus(loan) === 'overdue' ? t('Quá hạn', 'Overdue') : t('Đang cho vay', 'Active')}{loan.events.some(e => e.kind === 'repayment' && e.principal > 0) && loanBalance(loan) > 0 ? t(' · Đã trả một phần', ' · Partially repaid') : ''}</p>
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <strong className="font-mono text-white">{formatVND(loanBalance(loan), hidden)}</strong>
          <button type="button" className={btn + ' inline-flex items-center gap-1.5'} onClick={() => openTerms(loan)}><Pencil size={14} aria-hidden="true"/>{t('Sửa khoản vay', 'Edit loan')}</button>
          <button type="button" className={btn} onClick={() => { setSelected(loan.id); openEvent(loan, undefined, 'repayment'); }}>{t('Nhận tiền trả', 'Record repayment')}</button>
          <button type="button" className={btn} onClick={() => { setSelected(loan.id); setHistoryPage(0); setError(''); }}>{t('Lịch sử', 'History')}</button>
        </div>
      </div>
    </article>)}</div>
    {filtered.length === 0 && <p className="rounded-2xl border border-zinc-800 p-8 text-center text-sm text-zinc-400">{t('Chưa có khoản cho vay phù hợp.', 'No matching loans.')}</p>}
    <div className="flex items-center justify-between"><button className={btn} disabled={current === 0} onClick={() => setPage(current - 1)}>{t('Trước', 'Previous')}</button><span className="text-xs text-zinc-400">{current + 1}/{pages}</span><button className={btn} disabled={current === pages - 1} onClick={() => setPage(current + 1)}>{t('Sau', 'Next')}</button></div>

    </>}
    {!quickMode && chosen && <LoanDialog title={t('Chi tiết khoản cho vay', 'Loan details')} onClose={() => { setSelected(''); setConfirm(''); setError(''); }}>
      <h3 className="break-words font-bold text-white">{chosen.borrower} · {chosen.title}</h3><p className="my-2 font-mono text-xl font-black text-white">{t('Còn phải thu', 'Outstanding')}: {formatVND(loanBalance(chosen), hidden)}</p><p className="text-xs text-zinc-400">{chosen.dueDate ? t('Hẹn trả: ', 'Due: ') + formatDateVI(chosen.dueDate) : t('Chưa hẹn ngày trả · không tính quá hạn', 'No agreed due date · never marked overdue')}</p>
      {chosen.interestTerms && <p className="mt-2 break-words text-xs text-zinc-400">{t('Thỏa thuận lãi: ', 'Interest agreement: ')}{chosen.interestTerms}</p>}{chosen.notes && <p className="mt-2 break-words text-xs text-zinc-400">{chosen.notes}</p>}
      <div className="my-4 flex flex-wrap gap-2"><button className={btn} onClick={() => openTerms(chosen)}>{t('Sửa thông tin', 'Edit details')}</button><button className={btn} onClick={() => openEvent(chosen)}>{t('Cho vay thêm', 'Lend more')}</button><button className={btn} onClick={() => openEvent(chosen, undefined, 'repayment')}>{t('Nhận tiền trả', 'Record repayment')}</button><button className={btn + ' text-rose-300'} onClick={() => setConfirm('loan')}>{t('Xóa khoản vay', 'Delete loan')}</button></div>
      {error && !mode && <p role="alert" className="my-3 text-sm text-rose-300">{error}</p>}
      {confirm && !mode && <div className="my-3 rounded-xl border border-rose-500/40 p-3"><p className="text-xs text-rose-300">{t('Xóa sẽ hủy các giao dịch liên kết tương ứng và tính lại số dư tài khoản, hạn mức hũ. Đây không phải nhận tiền trả. Bạn chắc chắn?', 'Deleting also removes the corresponding linked transactions and recalculates account balances and jar budgets. This is not a repayment. Continue?')}</p><div className="mt-2 flex gap-2"><button className={btn} onClick={() => setConfirm('')}>{t('Hủy', 'Cancel')}</button><button className={btn} onClick={() => { const next = confirm === 'loan' ? null : { ...chosen, events: chosen.events.filter(e => e.id !== confirm) }; if (apply(next, chosen.id) && !next) setSelected(''); }}>{t('Xác nhận xóa', 'Confirm deletion')}</button></div></div>}
      <ol className="space-y-2">{eventRows.slice(hp * 6, hp * 6 + 6).map(e => <li data-loan-event={e.id} key={e.id} className="rounded-xl border border-zinc-700 p-3"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="text-sm font-bold text-white">{eventName(e.kind)} · {formatDateVI(e.date)}</p><p className="mt-1 break-all font-mono text-xs">{t('Gốc', 'Principal')}: {formatVND(e.principal, hidden)}{e.interest > 0 ? ` · ${t('Lãi', 'Interest')}: ${formatVND(e.interest, hidden)}` : ''}</p><p className="mt-1 break-words text-xs text-zinc-400">{e.kind === 'opening' ? t('Chỉ ghi số phải thu, không tác động tài khoản.', 'Receivable only; no account movement.') : accountName(e.bankAccountId)}{e.jarId ? ` · ${t('Hũ', 'Jar')} ${jars.find(j => j.id === e.jarId)?.code || '—'}` : ''}{e.linkedTransactionId ? t(' · Đã liên kết giao dịch cũ', ' · Linked to an existing transaction') : ''}</p>{e.notes && <p className="mt-1 break-words text-xs text-zinc-400">{e.notes}</p>}</div><div className="flex"><button aria-label={t('Sửa phát sinh', 'Edit entry')} className={btn} onClick={() => openEvent(chosen, e)}><Pencil size={14}/></button><button aria-label={t('Xóa phát sinh', 'Delete entry')} className={btn + ' ml-1 text-rose-300'} onClick={() => setConfirm(e.id)}><Trash2 size={14}/></button></div></div></li>)}</ol>
      {historyPages > 1 && <div className="mt-3 flex items-center justify-between"><button className={btn} disabled={!hp} onClick={() => setHistoryPage(hp - 1)}>{t('Trước', 'Previous')}</button><span>{hp + 1}/{historyPages}</span><button className={btn} disabled={hp === historyPages - 1} onClick={() => setHistoryPage(hp + 1)}>{t('Sau', 'Next')}</button></div>}
    </LoanDialog>}

    {mode && draft && <LoanDialog title={mode === 'new' ? t('Thêm khoản cho vay', 'Add loan') : mode === 'terms' ? t('Sửa khoản cho vay', 'Edit loan') : t('Ghi phát sinh cho vay', 'Loan entry')} onClose={closeForm}>
      <form onSubmit={submit} className="space-y-4">
        {error && <p role="alert" className="rounded-xl border border-rose-500/30 p-3 text-sm text-rose-300">{error}</p>}
        {mode === 'terms' && <p className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs leading-relaxed text-zinc-300">{t('Sửa thông tin không tạo giao dịch hay thay đổi số tiền. Để sửa số tiền hoặc tài khoản, chọn phát sinh tương ứng trong Lịch sử. Ngày bắt đầu không được sau ngày phát sinh đầu tiên.', 'Editing details does not create transactions or change amounts. To edit amounts or accounts, edit the corresponding entry in History. The start date cannot follow the earliest entry.')}</p>}
        {mode !== 'event' && <><div className="grid gap-3 sm:grid-cols-2"><label className="text-xs text-zinc-300">{t('Người vay', 'Borrower')}<input id="loan-borrower" required maxLength={100} className={field} value={draft.borrower} onChange={e => setLoan({ borrower: e.target.value })}/></label><label className="text-xs text-zinc-300">{t('Tên khoản vay', 'Loan title')}<input id="loan-title" required maxLength={100} className={field} value={draft.title} onChange={e => setLoan({ title: e.target.value })}/></label></div>
          <label className="block text-xs text-zinc-300">{t('Ngày bắt đầu / ngày cho vay', 'Start / lending date')}<input id="loan-start-date" required type="date" max={latestStartDate} disabled={mode === 'new' && entryMode === 'link'} className={field} value={draft.startDate} onChange={e => setLoan({ startDate: e.target.value })}/></label>
          <label className="block text-xs text-zinc-300">{t('Ngày hẹn trả', 'Agreed due date')}<select id="loan-due-mode" className={field} value={hasDueDate ? 'dated' : 'none'} onChange={e => setHasDueDate(e.target.value === 'dated')}><option value="none">{t('Chưa xác định ngày trả', 'No agreed due date')}</option><option value="dated">{t('Có ngày hẹn trả', 'Agreed due date')}</option></select></label>
          {hasDueDate && <label className="block text-xs text-zinc-300">{t('Hẹn trả vào ngày', 'Due on')}<input id="loan-due-date" type="date" required min={draft.startDate} className={field} value={draft.dueDate || ''} onChange={e => setLoan({ dueDate: e.target.value })}/></label>}
          <label className="block text-xs text-zinc-300">{t('Thỏa thuận lãi (tùy chọn, không tự cộng lãi)', 'Interest agreement (optional; no automatic accrual)')}<input id="loan-interest-terms" maxLength={500} className={field} value={draft.interestTerms} onChange={e => setLoan({ interestTerms: e.target.value })} placeholder={t('Không lãi nếu để trống', 'Leave blank for interest-free')}/></label>
          <label className="block text-xs text-zinc-300">{t('Ghi chú khoản vay', 'Loan notes')}<input id="loan-notes" maxLength={1000} className={field} value={draft.notes} onChange={e => setLoan({ notes: e.target.value })}/></label></>}
        {mode !== 'terms' && event && <>
          {mode === 'new' && <label className="block text-xs text-zinc-300">{t('Cách ghi nhận', 'Recording method')}<select id="loan-entry-mode" required className={field} value={entryMode} onChange={e => { const value = e.target.value; setEntryMode(value); setAccountNeedsChoice(false); setEvent({ ...emptyEvent(value === 'opening' ? 'opening' : 'disbursement'), date: draft.startDate }); }}><option value="disbursement">{t('Cho vay mới · trừ tài khoản', 'New lending · deduct account')}</option><option value="link">{t('Liên kết giao dịch chi đã ghi', 'Link an existing expense')}</option><option value="opening">{t('Khoản vay cũ · chỉ ghi số gốc còn phải thu', 'Existing loan · opening receivable only')}</option></select></label>}
          {entryMode === 'link' && <label className="block text-xs text-zinc-300">{t('Giao dịch chi có sẵn', 'Existing expense')}<select id="loan-existing-transaction" required className={field} value={event.linkedTransactionId || ''} onChange={e => { const tx = eligible.find(tx => tx.id === e.target.value); if (!tx) return; setMovement({ linkedTransactionId: tx.id, principal: tx.amount, date: tx.date, bankAccountId: tx.bankAccountId, jarId: tx.jarId || undefined }); setLoan({ startDate: tx.date }); }}><option value="">{t('Chọn giao dịch', 'Choose a transaction')}</option>{eligible.map(tx => <option value={tx.id} key={tx.id}>{formatDateVI(tx.date)} · {tx.description} · {formatVND(tx.amount, hidden)}</option>)}</select></label>}
          {mode === 'event' && <label className="block text-xs text-zinc-300">{t('Ngày phát sinh', 'Entry date')}<input id="loan-event-date" type="date" required min={draft.startDate} max={today} className={field} value={event.date} onChange={e => setMovement({ date: e.target.value })}/></label>}
          <fieldset className="space-y-3">
          {event.kind === 'repayment' && <legend data-required-caption="true" className="text-xs font-semibold text-zinc-300">{t('Gốc hoặc lãi · nhập ít nhất một khoản', 'Principal or interest · enter at least one amount')}</legend>}
          <label className="block text-xs text-zinc-300">{event.kind === 'repayment' ? t('Gốc trả', 'Principal repaid') : event.kind === 'opening' ? t('Gốc cũ còn phải thu', 'Opening principal outstanding') : t('Số tiền cho vay', 'Principal lent')} ({getDisplayCurrencyCode()})<CurrencyInput id="loan-principal" required={event.kind !== 'repayment'} value={event.principal || ''} hideAmount={hidden} disabled={entryMode === 'link'} onValueChange={v => setMovement({ principal: Number(v) })} className={field}/></label>
          {event.kind === 'repayment' && <><button type="button" className={btn} onClick={() => setMovement({ principal: loanBalance(draft) + (draft.events.find(e => e.id === event.id)?.principal || 0) })}>{t('Điền toàn bộ gốc còn nợ', 'Fill remaining principal')}</button><label className="block text-xs text-zinc-300">{t('Lãi thực nhận', 'Interest actually received')} ({getDisplayCurrencyCode()})<CurrencyInput id="loan-interest" value={event.interest || ''} hideAmount={hidden} onValueChange={v => setMovement({ interest: Number(v) })} className={field}/></label><p className="text-xs text-zinc-400">{t('Gốc thu hồi không tăng thu nhập hoặc tự hoàn hạn mức hũ. Chỉ lãi thực nhận được tính là thu nhập.', 'Principal recovered is not income and does not automatically restore jar budgets. Only interest received counts as income.')}</p></>}
          </fieldset>
          {event.kind !== 'opening' && entryMode !== 'link' && <label className="block text-xs text-zinc-300">{event.kind === 'repayment' ? t('Tài khoản nhận', 'Receiving account') : t('Tài khoản chi', 'Paying account')}<select id="loan-bank-account" required className={field} value={accountNeedsChoice ? '' : event.bankAccountId || 'CASH'} onChange={e => { setAccountNeedsChoice(false); setMovement({ bankAccountId: e.target.value === 'CASH' ? undefined : e.target.value }); }}><option value="" disabled>{t('Chọn tài khoản hoặc tiền mặt', 'Choose an account or cash')}</option><option value="CASH">{t('Tiền mặt', 'Cash')}</option>{bankAccounts.map(a => <option key={a.id} value={a.id}>{a.bankName} · {a.accountNumber}</option>)}</select></label>}
          {event.kind === 'disbursement' && entryMode !== 'link' && <label className="block text-xs text-zinc-300">{t('Tính vào hạn mức hũ (tùy chọn)', 'Count against a jar budget (optional)')}<select id="loan-jar" className={field} value={event.jarId || ''} onChange={e => {
            const jar = jars.find(jar => jar.id === e.target.value);
            const accountId = getJarTransactionAccountId(jar ? [jar] : [], bankAccounts);
            setAccountNeedsChoice(Boolean(jar && !accountId));
            setMovement({ jarId: jar?.id, ...(jar && accountId && accountId !== 'CASH' ? { bankAccountId: accountId } : {}) });
          }}><option value="">{t('Không liên quan đến hũ', 'No jar budget')}</option>{jars.map(jar => <option key={jar.id} value={jar.id}>{jar.name} ({jar.code})</option>)}</select></label>}
          <label className="block text-xs text-zinc-300">{t('Ghi chú phát sinh', 'Entry notes')}<input maxLength={500} className={field} value={event.notes} onChange={e => setMovement({ notes: e.target.value })}/></label>
        </>}
        <footer className="flex justify-end gap-2"><button type="button" className={btn} onClick={closeForm}>{t('Hủy', 'Cancel')}</button><button type="submit" className={btn + ' border-indigo-500 bg-indigo-600 text-white hover:bg-indigo-500'}>{t('Lưu khoản vay', 'Save loan')}</button></footer>
      </form>
    </LoanDialog>}
  </section>;
}

function englishError(message: string) {
  const errors: Record<string, string> = {
    'Danh sách cho vay không hợp lệ.': 'Invalid lending list.',
    'Thông tin khoản cho vay không hợp lệ.': 'Check the borrower, title and dates. A due date is optional.',
    'Lịch sử cho vay hoặc tài khoản, hũ liên kết không hợp lệ.': 'Check the amounts, dates, paying account and jar.',
    'Loại phát sinh cho vay không khớp với dữ liệu.': 'The entry data does not match its kind.',
    'Tổng khoản cho vay vượt giới hạn.': 'The loan total exceeds the supported limit.',
    'Tiền gốc trả vượt số còn nợ tại ngày nhận tiền.': 'Principal repaid exceeds the outstanding balance on the repayment date.',
    'Hãy chọn giao dịch chi có sẵn của bạn, không liên kết giao dịch đã được sử dụng.': 'Select an existing expense that has not already been linked.',
  };
  return errors[message] || (/^[A-Za-z]/.test(message) && !/[À-ỹ]/.test(message) ? message : 'Unable to update this loan. Check the entry and its linked transactions.');
}
