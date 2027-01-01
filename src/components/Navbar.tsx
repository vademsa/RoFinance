import React, { useEffect, useRef, useState } from 'react';
import { useNavigationState } from '../hooks/useNavigationState';
import { createPortal } from 'react-dom';
import { BrandLogo } from './BrandLogo';
import {
  PieChart,
  Coins,
  Settings2,
  CalendarClock,
  Moon,
  Sun,
  X,
  Wallet,
  ReceiptText,
  Smile,
  House,
  Layers,
  Eye,
  EyeOff,
  Plus,
  Sparkles,
} from 'lucide-react';
import type { AppPreferences, AppTheme } from '../lib/preferences';
import { lookOf } from '../lib/theme';
import { isNativeApp, type AuthUser } from '@platform';
import {
  formatCycleDate,
  getFinancialCycleStart,
  getNextFinancialCycleStart,
  normalizeResetDay,
} from '../utils/monthlyCycle';

interface NavbarProps {
  activeTab: 'jars' | 'transactions' | 'crypto' | 'analytics' | 'character';
  setActiveTab: (tab: 'jars' | 'transactions' | 'crypto' | 'analytics' | 'character') => void;
  onOpenAuthModal?: () => void;
  user?: AuthUser | null;
  preferences: AppPreferences;
  onPreferencesChange: (preferences: AppPreferences) => void;
  isAmountsHidden?: boolean;
  onToggleHideAmounts?: () => void;
  onOpenBankNotices?: () => void;
  onOpenStorage?: () => void;
  /** Phone app only: these replace the buttons that would float over the page. */
  onAdd?: () => void;
  onManageJars?: () => void;
  isManagingJars?: boolean;
  onOpenAI?: () => void;
  aiButtonRef?: React.Ref<HTMLButtonElement>;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  onOpenAuthModal,
  user,
  preferences,
  onPreferencesChange,
  isAmountsHidden = false,
  onToggleHideAmounts,
  onOpenBankNotices,
  onOpenStorage,
  onAdd,
  onManageJars,
  isManagingJars = false,
  onOpenAI,
  aiButtonRef,
}) => {
  const isSimple = preferences.experience === 'simple';
  const [isSettingsOpen, setIsSettingsOpen] = useNavigationState('overlay.settings', false);
  const [resolvedTheme, setResolvedTheme] = useState<'dark' | 'light'>(() =>
    lookOf(preferences.theme, window.matchMedia('(prefers-color-scheme: light)').matches).base
  );
  const [resetDayDraft, setResetDayDraft] = useState(String(preferences.monthlyResetDay));
  const settingsCloseRef = useRef<HTMLButtonElement>(null);
  const draftResetDay = normalizeResetDay(Number(resetDayDraft));
  const nextResetDate = getNextFinancialCycleStart(
    getFinancialCycleStart(new Date(), draftResetDay),
    draftResetDay,
  );

  useEffect(() => {
    if (!isSettingsOpen) return;
    setResetDayDraft(String(preferences.monthlyResetDay));
    settingsCloseRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsSettingsOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSettingsOpen, preferences.monthlyResetDay]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const updateResolvedTheme = () => setResolvedTheme(
      lookOf(preferences.theme, media.matches).base
    );
    updateResolvedTheme();
    media.addEventListener('change', updateResolvedTheme);
    return () => media.removeEventListener('change', updateResolvedTheme);
  }, [preferences.theme]);

  const toggleTheme = () => onPreferencesChange({
    ...preferences,
    theme: resolvedTheme === 'light' ? 'dark' : 'light',
  });
  return (
    <header data-ui="app-header" className={`${isNativeApp ? 'mobile-safe-header relative shrink-0 border-b border-zinc-800 bg-[#121214] px-3 ' : 'sticky top-0 bg-[#09090b]/90 backdrop-blur-md pt-2 sm:pt-4 px-2 sm:px-6 lg:px-8 '}z-30 text-zinc-100`}>
      <div className="max-w-7xl mx-auto">
        <div className={`flex items-center justify-between ${isNativeApp ? 'pb-2' : 'bg-[#121214] border border-zinc-800 rounded-2xl sm:rounded-3xl px-3 sm:px-6 py-2.5 sm:py-3.5 shadow-xl'}`}>
          {/* Logo & Brand */}
          <div className="flex min-w-0 shrink items-center">
            <BrandLogo className="h-10 w-10 shrink-0 min-[480px]:hidden"/>
            <div className="hidden min-[480px]:block">
              <div className="w-40 px-2 py-1 sm:w-44">
                <BrandLogo variant="wordmark" className="h-9 w-full"/>
              </div>
              <p className="max-w-44 truncate text-xs text-zinc-400 hidden sm:block">
                {user ? (
                  <>Xin chào, <span data-no-translate="true">{user.displayName}</span></>
                ) : 'Quản lý dòng tiền & Đầu tư'}
              </p>
            </div>
          </div>

          {/* Navigation Tabs */}
          {!isNativeApp && <div className="hidden lg:flex items-center space-x-1 bg-[#1c1c20] p-1 rounded-2xl border border-zinc-800">
            <button
              onClick={() => setActiveTab('jars')}
              className={`px-4 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                activeTab === 'jars'
                  ? 'nav-tab-active'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
              }`}
            >
              <span data-no-translate="true">{preferences.language === 'en' ? 'Overview' : 'Tổng quan'}</span>
            </button>
            <button
              onClick={() => setActiveTab('transactions')}
              className={`px-4 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                activeTab === 'transactions'
                  ? 'nav-tab-active'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
              }`}
            >
              <span data-no-translate="true">{preferences.language === 'en' ? 'Transactions' : 'Giao dịch'}</span>
            </button>
            {!isSimple && <button
              onClick={() => setActiveTab('crypto')}
              className={`px-4 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center space-x-1.5 ${
                activeTab === 'crypto'
                  ? 'nav-tab-active nav-tab-amber font-bold'
                  : 'text-amber-400/90 hover:text-amber-300 hover:bg-zinc-800/60'
              }`}
            >
              <Coins className="w-3.5 h-3.5" />
              <span>Đầu Tư</span>
            </button>}
            <button
              onClick={() => setActiveTab('analytics')}
              className={`px-4 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center space-x-1.5 ${
                activeTab === 'analytics'
                  ? 'nav-tab-active'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
              }`}
            >
              <PieChart className="w-3.5 h-3.5" />
              <span>Thống Kê</span>
            </button>
          </div>}

          <div className="ml-auto flex shrink-0 items-center gap-2 md:ml-2">
            {onToggleHideAmounts && <button type="button" onClick={onToggleHideAmounts} data-no-translate="true"
              aria-label={preferences.language === 'en' ? isAmountsHidden ? 'Show all amounts' : 'Hide all amounts' : isAmountsHidden ? 'Hiển thị toàn bộ số tiền' : 'Ẩn toàn bộ số tiền'}
              className="group relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-zinc-800 bg-[#1c1c20] text-zinc-400 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
              {isAmountsHidden ? <EyeOff size={16} aria-hidden="true"/> : <Eye size={16} aria-hidden="true"/>}
              <HeaderTooltip label={preferences.language === 'en' ? isAmountsHidden ? 'Show amounts' : 'Hide amounts' : isAmountsHidden ? 'Hiện tiền' : 'Ẩn tiền'}/>
            </button>}
            {user && !isSimple && <button type="button" onClick={() => setActiveTab('character')}
              aria-label={preferences.language === 'en' ? 'Character profile' : 'Hồ sơ nhân vật'}
              className={`group relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${activeTab === 'character' ? 'border-indigo-500 bg-indigo-500/15 text-indigo-300' : 'border-zinc-800 bg-[#1c1c20] text-zinc-400 hover:text-white'}`}>
              <Smile className="h-4 w-4"/><HeaderTooltip label={preferences.language === 'en' ? 'Character profile' : 'Hồ sơ nhân vật'}/>
            </button>}
            {onOpenAI && <button ref={aiButtonRef} type="button" onClick={onOpenAI} data-no-translate="true"
              aria-label={preferences.language === 'en' ? 'Open AI financial assistant' : 'Mở trợ lý tài chính AI'}
              className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-indigo-500/40 bg-indigo-500/15 text-indigo-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
              <Sparkles className="h-4 w-4" aria-hidden="true"/>
            </button>}
            {/* The phone header is narrow; the theme is also in Settings. */}
            {!isNativeApp && <button
              type="button"
              onClick={toggleTheme}
              className="group relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-zinc-800 bg-[#1c1c20] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/60"
              aria-label={resolvedTheme === 'light' ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'}
            >
              {resolvedTheme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
              <HeaderTooltip label={resolvedTheme === 'light' ? 'Giao diện tối' : 'Giao diện sáng'} />
            </button>}

            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              className="group relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-zinc-800 bg-[#1c1c20] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/60"
              aria-label="Cài đặt hiển thị"
            >
              <Settings2 className="w-4 h-4" />
              <HeaderTooltip label="Cài đặt" />
            </button>

            {onOpenAuthModal && (
              <ProfileAction user={user} language={preferences.language} onClick={onOpenAuthModal} />
            )}
          </div>
        </div>

        {isNativeApp ? createPortal(<nav aria-label="Điều hướng chính" className={`mobile-bottom-nav fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 gap-1 border-t border-zinc-800 bg-[#121214]/95 px-2 pt-2 text-[11px] font-semibold shadow-2xl backdrop-blur-lg`}>
          {([
            ['jars', House, preferences.language === 'en' ? 'Overview' : 'Tổng quan'],
            ['transactions', ReceiptText, preferences.language === 'en' ? 'Transactions' : 'Giao dịch'],
            // Five places in both modes keep the add button in the exact middle.
            isSimple ? ['manage', Layers, preferences.language === 'en' ? 'Jars' : 'Hũ'] as const
              : ['crypto', Coins, preferences.language === 'en' ? 'Investments' : 'Đầu tư'] as const,
            ['analytics', PieChart, preferences.language === 'en' ? 'Analytics' : 'Thống kê'],
          ] as const).map(([tab, Icon, label]) => {
            const active = tab === 'manage' ? activeTab === 'jars' && isManagingJars : activeTab === tab && !(isSimple && tab === 'jars' && isManagingJars);
            return <React.Fragment key={tab}><button
              type="button"
              onClick={() => tab === 'manage' ? onManageJars?.() : setActiveTab(tab)}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-12 cursor-pointer flex-col items-center justify-center gap-1 whitespace-nowrap rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-indigo-400 ${active ? 'font-extrabold text-indigo-300' : 'text-zinc-400'}`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span data-no-translate="true">{label}</span>
            </button>
            {tab === 'transactions' && <button type="button" onClick={onAdd} data-no-translate="true"
              aria-label={preferences.language === 'en' ? 'Record a transaction' : 'Ghi giao dịch'}
              className="flex min-h-12 cursor-pointer items-center justify-center focus-visible:outline-2 focus-visible:outline-indigo-400">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-lg shadow-indigo-950/30"><Plus className="h-6 w-6" aria-hidden="true"/></span>
            </button>}</React.Fragment>;
          })}
        </nav>, document.body) : <div className={`lg:hidden grid ${isSimple ? 'grid-cols-3 text-xs' : 'grid-cols-4 text-[10px]'} gap-1 py-1.5 my-2 bg-[#121214] rounded-2xl border border-zinc-800 font-medium px-1.5`}>
          <button
            onClick={() => setActiveTab('jars')}
            className={`py-1.5 px-1 rounded-lg ${activeTab === 'jars' ? 'nav-tab-active font-bold' : 'text-zinc-400'}`}
          >
            <span data-no-translate="true">{preferences.language === 'en' ? 'Overview' : 'Tổng quan'}</span>
          </button>
          <button
            onClick={() => setActiveTab('transactions')}
            className={`py-1.5 px-1 rounded-lg ${
              activeTab === 'transactions' ? 'nav-tab-active font-bold' : 'text-zinc-400'
            }`}
          >
            <span data-no-translate="true">{preferences.language === 'en' ? 'Transactions' : 'Giao dịch'}</span>
          </button>
          {!isSimple && <button
            onClick={() => setActiveTab('crypto')}
            className={`py-1.5 px-1 rounded-lg ${
              activeTab === 'crypto' ? 'nav-tab-active nav-tab-amber font-bold' : 'text-amber-400'
            }`}
          >
            Đầu Tư
          </button>}
          <button
            onClick={() => setActiveTab('analytics')}
            className={`py-1.5 px-1 rounded-lg ${
              activeTab === 'analytics' ? 'nav-tab-active font-bold' : 'text-zinc-400'
            }`}
          >
            Thống Kê
          </button>
        </div>}
      </div>

      {isSettingsOpen && createPortal(
        <div
          className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsSettingsOpen(false);
          }}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="display-settings-title" className="w-full max-w-md max-h-[calc(100dvh-2rem)] bg-[#18181b] border border-zinc-800 rounded-3xl shadow-2xl text-zinc-100 overflow-hidden flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-[#121214]">
              <div>
                <h2 id="display-settings-title" className="text-base font-black text-white">Cài đặt ứng dụng</h2>
                <p className="text-[11px] text-zinc-400 mt-0.5">Chu kỳ tài chính, ngôn ngữ và giao diện</p>
              </div>
              <button ref={settingsCloseRef} aria-label="Đóng cài đặt" onClick={() => setIsSettingsOpen(false)} className="p-2 rounded-xl text-zinc-400 hover:bg-zinc-800 hover:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/60 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5 overflow-y-auto overscroll-contain">
              <div data-no-translate="true" className="space-y-5">
                <SettingChoice
                  label={preferences.language === 'en' ? 'Layout' : 'Chế độ hiển thị'}
                  options={preferences.language === 'en' ? [['simple', 'Simple'], ['full', 'Full']] : [['simple', 'Đơn giản'], ['full', 'Đầy đủ']]}
                  value={isSimple ? 'simple' : 'full'}
                  onChange={(experience) => onPreferencesChange({ ...preferences, experience: experience as 'simple' | 'full' })}
                />
                <p className="-mt-3 text-xs leading-relaxed text-zinc-400">{preferences.language === 'en'
                  ? 'Simple hides investments, lending and the character. Nothing is deleted.'
                  : 'Đơn giản ẩn đầu tư, cho vay và nhân vật. Không dữ liệu nào bị xóa.'}</p>
                <SettingChoice
                  label={preferences.language === 'en' ? 'Expense form' : 'Form ghi chi'}
                  options={preferences.language === 'en' ? [['quick', 'Quick'], ['full', 'All fields']] : [['quick', 'Ghi nhanh'], ['full', 'Đủ mọi ô']]}
                  value={preferences.entryForm === 'full' ? 'full' : 'quick'}
                  onChange={(entryForm) => onPreferencesChange({ ...preferences, entryForm: entryForm as 'quick' | 'full' })}
                />
                {onOpenBankNotices && <button type="button" onClick={() => { setIsSettingsOpen(false); onOpenBankNotices(); }}
                  className="min-h-11 w-full cursor-pointer rounded-xl border border-zinc-800 bg-[#121214] px-4 text-left text-sm font-bold text-zinc-200 hover:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/60">
                  {preferences.language === 'en' ? 'Record from bank alerts' : 'Tự ghi từ thông báo ngân hàng'}</button>}
                {onOpenStorage && <button type="button" onClick={() => { setIsSettingsOpen(false); onOpenStorage(); }}
                  className="min-h-11 w-full cursor-pointer rounded-xl border border-zinc-800 bg-[#121214] px-4 text-left text-sm font-bold text-zinc-200 hover:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/60">
                  {preferences.language === 'en' ? 'Where data is kept' : 'Nơi lưu dữ liệu'}</button>}
              </div>
              <SettingChoice
                label="Ngôn ngữ / Language"
                options={[['vi', 'Tiếng Việt'], ['en', 'English']]}
                value={preferences.language}
                onChange={(language) => onPreferencesChange({ ...preferences, language: language as 'vi' | 'en' })}
              />
              <SettingChoice
                label="Tiền tệ / Currency"
                options={[['VND', 'VND (₫)'], ['USD', 'USD ($)']]}
                value={preferences.currency}
                onChange={(currency) => onPreferencesChange({ ...preferences, currency: currency as 'VND' | 'USD' })}
              />
              {preferences.currency === 'USD' && (
                <label className="block">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-2">Tỷ giá quy đổi</span>
                  <div className="flex items-center gap-2 rounded-xl border border-zinc-700 bg-[#121214] px-3">
                    <span className="text-xs text-zinc-400">1 USD =</span>
                    <input
                      type="number"
                      min="1"
                      value={preferences.usdVndRate}
                      onChange={(event) => onPreferencesChange({
                        ...preferences,
                        usdVndRate: Math.max(1, Number(event.target.value) || 26000),
                      })}
                      className="min-w-0 flex-1 py-3 bg-transparent text-right text-sm font-mono font-bold text-white outline-none"
                    />
                    <span className="text-xs text-zinc-400">VND</span>
                  </div>
                </label>
              )}
              <ThemeChoice value={preferences.theme} onChange={(theme) => onPreferencesChange({ ...preferences, theme })} />
              <div className="rounded-2xl border border-indigo-500/25 bg-indigo-500/10 p-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300">
                    <CalendarClock className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <label htmlFor="monthly-reset-day" className="block text-xs font-black text-white">
                      Ngày bắt đầu chu kỳ hàng tháng
                    </label>
                    <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                      Chi tiêu chu kỳ cũ sẽ được tổng kết; phần tiền chưa dùng trong mỗi hũ được giữ lại và cộng với phân bổ kỳ mới.
                    </p>
                    <div className="mt-3 flex items-center gap-3">
                      <span className="text-xs font-semibold text-zinc-400">Ngày</span>
                      <input
                        id="monthly-reset-day"
                        type="number"
                        inputMode="numeric"
                        min="1"
                        max="31"
                        value={resetDayDraft}
                        onChange={(event) => setResetDayDraft(
                          event.target.value.replace(/\D/g, '').slice(0, 2)
                        )}
                        className="w-20 rounded-xl border border-zinc-700 bg-[#121214] px-3 py-2 text-center font-mono text-sm font-black text-white outline-none transition-colors focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                      />
                      <span className="text-[11px] text-zinc-500">mỗi tháng</span>
                    </div>
                    <p className="mt-3 text-[11px] font-semibold text-indigo-200">
                      Lần reset tiếp theo: {formatCycleDate(nextResetDate, preferences.language)}
                    </p>
                    <p className="mt-1 text-[10px] text-zinc-500">
                      Tháng không có ngày đã chọn sẽ dùng ngày cuối tháng. Đổi ngày chỉ áp dụng lại ranh giới chu kỳ, không tự chuyển tiền.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 pb-5 pt-1 shrink-0">
              <button
                onClick={() => {
                  if (draftResetDay !== preferences.monthlyResetDay) {
                    onPreferencesChange({ ...preferences, monthlyResetDay: draftResetDay });
                  }
                  setIsSettingsOpen(false);
                }}
                className="w-full cursor-pointer py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400/70"
              >
                Hoàn tất
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </header>
  );
};

/** Page, accent and text colour of each look, shown before it is chosen. */
const THEMES: [AppTheme, string, [string, string, string]][] = [
  ['dark', 'Tối', ['#121214', '#5a55e3', '#f4f4f5']],
  ['light', 'Sáng', ['#ffffff', '#5522f5', '#10142e']],
  ['mono', 'Đen trắng', ['#000000', '#ffffff', '#909090']],
  ['gold', 'Đen vàng', ['#131313', '#d9b27a', '#f3e2c6']],
];

const ThemeChoice = ({ value, onChange }: { value: AppTheme; onChange: (theme: AppTheme) => void }) => {
  const option = (active: boolean) => `flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-xs font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${active
    ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-[#121214] border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-white'}`;
  return <div role="group" aria-label="Giao diện / Appearance" data-ui="theme-choice">
    <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-2">Giao diện / Appearance</div>
    <div className="grid grid-cols-2 gap-2">
      {THEMES.map(([theme, label, [page, accent, ink]]) => <button key={theme} type="button" data-theme-option={theme} aria-pressed={value === theme} onClick={() => onChange(theme)} className={option(value === theme)}>
        <svg viewBox="0 0 28 20" className="h-5 w-7 shrink-0" aria-hidden="true">
          <rect x=".5" y=".5" width="27" height="19" rx="4.5" fill={page} stroke="#8f8f8f"/>
          <rect x="4" y="5" width="10" height="2.5" rx="1.25" fill={ink}/><rect x="4" y="11" width="20" height="4.5" rx="2.25" fill={accent}/>
        </svg><span>{label}</span></button>)}
      <button type="button" data-theme-option="system" aria-pressed={value === 'system'} onClick={() => onChange('system')} className={option(value === 'system') + ' col-span-2 justify-center'}><span>Tự động theo thiết bị</span></button>
    </div>
  </div>;
};

const SettingChoice = ({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: string[][];
  value: string;
  onChange: (value: string) => void;
}) => (
  <div>
    <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-2">{label}</div>
    <div className={`grid gap-2 ${options.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
      {options.map(([optionValue, optionLabel]) => (
        <button
          key={optionValue}
          type="button"
          onClick={() => onChange(optionValue)}
          className={`cursor-pointer py-2.5 px-2 rounded-xl border text-xs font-bold transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500/60 ${
            value === optionValue
              ? 'bg-indigo-600 border-indigo-500 text-white shadow-md shadow-indigo-600/20'
              : 'bg-[#121214] border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-white'
          }`}
        >
          {optionLabel}
        </button>
      ))}
    </div>
  </div>
);

const HeaderTooltip = ({
  label,
  placement = 'bottom',
  align = 'center',
}: {
  label: string;
  placement?: 'top' | 'bottom';
  align?: 'center' | 'end';
}) => (
  <span
    role="tooltip"
    data-ui="header-tooltip"
    className={`pointer-events-none absolute z-[90] w-max max-w-[min(240px,calc(100vw-2rem))] whitespace-normal break-words rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-center text-[10px] font-semibold text-white opacity-0 shadow-xl transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100 ${align === 'end' ? 'right-0' : 'left-1/2 -translate-x-1/2'} ${placement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'}`}
  >
    {label}
  </span>
);

const getProfileInitials = (displayName?: string) =>
  (displayName || 'RoFinance')
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((part) => part[0]?.toLocaleUpperCase('vi-VN'))
    .join('');

const ProfileAction = ({
  user,
  language,
  onClick,
}: {
  user?: AuthUser | null;
  language: 'vi' | 'en';
  onClick: () => void;
}) => {
  const label = user
    ? `${language === 'en' ? 'Profile of' : 'Hồ sơ của'} ${user.displayName}`
    : language === 'en' ? 'Account' : 'Tài khoản';
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      data-no-translate="true"
      data-ui="account-button"
      className="group relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 transition-colors hover:bg-emerald-500/20 focus:outline-none focus:ring-2 focus:ring-indigo-500/60 xl:w-auto xl:max-w-40 xl:justify-start xl:gap-2 xl:px-1.5 xl:pr-3"
    >
      <span data-avatar className="relative flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-emerald-500/15 text-[10px] font-black">
        <span aria-hidden="true">{getProfileInitials(user?.displayName)}</span>
        {user?.avatarUrl && (
          <img
            key={user.avatarUrl}
            src={user.avatarUrl}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            onLoad={(event) => { event.currentTarget.style.display = 'block'; }}
            onError={(event) => { event.currentTarget.style.display = 'none'; }}
          />
        )}
      </span>
      <span className="hidden min-w-0 truncate text-[11px] font-bold text-zinc-200 xl:block">
          {user ? <span>{user.displayName}</span> : language === 'en' ? 'Account' : 'Tài khoản'}
      </span>
      <HeaderTooltip label={label} align="end" />
    </button>
  );
};
