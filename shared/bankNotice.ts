import { findBankByCode } from './banks';

export interface ParsedBankNotice {
  direction: 'income' | 'expense';
  amount: number;
  /** YYYY-MM-DD, Vietnam time. */
  date: string;
  description: string;
}
export type BankNoticeOutcome = { status: 'ok'; notice: ParsedBankNotice } | { status: 'secret' | 'unreadable' };

export interface PendingBankNotice extends ParsedBankNotice { id: string; bankCode: string | null; receivedAt: string }
export interface BankNoticeConnection {
  url: string | null;
  last: { at: string; status: 'saved' | 'duplicate' | 'secret' | 'unreadable' | 'full'; text: string | null } | null;
}

export const NOTICE_REFERENCE_PREFIX = 'notice:';
export const MAX_NOTICE_LENGTH = 2000;
const MAX_AMOUNT = 1_000_000_000_000;
const MAX_AGE_DAYS = 7;

const NUMBER = String.raw`\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?(?![\d])|\d+(?:[.,]\d{2})?(?![\d.,]*\d)`;
const CURRENCY = String.raw`(?:VND|VNĐ|đồng|đ|₫)(?![\p{L}])`;
const BALANCE = new RegExp(String.raw`(?:số dư|so du|(?<![\p{L}])SDKD|(?<![\p{L}])SD|balance)(?:\s+(?:hiện tại|hien tai|khả dụng|kha dung|cuối|cuoi|TK|tài khoản|mới|moi))*\s*[:=]?\s*(?:VND|VNĐ)?\s*[+]?\s*(?:${NUMBER})\s*(?:${CURRENCY})?`, 'giu');
const SIGNED = new RegExp(String.raw`([+\-−–])\s*(?:(VND|VNĐ)\s*)?(${NUMBER})\s*(${CURRENCY}|USD|EUR)?`, 'giu');
const IN_WORDS = 'vừa tăng|phát sinh tăng|đã nhận|nhận được|ghi có|tiền vào|vua tang|da nhan|nhan duoc|ghi co|tien vao';
const OUT_WORDS = 'vừa giảm|phát sinh giảm|bị trừ|đã trừ|ghi nợ|tiền ra|đã chuyển|chuyển tiền thành công|thanh toán thành công|vua giam|bi tru|da tru|ghi no|tien ra|da chuyen|chuyen tien thanh cong|thanh toan thanh cong';
const WORDED = new RegExp(String.raw`(?:(${IN_WORDS})|(${OUT_WORDS}))[^\d]{0,40}?(?:(?:VND|VNĐ)\s*(${NUMBER})|(${NUMBER})\s*${CURRENCY})`, 'iu');
const SECRET = /(?<![\p{L}])OTP(?![\p{L}])|mã xác thực|ma xac thuc|mã xác nhận|ma xac nhan|mật khẩu|mat khau|smart otp|verification code|passcode/iu;
const PROMOTION = /khuyến mãi|khuyen mai|ưu đãi|uu dai|voucher|hoàn tiền đến|giảm giá|giam gia|trả góp 0|quà tặng/iu;
const ACCOUNT_CUE = /số dư|so du|(?<![\p{L}])SD(?![\p{L}])|(?<![\p{L}])TK(?![\p{L}])|tài khoản|tai khoan|(?<![\p{L}])GD(?![\p{L}])|giao dịch|giao dich/iu;

/** Vietnamese amounts have no meaningful decimals; ",00" or ".00" is dropped. */
function toAmount(raw: string) {
  return Number(raw.replace(/[.,]\d{2}$/, '').replace(/[.,]/g, ''));
}

const vietnamDay = (time: Date) => new Date(time.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

function noticeDate(text: string, received: Date) {
  const today = vietnamDay(received);
  const match = /(?<!\d)(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/.exec(text);
  if (!match) return today;
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3].length === 2 ? `20${match[3]}` : match[3])];
  const parsed = new Date(Date.UTC(year, month - 1, day));
  const key = parsed.toISOString().slice(0, 10);
  const age = (Date.parse(today) - parsed.getTime()) / 86_400_000;
  // A date inside a transfer note may be unrelated; only accept a plausible one.
  return parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day && age >= 0 && age <= MAX_AGE_DAYS ? key : today;
}

/** Account numbers and references are not needed to file an expense. */
export function maskNumbers(text: string) {
  return text.replace(/\d{6,}/g, (digits) => `••${digits.slice(-3)}`);
}

function noticeDescription(text: string) {
  const labelled = /(?:nội dung|noi dung|(?<![\p{L}])ND|diễn giải|dien giai|mô tả|mo ta)(?:\s+(?:GD|giao dịch|giao dich|CK))?\s*[:.]\s*([^|\n]+(?:\n(?!.*(?:số dư|so du))[^|\n]+)?)/iu.exec(text)?.[1]
    || /(?<![\p{L}])(?:Ref|GD)\s*[:.]?\s*([^|\n]*\p{L}{2}[^|\n]*)/iu.exec(text)?.[1];
  const body = labelled || text.split(/\n|\|/).map((line) => line.trim())
    .filter((line) => /\p{L}{2}/u.test(line) && !/^(?:tài khoản|tai khoan|TK|thời gian|thoi gian|số dư|so du|SD)(?![\p{L}])/iu.test(line)
      && !/^(?:VND|VNĐ|Techcombank|Vietcombank|thông báo.*|biến động số dư|thay đổi số dư)$/iu.test(line)).at(-1) || '';
  return maskNumbers(body.replace(BALANCE, ' ')).replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Reads one balance alert. Anything ambiguous is reported as unreadable, never guessed. */
export function parseBankNotice(raw: string, received: Date): BankNoticeOutcome {
  const text = raw.normalize('NFC').replace(/\r/g, '').replace(/[\u00a0\u202f]/g, ' ').slice(0, MAX_NOTICE_LENGTH).trim();
  if (SECRET.test(text)) return { status: 'secret' };
  if (PROMOTION.test(text) && !ACCOUNT_CUE.test(text)) return { status: 'unreadable' };
  const withoutBalance = text.replace(BALANCE, ' ');
  let direction: ParsedBankNotice['direction'] | null = null;
  let amount = 0;
  for (const match of withoutBalance.matchAll(SIGNED)) {
    const [, sign, prefix, digits, suffix] = match;
    if (/USD|EUR/i.test(suffix || '')) return { status: 'unreadable' };
    const isMoney = Boolean(prefix || suffix);
    // Without a currency, "27-12-2026" or "01-234" must not look like money.
    if (!isMoney && (!/[.,]\d{3}/.test(digits) || /\d/.test(withoutBalance[match.index - 1] || ''))) continue;
    direction = sign === '+' ? 'income' : 'expense';
    amount = toAmount(digits);
    break;
  }
  if (!direction) {
    const match = WORDED.exec(withoutBalance);
    if (match) { direction = match[1] ? 'income' : 'expense'; amount = toAmount(match[3] || match[4]); }
  }
  if (!direction || !Number.isSafeInteger(amount) || amount < 1 || amount > MAX_AMOUNT) return { status: 'unreadable' };
  return { status: 'ok', notice: { direction, amount, date: noticeDate(text, received), description: noticeDescription(text) } };
}

/** Text naming its own time or balance can only be the same event if repeated. */
export const identifiesOneEvent = (text: string) => /\d{1,2}:\d{2}/.test(text) || new RegExp(BALANCE.source, 'iu').test(text);

export const normalizeBankCode = (value: unknown) => findBankByCode(value)?.code || null;
