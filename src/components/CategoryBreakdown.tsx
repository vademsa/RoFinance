import React, { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { CategoryTotal } from '../utils/analytics';
import { formatVND } from '../utils/formatters';
import { getRuntimePreferences } from '../lib/preferences';
import { DonutChart } from './DonutChart';
import { localizeText } from './TranslationLayer';

const PAGE_SIZE = 6;

// Distinct leading colours, chosen per theme in index.css; the chart and every legend page share them.
const CATEGORY_COLOURS = 12;

export function CategoryBreakdown({ categories, chartLabel, emptyLabel, isAmountsHidden, onViewTransactions, totalLabel, basisLabel }: {
  categories: CategoryTotal[];
  chartLabel: string;
  emptyLabel: string;
  isAmountsHidden: boolean;
  onViewTransactions?: (category: CategoryTotal) => void;
  totalLabel?: string;
  basisLabel?: string;
}) {
  const [page, setPage] = useState(0);
  const [active, setActive] = useState<string | null>(null);
  const isEnglish = getRuntimePreferences().language === 'en';
  const labels = isEnglish ? {
    total: 'Recorded total', transactions: 'transactions', categories: 'categories',
    previous: 'Previous categories', next: 'Next categories', page: 'Page',
    basis: 'Percentages use the recorded transactions in this cycle.',
    open: 'Select the raised part to view its transactions.',
    hidden: 'Turn off Hide Amounts to view chart details.',
  } : {
    total: 'Tổng đã ghi chép', transactions: 'giao dịch', categories: 'danh mục',
    previous: 'Danh mục trước', next: 'Danh mục tiếp theo', page: 'Trang',
    basis: 'Tỷ trọng tính trên các giao dịch đã ghi chép trong chu kỳ này.',
    open: 'Bấm vào phần đang nổi để xem giao dịch.',
    hidden: 'Tắt chế độ ẩn tiền để xem chi tiết biểu đồ.',
  };
  // Do not mount charts, tooltips or financial accessibility text in privacy mode.
  if (isAmountsHidden) return <p data-no-translate="true" className="py-10 text-center text-xs text-zinc-400">{labels.hidden}</p>;
  if (!categories.length) return <p className="rounded-xl border border-dashed border-zinc-700 px-4 py-8 text-center text-xs text-zinc-400">{emptyLabel}</p>;

  const total = categories.reduce((sum, category) => sum + category.amount, 0);
  const data = categories.map((category, index) => ({
    ...category,
    key: category.name,
    name: category.isCustom ? category.name : localizeText(category.name, isEnglish ? 'en' : 'vi'),
    colour: index < CATEGORY_COLOURS ? `var(--chart-${index + 1})` : `var(--chart-more, hsl(${(index * 137.508) % 360}, 65%, 48%))`,
  }));
  const raised = data.find(row => row.key === active);
  const pages = Math.ceil(data.length / PAGE_SIZE);
  const currentPage = Math.min(page, pages - 1);
  const rows = data.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const percent = (value: number) => new Intl.NumberFormat(isEnglish ? 'en-US' : 'vi-VN', {
    style: 'percent', maximumFractionDigits: 1,
  }).format(total > 0 ? value / total : 0);
  const transactionCount = (count: number) => `${count} ${isEnglish && count === 1 ? 'transaction' : labels.transactions}`;

  return (
    <div data-no-translate="true">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span className="text-zinc-400">{totalLabel || labels.total}</span>
        <strong className="break-all font-mono text-sm text-white">{formatVND(total)}</strong>
      </div>
      <div role="img" aria-label={chartLabel} className="my-4">
        <DonutChart slices={data} active={raised ? raised.key : null} onActive={setActive}
          onOpen={onViewTransactions ? key => onViewTransactions(categories.find(category => category.name === key)!) : undefined}>
          {raised ? <>
            <span className="line-clamp-2 max-w-full break-words text-[11px] font-semibold leading-tight text-zinc-300">{raised.name}</span>
            <strong className="mt-1 text-xl font-black leading-tight text-white">{percent(raised.amount)}</strong>
            <span className="mt-0.5 whitespace-nowrap font-mono text-[11px] font-semibold text-zinc-200">{formatVND(raised.amount)}</span>
          </> : <>
            <strong className="text-2xl font-black leading-tight text-white">{data.length}</strong>
            <span className="text-[11px] text-zinc-400">{isEnglish && data.length === 1 ? 'category' : labels.categories}</span>
          </>}
        </DonutChart>
      </div>
      <p className="mb-4 flex min-h-8 items-center justify-center text-center text-[11px] text-zinc-400">{raised && onViewTransactions ? labels.open : basisLabel || labels.basis}</p>
      <ul aria-label={chartLabel} className="space-y-3">
        {rows.map(row => (
          <li key={row.key} onPointerEnter={event => { if (event.pointerType === 'mouse') setActive(row.key); }} onPointerLeave={event => { if (event.pointerType === 'mouse') setActive(null); }}
            className={'relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5 text-xs' + (onViewTransactions ? ' chart-row' : '')} data-active={active === row.key}>
              <span className="flex min-w-0 items-baseline gap-2 font-semibold text-zinc-200">
                <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: row.colour }} />
                <span className="break-words [overflow-wrap:anywhere]">{row.name}</span>
              </span>
              <strong className="shrink-0 text-right font-mono text-white">{formatVND(row.amount)}</strong>
            {onViewTransactions ? (
              <button type="button" onClick={() => onViewTransactions(categories.find(category => category.name === row.key)!)}
                aria-label={`${isEnglish ? 'View transactions' : 'Xem giao dịch'} · ${row.name}`}
                // The ::after covers the row, so the category name is clickable too.
                className="after:absolute after:inset-0 after:content-[''] ml-[18px] min-h-6 w-fit min-w-12 cursor-pointer rounded text-left text-[11px] leading-6 text-zinc-400 underline-offset-2 transition-colors hover:text-indigo-300 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2">
                {transactionCount(row.count)}
              </button>
            ) : <p className="ml-[18px] text-[11px] leading-6 text-zinc-400">{transactionCount(row.count)}</p>}
            <span className="text-right font-mono text-[10px] leading-6 text-zinc-400">{percent(row.amount)}</span>
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <nav aria-label={chartLabel} className="mt-4 flex items-center justify-between gap-2 border-t border-zinc-800 pt-3">
          <button type="button" aria-label={labels.previous} disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}
            className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-zinc-700 text-zinc-200 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <span aria-live="polite" className="text-center text-[11px] text-zinc-400">{labels.page} {currentPage + 1}/{pages} · {data.length} {labels.categories}</span>
          <button type="button" aria-label={labels.next} disabled={currentPage === pages - 1} onClick={() => setPage(currentPage + 1)}
            className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-zinc-700 text-zinc-200 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40">
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </nav>
      )}
    </div>
  );
}
