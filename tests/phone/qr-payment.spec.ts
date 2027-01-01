import { test, expect, type Page } from '@playwright/test';
import jsQR from 'jsqr';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QRCodeSVG } from 'qrcode.react';
import { crc16, parsePaymentQr } from '../../src/utils/vietqr';
import { openPhone } from './phone';

const sign = (body: string) => body + '6304' + crc16(body + '6304');
const OPEN = sign('00020101021138540010A00000072701240006970422011001234567890208QRIBFTTA53037045802VN');
const FIXED = '00020101021238570010A00000072701270006970403011300110123456780208QRIBFTTA530370454061800005802VN62340107NPS68690819thanh toan don hang63042E2E';
const SHOP = sign('00020101021126280010A0000007750110010531427852045812530370' + '45802VN5910PHO HA NOI6005HANOI');
const drawing = (text: string) => 'data:image/svg+xml;base64,' + Buffer.from(renderToStaticMarkup(createElement(QRCodeSVG, { value: text, size: 480, marginSize: 4, xmlns: 'http://www.w3.org/2000/svg' } as never))).toString('base64');

/** A camera that looks at a slightly turned code on a grey table, and a phone that leaves the page when an installed app opens. */
async function phoneWithCamera(page: Page, text: string | null, installed = true) {
  await page.addInitScript(({ image, installed }) => {
    const w = window as any; w.opened = []; w.inside = (href: string) => href.startsWith(location.origin) || href.startsWith('blob:');
    navigator.mediaDevices.getUserMedia = async () => {
      if (!image) throw new DOMException('', 'NotAllowedError');
      const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720;
      const code = new Image(); code.src = image; await code.decode();
      const draw = () => { const c = canvas.getContext('2d')!; c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#777'; c.fillRect(0, 0, 1280, 720); c.translate(640, 360); c.rotate(.15); c.drawImage(code, -230, -230, 460, 460); };
      draw(); w.cameraTimer = setInterval(draw, 50);
      const stream = canvas.captureStream(20); w.camera = stream; return stream;
    };
    document.addEventListener('click', (event) => {
      const link = (event.target as HTMLElement).closest?.('a'); if (link && !w.inside(link.href)) { event.preventDefault(); w.opened.push(link.href); }
    }, true);
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (w.inside(this.href)) return click.call(this);
      w.opened.push(this.href); if (!installed) return;
      const show = (state: string) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state }); document.dispatchEvent(new Event('visibilitychange')); };
      setTimeout(() => { show('hidden'); setTimeout(() => show('visible'), 300); }, 100);
    };
  }, { image: text && drawing(text), installed });
}
/** What a bank would read from the picture that was saved. */
async function savedCode(page: Page) {
  const picture = await page.evaluate(async () => {
    const image = new Image(); image.src = (window as any).pictures.at(-1); await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 480; const c = canvas.getContext('2d')!; c.drawImage(image, 0, 0, 480, 480);
    return { size: image.naturalWidth, data: [...c.getImageData(0, 0, 480, 480).data] };
  });
  expect(picture.size).toBeGreaterThanOrEqual(720);
  return parsePaymentQr(jsQR(Uint8ClampedArray.from(picture.data), 480, 480)!.data)!;
}
const account = { id: 'acc-vcb', bankName: 'Vietcombank', bankCode: 'VCB', accountNumber: '1020304050', accountHolder: 'FIXTURE', balance: 5_000_000, balanceReconciled: true, openingBalance: 5_000_000, unallocatedOpeningBalance: 5_000_000, lastSynced: '', status: 'connected' as const, isManuallyAdded: true };
const start = (page: Page) => page.getByRole('button', { name: 'Quét QR trả tiền', exact: true }).click();

for (const experience of ['simple', 'full'] as const) test(`scan, enter an amount, send it to the bank and record the expense (${experience})`, async ({ page }, info) => {
  await phoneWithCamera(page, OPEN);
  const { api } = await openPhone(page, { experience, prepareFinance: (data) => ({ ...data, bankAccounts: [account] }) });
  await start(page);
  const dialog = page.getByRole('dialog', { name: 'Quét QR trả tiền' });
  await expect(dialog.locator('[data-ui=qr-receiver]')).toContainText('MBBank · 0123456789');
  expect(await page.evaluate(() => (window as any).camera.getTracks().every((track: MediaStreamTrack) => track.readyState === 'ended'))).toBe(true); // The camera goes off.
  await dialog.getByRole('button', { name: 'Trả bằng Vietcombank' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Hãy nhập số tiền.');
  await dialog.locator('#qr-amount').pressSequentially('45000'); await expect(dialog.locator('#qr-amount')).toHaveValue('45.000');
  await page.screenshot({ path: info.outputPath('pay.png') });
  await dialog.getByRole('button', { name: 'Trả bằng Vietcombank' }).click();
  await expect(dialog.getByRole('status')).toContainText('Bạn đã trả 45.000');
  expect(await page.evaluate(() => (window as any).opened)).toEqual([]);
  const saved = await savedCode(page); expect([saved.account, saved.amount]).toEqual(['0123456789', 45000]);
  await page.screenshot({ path: info.outputPath('back.png') });
  await dialog.getByRole('button', { name: 'Đã trả, ghi khoản chi' }).click(); await expect(dialog).toHaveCount(0);
  const form = page.getByRole('dialog', { name: 'Thêm Giao Dịch Mới' });
  await expect(form.locator('#transaction-amount')).toHaveValue('45.000'); await expect(form.locator('[data-quick-summary]')).toContainText('Vietcombank');
  await form.getByRole('button', { name: 'Ăn sáng', exact: true }).first().click(); await expect(form.locator('[data-quick-summary]')).toContainText('Vietcombank');
  const before = api.finance().transactions.length;
  await form.getByRole('button', { name: 'Lưu Giao Dịch' }).click(); await expect(form).toHaveCount(0);
  await expect.poll(() => api.finance().transactions.length).toBe(before + 1);
  expect(api.finance().transactions[0]).toMatchObject({ type: 'expense', amount: 45000, bankAccountId: 'acc-vcb', description: 'Chuyển tới MBBank 0123456789' });
  // The next ordinary entry starts empty.
  await page.getByRole('button', { name: 'Ghi giao dịch', exact: true }).click(); await expect(form.locator('#transaction-amount')).toHaveValue('0');
});

test('sharing hands the bank a picture with the amount, asks for nothing else and leaves no copy behind', async ({ page }, info) => {
  await phoneWithCamera(page, OPEN);
  const { api } = await openPhone(page, { prepareFinance: (data) => ({ ...data, bankAccounts: [account] }) }); await start(page);
  const dialog = page.getByRole('dialog', { name: 'Quét QR trả tiền' }), send = dialog.getByRole('button', { name: 'Trả bằng Vietcombank' });
  await send.click(); await expect(dialog.getByRole('alert')).toHaveText('Hãy nhập số tiền.');
  await dialog.locator('#qr-amount').fill('68000'); await page.screenshot({ path: info.outputPath('share.png') });
  await page.evaluate(() => { (window as any).shareError = 'Broken'; }); await send.click(); await expect(dialog.getByRole('alert')).toContainText('Lý do: Broken'); await dialog.getByRole('button', { name: 'Sửa số tiền hoặc ngân hàng' }).click();
  await page.evaluate(() => { (window as any).shareError = 'Share canceled'; }); await send.click(); await expect(dialog.getByRole('alert')).toContainText('chưa có app nào nhận mã');
  await expect(dialog.getByRole('button', { name: 'Đã trả, ghi khoản chi' })).toBeVisible();
  await page.evaluate(() => { (window as any).shareError = ''; }); await dialog.getByRole('button', { name: 'Gửi lại mã' }).click();
  await expect(dialog.getByRole('status')).toContainText('Bạn đã trả 68.000');
  const saved = await savedCode(page); expect([saved.account, saved.amount]).toEqual(['0123456789', 68000]);
  expect(await page.evaluate(() => [(window as any).album, (window as any).opened])).toEqual([undefined, []]); // Neither the photo library nor another address was touched.
  await dialog.getByRole('button', { name: 'Đã trả, ghi khoản chi' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).cached)).toBeNull();
  const form = page.getByRole('dialog', { name: 'Thêm Giao Dịch Mới' });
  await form.getByRole('button', { name: 'Ăn sáng', exact: true }).first().click(); await form.getByRole('button', { name: 'Lưu Giao Dịch' }).click();
  await expect.poll(() => api.finance().transactions[0]).toMatchObject({ amount: 68000, bankAccountId: 'acc-vcb' });
});

test("the iPhone's own share sheet is used first, and the plugin when it fails", async ({ page }) => {
  await phoneWithCamera(page, OPEN);
  await page.addInitScript(() => {
    const w = window as any; w.shared = [];
    Object.assign(Navigator.prototype, { canShare: (data: ShareData) => data.files?.[0].type === 'image/png', share: async ({ files }: ShareData) => {
      if (!navigator.userActivation.isActive) throw new DOMException('No tap', 'NotAllowedError');
      if (w.sheet) throw new DOMException('x', w.sheet);
      w.shared.push(files![0].name); (w.pictures ||= []).push(await new Promise((done) => { const reader = new FileReader(); reader.onload = () => done(reader.result); reader.readAsDataURL(files![0]); }));
    } });
  });
  await openPhone(page); await start(page);
  const dialog = page.getByRole('dialog', { name: 'Quét QR trả tiền' });
  await dialog.locator('#qr-amount').fill('31000'); await dialog.getByLabel('Trả bằng').selectOption('app:TCB');
  await page.evaluate(() => { (window as any).sheet = 'AbortError'; }); await dialog.getByRole('button', { name: 'Trả bằng Techcombank' }).click();
  await expect(dialog.getByRole('alert')).toContainText('chưa có app nào nhận mã'); expect(await page.evaluate(() => (window as any).cached)).toBeUndefined();
  await page.evaluate(() => { (window as any).sheet = ''; }); await dialog.getByRole('button', { name: 'Gửi lại mã' }).click();
  await expect(dialog.getByRole('status')).toContainText('Bạn đã trả 31.000'); expect(await page.evaluate(() => (window as any).shared)).toEqual(['vietqr.png']); expect((await savedCode(page)).amount).toBe(31000);
  await dialog.getByRole('button', { name: 'Sửa số tiền hoặc ngân hàng' }).click(); await page.evaluate(() => { (window as any).sheet = 'DataError'; }); await dialog.getByRole('button', { name: 'Trả bằng Techcombank' }).click();
  await expect(dialog.getByRole('status')).toContainText('Đã gửi mã'); expect(await page.evaluate(() => Boolean((window as any).cached))).toBe(true);
});

test('a bank that takes a filled-in transfer opens at once; changing the bank goes back to sharing', async ({ page }, info) => {
  await phoneWithCamera(page, OPEN); await openPhone(page); await start(page);
  const dialog = page.getByRole('dialog', { name: 'Quét QR trả tiền' }), bank = dialog.getByLabel('Trả bằng');
  await bank.selectOption('app:TCB'); await expect(dialog.getByRole('button', { name: /^(Trả bằng|Gửi|Lưu|Mở)/ })).toHaveCount(1); await expect(dialog).not.toContainText('Casso');
  await bank.selectOption('app:MB'); const open = dialog.getByRole('button', { name: 'Trả bằng MBBank' }); await expect(dialog.getByRole('button', { name: /^(Trả bằng|Gửi|Lưu|Mở)/ })).toHaveCount(1);
  await expect(dialog).toContainText('Casso nhận tài khoản người nhận');
  await open.click(); await expect(dialog.getByRole('alert')).toHaveText('Hãy nhập số tiền.'); expect(await page.evaluate(() => (window as any).opened)).toEqual([]);
  await dialog.locator('#qr-amount').fill('52000'); await page.screenshot({ path: info.outputPath('direct.png') }); await open.click();
  await expect(dialog.getByRole('status')).toContainText('Bạn đã trả 52.000');
  expect(await page.evaluate(() => (window as any).opened)).toEqual(['https://dl.vietqr.io/pay?app=mb&ba=0123456789@mb&am=52000&tn=Chuyen+tien&url=https://rof.aprwatch.com/da-tra.html']);
  await dialog.getByRole('button', { name: 'Chưa điền sẵn? Gửi mã QR' }).click(); await expect(dialog.getByRole('status')).toContainText('Đã gửi mã'); expect((await savedCode(page)).amount).toBe(52000);
});

test('a fixed amount cannot be changed, and a bank app that is not installed is explained', async ({ page }) => {
  await phoneWithCamera(page, FIXED, false); await openPhone(page); await start(page);
  const dialog = page.getByRole('dialog', { name: 'Quét QR trả tiền' });
  await expect(dialog.locator('#qr-amount')).toHaveValue('180.000'); await expect(dialog.locator('#qr-amount')).toHaveAttribute('readonly', '');
  await expect(dialog).toContainText('thanh toan don hang');
  await dialog.getByLabel('Trả bằng').selectOption('app:TCB'); await dialog.getByRole('button', { name: 'Trả bằng Techcombank' }).click();
  await dialog.getByRole('button', { name: 'Không nhận mã? Lưu ảnh và mở Techcombank' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Chưa mở được Techcombank');
  expect(await page.evaluate(() => (window as any).opened)).toEqual(['tcb://applink']); expect((await savedCode(page)).payload).toBe(FIXED);
});

test('without access to photos the code stays on the screen and no app is opened', async ({ page }) => {
  await phoneWithCamera(page, OPEN); await openPhone(page); await page.evaluate(() => { (window as any).refusePictures = true; }); await start(page);
  const dialog = page.getByRole('dialog', { name: 'Quét QR trả tiền' });
  await dialog.locator('#qr-amount').fill('20000'); await dialog.getByLabel('Trả bằng').selectOption('app:VCB'); await dialog.getByRole('button', { name: 'Trả bằng Vietcombank' }).click();
  await dialog.getByRole('button', { name: 'Không nhận mã? Lưu ảnh và mở Vietcombank' }).click();
  await expect(dialog.getByRole('alert')).toContainText('chụp màn hình'); await expect(dialog.getByRole('img', { name: 'Mã QR có số tiền' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).opened)).toEqual([]);
  await dialog.getByRole('button', { name: 'Mở Vietcombank' }).click(); await expect.poll(() => page.evaluate(() => (window as any).opened)).toEqual(['vietcombankmobile://']);
});

test('without a camera a picture works, wrong codes are refused and Back closes the page', async ({ page }) => {
  await phoneWithCamera(page, null); await openPhone(page); await start(page);
  const dialog = page.getByRole('dialog', { name: 'Quét QR trả tiền' });
  await expect(dialog.getByRole('status')).toContainText('chưa được dùng camera');
  const pick = async (text: string) => {
    const png = await page.evaluate(async (src) => { const i = new Image(); i.src = src; await i.decode(); const c = document.createElement('canvas'); c.width = 900; c.height = 1600; const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 1600); x.drawImage(i, 200, 500, 480, 480); return c.toDataURL().split(',')[1]; }, drawing(text));
    await dialog.locator('input[type=file]').setInputFiles({ name: 'qr.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  };
  await pick('https://example.com/pay'); await expect(dialog.getByRole('alert')).toContainText('không phải mã QR thanh toán');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') }); await expect(dialog.getByRole('alert')).toContainText('Không mở được ảnh');
  await pick(SHOP); await expect(dialog.locator('[data-ui=qr-receiver]')).toContainText('PHO HA NOI'); await expect(dialog).toContainText('Bạn cần nhập lại trong app ngân hàng');
  await page.evaluate(() => history.back()); await expect(dialog).toHaveCount(0);
});
