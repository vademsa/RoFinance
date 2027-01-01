import { useEffect, useState } from 'react';
import { BellRing, CreditCard } from 'lucide-react';
import { phoneNotices } from '@platform';
import { dueText, type DebtBill } from '../utils/debtReminders';
import { formatDateVI, formatVND } from '../utils/formatters';
import { Dialog } from './BankNotices';

const ring = 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ';
const primary = ring + 'min-h-11 rounded-xl bg-indigo-600 px-4 text-sm font-bold text-white hover:bg-indigo-500';
const quiet = ring + 'min-h-11 rounded-xl border border-zinc-700 px-4 text-sm font-bold text-zinc-200 hover:bg-zinc-800';

/** Shown on the main pages from five days before a due date until that instalment is paid. */
export function DebtDueBanner({ bills, today, hidden, english, onPaid }: { bills: DebtBill[]; today: string; hidden: boolean; english: boolean; onPaid: (debtId: string) => void }) {
  if (!bills.length) return null;
  return <section data-no-translate="true" data-ui="debt-due" aria-label={english ? 'Debts to pay' : 'Khoản nợ cần trả'} className="mx-auto mb-4 max-w-3xl divide-y divide-amber-500/20 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4">
    {bills.map(({ debt, due, amount }) => <div key={debt.id} data-debt-due={debt.id} className="flex flex-wrap items-center gap-3 py-3">
      <CreditCard size={20} className="shrink-0 text-amber-300" aria-hidden="true"/>
      <p className="min-w-36 flex-1 break-words text-sm font-bold text-white">{debt.name} · {formatVND(amount, hidden)}<span className="block font-semibold text-amber-300">{dueText(due, today, english)} ({formatDateVI(due)})</span></p>
      <button type="button" aria-label={`${english ? 'Paid' : 'Đã thanh toán'} · ${debt.name}`} className={primary} onClick={() => onPaid(debt.id)}>{english ? 'Paid' : 'Đã thanh toán'}</button>
    </div>)}
  </section>;
}

/** Paying also lowers the debt, so the app asks whether the expense still has to be recorded. */
export function DebtPaidDialog({ bill, hidden, english, onRecord, onDeduct, onClose }: { bill: DebtBill; hidden: boolean; english: boolean; onRecord: () => void; onDeduct: () => void; onClose: () => void }) {
  const t = (vi: string, en: string) => english ? en : vi;
  return <Dialog title={t('Đã thanh toán', 'Payment made')} closeLabel={t('Đóng', 'Close')} onClose={onClose}>
    <p className="mt-4 text-sm text-zinc-400">{bill.debt.name} · {t('hạn', 'due')} {formatDateVI(bill.due)}</p>
    <p className="mt-1 text-3xl font-black tabular-nums text-white">{formatVND(bill.amount, hidden)}</p>
    <div className="mt-5 grid gap-2">
      <button type="button" className={primary + ' min-h-12'} onClick={onRecord}>{t('Ghi khoản chi này', 'Record this expense')}</button>
      <button type="button" className={quiet + ' min-h-12'} onClick={onDeduct}>{t('Chỉ trừ vào khoản nợ', 'Only lower the debt')}</button></div>
    <p className="mt-3 text-sm leading-relaxed text-zinc-400">{t('Chọn “Chỉ trừ vào khoản nợ” nếu bạn đã ghi khoản chi này rồi.', 'Choose “Only lower the debt” if you already recorded this expense.')}</p>
  </Dialog>;
}

export function DebtReminderNote({ english }: { english: boolean }) {
  const t = (vi: string, en: string) => english ? en : vi;
  const [blocked, setBlocked] = useState(false);
  useEffect(() => { void phoneNotices?.allowed().then((allowed) => setBlocked(!allowed), () => undefined); }, []);
  return <div data-no-translate="true" data-ui="debt-reminder-note" className="flex items-start gap-3 text-sm leading-relaxed text-zinc-400">
    <BellRing size={18} className="mt-0.5 shrink-0 text-indigo-300" aria-hidden="true"/>
    <div><p>{phoneNotices ? t('App nhắc mọi khoản nợ từ 5 ngày trước hạn, lúc 9 giờ và 20 giờ mỗi ngày, cho đến khi bạn thanh toán.', 'You are reminded of every debt from 5 days before it is due, at 9:00 and 20:00 each day, until it is paid.')
      : t('App nhắc mọi khoản nợ trên màn hình chính từ 5 ngày trước hạn. App điện thoại còn gửi thông báo 2 lần mỗi ngày.', 'Every debt is shown on the main page from 5 days before it is due. The phone app also notifies you twice a day.')}</p>
      {blocked && <p role="alert" className="mt-1 font-semibold text-amber-300">{t('Điện thoại đang chặn thông báo.', 'Notifications are blocked.')}{' '}
        <button type="button" className={ring + 'min-h-11 underline'} onClick={() => void phoneNotices?.ask().then((allowed) => setBlocked(!allowed), () => undefined)}>{t('Bật lại', 'Turn on')}</button>{' '}
        {t('hoặc mở Cài đặt của điện thoại.', 'or open your phone settings.')}</p>}</div>
  </div>;
}
