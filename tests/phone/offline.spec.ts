import { expect, test, type Page } from '@playwright/test';
import { openPhone } from './phone';

const overview = (page: Page) => page.locator('[data-ui="simple-overview"]');
const banner = (page: Page) => page.locator('[data-ui="storage-banner"]');
const addExpense = async (page: Page, amount: string) => {
  await page.getByRole('button', { name: 'Ghi chi', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.locator('#transaction-amount').fill(amount);
  await form.getByRole('button', { name: 'Mục khác…' }).click();
  await form.locator('[data-ui="category-picker-trigger"]').click();
  await page.locator('[data-ui="category-picker-option"]').filter({ hasText: 'Học phí' }).click();
  await form.getByRole('button', { name: 'Lưu Giao Dịch' }).click();
  await expect(form).toHaveCount(0);
};
const amounts = (data: any) => data.transactions.map((entry: any) => entry.amount).sort((a: number, b: number) => a - b);

test('the app opens, records and reopens in flight mode, then sends by itself', async ({ page }, info) => {
  const { api, network, stored } = await openPhone(page);
  await expect(overview(page)).toBeVisible();
  await expect.poll(async () => Object.keys(await stored()).length).toBe(4); // Books, user, key, owner.
  network.online = false;
  await page.reload();
  await expect(overview(page)).toContainText('100.000');
  await expect(banner(page)).toContainText('Bạn vẫn xem và ghi được');
  await page.screenshot({ path: info.outputPath('offline.png') });
  await addExpense(page, '43000');
  await expect(overview(page)).toContainText('43.000');
  await page.waitForTimeout(700);
  for (const [key, value] of Object.entries(await stored())) if (key.startsWith('prefs|')) expect(value + Buffer.from(value.split('.')[1], 'base64').toString('latin1')).not.toMatch(/transactions|43000|fixture@/);
  await page.reload();
  await expect(overview(page)).toContainText('43.000');
  await addExpense(page, '44000');
  await page.waitForTimeout(700);
  network.online = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(banner(page)).toHaveCount(0);
  await expect.poll(() => amounts(api.finance())).toEqual([43000, 44000, 100000]);
});

test('entries recorded offline join what another device saved meanwhile', async ({ page }) => {
  const { api, network } = await openPhone(page);
  await expect(overview(page)).toBeVisible(); await page.waitForTimeout(800);
  network.online = false;
  await addExpense(page, '43000'); await expect(banner(page)).toBeVisible();
  const server = api.finance();
  api.replaceFinanceFromServer({ ...server, transactions: [{ ...server.transactions[0], id: 'from-web', amount: 55000, description: 'Ghi trên web' }, ...server.transactions] });
  network.online = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => amounts(api.finance())).toEqual([43000, 55000, 100000]);
  await expect(overview(page)).toContainText('55.000'); await expect(banner(page)).toHaveCount(0);
  await addExpense(page, '44000');
  await expect.poll(() => amounts(api.finance())).toEqual([43000, 44000, 55000, 100000]);
});

test('when both sides changed the same entry, the phone lists what it could not send', async ({ page }, info) => {
  const { api, network } = await openPhone(page);
  await expect(overview(page)).toBeVisible(); await page.waitForTimeout(800);
  network.online = false;
  await addExpense(page, '43000'); await expect(banner(page)).toBeVisible();
  api.replaceFinanceFromServer({ ...api.finance(), activeCycleStart: '2020-01-25' });
  network.online = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(banner(page)).toContainText('chưa kịp gửi');
  await banner(page).getByRole('button', { name: 'Xử lý' }).click();
  await expect(page.locator('[data-ui="unsent-entries"]')).toContainText('43.000');
  await page.screenshot({ path: info.outputPath('conflict.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test('a signal too weak to answer still opens the books', async ({ page }) => {
  const { network } = await openPhone(page);
  await expect(overview(page)).toBeVisible(); await page.waitForTimeout(800);
  network.slow = true;
  await page.reload();
  await expect(overview(page)).toBeVisible({ timeout: 10000 });
});

test('signing out offline erases the books and the key', async ({ page }) => {
  const { network, stored } = await openPhone(page);
  await expect(overview(page)).toBeVisible(); await page.waitForTimeout(800);
  network.online = false;
  await page.reload(); await expect(overview(page)).toBeVisible();
  await addExpense(page, '43000');
  await page.getByRole('button', { name: 'Hồ sơ của Private account' }).click();
  await page.getByRole('button', { name: 'Đăng Xuất Tài Khoản' }).click();
  await expect(page.getByText('Có khoản ghi chưa gửi được')).toBeVisible();
  await page.getByRole('button', { name: 'Bỏ và đăng xuất' }).click();
  await expect(page.getByRole('button', { name: 'Đăng nhập / Tạo tài khoản' })).toBeVisible();
  await expect.poll(async () => Object.keys(await stored())).toEqual([]);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Đăng nhập / Tạo tài khoản' })).toBeVisible();
});

test('a session that ended keeps unsent entries sealed until the owner signs in', async ({ page }) => {
  const { api, network, endSession } = await openPhone(page);
  await expect(overview(page)).toBeVisible(); await page.waitForTimeout(800);
  network.online = false;
  await addExpense(page, '43000'); await expect(banner(page)).toBeVisible();
  endSession(); network.online = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByText('Phiên đăng nhập đã hết hạn.')).toBeVisible();
  network.online = false; await page.reload(); // No session: the books stay closed.
  await expect(page.getByRole('button', { name: 'Đăng nhập / Tạo tài khoản' })).toBeVisible();
  network.online = true;
  await page.getByRole('button', { name: 'Đăng nhập / Tạo tài khoản' }).click();
  await page.locator('input[type="email"]').fill('fixture@example.com');
  await page.locator('input[type="password"]').first().fill('synthetic-password');
  await page.locator('input[type="password"]').first().press('Enter');
  await expect(overview(page)).toContainText('43.000');
  await expect.poll(() => amounts(api.finance())).toEqual([43000, 100000]);
});
