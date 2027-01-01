import type { BankAccount, Jar, Transaction } from '../src/types';
import type { AnalyticsCycle } from '../src/utils/analytics';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { Preferences } from '@capacitor/preferences';
import type { CharacterReceiptStorage } from '../shared/characterReceipt';

export const characterReceiptStorage: CharacterReceiptStorage = {
  keys: async () => (await Preferences.keys()).keys,
  get: async (key) => (await Preferences.get({ key })).value,
  set: async (key, value) => { await Preferences.set({ key, value }); },
  remove: async (key) => { await Preferences.remove({ key }); },
};

export { authApi, dataApi, mobileApiFetch as apiFetch } from './mobileApi';
export type { AuthUser } from './mobileApi';
export { offlineBooks } from './offlineBooks';
export { phoneNotices } from './phoneNotices';
export { phonePayments } from './phonePayments';

export const isNativeApp = true;
export const supportsOAuth = false;
export const supportsNativeGoogle = true;
export const supportsReportExport = false;

/** Google refuses to ask inside the app's own web view, so the phone's browser is shown over the app. */
export const openGooglePage = async (url: string) => {
  await Browser.close().catch(() => undefined); // One left open would keep the new page from showing.
  await Browser.open({ url, presentationStyle: 'popover' }); // A sheet on iPhone: the app behind it keeps running.
};
export const phoneApp: 'android' | 'ios' | null = Capacitor.getPlatform() === 'ios' ? 'ios' : Capacitor.getPlatform() === 'android' ? 'android' : null;

/** Lets the page finish its three-second countdown. On Android the page itself returns here; closing is then only a safeguard. */
export const closeGooglePage = async () => {
  if (phoneApp === 'ios' || document.visibilityState !== 'visible') await new Promise<void>((resolve) => {
    const finish = () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', seen); resolve(); };
    const seen = () => { if (phoneApp === 'android' && document.visibilityState === 'visible') finish(); };
    const timer = window.setTimeout(finish, phoneApp === 'ios' ? 2500 : 5000);
    document.addEventListener('visibilitychange', seen);
  });
  await Browser.close().catch(() => undefined);
};

export async function loadLegacyData() {
  // A native WebView must never import financial records from browser storage.
  return { canImportLegacyData: false, data: null };
}

export function markLegacyImport(_userId: string) {
  // Books on the phone are only ever kept encrypted; see offlineBooks.ts.
}

type ReportExporter = (
  jars: Jar[], transactions: Transaction[], monthlyIncome: number,
  jarRegistry: Jar[], cycle?: AnalyticsCycle, bankAccounts?: BankAccount[],
) => void;

const unavailable: ReportExporter = () => {
  throw new Error('Xuất báo cáo chỉ hỗ trợ trên bản web.');
};

export const exportToExcel = unavailable;
export const exportToPDFPrint = unavailable;
