import { ChevronDown, PiggyBank } from 'lucide-react';
import type { SafetyInvestment } from '../types';
import { getRuntimePreferences } from '../lib/preferences';
import { formatVND } from '../utils/formatters';
import { getSafetyFundPrincipal, getSafetyInvestmentRemaining, groupSafetyProducts } from '../utils/safetyInvestments';

export function SafetyFundSummary({ investments, onUpdate, hidden }: {
  investments: SafetyInvestment[]; onUpdate?: (item: SafetyInvestment) => void; hidden: boolean;
}) {
  const en = getRuntimePreferences().language === 'en';
  const t = (vi: string, english: string) => en ? english : vi;
  const amount = (group: SafetyInvestment[]) => formatVND(group.reduce((sum, item) => sum + getSafetyInvestmentRemaining(item), 0), hidden);
  const selected = investments.filter(item => item.includedInSafetyFund);
  // A row of its own: sharing one with the jar's buttons used to break the amount in two.
  return <details data-no-translate="true" data-safety-fund-summary className="group/savings order-last min-w-0 basis-full rounded-xl border border-cyan-500/30 bg-cyan-500/10">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-1.5 rounded-xl px-3 py-1 text-[11px] font-bold text-cyan-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 [&::-webkit-details-marker]:hidden">
      <span className="flex items-center gap-1.5 whitespace-nowrap text-xs"><PiggyBank className="h-4 w-4 shrink-0" aria-hidden="true"/>{t('Tiết kiệm', 'Savings')}</span>
      <span data-safety-fund-total className="ml-auto whitespace-nowrap pl-2 text-sm font-black tabular-nums text-white">{formatVND(getSafetyFundPrincipal(investments), hidden)}</span>
      <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open/savings:rotate-180" aria-hidden="true"/>
    </summary>
    <div className="border-t border-cyan-500/20 px-3 py-2">
      <p className="text-[11px] leading-relaxed text-zinc-400">{t('Vốn còn lại trong các sản phẩm đã chọn. Không cộng hạn mức hũ hoặc lãi dự kiến.', 'Remaining principal in selected products. Excludes jar limits and projected interest.')}</p>
      {!onUpdate && <div className="max-h-48 overflow-y-auto">{groupSafetyProducts(selected).map(group => <div key={group[0].id} className="mt-2 flex justify-between gap-2 text-[11px] text-zinc-200"><span className="min-w-0 break-words">{group[0].providerName} · {group[0].productName}</span><span className="shrink-0 font-mono">{amount(group)}</span></div>)}</div>}
      {onUpdate && investments.length === 0 && <p className="mt-2 text-xs text-zinc-400">{t('Thêm sản phẩm tại Đầu tư → Quỹ An Toàn Sinh Lãi.', 'Add products under Investments → Safety Fund.')}</p>}
      {onUpdate && <div className="max-h-56 overflow-y-auto">{groupSafetyProducts(investments).map(group => <label key={group[0].id} className="flex min-h-11 cursor-pointer items-center gap-2 text-xs text-zinc-200">
        <input type="checkbox" checked={group.every(item => item.includedInSafetyFund === true)}
          ref={input => { if (input) input.indeterminate = group.some(item => item.includedInSafetyFund === true) && !group.every(item => item.includedInSafetyFund === true); }}
          onChange={event => { const included = event.target.checked; group.forEach(item => onUpdate({ ...item, includedInSafetyFund: included })); }} />
        <span className="min-w-0 flex-1 break-words">{group[0].providerName} · {group[0].productName}</span><span aria-hidden="true" className="shrink-0 font-mono text-[11px] text-zinc-400">{amount(group)}</span>
      </label>)}</div>}
    </div>
  </details>;
}
