import assert from 'node:assert/strict';
import test from 'node:test';
import { identifiesOneEvent, parseBankNotice, readNoticeAccount } from '../../shared/bankNotice';

const received = new Date('2026-12-27T01:05:00Z'); // 08:05 in Vietnam.
const read = (text: string) => { const result = parseBankNotice(text, received); return result.status === 'ok' ? result.notice : result.status; };

// Synthetic alerts in the layouts Vietnamese banks commonly use.
const cases: [string, string, 'income' | 'expense', number, string, RegExp][] = [
  ['VCB', 'Số dư TK VCB 0123456789 -22,000 VND lúc 26-12-2026 08:01:02. Số dư 1,234,567 VND. Ref MBVCB.123.TAP HOA CO BA', 'expense', 22000, '2026-12-26', /TAP HOA CO BA/],
  ['TCB', '- VND 55,000\nTài khoản: 19012345678901\nSố dư: VND 3,456,789\nNGUYEN VAN A chuyen tien', 'expense', 55000, '2026-12-27', /^NGUYEN VAN A chuyen tien$/],
  ['TCB in', '+ VND 5,000,000\nTài khoản: 19012345678901\nSố dư: VND 8,456,789\nLUONG THANG 12', 'income', 5000000, '2026-12-27', /LUONG THANG 12/],
  ['MB', 'TK 03xxx789|GD: -22,000VND 27/12/26 08:01 |SD: 1,234,567VND|ND: an sang', 'expense', 22000, '2026-12-27', /^an sang$/],
  ['BIDV', 'TK 123xxx456 tại BIDV +1,500,000VND vào 08:01 27/12/2026. Số dư:2,000,000VND. ND: hoan tien', 'income', 1500000, '2026-12-27', /hoan tien/],
  ['ACB', 'ACB: TK 1234567(VND) - 60,000 luc 17:50 26/12/2026. So du 1,234,567. GD: DO XANG', 'expense', 60000, '2026-12-26', /DO XANG/],
  ['TPB', '(TPBank): 27/12/26;08:01 TK: xxxx1234 PS:-22.000VND SD: 1.234.567VND ND: CA PHE', 'expense', 22000, '2026-12-27', /CA PHE/],
  ['CTG', 'Thời gian: 27/12/2026 08:01|Tài khoản: 101234567890|Giao dịch: -100,000.00VND|Số dư hiện tại: 900,000.00VND|Nội dung: tien dien', 'expense', 100000, '2026-12-27', /tien dien/],
  ['words out', 'Tài khoản 1234 vừa giảm 30.000 VND. Số dư: 1.000.000 VND', 'expense', 30000, '2026-12-27', /.*/],
  ['words in', 'Bạn đã nhận 200.000đ từ TRAN THI B', 'income', 200000, '2026-12-27', /TRAN THI B/],
  ['small', 'TK 123|GD: -500VND 27/12/26 08:01|SD: 0VND|ND: phi', 'expense', 500, '2026-12-27', /phi/],
];
for (const [name, text, direction, amount, date, description] of cases) test(`reads ${name}`, () => {
  const result = read(text);
  assert.ok(typeof result === 'object', String(result));
  assert.deepEqual([result.direction, result.amount, result.date], [direction, amount, date]);
  assert.match(result.description, description);
  assert.doesNotMatch(result.description, /\d{6}/);
});

test('never takes a balance, date, phone or account number as the amount', () => {
  for (const text of ['Số dư: 1,234,567 VND', 'Lịch bảo trì 27-12-2026 đến 28-12-2026', 'Hotline 1900-545413', 'TK 0123-456789 đã được cập nhật', 'Bạn có giao dịch mới']) assert.equal(read(text), 'unreadable', text);
});
test('one-time codes are refused, and offers or foreign currency are not recorded', () => {
  assert.equal(read('Ma OTP cua ban la 123456 cho GD -500,000VND'), 'secret');
  assert.equal(read('Mã xác thực 998877. TK giao dịch -500,000 VND'), 'secret');
  assert.equal(read('TK 123 GD: -12.50USD'), 'unreadable');
});
test('offers quoting an amount are never taken for a movement', () => {
  for (const text of [
    'Ưu đãi hè: giảm ngay -50.000đ cho đơn đầu tiên',
    'Chúc mừng! Bạn nhận được 50.000đ voucher Shopee khi giao dịch qua QR',
    'Gửi tiết kiệm online, nhận được 200.000đ vào tài khoản. Xem ngay',
    'Giao dịch thẻ từ 1.000.000đ được hoàn tiền +200.000đ. Áp dụng đến 31/01/2027',
    'Co hoi nhan duoc 1.000.000 VND khi gioi thieu ban mo tai khoan',
    'Khách hàng đã nhận 2.000.000đ từ chương trình, còn bạn? Tham gia ngay',
    'Nạp data 4G -20.000đ khi thanh toán bằng tài khoản VCB',
    'Deal Tết: giảm -30.000đ cho giao dịch QR từ 100.000đ',
    'Lì xì Tết: +88.000đ đang chờ bạn. Mở app để nhận',
    'Duy trì số dư 5.000.000đ, nhận được 200.000đ. Đăng ký ngay',
    'Nạp tài khoản 500.000đ tặng +50.000đ',
    'Tặng bạn mới +50.000đ',
  ]) assert.equal(read(text), 'promotion', text);
});
test('a real alert is kept even when it mentions an offer', () => {
  for (const [text, amount] of [
    ['TK 123|GD: -22,000VND 27/12/26 08:01|SD: 1,234,567VND|ND: mua voucher', 22000],
    ['TK 1234 +50,000VND. SD: 90,000VND. Hoan tien uu dai the', 50000],
    ['- VND 55,000\nTài khoản: 19012345678901\nSố dư: VND 3,456,789\nTHANH TOAN SHOPEE giam gia', 55000],
    ['Tài khoản 1234 vừa giảm 30.000 VND. Số dư: 1.000.000 VND. ND: ưu đãi', 30000],
    ['Bạn đã nhận 200.000đ từ TRAN THI B. Nội dung: li xi tet', 200000],
    ['Tài khoản của bạn vừa tăng 200.000 VND', 200000],
    ['Bạn đã nhận 200.000đ từ TRAN THI B. Nội dung: tặng em', 200000],
    ['Tai khoan vua tang 200.000 VND, nhan ngay 27/12/2026', 200000],
  ] as [string, number][]) { const result = read(text); assert.ok(typeof result === 'object', text); assert.equal(result.amount, amount); }
});
test('an implausible date in the note falls back to the day received', () => {
  const result = read('TK 1|GD: -22,000VND|ND: hoc phi 01/01/2020');
  assert.ok(typeof result === 'object'); assert.equal(result.date, '2026-12-27');
});
test('late-evening UTC times use the Vietnam day', () => {
  const result = parseBankNotice('GD: -1,000VND', new Date('2026-12-26T18:00:00Z'));
  assert.ok(result.status === 'ok'); assert.equal(result.notice.date, '2026-12-27');
});
test('only text with a time or balance identifies a single event', () => {
  assert.equal(identifiesOneEvent('-22,000VND 08:01'), true);
  assert.equal(identifiesOneEvent('-22,000VND\nSố dư: VND 100,000'), true);
  assert.equal(identifiesOneEvent('-22,000VND TAP HOA'), false);
});

test('finds the owner account without being fooled by the transfer note', () => {
  const read = (text: string) => { const { bankCode, accountTail } = readNoticeAccount(text); return [bankCode, accountTail]; };
  assert.deepEqual(read(cases[0][1]), ['VCB', '6789']);
  assert.deepEqual(read(cases[1][1]), [null, '8901']);
  assert.deepEqual(read('Techcombank\n' + cases[1][1]), ['TCB', '8901']);
  assert.deepEqual(read(cases[3][1]), [null, '789']);
  assert.deepEqual(read(cases[5][1]), ['ACB', '4567']);
  assert.deepEqual(read(cases[6][1]), ['TPB', '1234']);
  assert.deepEqual(read('- VND 10,000\nSố dư: VND 5,000\nND: chuyen den TK VCB 0123456212'), [null, null]);
  assert.deepEqual(read('Bạn có giao dịch mới'), [null, null]);
});
