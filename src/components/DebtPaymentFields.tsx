import React from 'react';
import { Check } from 'lucide-react';
import type { DebtItem } from '../types';
import type { DebtChoice, DebtPayment } from '../utils/debtPayments';
import { formatVND } from '../utils/formatters';
import { CurrencyInput } from './CurrencyInput';

/** Chooses which debts an expense pays. `debts` hold what was left before this entry. */
export function DebtPaymentFields({ debts, amount, choices, payments, error, hidden, english, onChange }: {
  debts: DebtItem[]; amount: number; choices: DebtChoice[]; payments: DebtPayment[]; error: string;
  hidden: boolean; english: boolean; onChange: (choices: DebtChoice[]) => void;
}) {
  const t = (vi: string, en: string) => english ? en : vi;
  const linkedTotal = payments.reduce((total, payment) => total + payment.amount, 0);
  const rest = amount - linkedTotal;
  return <fieldset data-debt-payments data-no-translate="true" className="space-y-2 rounded-2xl border border-zinc-800 bg-[#121214] p-3.5">
    <legend className="sr-only">{t('Trừ vào khoản nợ', 'Pays down debt')}</legend>
    <p className="text-sm font-bold text-zinc-200" aria-hidden="true">{t('Trừ vào khoản nợ', 'Pays down debt')}</p>
    {debts.map((debt) => {
      const choice = choices.find((item) => item.debtId === debt.id);
      const share = payments.find((item) => item.debtId === debt.id)?.amount || 0;
      return <div key={debt.id} data-debt-choice={debt.id} className={`rounded-xl border ${choice ? 'border-indigo-500/50 bg-indigo-500/10' : 'border-zinc-800'}`}>
        <button type="button" role="checkbox" aria-checked={Boolean(choice)} aria-label={debt.name}
          onClick={() => onChange(choice ? choices.filter((item) => item !== choice) : [...choices, { debtId: debt.id }])}
          className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
          <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border ${choice ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-zinc-600'}`}>{choice && <Check className="h-3.5 w-3.5" aria-hidden="true" />}</span>
          <span className="min-w-0 flex-1">
            <span className="block break-words text-sm font-semibold text-zinc-200">{debt.name}</span>
            <span className="block text-xs text-zinc-400">{t('Còn nợ', 'Owed')} {formatVND(debt.remainingAmount, hidden)}
              {share > 0 && <> → <strong className="text-zinc-200">{formatVND(Math.max(0, debt.remainingAmount - share), hidden)}</strong></>}</span>
          </span>
        </button>
        {choice && !hidden && amount > 0 && <div className="flex items-center gap-3 px-3 pb-3">
          <span className="shrink-0 text-xs text-zinc-400">{t('Trừ', 'Deduct')}</span>
          <CurrencyInput value={choice.amount ?? share} aria-label={`${t('Số tiền trừ vào', 'Amount deducted from')} ${debt.name}`}
            onValueChange={(value) => onChange(choices.map((item) => item === choice ? { debtId: debt.id, amount: value || 0 } : item))}
            className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-700 bg-[#1c1c20] px-3 font-mono text-sm font-bold text-white focus:border-indigo-500 focus:outline-none" />
        </div>}
      </div>;
    })}
    {error ? <p role="alert" className="text-xs font-semibold text-rose-400">{error}</p>
      : choices.length === 0 ? <p className="text-xs text-zinc-400">{t('Chọn khoản nợ được trả để số còn nợ giảm theo.', 'Choose the debt being paid so its balance goes down.')}</p>
      : rest > 0 && amount > 0 ? <p className="text-xs text-zinc-400">{formatVND(rest, hidden)} {t('còn lại không trừ vào khoản nợ nào.', 'is not deducted from any debt.')}</p> : null}
  </fieldset>;
}
