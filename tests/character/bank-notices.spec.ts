import { expect, test } from '@playwright/test';
import { characterFixture } from './fixture';
import type { BankAccount } from '../../src/types';

const day = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);

test('alerts are reviewed, saved once with the right account, or skipped', async ({ page }, info) => {
  const api = await characterFixture(page, { language: 'vi', experience: 'simple', light: info.project.name === 'phone-light', prepareFinance: (finance) => ({ ...finance,
    bankAccounts: [{ id: 'tcb', bankName: 'Techcombank', bankCode: 'TCB', accountNumber: '19012345678', accountHolder: 'TEST', balance: 5000000, openingBalance: 5000000, balanceReconciled: true, lastSynced: '', status: 'connected', isManuallyAdded: true } as BankAccount] }) });
  const base = { bankCode: 'TCB', date: day(), receivedAt: new Date().toISOString() };
  let notices = [{ ...base, id: 'aaaaaaaa-1111-4111-8111-111111111111', direction: 'expense', amount: 45000, description: 'TAP HOA CO BA' },
    { ...base, id: 'bbbbbbbb-1111-4111-8111-111111111111', direction: 'expense', amount: 70000, description: 'LE VAN Y chuyen tien' }];
  await page.context().route('**/api/bank-notices**', (route) => route.fulfill({ json: { notices } }));
  await page.context().route('**/api/bank-notices/*/dismiss', (route) => { notices = notices.filter((notice) => !route.request().url().includes(notice.id)); return route.fulfill({ json: { success: true } }); });
  await page.goto('/');
  await page.getByRole('button', { name: '2 khoản chờ xác nhận' }).click();
  const dialog = page.getByRole('dialog', { name: 'Chờ xác nhận' });
  const shop = dialog.locator('[data-notice^="aaaaaaaa"]'), person = dialog.locator('[data-notice^="bbbbbbbb"]');
  await expect(shop.getByText('Đi chợ & Siêu thị')).toBeVisible();
  await expect(shop.getByText('App tự chọn theo thói quen của bạn.')).toBeVisible();
  await expect(person.getByText('App đoán, chưa chắc. Xem lại trước khi lưu.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('review.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await shop.getByRole('button', { name: 'Lưu' }).click();
  await expect(shop).toHaveCount(0);
  await expect.poll(() => api.finance().transactions.filter((tx) => tx.amount === 45000)).toMatchObject([{ jarId: 'jar-nec', bankAccountId: 'tcb', date: day(), bankTransactionId: 'notice:aaaaaaaa-1111-4111-8111-111111111111' }]);
  await person.getByRole('button', { name: 'Bỏ qua' }).click();
  await expect(dialog.getByText('Đã duyệt hết.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-ui="bank-notice-banner"]')).toHaveCount(0);
  await page.reload(); // The server still lists the saved one until it reads the saved data.
  await expect(page.locator('[data-ui="simple-overview"]')).toBeVisible();
  await expect(page.locator('[data-ui="bank-notice-banner"]')).toHaveCount(0);
  expect(api.finance().transactions.filter((tx) => tx.amount === 70000)).toHaveLength(0);
});

test('the connection guide gives one address per bank and shows what arrived', async ({ page }, info) => {
  await characterFixture(page, { language: 'vi', light: info.project.name === 'phone-light' });
  let connection: object = { url: null, last: null };
  await page.context().route('**/api/bank-notices**', (route) => route.fulfill({ json: { notices: [] } }));
  await page.context().route('**/api/bank-notices/connection', (route) => {
    if (route.request().method() === 'POST') connection = { url: 'https://example.test/api/bank-notices/in/KEY', last: null };
    return route.fulfill({ json: connection });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Cài đặt hiển thị' }).click();
  await page.getByRole('button', { name: 'Tự ghi từ thông báo ngân hàng' }).click();
  const dialog = page.getByRole('dialog', { name: 'Tự ghi từ thông báo ngân hàng' });
  await dialog.getByRole('button', { name: 'Tạo đường dẫn riêng' }).click();
  await dialog.getByLabel('Ngân hàng').selectOption('VCB');
  await expect(dialog.locator('[data-notice-url]')).toHaveText('https://example.test/api/bank-notices/in/KEY?bank=VCB');
  await expect(dialog.locator('[data-notice-last]')).toHaveText('Chưa nhận được thông báo nào.');
  connection = { ...connection, last: { at: new Date().toISOString(), status: 'unreadable', text: 'Bạn có giao dịch mới' } };
  await dialog.getByRole('button', { name: 'Kiểm tra lại' }).click();
  await expect(dialog.locator('[data-notice-last]')).toContainText('chưa đọc được số tiền');
  await expect(dialog.getByText('Bạn có giao dịch mới')).toBeVisible();
  await page.screenshot({ path: info.outputPath('setup.png'), fullPage: true });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

const account = (id: string, bankCode: string, bankName: string, accountNumber: string) => ({ id, bankName, bankCode, accountNumber, accountHolder: 'TEST', balance: 5000000, openingBalance: 5000000, balanceReconciled: true, lastSynced: '', status: 'connected', isManuallyAdded: true }) as BankAccount;

test('a transfer between own accounts records itself once and an unclear one asks', async ({ page }, info) => {
  const api = await characterFixture(page, { language: 'vi', light: info.project.name === 'phone-light', prepareFinance: (finance) => ({ ...finance, bankAccounts: [account('tcb', 'TCB', 'Techcombank', '19012345888'), account('vcb', 'VCB', 'Vietcombank', '0123456212')] }) });
  const at = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
  const entry = (id: string, direction: string, bankCode: string, amount: number, seconds: number) => ({ id: `${id.repeat(8)}-1111-4111-8111-111111111111`, direction, bankCode, amount, date: day(), description: 'chuyen tien', receivedAt: at(seconds) });
  const notices = [entry('a', 'expense', 'TCB', 10000, 60), entry('b', 'income', 'VCB', 10000, 58), entry('c', 'expense', 'TCB', 50000, 600), entry('d', 'income', 'TCB', 50000, 598)];
  await page.context().route('**/api/bank-notices**', (route) => route.fulfill({ json: { notices } }));
  await page.goto('/');
  const transfers = () => api.finance().transactions.filter((tx) => tx.type === 'transfer');
  await expect.poll(() => transfers().map((tx) => [tx.amount, tx.bankAccountId, tx.transferToBankAccountId])).toEqual([[10000, 'tcb', 'vcb']]);
  await expect(page.getByText(/Đã ghi chuyển khoản nội bộ/)).toBeVisible();
  await page.getByRole('button', { name: '2 khoản chờ xác nhận' }).click();
  const card = page.locator('[data-own-transfer]');
  await card.getByRole('button', { name: 'Lưu' }).click();
  await expect(card.getByRole('alert')).toHaveText('Chọn hai tài khoản khác nhau.');
  await card.getByLabel('Đến tài khoản').selectOption('vcb');
  await card.getByRole('button', { name: 'Lưu' }).click();
  await expect(page.getByText('Đã duyệt hết.')).toBeVisible();
  await expect.poll(() => transfers().length).toBe(2);
  expect(api.finance().bankAccounts.map((item) => item.balance)).toEqual([4940000, 5060000]);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Giao dịch', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: 'Chuyển giữa hai tài khoản của tôi' }).first();
  await expect(row).toContainText('Nội bộ, không tính thu chi');
  await row.getByRole('button', { name: 'Xóa giao dịch' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Xóa giao dịch' }).click();
  await expect.poll(() => transfers().length).toBe(1);
});

test('the phone transaction list fits the screen with aligned jar tags', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone-light');
  await characterFixture(page, { language: 'vi', light: true, prepareFinance: (finance) => ({ ...finance, bankAccounts: [account('tcb', 'TCB', 'Techcombank', '19012345888')],
    transactions: ['jar-nec', 'jar-play', 'jar-edu'].map((jarId, index) => ({ ...finance.transactions[0], id: `row-${index}`, jarId, amount: 123456789, description: 'NGUYEN THI NGAN chuyen tien mua do an sang cho ca nha' })) }) });
  await page.goto('/');
  await page.getByRole('button', { name: 'Giao dịch', exact: true }).click();
  const tags = page.locator('[data-jar-tag]');
  await expect(tags).toHaveCount(3);
  const boxes = await Promise.all([0, 1, 2].map((index) => tags.nth(index).boundingBox()));
  expect(new Set(boxes.map((box) => Math.round(box!.x))).size).toBe(1);
  expect(new Set(boxes.map((box) => Math.round(box!.height))).size).toBe(1);
  const table = page.getByRole('table');
  expect(await table.evaluate((node) => node.parentElement!.scrollWidth - node.parentElement!.clientWidth)).toBe(0);
  await expect(page.getByLabel('Số dư Techcombank')).toHaveCount(0);
  await page.getByRole('button', { name: /^Số dư 1 tài khoản/ }).click();
  await expect(page.getByLabel('Số dư Techcombank', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Lọc', exact: true }).click();
  await page.getByRole('combobox').filter({ hasText: 'Tất cả Hũ' }).selectOption('jar-play');
  await expect(tags).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Lọc · 1' })).toBeVisible();
});
