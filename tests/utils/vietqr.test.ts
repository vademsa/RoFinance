import assert from 'node:assert/strict';
import test from 'node:test';
import { BANK_OPTIONS } from '../../shared/banks';
import { BANK_APP_CODES, bankAppUrl, prefilledUrl } from '../../src/lib/bankApps';
import { crc16, parsePaymentQr, payloadWithAmount } from '../../src/utils/vietqr';

const sign = (body: string) => body + '6304' + crc16(body + '6304');
// The worked example of the national specification, checksum included.
const EXAMPLE = '00020101021238570010A00000072701270006970403011300110123456780208QRIBFTTA530370454061800005802VN62340107NPS68690819thanh toan don hang63042E2E';
// The same transfer without its bill number.
const NOTED = sign(EXAMPLE.slice(0, -8).replace('62340107NPS68690819', '62230819'));
const OPEN = sign('00020101021138540010A00000072701240006970422011001234567890208QRIBFTTA53037045802VN');
const SHOP = sign('00020101021126280010A0000007750110010531427852045812530370454065000005802VN5910PHO HA NOI6005HANOI');

test('reads the example of the specification and its checksum', () => {
  assert.equal(crc16('123456789'), '29B1');
  assert.deepEqual(parsePaymentQr(EXAMPLE), { payload: EXAMPLE, kind: 'transfer', bank: 'Sacombank', account: '0011012345678', name: '', note: 'thanh toan don hang', amount: 180000, address: '' });
  assert.equal(parsePaymentQr(`  ${EXAMPLE}\n`)?.amount, 180000);
});

test('an amount is added without touching the receiver, and an unchanged code stays as scanned', () => {
  const open = parsePaymentQr(OPEN)!;
  assert.deepEqual([open.bank, open.account, open.amount], ['MBBank', '0123456789', 0]);
  const paid = parsePaymentQr(payloadWithAmount(open, 45_000))!;
  assert.deepEqual([paid.bank, paid.account, paid.amount, paid.kind], ['MBBank', '0123456789', 45_000, 'transfer']);
  assert.match(paid.payload, /^000201010212/); assert.match(paid.payload, /53037045405450005802VN6304/);
  for (const amount of [0, -5, 1.5, NaN, 1e15]) assert.equal(payloadWithAmount(open, amount), OPEN);
  assert.equal(payloadWithAmount(paid, 45_000), paid.payload);
});

test("a shop's code is recognised but never rewritten", () => {
  const shop = parsePaymentQr(SHOP)!;
  assert.deepEqual([shop.kind, shop.name, shop.amount], ['shop', 'PHO HA NOI', 500_000]);
  assert.equal(payloadWithAmount(shop, 70_000), SHOP);
});

test('damaged, foreign and unrelated codes are refused', () => {
  for (const text of ['', 'https://example.com', 'rofinance', EXAMPLE.slice(0, -1), EXAMPLE.replace('0011012345678', '0011012345679'), EXAMPLE.replace('180000', '980000'),
    sign(OPEN.slice(0, -8).replace('5303704', '5303840')), sign(OPEN.slice(0, -8) + '5405-5000'), sign(OPEN.slice(0, -8) + '5405100.5'), sign(OPEN.slice(0, -8) + '5303704'), sign('000201530370458'), sign('0002015303704')])
    assert.equal(parsePaymentQr(text), null, text);
});

test('every bank app belongs to a known bank and opens through its own address', () => {
  for (const code of BANK_APP_CODES) {
    assert.ok(BANK_OPTIONS.some((bank) => bank.code === code), code);
    for (const phone of ['android', 'ios'] as const) assert.match(bankAppUrl(code, phone)!, /^(?!https?:|javascript:|intent:)[a-z][a-z0-9.-]*:\/\/[\w./]*$/);
  }
  assert.equal(bankAppUrl('STB', 'android'), undefined); assert.equal(bankAppUrl('', 'ios'), undefined);
});

test('five banks are opened with the transfer filled in, and only when nothing would be lost', () => {
  const open = parsePaymentQr(OPEN)!, fixed = parsePaymentQr(NOTED)!;
  assert.equal(prefilledUrl('CTG', open, 45_000), 'https://dl.vietqr.io/pay?app=icb&ba=0123456789@mb&am=45000&tn=Chuyen+tien&url=https://rof.aprwatch.com/da-tra.html');
  assert.match(prefilledUrl('MB', fixed, 180_000)!, /\?app=mb&ba=0011012345678@stb&am=180000&tn=thanh\+toan\+don\+hang&url=/);
  assert.deepEqual(BANK_OPTIONS.filter(({ code }) => prefilledUrl(code, open, 1)).map(({ code }) => code).sort(), ['ACB', 'BIDV', 'CTG', 'MB', 'OCB']);
  assert.equal(prefilledUrl('MB', open, 0), undefined); assert.equal(prefilledUrl('MB', parsePaymentQr(SHOP)!, 500_000), undefined);
  for (const note of ['DH-123', 'trả tiền', 'a&am=1', 'x'.repeat(91)]) assert.equal(prefilledUrl('MB', { ...open, note }, 1000), undefined, note);
  assert.ok(!prefilledUrl('MB', { ...open, name: 'A&url=x' }, 1000)!.includes('bn='));
  const card = parsePaymentQr(sign(OPEN.slice(0, -8).replace('QRIBFTTA', 'QRIBFTTC')))!; assert.equal(card.kind, 'transfer'); assert.equal(prefilledUrl('MB', card, 1000), undefined);
});

test("the specification's card codes, amounts and questions to the payer are understood", () => {
  const card = '00020101021138600010A00000072701300006970403011697040311012345670208QRIBFTTC53037045802VN63044F52';
  const paidCard = '00020101021238600010A00000072701300006970403011697040311012345670208QRIBFTTC530370454061800005802VN62340107NPS68690819thanh toan don hang6304A203';
  assert.deepEqual([card, paidCard].map((text) => { const { account, amount, address } = parsePaymentQr(text)!; return [account, amount, address]; }), [['9704031101234567', 0, ''], ['9704031101234567', 180_000, '']]);
  const body = OPEN.slice(0, -8);
  assert.equal(parsePaymentQr(sign(body + '540650000.'))?.amount, 50_000); // "50000." is valid in the specification.
  const asked = parsePaymentQr(sign(body + '62070803***'))!;
  assert.deepEqual([asked.note, asked.address], ['', '']);
});

test('a bill number or a fee keeps a code out of the address that would lose it', () => {
  const body = OPEN.slice(0, -8);
  assert.equal(parsePaymentQr(sign(body + '62060802DH'))?.address, '0123456789@mb');
  for (const extra of ['62110107NPS6869', '550201', '55020256045000', '55020357041.50']) assert.equal(parsePaymentQr(sign(body + extra))?.address, '', extra);
});
