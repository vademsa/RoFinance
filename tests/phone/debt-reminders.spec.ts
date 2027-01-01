import { expect, test, type Page } from '@playwright/test';
import type { LocalAppData } from '../../src/lib/localDb';
import { openPhone } from './phone';

const notices = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('notices') || '[]')) as Promise<any[]>;
const day = (offset: number) => new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const withDebt = (finance: LocalAppData): LocalAppData => ({ ...finance, debtItems: [{ id: 'gym', name: 'Nợ Synthetic', totalAmount: 1_200_000, remainingAmount: 1_200_000, paidBefore: 0, monthlyPayment: 100_000,
  repayment: 'monthly', startMonth: day(3), endMonth: day(3 + 330), status: 'active' }] });
const bills = (notice: any) => JSON.parse(notice.extra.bills) as { debtId: string; due: string }[];

test('every debt reminds twice a day until paid, even from a notification that opens the app offline', async ({ page }, info) => {
  const { api, network } = await openPhone(page, { prepareFinance: withDebt });
  const banner = page.locator('[data-ui="debt-due"]');
  await expect(banner).toContainText('Nợ Synthetic'); await expect(banner).toContainText('còn 3 ngày đến hạn');
  await page.screenshot({ path: info.outputPath('banner.png') });
  await expect.poll(async () => (await notices(page)).length).toBeGreaterThan(50);
  const first = await notices(page);
  expect([...new Set(first.map((notice) => new Date(new Date(notice.schedule.at).getTime() + 7 * 3_600_000).getUTCHours()))].sort((a, b) => a - b)).toEqual([9, 20]);
  expect(new Set(first.map((notice) => notice.id)).size).toBe(first.length);
  // One is already on the screen: it stays while unpaid and goes away once paid.
  await page.evaluate((id) => localStorage.setItem('notices-shown', JSON.stringify([{ id }])), first[0].id);
  await page.reload(); await expect(banner).toBeVisible(); await page.waitForTimeout(500);
  const shown = () => page.evaluate(() => JSON.parse(localStorage.getItem('notices-shown') || '[]').length);
  expect(await shown()).toBe(1);

  network.online = false;
  await page.evaluate((notice) => localStorage.setItem('notice-tap', JSON.stringify({ actionId: 'paid', notification: { extra: notice.extra } })), first[0]);
  await page.reload();
  const dialog = page.getByRole('dialog', { name: 'Đã thanh toán' });
  await expect(dialog).toContainText('100.000');
  await page.screenshot({ path: info.outputPath('paid.png') });
  await dialog.getByRole('button', { name: 'Chỉ trừ vào khoản nợ' }).click();
  await expect(banner).toHaveCount(0);
  const due = bills(first[0])[0].due;
  await expect.poll(async () => { const now = await notices(page); return now.length > 0 && now.every((notice) => bills(notice)[0].due > due); }).toBe(true);
  expect(await shown()).toBe(0);
  network.online = true; await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => { const [debt] = api.finance().debtItems; return [debt.remainingAmount, debt.paidThrough]; }).toEqual([1_100_000, due]);
});

test('signing out cancels every notification', async ({ page }) => {
  await openPhone(page, { prepareFinance: withDebt });
  await expect.poll(async () => (await notices(page)).length).toBeGreaterThan(50);
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Hồ sơ của Private account' }).click();
  await page.getByRole('button', { name: 'Đăng Xuất Tài Khoản' }).click();
  await expect(page.getByRole('button', { name: 'Đăng nhập / Tạo tài khoản' })).toBeVisible();
  await expect.poll(async () => (await notices(page)).length).toBe(0);
});

test('a refused permission is asked for once and explained with the debts', async ({ page }) => {
  await openPhone(page);
  await page.evaluate(() => localStorage.setItem('notices-denied', '1'));
  await page.evaluate(() => localStorage.removeItem('notices-allowed'));
  await page.locator('[data-debt-card]').click();
  const form = page.locator('[data-debt-form]');
  await form.getByLabel('Nợ gì?').fill('Nợ mới'); await form.locator('#debt-amount').fill('1200000');
  await form.getByRole('button', { name: /^Lưu/ }).click();
  await expect(page.locator('[data-ui="debt-reminder-note"]').getByRole('alert')).toContainText('đang chặn thông báo');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('notices-allowed'))).toBe('denied');
  expect(await notices(page)).toEqual([]);
});
