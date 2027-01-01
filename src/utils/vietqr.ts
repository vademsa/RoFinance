/** Reads and writes Vietnam's payment QR codes (EMV fields: two digits of name, two of length, then the value). */
type Field = [id: string, value: string];
const VIETQR = 'A000000727', MAX_AMOUNT = 999_999_999_999;

const BANKS: Record<string, string> = {
  970415: 'VietinBank', 970436: 'Vietcombank', 970418: 'BIDV', 970405: 'Agribank', 970448: 'OCB', 970422: 'MBBank', 970407: 'Techcombank', 970416: 'ACB', 970432: 'VPBank',
  970423: 'TPBank', 970403: 'Sacombank', 970437: 'HDBank', 970454: 'BVBank', 970429: 'SCB', 970441: 'VIB', 970443: 'SHB', 970431: 'Eximbank', 970426: 'MSB', 546034: 'CAKE',
  546035: 'Ubank', 971005: 'Viettel Money', 963388: 'Timo', 971011: 'VNPT Money', 970400: 'SaigonBank', 970409: 'Bac A Bank', 970412: 'PVcomBank', 971025: 'MoMo', 970414: 'MBV',
  970419: 'NCB', 970424: 'Shinhan Bank', 970425: 'ABBANK', 970427: 'VietABank', 970428: 'Nam A Bank', 970430: 'PGBank', 970433: 'VietBank', 970438: 'BaoViet Bank', 970440: 'SeABank',
  970446: 'Co-opBank', 970449: 'LPBank', 970452: 'KienlongBank', 668888: 'KBank', 963326: 'TNEX', 971101: 'ZaloPay', 970434: 'Indovina Bank', 970444: 'CBBank', 422589: 'CIMB',
  970406: 'Vikki Bank', 970408: 'GPBank', 970442: 'Hong Leong Bank', 458761: 'HSBC', 970439: 'Public Bank', 970410: 'Standard Chartered', 970458: 'UOB', 970421: 'VRB', 970457: 'Woori Bank',
};

/** The bank codes of VietQR's own addresses. */
const VIETQR_CODES: Record<string, string> = {
  970415: 'icb', 970436: 'vcb', 970418: 'bidv', 970405: 'vba', 970448: 'ocb', 970422: 'mb', 970407: 'tcb', 970416: 'acb', 970432: 'vpb', 970423: 'tpb', 970403: 'stb',
  970437: 'hdb', 970454: 'vccb', 970429: 'scb', 970441: 'vib', 970443: 'shb', 970431: 'eib', 970426: 'msb', 546034: 'cake', 546035: 'ubank', 971005: 'vtlmoney',
  963388: 'timo', 971011: 'vnptmoney', 970400: 'sgicb', 970409: 'bab', 970412: 'pvcb', 971025: 'momo', 970414: 'mbv', 970419: 'ncb', 970424: 'shbvn', 970425: 'abb',
  970427: 'vab', 970428: 'nab', 970430: 'pgb', 970433: 'vietbank', 970438: 'bvb', 970440: 'seab', 970446: 'coopbank', 970449: 'lpb', 970452: 'klb', 668888: 'kbank',
  963326: 'tnex', 971101: 'zalopay', 970434: 'ivb', 970444: 'cbb', 422589: 'cimb', 970406: 'vikki', 970408: 'gpb', 970442: 'hlbvn', 458761: 'hsbc', 970439: 'pbvn',
  970410: 'scvn', 970458: 'uob', 970421: 'vrb', 970457: 'wvn',
};

export interface PaymentQr {
  payload: string;
  /** A transfer to an account can carry an amount chosen here; a shop's own code is passed on untouched. */
  kind: 'transfer' | 'shop';
  bank: string; account: string; name: string; note: string;
  /** `account@bank` when the receiver can be named in a VietQR address; empty for cards, unknown banks and codes that carry more than an address can hold. */
  address: string;
  /** 0 when the payer decides. */
  amount: number;
}

/** What a code holds where the payer must type the value. */
const ASK_PAYER = '***';

function readFields(text: string): Field[] | null {
  const fields: Field[] = [];
  for (let at = 0; at < text.length;) {
    const head = text.slice(at, at + 4), size = Number(head.slice(2));
    if (!/^\d{4}$/.test(head) || at + 4 + size > text.length) return null;
    fields.push([head.slice(0, 2), text.slice(at + 4, at + 4 + size)]);
    at += 4 + size;
  }
  return fields;
}
const write = (fields: Field[]) => fields.map(([id, value]) => id + String(value.length).padStart(2, '0') + value).join('');

export function crc16(text: string) {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x8000 ? crc << 1 ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Null for anything that is not an intact Vietnamese payment code: a damaged code could name another account. */
export function parsePaymentQr(text: string): PaymentQr | null {
  const payload = text.trim(), fields = readFields(payload);
  if (!fields || fields[0]?.join() !== '00,01' || new Set(fields.map(([id]) => id)).size !== fields.length) return null;
  const value = (id: string, from = fields) => from.find(([key]) => key === id)?.[1] || '';
  if (fields[fields.length - 1][0] !== '63' || crc16(payload.slice(0, -4)) !== value('63').toUpperCase()) return null;
  if (value('53') !== '704') return null;
  const sent = value('54'), amount = Number(sent || 0);
  if (!Number.isInteger(amount) || amount < 0 || amount > MAX_AMOUNT || sent && !/^\d+(\.0*)?$/.test(sent)) return null;
  const details = readFields(value('62')) || [], note = value('08', details).trim();
  const common = { payload, amount, name: value('59').trim(), note: note === ASK_PAYER ? '' : note };
  // A VietQR address has room for the note only: a bill number, a question to the payer or a fee would be lost in it.
  const plain = !value('55') && (!value('62') || details.length > 0) && details.every(([id, detail]) => id === '08' && detail !== ASK_PAYER);
  const receiver = readFields(value('38')) || [];
  if (value('00', receiver) === VIETQR) {
    const target = readFields(value('01', receiver)) || [], bin = value('00', target), account = value('01', target);
    return /^\d{6}$/.test(bin) && /^[A-Za-z0-9]{1,19}$/.test(account) ? { ...common, kind: 'transfer', bank: BANKS[bin] || `BIN ${bin}`, account,
      address: plain && VIETQR_CODES[bin] && value('02', receiver) === 'QRIBFTTA' ? `${account}@${VIETQR_CODES[bin]}` : '' } : null;
  }
  return fields.some(([id]) => id >= '02' && id <= '51') ? { ...common, kind: 'shop', bank: '', account: '', address: '' } : null;
}

/** The same transfer with the amount filled in, so that the bank's app needs no typing. */
export function payloadWithAmount(qr: PaymentQr, amount: number) {
  if (qr.kind === 'shop' || amount === qr.amount || !Number.isInteger(amount) || amount <= 0 || amount > MAX_AMOUNT) return qr.payload;
  const kept = readFields(qr.payload)!.filter(([id]) => !['01', '54', '63'].includes(id));
  const text = write([...kept, ['01', '12'], ['54', String(amount)]].sort(([a], [b]) => a.localeCompare(b)) as Field[]) + '6304';
  return text + crc16(text);
}
