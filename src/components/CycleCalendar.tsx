import { useMemo } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Jar } from '../types';
import { convertVndForDisplay, getRuntimePreferences } from '../lib/preferences';
import type { AnalyticsCycle } from '../utils/analytics';
import { getCycleGrid, getDailyGuide, getDayLevel, roundForCell, type DashboardDay, type DashboardPeriod } from '../utils/dashboard';
import { formatDateVI, formatVND } from '../utils/formatters';
import { parseLocalDate } from '../utils/monthlyCycle';
import { isReservedJar } from '../utils/simpleMode';

/** A cell is about 42px wide on a phone: at most "125tr". */
function cellAmount(amount: number) {
  const { currency, language } = getRuntimePreferences(), vi = language !== 'en';
  if (currency === 'USD') {
    const usd = convertVndForDisplay(amount);
    return usd < 0.01 ? '<1¢' : '$' + new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: usd < 10 ? 1 : 0, maximumSignificantDigits: usd >= 1000 ? 2 : undefined }).format(usd);
  }
  if (amount >= 999_500_000_000) return vi ? '>999tỷ' : '>999B';
  amount = roundForCell(amount);
  const short = (value: number, unit: string) => value.toLocaleString(vi ? 'vi-VN' : 'en-US', { maximumFractionDigits: value < 10 ? 1 : 0, useGrouping: false }) + unit;
  if (amount >= 999_500_000) return short(amount / 1_000_000_000, vi ? 'tỷ' : 'B');
  if (amount >= 999_500) return short(amount / 1_000_000, vi ? 'tr' : 'M');
  return amount >= 1000 ? `${Math.round(amount / 1000)}${vi ? 'k' : 'K'}` : String(Math.round(amount));
}

interface CycleCalendarProps {
  days: DashboardDay[]; period: DashboardPeriod; periods: DashboardPeriod[]; cycle?: AnalyticsCycle; jarRegistry: Jar[];
  selected: string; today: string; isAmountsHidden: boolean;
  /** Only part of the spending is shown, so a day cannot be judged. */
  partial?: boolean;
  onSelect: (date: string) => void; onPeriod: (period: DashboardPeriod) => void;
}

/** One pay cycle at a glance: each day's spending, coloured by what this person can spend a day. */
export function CycleCalendar({ days, period, periods, cycle, jarRegistry, selected, today, isAmountsHidden, partial = false, onSelect, onPeriod }: CycleCalendarProps) {
  const language = getRuntimePreferences().language;
  const t = (vi: string, en: string) => language === 'en' ? en : vi;
  const byDate = useMemo(() => new Map(days.map(day => [day.date, day])), [days]);
  const reserved = useMemo(() => new Set(jarRegistry.filter(jar => isReservedJar(jar.code)).map(jar => jar.id)), [jarRegistry]);
  // The level alone tells roughly how much was spent, so it is hidden with the amounts.
  const guide = isAmountsHidden || partial || !cycle?.jars.length ? null : getDailyGuide(cycle.jars, period);
  const at = periods.findIndex(row => row.id === period.id), older = at < 0 ? undefined : periods[at + 1], newer = periods[at - 1]; // Newest first.
  const fullDate = (date: string) => new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(parseLocalDate(date)!);
  const levelName = { good: t('Trong mức', 'Within guide'), over: t('Hơi vượt mức', 'A little over'), high: t('Vượt nhiều', 'Far over'), plain: '' };
  const arrow = 'inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-zinc-300 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 aria-disabled:cursor-not-allowed aria-disabled:opacity-35';
  const hasIncome = days.some(day => day.income > 0), hasOther = days.some(day => day.savings > 0 || day.lent || day.recovered);

  return <>
    <header className="flex flex-wrap items-center justify-between gap-x-3"><h2 className="text-base font-bold text-white">{t('Lịch giao dịch', 'Transaction calendar')}</h2>
      <div className="-mr-2 flex min-w-0 items-center"><button type="button" className={arrow} aria-label={t('Chu kỳ trước', 'Previous cycle')} aria-disabled={!older} onClick={() => older && onPeriod(older)}><ChevronLeft size={18} aria-hidden="true"/></button>
        <span data-ui="calendar-range" aria-live="polite" className="whitespace-nowrap text-center text-sm font-semibold tabular-nums text-zinc-200">{formatDateVI(period.start).slice(0, 5)} – {period.end.slice(0, 4) === today.slice(0, 4) ? formatDateVI(period.end).slice(0, 5) : formatDateVI(period.end)}</span>
        <button type="button" className={arrow} aria-label={t('Chu kỳ sau', 'Next cycle')} aria-disabled={!newer} onClick={() => newer && onPeriod(newer)}><ChevronRight size={18} aria-hidden="true"/></button></div>
    </header>
    <div aria-hidden="true" className="mt-1 grid grid-cols-7 gap-1 text-center text-xs font-medium text-zinc-400 sm:gap-1.5">{(language === 'en' ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] : ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']).map(day => <span key={day} className="py-1.5">{day}</span>)}</div>
    <div data-ui="calendar-days" className="grid grid-cols-7 gap-1 sm:gap-1.5">
      {getCycleGrid(period).map((date, index) => {
        if (!date) return <span key={`empty-${index}`} aria-hidden="true"/>;
        const day = byDate.get(date)!, spending = day.expense - day.savings, level = getDayLevel(day, guide, reserved);
        const other = day.savings > 0 || day.lent || day.recovered;
        const money = isAmountsHidden ? t('Số tiền đã ẩn', 'Amounts hidden') : [`${t('Thu', 'Income')} ${formatVND(day.income)}`, `${t('Chi tiêu', 'Spending')} ${formatVND(spending)}`,
          `${t('Chuyển vào tiết kiệm', 'Transfer to savings')} ${formatVND(day.savings)}`, ...(day.lent ? [`${t('Cho vay', 'Lent')} ${formatVND(day.lent)}`] : []), ...(day.recovered ? [`${t('Thu gốc', 'Recovered')} ${formatVND(day.recovered)}`] : [])].join(', ');
        return <button key={date} type="button" data-date={date} data-calendar-day data-level={level} data-empty={day.count === 0 || undefined} data-future={date > today || undefined} aria-pressed={selected === date}
          aria-current={date === today ? 'date' : undefined}
          aria-label={[fullDate(date), date === today && t('Hôm nay', 'Today'), `${day.count} ${t('giao dịch thu chi', 'income/expense transactions')}`, money, levelName[level]].filter(Boolean).join(' · ')}
          onClick={() => onSelect(date)} className="day-tile">
          <span className="flex items-start justify-between gap-0.5"><span className="day-number">{Number(date.slice(8))}{(index < 7 && date === period.start || date.endsWith('-01')) && <span className="day-month">{language === 'en' ? ' ' + new Intl.DateTimeFormat('en-US', { month: 'short' }).format(parseLocalDate(date)!) : `/${Number(date.slice(5, 7))}`}</span>}</span>
            <span className="flex gap-0.5 pt-1">{day.income > 0 && <span data-calendar-income className="day-dot day-dot-in"/>}{other ? <span data-calendar-other className="day-dot day-dot-other"/> : null}</span></span>
          {spending > 0 && <span className="day-amount">{isAmountsHidden ? '••••' : cellAmount(spending)}</span>}
        </button>;
      })}
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-zinc-400" data-ui="calendar-legend">
      {guide !== null && <>
        <span className="day-key" data-level="good">{t('đến', 'up to')} {cellAmount(guide)}</span>
        <span className="day-key" data-level="over">{cellAmount(guide)} – {cellAmount(guide * 2)}</span>
        <span className="day-key" data-level="high">{t('trên', 'over')} {cellAmount(guide * 2)}</span></>}
      {hasIncome && <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="day-dot day-dot-in"/>{t('Có thu', 'Income')}</span>}
      {hasOther && <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="day-dot day-dot-other"/>{t('Để dành, cho vay', 'Saved, lent')}</span>}
    </div>
    {guide === null && !isAmountsHidden && !partial && !period.isCurrent && days.some(day => day.expense > day.savings) && <p className="mt-2 text-xs leading-relaxed text-zinc-400">{t('Chu kỳ này chưa lưu hạn mức hũ nên không tô màu.', 'This cycle has no saved jar budgets, so its days are not coloured.')}</p>}
    {guide !== null && <p className="mt-2 text-xs leading-relaxed text-zinc-400">{t(`Mức của bạn: ${formatVND(guide)} một ngày (tiền các hũ chi tiêu chia đều cả chu kỳ). Trả nợ, để dành và khoản ngoài hũ không tính màu.`,
      `Your guide: ${formatVND(guide)} a day (the spending jars spread over the cycle). Debt, savings and entries outside jars are not coloured.`)}</p>}
  </>;
}
