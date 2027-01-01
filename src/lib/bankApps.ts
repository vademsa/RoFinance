import type { BankCode } from '../types';

/** The address that opens each bank's app. None of them accepts an amount or a receiver from another app. */
const APPS: Partial<Record<BankCode, string | { android: string; ios: string }>> = {
  VCB: 'vietcombankmobile://', CTG: 'vietinbankipay://', MB: 'mbbank://', ACB: 'acbone://', OCB: 'newomni-app://', VPB: 'vpbankneo://', SHB: 'shbmobile://', LPB: 'lv24h://',
  CAKE: 'cake.vn://', HDB: 'hdbankmobile://', AGRIBANK: 'agribankmobile://', EIB: 'eximbankmobile://', PVCOMBANK: 'pvcombankapp://',
  BIDV: { android: 'bidv.smartbanking.partner://payment', ios: 'bidv.smartbanking.partner://' }, TCB: { android: 'tcb://applink', ios: 'tcb://' },
  VIB: { android: 'myvib2://myvib2.com.vn/data', ios: 'myvib2://' }, SEAB: { android: 'seamobile://app', ios: 'seamobile://' },
  TPB: { android: 'hydro://onboarding', ios: 'hydro://' }, KLB: { android: 'ksbank://ksbank.co', ios: 'kienlongbankmobilebanking://' },
};
export const BANK_APP_CODES = Object.keys(APPS) as BankCode[];

export function bankAppUrl(code: string, phone: 'android' | 'ios' | null) {
  const app = APPS[code as BankCode];
  return typeof app === 'string' ? app : app?.[phone || 'android'];
}
