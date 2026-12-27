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
  await person.getByRole('button', { name: 'Lưu' }).click();
  await expect(person.getByRole('alert')).toHaveText('Chọn một danh mục trước khi lưu.');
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
