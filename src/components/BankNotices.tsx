import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bell, ChevronRight, Copy, X } from 'lucide-react';
import type { BankNoticeConnection, PendingBankNotice } from '../../shared/bankNotice';
import { BANK_OPTIONS, findBankByCode } from '../../shared/banks';
import type { BankAccount, Jar, Transaction, TransactionCategory } from '../types';
import { getTransactionCategories } from '../constants/categories';
import { bankNoticeApi } from '../lib/bankNoticeApi';
import { buildNoticeTransaction, noticeAccount, noticeWarning, suggestNoticeCategory } from '../utils/bankNotices';
import { formatDateVI, formatVND } from '../utils/formatters';
import { CategoryPicker } from './CategoryPicker';
import { localizeText } from './TranslationLayer';

type Language = 'vi' | 'en';
const focus = 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50 ';
const primary = focus + 'min-h-11 rounded-2xl bg-indigo-600 px-4 text-sm font-bold text-white hover:bg-indigo-500';
const quiet = focus + 'min-h-11 rounded-2xl border border-zinc-700 px-4 text-sm font-bold text-zinc-200 hover:bg-zinc-800';

export function BankNoticeBanner({ count, language, onOpen }: { count: number; language: Language; onOpen: () => void }) {
  if (!count) return null;
  return <button type="button" data-no-translate="true" data-ui="bank-notice-banner" onClick={onOpen}
    className={focus + 'mx-auto mb-4 flex min-h-14 w-full max-w-3xl items-center gap-3 rounded-2xl border border-indigo-500/40 bg-indigo-500/10 px-4 text-left hover:bg-indigo-500/20'}>
    <Bell size={20} className="shrink-0 text-indigo-300" aria-hidden="true"/>
    <span className="min-w-0 flex-1 text-sm font-bold text-white">{language === 'en' ? `${count} bank ${count === 1 ? 'entry' : 'entries'} to confirm` : `${count} khoản chờ xác nhận`}</span>
    <ChevronRight size={18} className="shrink-0 text-zinc-400" aria-hidden="true"/>
  </button>;
}

export function Dialog({ title, closeLabel, onClose, children }: { title: string; closeLabel: string; onClose: () => void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    root.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) close.current();
      if (event.key !== 'Tab') return;
      const nodes = [...root.current!.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter((node) => node.getClientRects().length);
      if (!nodes.length) return;
      const [first, last] = [nodes[0], nodes[nodes.length - 1]];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === root.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); if (previous?.isConnected) previous.focus(); };
  }, []);
  return <div data-no-translate="true" className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-3 sm:p-6" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={root} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="my-auto w-full max-w-xl rounded-3xl border border-zinc-800 bg-[#18181b] p-5 text-zinc-100 outline-none sm:p-6">
      <div className="flex items-center justify-between gap-3"><h2 className="text-xl font-black text-white">{title}</h2>
        <button type="button" aria-label={closeLabel} onClick={onClose} className={focus + 'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-800'}><X size={20}/></button></div>
      {children}
    </div>
  </div>;
}

export function BankNoticeReview({ notices, transactions, jarsForDate, accounts, customCategories, hidden, language, onSave, onDismiss, onAddCategory, onUpdateCategory, onClose, onSetup }: {
  notices: PendingBankNotice[]; transactions: Transaction[]; jarsForDate: (date: string) => Jar[]; accounts: BankAccount[]; customCategories: TransactionCategory[];
  hidden: boolean; language: Language; onSave: (transaction: Transaction) => boolean; onDismiss: (id: string) => Promise<void>;
  onAddCategory: (category: TransactionCategory) => void; onUpdateCategory: (category: TransactionCategory) => void; onClose: () => void; onSetup: () => void;
}) {
  const t = (vi: string, en: string) => language === 'en' ? en : vi;
  return <Dialog title={t('Chờ xác nhận', 'To confirm')} closeLabel={t('Đóng', 'Close')} onClose={onClose}>
    <p className="mt-1 text-sm leading-relaxed text-zinc-400">{t('Đọc từ thông báo ngân hàng. Chỉ khoản bạn lưu mới được tính.', 'Read from bank alerts. Only entries you save are counted.')}</p>
    {notices.length === 0 ? <p className="py-10 text-center text-sm text-zinc-400">{t('Đã duyệt hết.', 'All done.')}</p>
      : <ul className="mt-4 space-y-3">{notices.map((notice) => <NoticeCard key={notice.id} {...{ notice, notices, transactions, jarsForDate, accounts, customCategories, hidden, language, onSave, onDismiss, onAddCategory, onUpdateCategory }}/>)}</ul>}
    <button type="button" onClick={onSetup} className={focus + 'mt-4 min-h-11 text-sm font-bold text-indigo-300'}>{t('Cài đặt kết nối', 'Connection settings')}</button>
  </Dialog>;
}

function NoticeCard({ notice, notices, transactions, jarsForDate, accounts, customCategories, hidden, language, onSave, onDismiss, onAddCategory, onUpdateCategory }:
  Omit<Parameters<typeof BankNoticeReview>[0], 'onClose' | 'onSetup'> & { notice: PendingBankNotice }) {
  const t = (vi: string, en: string) => language === 'en' ? en : vi;
  const isIncome = notice.direction === 'income';
  const categories = useMemo(() => getTransactionCategories(notice.direction, undefined, customCategories), [notice.direction, customCategories]);
  const suggestion = useMemo(() => suggestNoticeCategory(notice, transactions, categories), [notice, transactions, categories]);
  const [chosen, setChosen] = useState<TransactionCategory | null>(null);
  const [accountId, setAccountId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const category = chosen || suggestion;
  const account = accounts.find((item) => item.id === accountId) || noticeAccount(notice, accounts);
  const transaction = category && buildNoticeTransaction({ notice, category, account, transactions, eligibleJars: jarsForDate(notice.date), accounts });
  const jar = transaction?.jarId ? jarsForDate(notice.date).find((item) => item.id === transaction.jarId) : undefined;
  const warning = noticeWarning(notice, notices, transactions);
  const save = () => {
    if (!category) { setError(t('Chọn một danh mục trước khi lưu.', 'Choose a category before saving.')); return; }
    if (!transaction) { setError(!account ? t('Chọn tài khoản của khoản này.', 'Choose the account for this entry.') : t('Ngày này chưa có dữ liệu hũ. Hãy ghi tay trong mục Giao dịch.', 'This date has no jar data. Record it from Transactions.')); return; }
    if (!onSave(transaction)) setError(t('Không lưu được khoản này. Hãy ghi tay trong mục Giao dịch.', 'This entry could not be saved. Record it from Transactions.'));
  };
  const dismiss = async () => {
    setBusy(true); setError('');
    try { await onDismiss(notice.id); } catch { setError(t('Chưa bỏ qua được. Kiểm tra mạng rồi thử lại.', 'Could not skip it. Check your connection and retry.')); setBusy(false); }
  };
  return <li className="rounded-2xl border border-zinc-800 bg-[#121214] p-4" data-notice={notice.id}>
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0"><p className="break-words text-sm font-semibold text-zinc-200">{notice.description || t('Không có nội dung', 'No description')}</p>
        <p className="mt-1 text-xs text-zinc-400">{[account?.bankName || findBankByCode(notice.bankCode)?.shortName, formatDateVI(notice.date), jar && localizeText(jar.name, language)].filter(Boolean).join(' · ')}</p></div>
      <strong className={'shrink-0 text-base font-black tabular-nums ' + (isIncome ? 'text-emerald-400' : 'text-white')}>{hidden ? formatVND(0, true) : (isIncome ? '+' : '−') + formatVND(notice.amount)}</strong>
    </div>
    {warning && <p className="mt-2 text-xs leading-relaxed text-amber-400">{warning === 'recorded'
      ? t('Đã có khoản cùng ngày, cùng số tiền. Nếu là một thì bấm Bỏ qua.', 'An entry with this date and amount already exists. Skip this one if it is the same.')
      : t('Có thể là chuyển tiền giữa hai tài khoản của bạn. Nếu đúng thì bỏ qua cả hai.', 'This may be a transfer between your own accounts. If so, skip both.')}</p>}
    {!noticeAccount(notice, accounts) && accounts.length > 0 && <select aria-label={t('Tài khoản', 'Account')} value={accountId} onChange={(event) => { setAccountId(event.target.value); setError(''); }}
      className="mt-3 min-h-11 w-full rounded-xl border border-zinc-700 bg-[#121214] px-3 text-sm text-zinc-200"><option value="">{t('Chọn tài khoản', 'Choose an account')}</option>
      {accounts.map((item) => <option key={item.id} value={item.id}>{item.bankName} · {item.accountNumber.slice(-4)}</option>)}</select>}
    <div className="mt-3"><CategoryPicker key={category?.id || 'none'} categories={categories} customCategories={customCategories} value={category?.name || t('Chọn danh mục', 'Choose a category')} valueId={category?.id} valueIcon={category?.icon || 'tag'}
      type={notice.direction} onChange={(next) => { setChosen(next); setError(''); }} onAddCategory={onAddCategory} onUpdateCategory={onUpdateCategory}/></div>
    {error && <p role="alert" className="mt-2 text-xs font-semibold text-rose-400">{error}</p>}
    <div className="mt-3 flex gap-2"><button type="button" disabled={busy} onClick={save} className={primary + ' flex-1'}>{t('Lưu', 'Save')}</button>
      <button type="button" disabled={busy} onClick={() => void dismiss()} className={quiet}>{t('Bỏ qua', 'Skip')}</button></div>
  </li>;
}

export function BankNoticeSetup({ accounts, language, onClose, onReceived }: { accounts: BankAccount[]; language: Language; onClose: () => void; onReceived: () => void }) {
  const t = (vi: string, en: string) => language === 'en' ? en : vi;
  const [connection, setConnection] = useState<BankNoticeConnection | null>(null);
  const [bank, setBank] = useState<string>(accounts[0]?.bankCode || BANK_OPTIONS[0].code);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [copied, setCopied] = useState(''), [confirming, setConfirming] = useState<'renew' | 'remove' | null>(null);
  const run = async (action: () => Promise<BankNoticeConnection>) => {
    setBusy(true); setError(''); setConfirming(null);
    try { setConnection(await action()); } catch { setError(t('Không kết nối được máy chủ. Thử lại sau.', 'The server could not be reached. Try again later.')); }
    finally { setBusy(false); }
  };
  useEffect(() => { void run(bankNoticeApi.connection); }, []);
  const url = connection?.url ? `${connection.url}?bank=${encodeURIComponent(bank)}` : '';
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(t('Đã chép đường dẫn.', 'Address copied.')); }
    catch { setCopied(t('Không tự chép được. Hãy nhấn giữ đường dẫn để chép.', 'Copy it by pressing and holding the address.')); }
  };
  const last = connection?.last;
  const lastText = last && { saved: t('Đọc được, đã vào mục Chờ xác nhận.', 'Read and added for review.'), duplicate: t('Trùng thông báo đã nhận trước đó.', 'Same alert as one already received.'),
    secret: t('Có mã xác thực nên đã bỏ, không lưu lại.', 'Contained a one-time code, so it was discarded.'), unreadable: t('Đã nhận nhưng chưa đọc được số tiền.', 'Received, but no amount could be read.'), full: t('Mục Chờ xác nhận đã đầy.', 'The review list is full.') }[last.status];
  const steps = [
    t('Trong app ngân hàng, bật thông báo biến động số dư. Trên iPhone, bật thông báo cho app đó.', 'Turn on balance alerts in the bank app, and allow its notifications on the iPhone.'),
    t('Mở app Phím tắt → Tự động hóa → dấu +, chọn loại Thông báo, rồi chọn app ngân hàng.', 'Open Shortcuts → Automation → +, choose Notification, then choose the bank app.'),
    t('Chọn Chạy ngay và tắt “Thông báo khi chạy”.', 'Choose Run Immediately and turn off “Notify When Run”.'),
    t('Thêm tác vụ “Lấy nội dung của URL” và dán đường dẫn ở trên.', 'Add the “Get Contents of URL” action and paste the address above.'),
    t('Mở rộng tác vụ: Phương thức chọn POST, Nội dung yêu cầu chọn JSON. Thêm trường Văn bản, khóa là text, giá trị là nội dung thông báo (Đầu vào phím tắt).', 'Expand it: set Method to POST and Request Body to JSON. Add a Text field with key text and the notification content (Shortcut Input) as its value.'),
  ];
  return <Dialog title={t('Tự ghi từ thông báo ngân hàng', 'Record from bank alerts')} closeLabel={t('Đóng', 'Close')} onClose={onClose}>
    <p className="mt-1 text-sm leading-relaxed text-zinc-400">{t('iPhone cần iOS 27 trở lên. App không cần mật khẩu ngân hàng và không cần mở sẵn.', 'Requires iOS 27 or later. No bank password is needed and the app does not have to be open.')}</p>
    {connection && !connection.url && <button type="button" disabled={busy} onClick={() => void run(bankNoticeApi.connect)} className={primary + ' mt-5 w-full'}>{t('Tạo đường dẫn riêng', 'Create my private address')}</button>}
    {url && <div className="mt-5 space-y-5">
      <div><label htmlFor="notice-bank" className="block text-sm font-bold text-zinc-200">{t('Ngân hàng', 'Bank')}</label>
        <select id="notice-bank" value={bank} onChange={(event) => { setBank(event.target.value); setCopied(''); }} className="mt-2 min-h-11 w-full rounded-xl border border-zinc-700 bg-[#121214] px-3 text-base text-zinc-200">
          {BANK_OPTIONS.map((item) => <option key={item.code} value={item.code}>{item.shortName}</option>)}</select>
        <p className="mt-2 text-xs text-zinc-400">{t('Mỗi ngân hàng dùng một đường dẫn và một tự động hóa riêng.', 'Each bank needs its own address and its own automation.')}</p></div>
      <div><p className="text-sm font-bold text-zinc-200">{t('Đường dẫn riêng của bạn', 'Your private address')}</p>
        <p data-notice-url className="mt-2 select-all break-all rounded-xl border border-zinc-800 bg-[#121214] p-3 font-mono text-xs text-zinc-300">{url}</p>
        <button type="button" onClick={() => void copy()} className={quiet + ' mt-2 inline-flex items-center gap-2'}><Copy size={16} aria-hidden="true"/>{t('Chép đường dẫn', 'Copy address')}</button>
        <p role="status" className="mt-1 text-xs text-emerald-400">{copied}</p>
        <p className="mt-1 text-xs leading-relaxed text-zinc-400">{t('Đừng gửi cho ai. Người có đường dẫn này gửi được khoản vào mục Chờ xác nhận, nhưng không xem được dữ liệu của bạn.', 'Keep it private. Anyone with it can add entries for you to review, but cannot see your data.')}</p></div>
      <div><p className="text-sm font-bold text-zinc-200">{t('Làm trên iPhone', 'On your iPhone')}</p>
        <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-zinc-300">{steps.map((step) => <li key={step}>{step}</li>)}</ol></div>
      <div className="rounded-2xl border border-zinc-800 bg-[#121214] p-4"><p className="text-sm font-bold text-zinc-200">{t('Lần nhận gần nhất', 'Last received')}</p>
        <p data-notice-last className="mt-1 text-sm leading-relaxed text-zinc-400">{last ? `${new Date(last.at).toLocaleString(language === 'en' ? 'en-US' : 'vi-VN')} · ${lastText}` : t('Chưa nhận được thông báo nào.', 'Nothing received yet.')}</p>
        {last?.text && <p className="mt-2 whitespace-pre-wrap break-words rounded-xl border border-zinc-700 p-3 text-xs text-zinc-300">{last.text}</p>}
        <button type="button" disabled={busy} onClick={() => void run(bankNoticeApi.connection).then(onReceived)} className={quiet + ' mt-3'}>{t('Kiểm tra lại', 'Check again')}</button></div>
      {confirming ? <div className="rounded-2xl border border-amber-500/40 p-4"><p className="text-sm leading-relaxed text-zinc-200">{confirming === 'renew' ? t('Đường dẫn cũ sẽ ngừng chạy. Bạn phải dán lại đường dẫn mới vào Phím tắt.', 'The old address stops working. You must paste the new one into Shortcuts.') : t('Điện thoại sẽ không gửi được nữa. Các khoản đã lưu vẫn còn.', 'The phone can no longer send alerts. Saved entries stay.')}</p>
        <div className="mt-3 flex gap-2"><button type="button" disabled={busy} className={primary} onClick={() => void run(confirming === 'renew' ? bankNoticeApi.connect : bankNoticeApi.disconnect)}>{confirming === 'renew' ? t('Đổi đường dẫn', 'Replace address') : t('Ngắt kết nối', 'Disconnect')}</button>
          <button type="button" className={quiet} onClick={() => setConfirming(null)}>{t('Hủy', 'Cancel')}</button></div></div>
        : <div className="flex flex-wrap gap-2"><button type="button" className={quiet} onClick={() => setConfirming('renew')}>{t('Đổi đường dẫn…', 'Replace address…')}</button><button type="button" className={quiet} onClick={() => setConfirming('remove')}>{t('Ngắt kết nối…', 'Disconnect…')}</button></div>}
    </div>}
    {error && <p role="alert" className="mt-4 text-sm font-semibold text-rose-400">{error}</p>}
  </Dialog>;
}
