import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Check, Copy, ImagePlus, QrCode, Share2, Smartphone } from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import { phoneApp, phonePayments } from '@platform';
import { BANK_OPTIONS, findBankByCode } from '../../shared/banks';
import { BANK_APP_CODES, bankAppUrl, prefilledUrl } from '../lib/bankApps';
import type { BankAccount, Transaction } from '../types';
import { formatVND } from '../utils/formatters';
import { parsePaymentQr, payloadWithAmount, type PaymentQr } from '../utils/vietqr';
import { Dialog } from './BankNotices';
import type { PaidEntryStart } from './TransactionModal';

const ring = 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40 ';
const primary = ring + 'inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-base font-bold text-white hover:bg-indigo-500';
const quiet = ring + 'inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-zinc-700 px-4 text-sm font-bold text-zinc-200 hover:bg-zinc-800';
const field = 'min-h-12 w-full rounded-xl border border-zinc-700 bg-[#121214] px-3 text-base text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';
const dong = (amount: number) => amount ? amount.toLocaleString('vi-VN') : '';

/** The text of a QR in a picture or a video frame; large pictures are also tried smaller, where noise disappears. */
function readQr(source: CanvasImageSource, width: number, height: number, sizes: number[], canvas: HTMLCanvasElement) {
  for (const size of sizes) {
    const scale = Math.min(1, size / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const found = jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: sizes.length > 1 ? 'attemptBoth' : 'dontInvert' });
    if (found?.data) return found.data;
  }
  return null;
}

function Scanner({ english, onText, error }: { english: boolean; onText: (text: string) => void; error: string }) {
  const t = (vi: string, en: string) => english ? en : vi;
  const video = useRef<HTMLVideoElement>(null), read = useRef(onText);
  read.current = onText;
  const [camera, setCamera] = useState<'starting' | 'on' | 'refused' | 'missing'>('starting');
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let stream: MediaStream | undefined, timer = 0, closed = false, last = '';
    const canvas = document.createElement('canvas');
    const look = () => {
      const view = video.current;
      if (closed) return;
      if (view?.videoWidth && document.visibilityState === 'visible') {
        const text = readQr(view, view.videoWidth, view.videoHeight, [800], canvas);
        // The same unusable code stays in view for many frames; it is reported once.
        if (text && text !== last) { last = text; read.current(text); }
      }
      timer = window.setTimeout(look, 180);
    };
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotFoundError');
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
        if (closed) { stream.getTracks().forEach((track) => track.stop()); return; }
        video.current!.srcObject = stream;
        await video.current!.play();
        setCamera('on'); look();
      } catch (cause) {
        if (!closed) setCamera(cause instanceof DOMException && cause.name === 'NotAllowedError' ? 'refused' : 'missing');
      }
    })();
    return () => { closed = true; window.clearTimeout(timer); stream?.getTracks().forEach((track) => track.stop()); };
  }, []);

  const pick = async (file?: File) => {
    if (!file) return;
    setProblem('');
    const url = URL.createObjectURL(file);
    try {
      const image = new Image(); image.src = url; await image.decode();
      const text = readQr(image, image.naturalWidth, image.naturalHeight, [1600, 1000, 600, 350], document.createElement('canvas'));
      if (text) onText(text); else setProblem(t('Không thấy mã QR trong ảnh này. Hãy cắt ảnh sát mã QR rồi thử lại.', 'No QR code found in this picture. Crop it close to the code and try again.'));
    } catch { setProblem(t('Không mở được ảnh này.', 'This picture could not be opened.')); }
    finally { URL.revokeObjectURL(url); }
  };
  const message = problem || error;
  return <div className="mt-4 space-y-3">
    <div className="relative aspect-square w-full overflow-hidden rounded-2xl bg-black">
      <video ref={video} muted playsInline aria-label={t('Hình từ camera', 'Camera view')} className="h-full w-full object-cover"/>
      {camera === 'on' ? <div aria-hidden="true" className="pointer-events-none absolute inset-[14%] rounded-3xl border-4 border-white/80"/>
        : <p role="status" className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm font-semibold leading-relaxed text-white">{camera === 'starting' ? t('Đang mở camera…', 'Opening the camera…')
          : camera === 'refused' ? t('App chưa được dùng camera. Hãy cho phép trong Cài đặt của điện thoại, hoặc chọn ảnh QR bên dưới.', 'The app may not use the camera. Allow it in your phone settings, or pick a QR picture below.')
          : t('Không mở được camera. Bạn vẫn chọn được ảnh QR bên dưới.', 'The camera could not be opened. You can still pick a QR picture below.')}</p>}
    </div>
    {message && <p role="alert" className="text-sm font-semibold text-rose-400">{message}</p>}
    <label className={quiet + ' focus-within:ring-2 focus-within:ring-indigo-500'}><ImagePlus size={18} aria-hidden="true"/>{t('Chọn ảnh QR có sẵn', 'Pick a QR picture')}
      <input type="file" accept="image/*" className="sr-only" onChange={(event) => { void pick(event.target.files?.[0]); event.target.value = ''; }}/></label>
    <p className="text-sm leading-relaxed text-zinc-400">{t('Đưa mã VietQR vào giữa khung. Hình từ camera chỉ đọc ngay trên máy, không gửi đi đâu.', 'Hold the VietQR code inside the frame. Camera images are read on this phone only and sent nowhere.')}</p>
  </div>;
}

export function QrPayment({ accounts, transactions, english, onRecord, onClose }: {
  accounts: BankAccount[]; transactions: Transaction[]; english: boolean; onRecord: (entry: PaidEntryStart) => void; onClose: () => void;
}) {
  const t = (vi: string, en: string) => english ? en : vi;
  const [qr, setQr] = useState<PaymentQr | null>(null);
  const [amount, setAmount] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sent, setSent] = useState<{ way: 'share' | 'open' | 'prefilled'; saved: boolean; opened: boolean; problem?: string } | null>(null);
  useEffect(() => () => { void phonePayments?.forgetPicture(); }, []);
  // The account used for the latest expense is the likeliest one.
  const [source, setSource] = useState(() => {
    const latest = transactions.reduce<Transaction | null>((best, tx) => tx.type === 'expense' && accounts.some(({ id }) => id === tx.bankAccountId) && (!best || tx.date > best.date) ? tx : best, null);
    const account = latest?.bankAccountId || accounts[0]?.id;
    return account ? `account:${account}` : '';
  });
  const picture = useRef<HTMLCanvasElement>(null);
  const account = accounts.find(({ id }) => source === `account:${id}`);
  const bankCode = account?.bankCode || (source.startsWith('app:') ? source.slice(4) : ''), bank = findBankByCode(bankCode)?.shortName || account?.bankName || '';
  const address = bankAppUrl(bankCode, phoneApp);
  const payload = qr ? payloadWithAmount(qr, amount) : '', carriesAmount = qr?.kind === 'transfer' || Boolean(qr?.amount);

  const receive = (text: string) => {
    const next = parsePaymentQr(text);
    if (!next) { setError(t('Đây không phải mã QR thanh toán của ngân hàng Việt Nam, hoặc mã bị hỏng.', 'This is not a Vietnamese bank payment code, or it is damaged.')); return; }
    setQr(next); setAmount(next.amount); setError(''); setSent(null); setCopied(false);
  };
  // Whether this bank can be opened with this transfer filled in does not depend on the amount typed so far.
  const direct = qr ? prefilledUrl(bankCode, qr, amount || 1) : undefined;
  const isReady = () => {
    setError('');
    if (amount <= 0) { setError(t('Hãy nhập số tiền.', 'Enter an amount.')); document.getElementById('qr-amount')?.focus(); return false; }
    if (!source) { setError(t('Hãy chọn ngân hàng bạn dùng để trả.', 'Choose the bank you pay with.')); return false; }
    return true;
  };
  const drawing = () => picture.current!.toDataURL('image/png');
  /** The bank's app reads the picture itself and fills in the transfer. */
  const share = async () => {
    if (!isReady()) return;
    setBusy(true);
    try { const opened = await phonePayments!.sharePicture(drawing(), t('Chọn app ngân hàng', 'Choose your bank’s app')); setSent({ way: 'share', saved: true, opened }); }
    catch (cause) { setSent({ way: 'share', saved: false, opened: false, problem: String((cause as Error)?.message || cause).slice(0, 200) }); }
    setBusy(false);
  };
  const openPrefilled = async () => {
    if (!isReady()) return;
    setBusy(true);
    const opened = await phonePayments!.openApp(prefilledUrl(bankCode, qr!, amount)!);
    setSent({ way: 'prefilled', saved: true, opened }); setBusy(false);
  };
  const pay = async () => {
    if (!isReady()) return;
    setBusy(true);
    let saved = false;
    try { await phonePayments!.savePicture(drawing()); saved = true; } catch { /* Explained below; the code is still on the screen. */ }
    // Without the picture the bank's app has nothing to read, so this page stays open to be photographed.
    const opened = saved && address ? await phonePayments!.openApp(address) : false;
    setSent({ way: 'open', saved, opened }); setBusy(false);
  };
  const openAgain = async () => { setBusy(true); const opened = await phonePayments!.openApp(address!); setSent((current) => ({ way: 'open', saved: current?.saved || false, opened })); setBusy(false); };
  const record = () => onRecord({ amount, accountId: account?.id,
    description: qr!.note || [t('Chuyển tới', 'Transfer to'), qr!.name || `${qr!.bank} ${qr!.account}`].join(' ') });

  return <Dialog title={t('Quét QR trả tiền', 'Pay by QR')} closeLabel={t('Đóng', 'Close')} onClose={onClose}>
    {!qr ? <Scanner english={english} onText={receive} error={error}/> : <div className="mt-4 space-y-4">
      <div data-ui="qr-receiver" className="rounded-2xl border border-zinc-800 bg-[#121214] p-4">
        <p className="text-sm text-zinc-400">{qr.kind === 'transfer' ? t('Chuyển tới', 'Transfer to') : t('Trả cho cửa hàng', 'Pay the shop')}</p>
        {qr.name && <p className="break-words text-lg font-black text-white">{qr.name}</p>}
        {qr.kind === 'transfer' && <div className="flex items-center justify-between gap-3"><p className="min-w-0 break-all text-base font-bold text-white">{qr.bank} · {qr.account}</p>
          <button type="button" aria-label={t('Chép số tài khoản', 'Copy the account number')} onClick={() => void navigator.clipboard?.writeText(qr.account).then(() => setCopied(true), () => undefined)}
            className={ring + 'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-indigo-300 hover:bg-zinc-800'}>{copied ? <Check size={18}/> : <Copy size={18}/>}</button></div>}
        {qr.note && <p className="mt-1 break-words text-sm text-zinc-400">{t('Nội dung', 'Note')}: {qr.note}</p>}
        {qr.kind === 'transfer' && !qr.name && <p className="mt-1 text-sm text-zinc-400">{t('Mã này không ghi tên. App ngân hàng sẽ hiện tên người nhận để bạn kiểm tra.', 'This code carries no name. Your bank shows the receiver’s name for you to check.')}</p>}
      </div>

      {!sent ? <>
        <div><label htmlFor="qr-amount" className="mb-1.5 block text-sm font-bold text-zinc-200">{t('Số tiền (₫)', 'Amount (₫)')}</label>
          <input id="qr-amount" inputMode="numeric" autoComplete="off" placeholder="0" readOnly={qr.amount > 0} value={dong(amount)}
            onChange={(event) => { setAmount(Number(event.target.value.replace(/\D/g, '').slice(0, 12))); setError(''); }} className={field + ' text-2xl font-black tabular-nums'}/>
          {qr.amount > 0 && <p className="mt-1 text-sm text-zinc-400">{t('Số tiền có sẵn trong mã.', 'The amount is set by the code.')}</p>}
          {!carriesAmount && <p className="mt-1 text-sm text-zinc-400">{t('Mã của cửa hàng này không nhận số tiền có sẵn. Bạn cần nhập lại trong app ngân hàng.', 'This shop’s code cannot carry an amount. Type it again in your bank’s app.')}</p>}</div>
        <div><label htmlFor="qr-source" className="mb-1.5 block text-sm font-bold text-zinc-200">{t('Trả bằng', 'Pay with')}</label>
          <select id="qr-source" value={source} onChange={(event) => { setSource(event.target.value); setError(''); }} className={field}>
            <option value="" disabled>{t('Chọn ngân hàng', 'Choose a bank')}</option>
            {accounts.length > 0 && <optgroup label={t('Tài khoản của bạn', 'Your accounts')}>{accounts.map((item) => <option key={item.id} value={`account:${item.id}`}>{item.bankName} · {item.accountNumber}</option>)}</optgroup>}
            <optgroup label={t('App ngân hàng khác', 'Other bank apps')}>{BANK_OPTIONS.filter(({ code }) => BANK_APP_CODES.includes(code)).map(({ code, shortName }) => <option key={code} value={`app:${code}`}>{shortName}</option>)}</optgroup>
          </select></div>
        {error && <p role="alert" className="text-sm font-semibold text-rose-400">{error}</p>}
        <button type="button" className={primary} disabled={busy} onClick={() => void (direct ? openPrefilled() : share())}><Smartphone size={20} aria-hidden="true"/>{busy ? t('Đang mở…', 'Opening…') : bank ? t(`Trả bằng ${bank}`, `Pay with ${bank}`) : t('Trả tiền', 'Pay')}</button>
        <p className="text-sm leading-relaxed text-zinc-400">{direct
          ? t(`${bank} mở ra với thông tin điền sẵn, qua trang VietQR của công ty Casso (có quảng cáo nhỏ). Casso nhận tài khoản người nhận, số tiền và nội dung.`, `${bank} opens with the transfer filled in, through the VietQR page of Casso (with a small ad). Casso receives the receiver’s account, the amount and the note.`)
          : t(`Chọn ${bank || 'app ngân hàng'} trong bảng hiện ra. App đọc mã và điền sẵn để bạn kiểm tra.`, `Pick ${bank || 'your bank'} in the list that appears. It reads the code and fills in the transfer for you to check.`)}</p>
      </> : <>
        <p role={sent.saved && (sent.opened || sent.way === 'open' && !address) ? 'status' : 'alert'} className={'text-sm font-semibold leading-relaxed ' + (sent.saved && (sent.opened || sent.way === 'open' && !address) ? 'text-zinc-200' : 'text-amber-300')}>
          {sent.way === 'share' ? sent.opened ? t(`Đã gửi mã sang app ngân hàng. Bạn đã trả ${formatVND(amount)} xong chưa?`, `The code was sent to your bank’s app. Have you paid ${formatVND(amount)}?`)
            : sent.problem ? t(`Điện thoại không mở được bảng chia sẻ. Lý do: ${sent.problem}`, `The phone could not open its share list. Reason: ${sent.problem}`)
            : t('Bảng chia sẻ đã đóng mà chưa có app nào nhận mã. Nếu bạn đã trả xong thì vẫn ghi khoản chi được.', 'The share list closed before an app took the code. If you did pay, you can still record it.')
            : sent.way === 'prefilled' ? sent.opened ? t(`Đã mở ${bank}. Bạn đã trả ${formatVND(amount)} xong chưa?`, `${bank} was opened. Have you paid ${formatVND(amount)}?`)
              : t(`Chưa mở được ${bank}. Hãy gửi mã QR sang app ngân hàng.`, `${bank} did not open. Send the QR code to your bank’s app instead.`)
            : !sent.saved ? t('Chưa lưu được ảnh QR vào thư viện. Hãy chụp màn hình mã bên dưới, rồi mở app ngân hàng và chọn ảnh đó.', 'The QR picture could not be saved. Take a screenshot of the code below, then pick it in your bank’s app.')
            : !address ? t(`Đã lưu ảnh QR. Hãy tự mở app ${bank}, chọn Quét QR rồi lấy ảnh mới nhất.`, `The QR picture is saved. Open the ${bank} app yourself, choose Scan QR and take the newest picture.`)
            : sent.opened ? t(`Đã lưu ảnh QR và mở ${bank}. Trong app, chọn Quét QR rồi lấy ảnh mới nhất. Bạn đã trả ${formatVND(amount)} xong chưa?`, `The QR is saved and ${bank} was opened. Choose Scan QR there and take the newest picture. Have you paid ${formatVND(amount)}?`)
            : t(`Chưa mở được ${bank}, có thể máy chưa cài app này. Ảnh QR đã lưu trong thư viện.`, `${bank} did not open; it may not be installed. The QR picture is in your library.`)}</p>
        <div className="grid gap-2">
          <button type="button" className={primary} onClick={record}>{t('Đã trả, ghi khoản chi', 'Paid, record the expense')}</button>
          {(sent.way === 'prefilled' || sent.way === 'share' && !sent.opened) && <button type="button" className={quiet} disabled={busy} onClick={() => void share()}><Share2 size={18} aria-hidden="true"/>{sent.way === 'share' ? t('Gửi lại mã', 'Send the code again') : sent.opened ? t('Chưa điền sẵn? Gửi mã QR', 'Nothing filled in? Send the QR') : t('Gửi mã QR', 'Send the QR')}</button>}
          {sent.way === 'share' && <button type="button" className={quiet} disabled={busy} onClick={() => void pay()}><ImagePlus size={18} aria-hidden="true"/>{address ? t(`Không nhận mã? Lưu ảnh và mở ${bank}`, `Code not taken? Save it and open ${bank}`) : t('Không nhận mã? Lưu ảnh QR', 'Code not taken? Save the picture')}</button>}
          {sent.way === 'open' && address && <button type="button" className={quiet} disabled={busy} onClick={() => void openAgain()}>{t(`Mở ${sent.opened ? 'lại ' : ''}${bank}`, `Open ${bank}${sent.opened ? ' again' : ''}`)}</button>}
          <button type="button" className={quiet} onClick={() => setSent(null)}>{t('Sửa số tiền hoặc ngân hàng', 'Change the amount or bank')}</button></div>
      </>}

      {/* Kept in the page: this very drawing is what gets saved. */}
      <div className="flex justify-center rounded-2xl bg-white p-2" hidden={!sent}><QRCodeCanvas ref={picture} value={payload} size={720} marginSize={4} level="M" bgColor="#ffffff" fgColor="#000000"
        role="img" aria-label={t('Mã QR có số tiền', 'QR code with the amount')} style={{ width: '100%', maxWidth: 260, height: 'auto' }}/></div>
      <button type="button" className={ring + 'inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold text-indigo-300'} onClick={() => { setQr(null); setSent(null); setError(''); }}><QrCode size={18} aria-hidden="true"/>{t('Quét mã khác', 'Scan another code')}</button>
    </div>}
  </Dialog>;
}
