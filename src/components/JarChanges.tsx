import type { Jar } from '../types';
import type { DebtFunding } from '../utils/debtFunding';
import { formatVND } from '../utils/formatters';
import { localizeText } from './TranslationLayer';

/** Shows which jars change when debt payments are reserved first, or why they cannot. */
export function JarChanges({ jars, funding, need, income, hidden, english, onSetIncome }: {
  jars: Jar[]; funding: DebtFunding; need: number; income: number; hidden: boolean; english: boolean; onSetIncome?: () => void;
}) {
  const t = (vi: string, en: string) => english ? en : vi;
  if (!funding.jars) return <div role="status" className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm leading-relaxed text-amber-200">
    <p>{funding.error === 'income' ? t('App chưa biết thu nhập tháng của bạn nên chưa chia lại hũ được. Nhập thu nhập, app sẽ giữ tiền trả nợ trước.', 'Your monthly income is not set, so jars cannot be split yet. Enter it and debt payments will be reserved first.')
      : t(`Tiền trả nợ ${formatVND(need, hidden)} mỗi tháng lớn hơn thu nhập ${formatVND(income, hidden)}. Các hũ được giữ nguyên.`, `Debt payments of ${formatVND(need, hidden)} a month exceed your income of ${formatVND(income, hidden)}. Jars stay as they are.`)}</p>
    {funding.error === 'income' && onSetIncome && <button type="button" onClick={onSetIncome} className="min-h-11 cursor-pointer rounded-xl bg-indigo-600 px-4 text-sm font-bold text-white hover:bg-indigo-500">{t('Nhập thu nhập', 'Enter income')}</button>}
  </div>;
  const changed = funding.jars.map((jar) => ({ jar, before: jars.find((item) => item.id === jar.id)?.percentage || 0 }))
    .filter(({ jar, before }) => Math.round(jar.percentage * 100) !== Math.round(before * 100))
    .sort((a, b) => Number(b.jar.code === 'DEBT') - Number(a.jar.code === 'DEBT'));
  if (!changed.length) return <p className="text-sm text-emerald-400">{t('Các hũ hiện tại đã đủ tiền trả nợ, không cần đổi.', 'Your jars already cover the debt payments.')}</p>;
  return <div data-jar-changes className="space-y-2">
    <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800 px-3">{changed.map(({ jar, before }) => <li key={jar.id} data-jar-change={jar.code} className="flex items-center justify-between gap-3 py-2.5 text-sm">
      <span className="min-w-0 break-words font-semibold text-zinc-200">{localizeText(jar.name, english ? 'en' : 'vi')}</span>
      <span className="shrink-0 text-right tabular-nums"><span className="text-zinc-400">{before}% → </span><strong className={jar.percentage > before ? 'text-emerald-400' : 'text-rose-400'}>{jar.percentage}%</strong>
        <span className="block text-xs text-zinc-400">{formatVND(jar.cycleAllocation || 0, hidden)}</span></span></li>)}</ul>
    {funding.cutsEssentials && <p role="status" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm leading-relaxed text-rose-300">{t('Các hũ khác đã giảm hết, nên phải lấy cả vào hũ Thiết yếu. Bạn nên xem lại các khoản nợ hoặc kéo dài thời gian trả.', 'Every other jar is used up, so essentials are cut too. Consider a longer repayment term.')}</p>}
  </div>;
}
