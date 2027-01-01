import { BANK_OPTIONS, findBankByCode } from './banks';

export interface ParsedBankNotice {
  direction: 'income' | 'expense';
  amount: number;
  /** YYYY-MM-DD, Vietnam time. */
  date: string;
  description: string;
}
export type BankNoticeOutcome = { status: 'ok'; notice: ParsedBankNotice } | { status: 'secret' | 'promotion' | 'unreadable' };

export interface PendingBankNotice extends ParsedBankNotice { id: string; bankCode: string | null; accountTail?: string | null; receivedAt: string }
export interface BankNoticeConnection {
  url: string | null;
  last: { at: string; status: 'saved' | 'duplicate' | 'secret' | 'promotion' | 'unreadable' | 'full'; text: string | null } | null;
}

export const NOTICE_REFERENCE_PREFIX = 'notice:';
/** A transfer between own accounts is one entry made from two alerts: `notice:<sent>+<received>`. */
export const noticeIds = (reference: unknown) => typeof reference === 'string' && reference.startsWith(NOTICE_REFERENCE_PREFIX)
  ? reference.slice(NOTICE_REFERENCE_PREFIX.length).split('+') : [];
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
/** Matched without accents, because banks send both spellings. */
const PROMOTION = /(?<![A-Z])(?:KHUYEN MAI|UU DAI|E?-?VOUCHER|HOAN TIEN|HOAN DEN|GIAM GIA|GIAM NGAY|TRA GOP 0|QUA TANG|LI XI|TRUNG THUONG|TRUNG NGAY|CO HOI|CHUONG TRINH|THAM GIA|AP DUNG|DANG KY|GIOI THIEU|CHUC MUNG|MIEN PHI|LAI SUAT|DEAL|DATA [345]G|(?:XEM|MO|NHAN|VAY|GUI|NAP|KHAM PHA|TRAI NGHIEM|SAN|MUA) NGAY(?!\s*:?\s*\d{1,2}[/-])|DANG CHO|MO (?:APP|THE|TAI KHOAN)|KHI (?:MO|GIAO DICH|THANH TOAN|CHI TIEU|NAP|MUA|GUI|LIEN KET))(?![A-Z])|HTTPS?:|BIT\.LY/;
/** What only a real balance alert states: an account number, a labelled balance or a labelled movement. */
const ALERT_PROOF = /(?<![A-Z])(?:TK|STK|TAI KHOAN)(?:\s+[A-Z]{2,12})?(?:\s+SO)?\s*[:.]?\s*(?=[X*•]*\d)[\dX*•]{3,}(?![\dX*•]|[.,]\d|\s*(?:VND|DONG|D|K|TRIEU|TR)(?![A-Z]))|(?<![A-Z])(?:SO DU(?: [A-Z ]{2,12})?|SDKD|SD)\s*:\s*(?:VND\s*)?[+-]?\d|(?<![A-Z])(?:GD|PS|GIAO DICH)\s*:\s*[+\-−–]\s*(?:VND\s*)?\d/;
const NOTE_START = /(?:NOI DUNG|DIEN GIAI|MO TA|(?<![A-Z])ND|(?<![A-Z])REF|(?<![A-Z])GD\s*:\s*(?![+\-\d]))/;
const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toUpperCase();
/** The part the bank wrote; what follows is the customer's own transfer note. */
const beforeNote = (text: string) => text.slice(0, NOTE_START.exec(text)?.index ?? text.length);

/** An offer may quote any amount, so one without proof of a movement is dropped.
 * A real alert stays a real alert even when its note mentions a voucher. */
function isPromotion(text: string) {
  const head = beforeNote(plain(text));
  // Without accents "tặng" (gift) would read the same as "tăng" (increase).
  return (PROMOTION.test(head) || /(?<!\p{L})tặng(?!\p{L})/iu.test(text.slice(0, head.length))) && !ALERT_PROOF.test(head);
}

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
  if (isPromotion(text)) return { status: 'promotion' };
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

const BANK_WORDS = BANK_OPTIONS.flatMap((bank) => [...new Set([bank.code, plain(bank.shortName).replace(/^VI /, ''), plain(bank.shortName).replace(/\s/g, '')])]
  .map((word) => ({ word, code: bank.code as string }))).sort((a, b) => b.word.length - a.word.length);

/** Which of the owner's accounts an alert is about. The transfer note may name
 * the other side, so only the part before it is read. */
export function readNoticeAccount(raw: string): { bankCode: string | null; accountTail: string | null } {
  const text = plain(raw.normalize('NFC')).replace(/[\u00a0\u202f]/g, ' ');
  const head = beforeNote(text);
  const own = /(?<![A-Z])(?:TK|TAI KHOAN|STK)(?:\s+(?!SO\b)([A-Z]{2,12}))?(?:\s+SO)?\s*[:.]?\s*((?:[\dX*•.]\s?){0,20}\d{3,})?/.exec(head);
  const first = head.split('\n')[0].replace(/[^A-Z0-9 ]/g, ' ').trim();
  const named = (value: string) => BANK_WORDS.find(({ word }) => value === word)?.code;
  const bankCode = (own?.[1] && named(own[1])) || named(first)
    || BANK_WORDS.find(({ word }) => word.length >= 3 && new RegExp(`^\\W*${word}\\W*(?:[:)]|TK)`).test(head))?.code || null;
  return { bankCode, accountTail: own?.[2]?.replace(/\s/g, '').match(/\d+$/)?.[0].slice(-4) || null };
}

/** Text naming its own time or balance can only be the same event if repeated. */
export const identifiesOneEvent = (text: string) => /\d{1,2}:\d{2}/.test(text) || new RegExp(BALANCE.source, 'iu').test(text);

export const normalizeBankCode = (value: unknown) => findBankByCode(value)?.code || null;
