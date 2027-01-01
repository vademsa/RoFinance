import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CalendarCheck, Repeat } from 'lucide-react';
import type { DebtItem, Jar } from '../types';
import { buildDebt, debtPlanForm, validateDebtPlan, type DebtPlanError, type DebtPlanForm } from '../utils/debtPlan';
import { fundDebtsFirst, getMonthlyDebtNeed } from '../utils/debtFunding';
import { toLocalDateKey } from '../utils/monthlyCycle';
import { syncDebtPayments } from '../utils/debtPayments';
import { formatDateVI, formatVND } from '../utils/formatters';
import { CurrencyInput } from './CurrencyInput';
import { JarChanges } from './JarChanges';

const field = 'min-h-12 w-full min-w-0 rounded-xl border border-zinc-700 bg-[#1c1c20] px-3.5 text-base text-white focus:border-indigo-500 focus:outline-none';
const label = 'block text-sm font-bold text-zinc-200';
const ring = ' cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ';
const chip = (selected: boolean) => 'min-h-11 rounded-full border px-4 text-sm font-semibold transition-colors' + ring + (selected ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-zinc-700 text-zinc-300 hover:bg-zinc-800');

/** Asks about a debt in everyday words, then shows the payment and the jars it changes before saving. */
export function DebtForm({ debt, debts, jars, income, hidden, english, onSetIncome, onSave, onCancel }: {
  debt?: DebtItem; debts: DebtItem[]; jars: Jar[]; income: number; hidden: boolean; english: boolean;
  onSetIncome?: () => void; onSave: (debt: DebtItem, jars?: Jar[]) => void; onCancel?: () => void;
}) {
  const t = (vi: string, en: string) => english ? en : vi;
  const today = toLocalDateKey(new Date());
  const [id] = useState(() => debt?.id || `debt-${Date.now()}`);
  const [form, setForm] = useState(() => debtPlanForm(debt, today));
  const [hasInterest, setHasInterest] = useState(form.interestRate > 0);
  const [hasFee, setHasFee] = useState(form.fee > 0);
  const [error, setError] = useState<DebtPlanError | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.scrollIntoView({ block: 'start' }); heading.current?.focus({ preventScroll: true }); }, []);
  const change = (next: Partial<DebtPlanForm>) => { setForm((current) => ({ ...current, ...next })); setError(null); };
  const isMonthly = form.repayment === 'monthly';
  const effective: DebtPlanForm = { ...form, name: form.name.trim() || t('Khoản nợ', 'Debt'), interestRate: hasInterest ? form.interestRate : 0, fee: hasFee ? form.fee : 0 };
  const problem = validateDebtPlan(effective);
  const key = JSON.stringify(effective);
  const plan = useMemo(() => {
    if (problem) return null;
    const built = buildDebt(effective, id, debt);
    // What is already paid keeps counting while the terms of a debt change.
    const alreadyPaid = debt ? Math.max(0, debt.totalAmount - debt.remainingAmount) : 0;
    const preview = syncDebtPayments([{ ...built, paidBefore: alreadyPaid }], [])[0];
    const nextDebts = debt ? debts.map((item) => item.id === debt.id ? preview : item) : [...debts, preview];
    return { built, need: getMonthlyDebtNeed(nextDebts), funding: fundDebtsFirst(jars, nextDebts, income) };
  }, [key, problem, debts, jars, income]);
  const changesJars = Boolean(plan?.funding.jars?.some((jar) => Math.round(jar.percentage * 100) !== Math.round((jars.find((item) => item.id === jar.id)?.percentage || 0) * 100)));
  const showsJars = plan && (isMonthly || debt);
  const errors: Record<DebtPlanError, string> = {
    amount: t('Nhập số tiền nợ lớn hơn 0.', 'Enter a debt amount above 0.'), months: t('Số tháng từ 1 đến 600.', 'Enter 1 to 600 months.'),
    date: isMonthly ? t('Chọn ngày trả kỳ đầu.', 'Choose the first payment date.') : t('Ngày phải trả cần sau ngày vay.', 'The due date must be after the borrowing date.'),
    rate: t('Lãi suất chưa hợp lệ.', 'Enter a valid interest rate.'), fee: t('Phí không được lớn hơn số tiền nợ.', 'The fee cannot exceed the debt.') };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!plan) { setError(problem); return; }
    onSave(plan.built, showsJars && changesJars ? plan.funding.jars : undefined);
  };
  const choice = (name: 'repayment', value: DebtPlanForm['repayment'], icon: ReactNode, title: string, note: string) => <label
    className={'flex cursor-pointer items-start gap-3 rounded-2xl border p-4 focus-within:ring-2 focus-within:ring-indigo-500 ' + (form[name] === value ? 'border-indigo-500 bg-indigo-500/10' : 'border-zinc-700 hover:bg-zinc-800')}>
    <input type="radio" name="debt-repayment" value={value} checked={form[name] === value} onChange={() => change({ [name]: value })} className="sr-only" />
    <span className="mt-0.5 shrink-0 text-indigo-300">{icon}</span>
    <span className="min-w-0"><strong className="block text-sm text-white">{title}</strong><span className="mt-0.5 block text-xs leading-relaxed text-zinc-400">{note}</span></span></label>;
  const toggle = (checked: boolean, onToggle: (checked: boolean) => void, text: string) => <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-bold text-zinc-200">
    <input type="checkbox" checked={checked} onChange={(event) => { onToggle(event.target.checked); setError(null); }} className="h-5 w-5 accent-indigo-600" />{text}</label>;
  const date = (inputId: string, text: string, value: string, set: (value: string) => void, min?: string) => <div className="space-y-1.5">
    <label htmlFor={inputId} className={label}>{text}</label>
    <input id={inputId} type="date" required value={value} min={min} onChange={(event) => set(event.target.value)} className={field} /></div>;
  const decimal = (text: string) => { const value = Number(text.replace(',', '.')); return Number.isFinite(value) ? value : 0; };

  return <form data-debt-form data-no-translate="true" onSubmit={submit} noValidate className="space-y-5 rounded-2xl border border-zinc-700 bg-[#121214] p-4 sm:p-5">
    <h3 ref={heading} tabIndex={-1} className="text-base font-black text-white outline-none">{debt ? t('Sửa khoản nợ', 'Edit debt') : t('Thêm khoản nợ', 'Add a debt')}</h3>

    <div className="space-y-2">
      <label htmlFor="debt-name" className={label}>{t('Nợ gì?', 'What is it for?')}</label>
      <input id="debt-name" type="text" maxLength={100} value={form.name} onChange={(event) => change({ name: event.target.value })} placeholder={t('VD: Trả góp điện thoại', 'E.g. Phone instalments')} className={field} />
      {!debt && <div className="flex flex-wrap gap-2">{[t('Trả góp', 'Instalments'), t('Thẻ tín dụng', 'Credit card'), t('Vay ngân hàng', 'Bank loan'), t('Mượn người quen', 'Borrowed from someone')].map((name) =>
        <button key={name} type="button" aria-pressed={form.name === name} onClick={() => change({ name })} className={chip(form.name === name)}>{name}</button>)}</div>}
    </div>

    <div className="space-y-1.5">
      <label htmlFor="debt-amount" className={label}>{t('Số tiền nợ', 'Amount owed')}</label>
      <CurrencyInput id="debt-amount" required value={form.amount || ''} onValueChange={(value) => change({ amount: value || 0 })} hideAmount={hidden} placeholder="0" className={field + ' text-2xl font-black tabular-nums'} />
      <p className="text-xs leading-relaxed text-zinc-400">{t('Nếu ngân hàng đã báo tổng phải trả gồm cả lãi và phí, nhập tổng đó rồi bỏ qua hai mục lãi, phí bên dưới.', 'If the bank gave you a total that includes interest and fees, enter it and skip both below.')}</p>
    </div>

    <fieldset className="space-y-2"><legend className={label + ' mb-2'}>{t('Bạn trả thế nào?', 'How do you pay it back?')}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {choice('repayment', 'monthly', <Repeat size={20} aria-hidden="true" />, t('Trả dần mỗi tháng', 'Every month'), t('App giữ sẵn tiền trả trong hũ Trả nợ.', 'The app reserves the payment in your debt jar.'))}
        {choice('repayment', 'once', <CalendarCheck size={20} aria-hidden="true" />, t('Trả một lần vào cuối', 'Once, at the end'), t('Không giữ tiền mỗi tháng, app ghi rõ ngày phải trả.', 'Nothing is reserved monthly; you see the due date.'))}
      </div></fieldset>

    {isMonthly ? <>
      <div className="space-y-2"><label htmlFor="debt-months" className={label}>{t('Trả trong bao nhiêu tháng?', 'For how many months?')}</label>
        <div className="flex flex-wrap items-center gap-2">
          <input id="debt-months" required inputMode="numeric" value={form.months || ''} onChange={(event) => change({ months: Number(event.target.value.replace(/\D/g, '').slice(0, 3)) })} className={field + ' !w-20 text-center font-bold'} />
          {[3, 6, 12, 24].map((months) => <button key={months} type="button" aria-pressed={form.months === months} onClick={() => change({ months })} className={chip(form.months === months)}>{months}</button>)}
        </div></div>
      <div>{date('debt-first-date', t('Ngày trả kỳ đầu tiên', 'First payment date'), form.firstDate, (firstDate) => change({ firstDate }))}
        <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">{t('Nợ đang trả dở thì chọn đúng ngày kỳ đầu trong quá khứ, sau khi lưu app sẽ hỏi bạn đã trả mấy kỳ.', 'Already paying? Choose the real first date; after saving, the app asks how much you have paid.')}</p></div>
    </> : <div className="grid gap-4 sm:grid-cols-2">
      {date('debt-borrowed-date', t('Ngày vay', 'Borrowed on'), form.borrowedDate, (borrowedDate) => change({ borrowedDate }))}
      {date('debt-due-date', t('Ngày phải trả', 'Due on'), form.dueDate, (dueDate) => change({ dueDate }), form.borrowedDate)}
    </div>}

    <div className="space-y-1">
      {toggle(hasInterest, setHasInterest, t('Có lãi suất', 'It has interest'))}
      {hasInterest && <div className="space-y-1.5 pb-2"><div className="flex flex-wrap gap-2 [&>input]:w-28 [&>input]:flex-1">
        <DecimalInput id="debt-rate" ariaLabel={t('Lãi suất (%)', 'Interest rate (%)')} value={form.interestRate} parse={decimal} onChange={(interestRate) => change({ interestRate })} />
        {(['annual', 'monthly'] as const).map((period) => <button key={period} type="button" aria-pressed={form.interestRatePeriod === period} onClick={() => change({ interestRatePeriod: period })} className={chip(form.interestRatePeriod === period) + ' shrink-0'}>{period === 'annual' ? t('%/năm', '%/year') : t('%/tháng', '%/month')}</button>)}
      </div><p className="text-xs leading-relaxed text-zinc-400">{t('Tính lãi trên số nợ ban đầu. Ngân hàng tính kiểu khác thì nhập tổng phải trả ở trên.', 'Interest is charged on the original amount. If your bank does it differently, enter the total above instead.')}</p></div>}
      {toggle(hasFee, setHasFee, t('Có phí', 'It has a fee'))}
      {hasFee && <div className="space-y-2 pb-2"><div className="flex flex-wrap gap-2 [&>input]:w-28 [&>input]:flex-1">
        {form.feeUnit === 'percent' ? <DecimalInput id="debt-fee" ariaLabel={t('Phí (%)', 'Fee (%)')} value={form.fee} parse={decimal} onChange={(fee) => change({ fee })} />
          : <CurrencyInput id="debt-fee" aria-label={t('Số tiền phí', 'Fee amount')} value={form.fee || ''} onValueChange={(value) => change({ fee: value || 0 })} hideAmount={hidden} placeholder="0" className={field} />}
        {(['amount', 'percent'] as const).map((unit) => <button key={unit} type="button" aria-pressed={form.feeUnit === unit} onClick={() => unit !== form.feeUnit && change({ feeUnit: unit, fee: 0 })} className={chip(form.feeUnit === unit) + ' shrink-0'}>{unit === 'amount' ? t('Số tiền', 'Amount') : '%'}</button>)}
      </div>
      {isMonthly && <div className="flex flex-wrap gap-2">{(['distributed', 'upfront'] as const).map((mode) => <button key={mode} type="button" aria-pressed={form.feeMode === mode} onClick={() => change({ feeMode: mode })} className={chip(form.feeMode === mode)}>{mode === 'distributed' ? t('Chia đều các tháng', 'Spread over the months') : t('Thu hết ở kỳ đầu', 'All in the first payment')}</button>)}</div>}</div>}
    </div>

    {plan && <section data-debt-summary aria-label={t('Kết quả', 'Result')} className="space-y-3 border-t border-zinc-800 pt-4">
      <div><p className="text-sm text-zinc-400">{isMonthly ? t('Mỗi tháng trả', 'Monthly payment') : t(`Trả một lần ngày ${formatDateVI(plan.built.endMonth)}`, `One payment on ${formatDateVI(plan.built.endMonth)}`)}</p>
        <p data-debt-payment className="text-3xl font-black tabular-nums text-white">{formatVND(isMonthly ? plan.built.monthlyPayment : plan.built.totalAmount, hidden)}</p>
        <p className="mt-1 text-sm leading-relaxed text-zinc-400">{[
          isMonthly && t(`Tổng ${formatVND(plan.built.totalAmount, hidden)}, xong ngày ${formatDateVI(plan.built.endMonth)}`, `${formatVND(plan.built.totalAmount, hidden)} in total, done on ${formatDateVI(plan.built.endMonth)}`),
          plan.built.interestAmount! > 0 && t(`lãi ${formatVND(plan.built.interestAmount!, hidden)}`, `interest ${formatVND(plan.built.interestAmount!, hidden)}`),
          plan.built.conversionFee! > 0 && t(`phí ${formatVND(plan.built.conversionFee!, hidden)}`, `fee ${formatVND(plan.built.conversionFee!, hidden)}`)].filter(Boolean).join(' · ')}</p></div>
      {showsJars && <div className="space-y-2"><h4 className="text-sm font-bold text-zinc-200">{t('Các hũ sẽ đổi như sau', 'How your jars change')}</h4>
        <JarChanges jars={jars} funding={plan.funding} need={plan.need} income={income} hidden={hidden} english={english} onSetIncome={onSetIncome} /></div>}
    </section>}

    {error && <p role="alert" className="text-sm font-semibold text-rose-400">{errors[error]}</p>}
    <div className="flex gap-2">
      {onCancel && <button type="button" onClick={onCancel} className={'min-h-12 rounded-2xl px-4 text-sm font-bold text-zinc-300 hover:bg-zinc-800' + ring}>{t('Hủy', 'Cancel')}</button>}
      <button type="submit" className={'min-h-12 flex-1 rounded-2xl bg-indigo-600 px-5 text-base font-bold text-white hover:bg-indigo-500' + ring}>{showsJars && changesJars ? t('Lưu và chia lại hũ', 'Save and adjust jars') : t('Lưu khoản nợ', 'Save debt')}</button>
    </div>
  </form>;
}

/** Keeps what is being typed, so "1," and "1.0" survive until the number is complete. */
function DecimalInput({ id, ariaLabel, value, parse, onChange }: { id: string; ariaLabel: string; value: number; parse: (text: string) => number; onChange: (value: number) => void }) {
  const [text, setText] = useState(value ? String(value) : '');
  return <input id={id} aria-label={ariaLabel} inputMode="decimal" placeholder="0" value={text} className={field}
    onChange={(event) => { const next = event.target.value.replace(/[^\d.,]/g, '').slice(0, 8); setText(next); onChange(parse(next)); }} />;
}
