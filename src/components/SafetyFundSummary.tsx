import type { SafetyInvestment } from '../types';
import { getRuntimePreferences } from '../lib/preferences';
import { formatVND } from '../utils/formatters';
import { getSafetyFundPrincipal, getSafetyInvestmentRemaining, groupSafetyProducts } from '../utils/safetyInvestments';

export function SafetyFundSummary({ investments, onUpdate, hidden }: {
  investments: SafetyInvestment[]; onUpdate?: (item: SafetyInvestment) => void; hidden: boolean;
}) {
  const en = getRuntimePreferences().language === 'en';
  const t = (vi: string, english: string) => en ? english : vi;
  const selected = investments.filter(item => item.includedInSafetyFund);
  return <section data-no-translate="true" data-safety-fund-summary className="rounded-2xl border border-cyan-500/30 bg-cyan-500/10 p-4">
    <p className="text-xs font-bold text-cyan-300">{t('Tổng tiền tiết kiệm', 'Total savings principal')}</p>
    <p data-safety-fund-total className="mt-1 break-words font-mono text-xl font-black text-white">{formatVND(getSafetyFundPrincipal(investments), hidden)}</p>
    <p className="mt-2 text-[11px] text-zinc-400">{t('Vốn còn lại trong các sản phẩm đã chọn. Không cộng hạn mức hũ hoặc lãi dự kiến.', 'Remaining principal in selected products. Excludes jar limits and projected interest.')}</p>
    <div className="max-h-48 overflow-y-auto">{groupSafetyProducts(selected).map(group => <div key={group[0].id} className="mt-2 flex justify-between gap-2 text-[11px] text-zinc-200"><span className="min-w-0 break-words">{group[0].providerName} · {group[0].productName}</span><span className="shrink-0 font-mono">{formatVND(group.reduce((sum, item) => sum + getSafetyInvestmentRemaining(item), 0), hidden)}</span></div>)}</div>
    {onUpdate && <details className="mt-3 border-t border-cyan-500/20 pt-2"><summary className="min-h-11 cursor-pointer py-3 text-xs font-bold text-cyan-300">{t('Chọn sản phẩm tiết kiệm', 'Choose savings products')}</summary>
      {investments.length === 0 && <p className="text-xs text-zinc-400">{t('Thêm sản phẩm tại Đầu tư → Quỹ An Toàn Sinh Lãi.', 'Add products under Investments → Safety Fund.')}</p>}
      {groupSafetyProducts(investments).map(group => <label key={group[0].id} className="flex min-h-11 cursor-pointer items-center gap-2 py-2 text-xs text-zinc-200">
        <input type="checkbox" checked={group.every(item => item.includedInSafetyFund === true)}
          ref={input => { if (input) input.indeterminate = group.some(item => item.includedInSafetyFund === true) && !group.every(item => item.includedInSafetyFund === true); }}
          onChange={event => { const included = event.target.checked; group.forEach(item => onUpdate({ ...item, includedInSafetyFund: included })); }} />
        <span>{group[0].providerName} · {group[0].productName}</span>
      </label>)}
    </details>}
  </section>;
}
