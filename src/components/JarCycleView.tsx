import { useMemo, type ReactNode } from 'react';
import { History } from 'lucide-react';
import type { Jar, MonthlyCycleSummary, Transaction } from '../types';
import { useNavigationState } from '../hooks/useNavigationState';
import { getRuntimePreferences } from '../lib/preferences';
import { buildAnalyticsCycles } from '../utils/analytics';
import { getDashboardPeriods } from '../utils/dashboard';
import { formatDateVI, formatVND } from '../utils/formatters';
import { localizeText } from './TranslationLayer';

interface JarCycleViewProps {
  jars: Jar[];
  jarRegistry: Jar[];
  transactions: Transaction[];
  summaries: MonthlyCycleSummary[];
  monthlyIncome: number;
  resetDay: number;
  isAmountsHidden: boolean;
  /** The editable page. It only ever describes the current cycle. */
  children: ReactNode;
}

/** Shares the overview's selected cycle; completed cycles are read-only snapshots. */
export function JarCycleView({ jars, jarRegistry, transactions, summaries, monthlyIncome, resetDay, isAmountsHidden, children }: JarCycleViewProps) {
  const language = getRuntimePreferences().language;
  const t = (vi: string, en: string) => language === 'en' ? en : vi;
  const [periodId, setPeriodId] = useNavigationState('dashboard.period', 'CURRENT', 'context');
  const periods = useMemo(() => getDashboardPeriods(transactions, summaries, resetDay), [transactions, summaries, resetDay]);
  const period = periods.find(row => periodId === 'CURRENT' ? row.isCurrent : row.id === periodId) || periods.find(row => row.isCurrent)!;
  const rows = useMemo(() => period.isCurrent ? [] : buildAnalyticsCycles({ jars, jarRegistry, transactions, summaries, monthlyIncome, resetDay })
    .find(row => row.start === period.start && row.end === period.end)?.jars || [],
  [period.isCurrent, period.start, period.end, jars, jarRegistry, transactions, summaries, monthlyIncome, resetDay]);
  const budgetKnown = rows.length > 0 && rows.every(row => row.budget !== null);
  const totalBudget = budgetKnown ? rows.reduce((sum, row) => sum + row.budget!, 0) : null;
  const totalSpent = rows.reduce((sum, row) => sum + row.spent, 0);
  const money = (value: number | null) => value === null ? '—' : formatVND(value, isAmountsHidden);
  const range = `${formatDateVI(period.start)} – ${formatDateVI(period.end)}`;

  return <>
    <div data-no-translate="true" className="mb-4 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
      <label htmlFor="jar-cycle" className="text-xs font-bold text-zinc-300">{t('Chu kỳ đang xem', 'Viewing cycle')}</label>
      <select id="jar-cycle" value={period.isCurrent ? 'CURRENT' : period.id} onChange={event => setPeriodId(event.target.value)}
        className="min-h-11 w-full min-w-0 cursor-pointer rounded-xl border border-zinc-700 bg-[#121214] px-3 py-2 text-base text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 sm:w-auto sm:text-xs">
        {periods.map(row => <option key={row.id} value={row.isCurrent ? 'CURRENT' : row.id}>{row.isCurrent ? t('Hiện tại · ', 'Current · ') : ''}{formatDateVI(row.start)} – {formatDateVI(row.end)}</option>)}
      </select>
    </div>
    {period.isCurrent ? children : <section data-no-translate="true" aria-label={t('Hũ của chu kỳ cũ', 'Past cycle jars')} className="space-y-4">
      <div role="status" className="flex flex-col gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-start gap-2 text-xs text-amber-200"><History size={16} className="shrink-0" aria-hidden="true"/>
          {t(`Đang xem chu kỳ cũ ${range}. Chỉ xem, không chỉnh sửa hũ ở đây.`, `Viewing the past cycle ${range}. Read-only; jars cannot be edited here.`)}</p>
        <button type="button" onClick={() => setPeriodId('CURRENT')} className="min-h-11 shrink-0 cursor-pointer rounded-xl border border-zinc-700 px-3 py-2 text-xs font-bold text-zinc-200 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">{t('Về chu kỳ hiện tại', 'Go to current cycle')}</button>
      </div>
      {rows.length === 0 ? <p className="rounded-2xl border border-dashed border-zinc-700 px-4 py-10 text-center text-xs text-zinc-400">{t('Chưa có dữ liệu hũ của chu kỳ này.', 'No jar data was saved for this cycle.')}</p> : <>
        <dl className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-3 sm:gap-4">
          {([['budget', t('Tổng hạn mức', 'Total budget'), totalBudget], ['spent', t('Đã chi', 'Spent'), totalSpent],
            ['remaining', t('Còn lại', 'Remaining'), totalBudget === null ? null : totalBudget - totalSpent]] as const).map(([key, label, value]) =>
            <div key={key} className="min-w-0 rounded-2xl border border-zinc-800 bg-[#121214] p-4"><dt className="text-[11px] font-bold text-zinc-400">{label}</dt>
              <dd data-jar-total={key} className={'mt-1 break-words font-mono text-base font-black ' + (key === 'remaining' && value !== null && value < 0 ? 'text-rose-400' : 'text-white')}>{money(value)}</dd></div>)}
        </dl>
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {rows.map(row => {
            const rest = row.budget === null ? null : row.budget - row.spent;
            const over = rest !== null && rest < 0;
            const ratio = row.budget ? Math.min(100, row.spent / row.budget * 100) : row.spent > 0 ? 100 : 0;
            return <li key={row.jarId} data-past-jar={row.jarId} className={'min-w-0 space-y-3 rounded-2xl border bg-[#121214] p-4 ' + (over ? 'border-rose-500/50' : 'border-zinc-800')}>
              <div className="flex items-center gap-2"><span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: row.color }} aria-hidden="true"/>
                <h3 className="min-w-0 break-words text-sm font-extrabold text-white">{localizeText(row.name, language)}</h3><span className="text-[10px] font-bold text-zinc-400">{row.code}</span>
                {row.archived && <span className="ml-auto shrink-0 text-[10px] text-zinc-400">{t('Đã lưu trữ', 'Archived')}</span>}</div>
              {!isAmountsHidden && row.budget !== null && <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-zinc-800"><div className={'h-full rounded-full ' + (over ? 'bg-rose-500' : 'bg-indigo-500')} style={{ width: `${ratio}%` }}/></div>}
              <dl className="space-y-1.5 text-xs">
                {([['spent', t('Đã chi', 'Spent'), row.spent], ['budget', t('Hạn mức', 'Budget'), row.budget],
                  ['remaining', over ? t('Vượt hạn mức', 'Over budget') : t('Còn lại', 'Remaining'), rest === null ? null : Math.abs(rest)],
                  ['opening', t('Dư chuyển từ kỳ trước', 'Carried in'), row.opening]] as const).map(([key, label, value]) =>
                  <div key={key} className="flex justify-between gap-3"><dt className={key === 'remaining' && over ? 'text-rose-400' : 'text-zinc-400'}>{label}</dt>
                    <dd data-jar-value={key} className={'font-mono font-semibold ' + (key === 'remaining' && over ? 'text-rose-400' : 'text-zinc-200')}>{money(value)}</dd></div>)}
              </dl>
            </li>;
          })}
        </ul>
      </>}
    </section>}
  </>;
}
