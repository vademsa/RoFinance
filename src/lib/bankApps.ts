import type { BankCode } from '../types';
import type { PaymentQr } from '../utils/vietqr';

/** The address that opens each bank's app, with nothing filled in. */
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

/** Banks that fill in a transfer when opened through VietQR (vietqr.io/deeplink/bank-apps). */
const PREFILLED: Partial<Record<BankCode, string>> = { MB: 'mb', CTG: 'icb', BIDV: 'bidv', ACB: 'acb', OCB: 'ocb' };
const RETURN_PAGE = 'https://rof.aprwatch.com/da-tra.html';

/**
 * VietQR's page, which opens the bank's app with the transfer filled in. It tells VietQR (Casso) the receiver, amount and note,
 * and its terms require that the owner sees that page: never fetch or hide it. Undefined when something would be lost on the way.
 */
export function prefilledUrl(code: string, qr: PaymentQr, amount: number) {
  const app = PREFILLED[code as BankCode], note = qr.note || 'Chuyen tien';
  if (!app || !qr.address || amount <= 0 || !/^[A-Za-z0-9 ]{1,90}$/.test(note)) return undefined;
  const name = /^[A-Za-z0-9 ]+$/.test(qr.name) ? `&bn=${qr.name.replace(/ /g, '+')}` : '';
  return `https://dl.vietqr.io/pay?app=${app}&ba=${qr.address}&am=${amount}&tn=${note.replace(/ /g, '+')}${name}&url=${RETURN_PAGE}`;
}
