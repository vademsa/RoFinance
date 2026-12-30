import { useEffect, useState } from 'react';
import { Check, Download, ExternalLink } from 'lucide-react';
import { isSheetErrorCode, needsOwnerAction, sheetMessage, type SheetErrorCode, type StorageStatus } from '../../shared/financeStorage';
import type { DeviceCopy } from '../lib/deviceCopy';
import type { BooksState } from '../lib/accountBooks';
import { closeGooglePage, openGooglePage } from '@platform';
import { storageApi } from '../lib/storageApi';
import { Dialog } from './BankNotices';

type Language = 'vi' | 'en';
const focus = 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50 ';
const primary = focus + 'min-h-11 rounded-2xl bg-indigo-600 px-4 text-sm font-bold text-white hover:bg-indigo-500';
const quiet = focus + 'min-h-11 rounded-2xl border border-zinc-700 px-4 text-sm font-bold text-zinc-200 hover:bg-zinc-800';
const when = (iso: string, language: Language) => new Date(iso).toLocaleString(language === 'en' ? 'en-US' : 'vi-VN');

export function StorageBanner({ state, language, onRetry, onOpen }: { state: BooksState; language: Language; onRetry: () => void; onOpen: () => void }) {
  const t = (vi: string, en: string) => language === 'en' ? en : vi;
  if (!state.problem && !state.conflict) return null;
  const link = focus + 'min-h-11 px-2 font-bold underline';
  return <div role="status" data-no-translate="true" data-ui="storage-banner" className="flex flex-wrap items-center justify-center gap-x-2 bg-amber-100 px-3 text-center text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
    <span className="py-2">{state.problem ? `${sheetMessage(state.problem, language)} ${t('Khoản chưa gửi được giữ tạm, đã mã hóa, trên máy này.', 'Unsent entries are held, encrypted, on this device.')}`
      : t('Có khoản ghi trên máy này chưa kịp gửi, trong khi sổ đã đổi ở máy khác.', 'Some entries on this device were not sent before the books changed elsewhere.')}</span>
    {state.problem === 'SHEET_UNAVAILABLE' && <button type="button" className={link} onClick={onRetry}>{t('Thử lại', 'Try again')}</button>}
    {state.problem !== 'SHEET_UNAVAILABLE' && <button type="button" className={link} onClick={onOpen}>{t('Xử lý', 'Fix')}</button>}
  </div>;
}

export function StorageSettings({ language, result, conflict, getCopy, getUnsynced, onDropUnsynced, onBeforeConnect, onConnected, onSwitched, onClose }: {
  language: Language; result: string | null; conflict: boolean;
  getCopy: () => Promise<DeviceCopy | undefined>; getUnsynced: () => Promise<DeviceCopy | undefined>; onDropUnsynced: () => Promise<void>;
  onBeforeConnect: () => Promise<void>; onConnected: () => Promise<void>; onSwitched: () => Promise<void>; onClose: () => void;
}) {
  const t = (vi: string, en: string) => language === 'en' ? en : vi;
  const [status, setStatus] = useState<StorageStatus | null>(null), [busy, setBusy] = useState(false);
  const [error, setError] = useState(() => isSheetErrorCode(result) ? sheetMessage(result, language) : '');
  const [failure, setFailure] = useState<SheetErrorCode | null>(null), [confirming, setConfirming] = useState<'app' | 'copy' | 'empty' | null>(null);
  const [copy, setCopy] = useState<DeviceCopy | undefined>(), [unsynced, setUnsynced] = useState<DeviceCopy | undefined>();
  const [attempt, setAttempt] = useState<string | null>(null); // Being answered in the phone's browser.
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await action(); }
    catch (caught) {
      const { code, message } = caught as { code?: unknown; message?: string };
      setError(isSheetErrorCode(code) ? sheetMessage(code, language) : message || t('Chưa thực hiện được. Thử lại sau.', 'That did not work. Try again later.'));
      if (needsOwnerAction(code)) setFailure(code as SheetErrorCode);
    } finally { setBusy(false); }
  };
  useEffect(() => {
    storageApi.status().then(setStatus, () => setError(t('Không kết nối được máy chủ. Thử lại sau.', 'The server could not be reached. Try again later.')));
    void getCopy().then(setCopy); void getUnsynced().then(setUnsynced);
  }, []);
  const connect = () => run(async () => {
    if (status?.mode === 'app') await onBeforeConnect();
    const next = await storageApi.authorize(language);
    setAttempt(next.attempt || null);
    await openGooglePage(next.url);
  });
  useEffect(() => {
    if (!attempt) return;
    let active = true, asking = false;
    const check = async () => {
      if (asking) return; // Also while covered by the browser, so that it can be closed.
      asking = true;
      try {
        const result = await storageApi.outcome(attempt);
        if (!active || !result) return;
        setAttempt(null);
        await closeGooglePage();
        if (result === 'connected') await onConnected();
        else setError(isSheetErrorCode(result) ? sheetMessage(result, language) : t('Chưa kết nối được.', 'Could not connect.'));
      } catch { /* Offline while switching apps; asked again shortly. */ } finally { asking = false; }
    };
    const timer = window.setInterval(() => void check(), 2000);
    document.addEventListener('visibilitychange', check);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [attempt]);
  const leave = (choice: 'app' | 'copy' | 'empty') => run(async () => {
    // Read again now: entries may have been added since this dialog opened.
    const latest = choice === 'copy' ? await getCopy() || copy : undefined;
    await storageApi.useApp(latest ? { data: latest.data } : choice === 'empty' ? { empty: true } : {}); setConfirming(null); await onSwitched(); });
  const download = (saved: DeviceCopy) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(saved.data, null, 2)], { type: 'application/json' }));
    link.download = `rofinance-ban-tren-may-${saved.savedAt.slice(0, 10)}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  const sheet = status?.mode === 'sheet';
  const connectButton = <>
    {attempt && <p role="status" className="text-sm leading-relaxed text-zinc-300">{t('Hãy trả lời trên trang Google vừa mở. Xong là app tự tiếp tục.', 'Answer on the Google page that just opened. The app continues by itself.')}</p>}
    <button type="button" disabled={busy} className={primary + ' w-full'} onClick={() => void connect()}>{busy ? t('Đang mở Google…', 'Opening Google…') : attempt ? t('Mở lại trang Google', 'Open the Google page again') : sheet ? t('Kết nối lại Google', 'Reconnect Google') : t('Chuyển sang Google Sheet', 'Move to Google Sheets')}</button></>;
  return <Dialog title={t('Nơi lưu dữ liệu', 'Where data is kept')} closeLabel={t('Đóng', 'Close')} onClose={onClose}>
    {!status && !error && <p role="status" className="mt-4 text-sm text-zinc-400">{t('Đang tải…', 'Loading…')}</p>}
    {result === 'connected' && sheet && <p role="status" className="mt-4 flex items-center gap-2 text-sm font-bold text-emerald-400"><Check size={18} aria-hidden="true"/>{t('Đã kết nối Google Sheet.', 'Google Sheets is connected.')}</p>}
    {status && <div className="mt-4 rounded-2xl border border-zinc-800 bg-[#121214] p-4" data-storage-mode={status.mode}>
      <p className="text-xs text-zinc-400">{t('Đang lưu tại', 'Currently kept in')}</p>
      <p className="mt-1 text-base font-bold text-white">{sheet ? t('Google Sheet của bạn', 'Your Google Sheet') : t('Máy chủ RoFinance', 'The RoFinance server')}</p>
      {sheet && <><p className="mt-1 break-all text-sm text-zinc-400">{status.email} · {t('lưu lần cuối', 'last saved')} {when(status.lastSavedAt!, language)}</p>
        <a href={status.url!} target="_blank" rel="noreferrer" className={quiet + ' mt-3 inline-flex items-center gap-2'}><ExternalLink size={16} aria-hidden="true"/>{t('Mở Google Sheet', 'Open the spreadsheet')}</a></>}
    </div>}
    {status?.trashed && <p role="alert" className="mt-3 text-sm font-semibold text-amber-300">{t('File đang ở Thùng rác Google Drive và sẽ bị xóa hẳn. Hãy khôi phục file.', 'The file is in the Google Drive trash and will be deleted. Please restore it.')}</p>}
    {status && !sheet && <div className="mt-5 space-y-4">
      <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-zinc-300">
        <li>{t('Sổ thu chi nằm trong một file Google Sheet của bạn, mỗi chu kỳ một tab.', 'Your books live in your own Google Sheet, one tab per cycle.')}</li>
        <li>{t('RoFinance không giữ sổ thu chi trong cơ sở dữ liệu nữa. Dữ liệu chỉ đi qua máy chủ khi đọc và ghi.', 'RoFinance no longer keeps your books in its database. Data only passes through the server.')}</li>
        <li>{t('Google hỏi quyền một lần. App chỉ thấy file do app tạo, không thấy file khác trong Drive.', 'Google asks once. The app only sees the file it creates, nothing else in your Drive.')}</li>
        <li>{t('Máy này không giữ sổ. Chỉ khi Google lỗi, khoản chưa gửi được giữ tạm dưới dạng mã hóa rồi xóa ngay khi gửi xong.', 'This device does not keep your books. Only entries Google could not accept are held, encrypted, and erased once sent.')}</li>
        <li>{t('Hãy sửa giao dịch trong app. Sửa trong Google Sheet sẽ bị ghi đè.', 'Edit entries in the app. Changes made in the spreadsheet are overwritten.')}</li>
      </ul>
      {status.available ? connectButton : <p className="text-sm text-zinc-400">{t('Máy chủ chưa cấu hình đăng nhập Google.', 'Google sign-in is not configured on the server.')}</p>}
    </div>}
    {sheet && <div className="mt-5 space-y-3">
      {connectButton}
      {!confirming && <button type="button" disabled={busy} className={quiet + ' w-full'} onClick={() => setConfirming('app')}>{t('Chuyển về máy chủ RoFinance…', 'Move back to the RoFinance server…')}</button>}
      {confirming && <div className="rounded-2xl border border-amber-500/40 p-4">
        <p className="text-sm leading-relaxed text-zinc-200">{confirming === 'copy' ? t(`Dùng bản trên máy này, lưu lúc ${when(copy!.savedAt, language)}. Khoản ghi sau đó ở máy khác sẽ không có.`, `Use the copy on this device from ${when(copy!.savedAt, language)}. Later entries from other devices will be missing.`)
          : confirming === 'empty' ? t('Bắt đầu một sổ trống. Dữ liệu cũ sẽ không quay lại app.', 'Start with empty books. The old data will not return to the app.')
          : t('Sổ thu chi được chép về máy chủ RoFinance. File Google Sheet vẫn nằm trong Drive nhưng không cập nhật nữa.', 'Your books are copied to the RoFinance server. The spreadsheet stays in your Drive but is no longer updated.')}</p>
        <div className="mt-3 flex gap-2"><button type="button" disabled={busy} className={primary} onClick={() => void leave(confirming || 'app')}>{t('Chuyển', 'Move')}</button>
          <button type="button" disabled={busy} className={quiet} onClick={() => setConfirming(null)}>{t('Hủy', 'Cancel')}</button></div></div>}
      {failure && confirming === 'app' && <div className="flex flex-wrap gap-2">{copy ? <button type="button" disabled={busy} className={quiet} onClick={() => void getCopy().then((latest) => { if (latest) setCopy(latest); setConfirming('copy'); })}>{t('Dùng bản trên máy này…', 'Use this device’s copy…')}</button>
        : failure !== 'SHEET_RECONNECT' && <button type="button" disabled={busy} className={quiet} onClick={() => setConfirming('empty')}>{t('Bắt đầu sổ trống…', 'Start with empty books…')}</button>}</div>}
    </div>}
    {conflict && unsynced && <div className="mt-5 rounded-2xl border border-amber-500/40 p-4"><p className="text-sm leading-relaxed text-zinc-200">{t(`Bản chưa kịp gửi, lưu lúc ${when(unsynced.savedAt, language)}. App đang dùng bản mới hơn từ máy khác. Tải về để đối chiếu rồi ghi lại khoản còn thiếu.`, `Unsent copy from ${when(unsynced.savedAt, language)}. The app is using newer books from another device. Download it to compare and re-enter anything missing.`)}</p>
      <div className="mt-3 flex flex-wrap gap-2"><button type="button" className={quiet + ' inline-flex items-center gap-2'} onClick={() => download(unsynced)}><Download size={16} aria-hidden="true"/>{t('Tải về', 'Download')}</button>
        <button type="button" className={quiet} onClick={() => void onDropUnsynced().then(() => setUnsynced(undefined))}>{t('Xóa bản này', 'Delete this copy')}</button></div></div>}
    {error && <p role="alert" className="mt-4 text-sm font-semibold text-rose-400">{error}</p>}
  </Dialog>;
}
