import { useEffect, useRef, useState, type FormEvent } from 'react';
import { JAR_PLAN_DEFINITIONS, type JarPlanDefinition } from '../constants/jarPlans';
import { normalizeResetDay } from '../utils/monthlyCycle';
import { CurrencyInput } from './CurrencyInput';
import { localizeText } from './TranslationLayer';

interface WelcomeSetupProps {
  language: 'vi' | 'en';
  onFinish: (setup: { income: number; resetDay: number; plan: JarPlanDefinition }) => void;
  onSkip: () => void;
}

const primary = 'min-h-12 flex-1 cursor-pointer rounded-2xl bg-indigo-600 px-5 text-base font-bold text-white hover:bg-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400';
const quiet = 'min-h-12 cursor-pointer rounded-2xl px-4 text-sm font-bold text-zinc-300 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';

/** Three questions, then the overview already shows a useful number. */
export function WelcomeSetup({ language, onFinish, onSkip }: WelcomeSetupProps) {
  const t = (vi: string, en: string) => language === 'en' ? en : vi;
  const [step, setStep] = useState(0);
  const [income, setIncome] = useState(0);
  const [resetDay, setResetDay] = useState('1');
  const [planId, setPlanId] = useState(JAR_PLAN_DEFINITIONS[0].id);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [step]);
  const titles = [t('Mỗi tháng bạn nhận khoảng bao nhiêu?', 'How much do you receive each month?'),
    t('Bạn thường nhận lương ngày mấy?', 'Which day are you usually paid?'), t('Bạn đang ở giai đoạn nào?', 'What describes you best?')];
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (step === 0 && income <= 0) { setError(t('Nhập số tiền lớn hơn 0, hoặc chọn Để sau.', 'Enter an amount above 0, or choose Later.')); return; }
    if (step === 1 && !(Number(resetDay) >= 1 && Number(resetDay) <= 31)) { setError(t('Chọn ngày từ 1 đến 31.', 'Choose a day from 1 to 31.')); return; }
    setError('');
    if (step < 2) setStep(step + 1);
    else onFinish({ income, resetDay: normalizeResetDay(Number(resetDay)), plan: JAR_PLAN_DEFINITIONS.find((plan) => plan.id === planId)! });
  };
  return <div data-no-translate="true" className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#09090b] p-4 sm:items-center">
    <form role="dialog" aria-modal="true" aria-labelledby="welcome-title" onSubmit={submit} noValidate className="w-full max-w-lg rounded-3xl border border-zinc-800 bg-[#121214] p-6 text-zinc-100 sm:p-8">
      <p className="text-sm font-semibold text-indigo-300">{t(`Bước ${step + 1} / 3`, `Step ${step + 1} of 3`)}</p>
      <h1 id="welcome-title" ref={heading} tabIndex={-1} className="mt-2 text-2xl font-black leading-tight text-white outline-none">{titles[step]}</h1>
      <div className="mt-6">
        {step === 0 && <><CurrencyInput id="welcome-income" aria-label={titles[0]} value={income} onValueChange={(value) => { setIncome(value === '' ? 0 : value); setError(''); }} placeholder="0"
          className="w-full rounded-2xl border border-zinc-700 bg-[#121214] px-4 py-4 text-3xl font-black tabular-nums text-white outline-none focus:border-indigo-500"/>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400">{t('Ước lượng cũng được, bạn sửa lại lúc nào cũng được.', 'An estimate is fine. You can change it any time.')}</p></>}
        {step === 1 && <><input aria-label={titles[1]} type="number" inputMode="numeric" min={1} max={31} value={resetDay} onChange={(event) => { setResetDay(event.target.value.replace(/\D/g, '').slice(0, 2)); setError(''); }}
          className="w-28 rounded-2xl border border-zinc-700 bg-[#121214] px-4 py-4 text-center text-3xl font-black text-white outline-none focus:border-indigo-500"/>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400">{t('App tính chi tiêu từ ngày này đến trước ngày này tháng sau.', 'Spending is counted from this day until the same day next month.')}</p></>}
        {step === 2 && <div role="radiogroup" aria-labelledby="welcome-title" className="space-y-2">{JAR_PLAN_DEFINITIONS.map((plan) => <label key={plan.id}
          className={'flex cursor-pointer gap-3 rounded-2xl border p-4 ' + (planId === plan.id ? 'border-indigo-500 bg-indigo-500/10' : 'border-zinc-700')}>
          <input type="radio" name="welcome-plan" value={plan.id} checked={planId === plan.id} onChange={() => setPlanId(plan.id)} className="mt-1 h-4 w-4 accent-indigo-600"/>
          <span className="min-w-0"><strong className="block text-sm text-white">{localizeText(plan.name, language)}</strong><span className="mt-1 block text-xs leading-relaxed text-zinc-400">{localizeText(plan.suitableFor, language)}</span></span></label>)}</div>}
        {error && <p role="alert" className="mt-3 text-sm font-semibold text-rose-400">{error}</p>}
      </div>
      <div className="mt-8 flex items-center gap-2">
        {step > 0 ? <button type="button" className={quiet} onClick={() => { setError(''); setStep(step - 1); }}>{t('Quay lại', 'Back')}</button>
          : <button type="button" className={quiet} onClick={onSkip}>{t('Để sau', 'Later')}</button>}
        <button type="submit" className={primary}>{step < 2 ? t('Tiếp tục', 'Continue') : t('Bắt đầu dùng', 'Start')}</button>
      </div>
    </form>
  </div>;
}
