import { expect, test, type Page } from '@playwright/test';
import { characterFixture } from './fixture';
import { DEFAULT_JARS } from '../../src/constants/defaultData';
import type { Transaction } from '../../src/types';

const past = (days: number) => new Date(Date.now() - days * 86400000 + 7 * 3600000).toISOString().slice(0, 10);
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const digits = async (page: Page, metric: string) => (await page.locator(`[data-metric="${metric}"]`).innerText()).replace(/\D/g, '');

test('simple overview answers what is left and hides advanced areas', async ({ page }, info) => {
  await characterFixture(page, { language: 'vi', experience: 'simple', entryForm: 'quick', light: info.project.name === 'phone-light' });
  await page.goto('/');
  await expect(page.locator('[data-ui="simple-overview"]')).toBeVisible();
  // The headline covers every jar, as in Full mode; 64.45% of 10,000,000 belongs to spending jars and 100,000 is spent.
  expect(await digits(page, 'budget')).toBe('9900000');
  expect(await digits(page, 'allowance')).toBe('6345000');
  expect(await digits(page, 'today')).toBe('100000');
  await expect(page.getByRole('button', { name: /Đầu [Tt]ư/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Hồ sơ nhân vật' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mở trợ lý tài chính AI' })).toHaveCount(0);
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('simple.png'), fullPage: true });
  await page.getByRole('button', { name: 'Ẩn toàn bộ số tiền' }).click();
  expect(await digits(page, 'budget')).toBe('');
  expect(await digits(page, 'allowance')).toBe('');
  expect(await page.locator('[data-ui="simple-overview"]').innerText()).not.toMatch(/\d{1,3}(\.\d{3})+/);
});

test('quick entry needs only amount and category and reuses the last jar and account', async ({ page }, info) => {
  const api = await characterFixture(page, { language: 'vi', experience: 'simple', entryForm: 'quick', light: info.project.name === 'phone-light',
    prepareFinance: (finance) => ({ ...finance, bankAccounts: [{ id: 'mb', bankName: 'MB', bankCode: 'MB', accountNumber: '123456', accountHolder: 'TEST', balance: 5000000,
      openingBalance: 5000000, balanceReconciled: true, lastSynced: '', status: 'connected', isManuallyAdded: true }],
      transactions: [...finance.transactions, { id: 'old-fuel', type: 'expense', amount: 60000, jarId: 'jar-play', bankAccountId: 'mb', paymentMethodCode: 'MB',
        category: 'Xăng xe', categoryId: 'default-expense-nec-fuel', date: past(0), description: 'Fuel' } as Transaction] }) });
  await page.goto('/');
  await expect(page.locator('[data-ui="simple-overview"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ghi một khoản chi' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Xem tất cả giao dịch' }).click();
  await page.getByRole('button', { name: 'Ghi một khoản chi' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('#transaction-amount')).toBeFocused();
  await expect(dialog.locator('#transaction-date, #transaction-jar, #transaction-payment-method, #expense-destination')).toHaveCount(0);
  await dialog.locator('#transaction-amount').fill('55000');
  await dialog.getByRole('button', { name: 'Lưu Giao Dịch' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Hãy chọn một danh mục.');
  await dialog.getByRole('button', { name: 'Xăng xe' }).click();
  await expect(dialog.locator('[data-quick-summary]')).toHaveText('Hưởng thụ · MBBank · Hôm nay');
  await page.screenshot({ path: info.outputPath('quick.png') });
  await noOverflow(page);
  await dialog.getByRole('button', { name: 'Lưu Giao Dịch' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => api.finance().transactions.find((tx) => tx.amount === 55000)).toMatchObject({ jarId: 'jar-play', bankAccountId: 'mb', categoryId: 'default-expense-nec-fuel', date: past(0) });
  await page.getByRole('button', { name: 'Tổng quan', exact: true }).filter({ visible: true }).click();
  await expect.poll(() => digits(page, 'today')).toBe('215000');
});

test('details keep the quick choices and expose every field', async ({ page }) => {
  const api = await characterFixture(page, { language: 'vi', experience: 'simple', entryForm: 'quick' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Ghi chi', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#transaction-amount').fill('200000');
  await dialog.getByRole('button', { name: 'Mục khác…' }).click();
  await dialog.locator('[data-ui="category-picker-trigger"]').click();
  await page.locator('[data-ui="category-picker-option"]').filter({ hasText: 'Học phí' }).click();
  await expect(dialog.locator('[data-quick-summary]')).toHaveText('Giáo dục · Tiền mặt · Hôm nay');
  await dialog.getByRole('button', { name: 'Thêm chi tiết' }).click();
  await expect(dialog.locator('#transaction-jar')).toHaveValue('jar-edu');
  await dialog.locator('#transaction-jar').selectOption('jar-give');
  await dialog.getByRole('button', { name: 'Lưu Giao Dịch' }).click();
  await expect.poll(() => api.finance().transactions.find((tx) => tx.amount === 200000)).toMatchObject({ jarId: 'jar-give', category: 'Học phí' });
});

test('an existing account is offered simple mode and can return without losing data', async ({ page }) => {
  const api = await characterFixture(page, { language: 'vi', prepareFinance: (finance) => {
    const { experience: _, ...preferences } = finance.preferences; return { ...finance, preferences }; } });
  const before = structuredClone(api.finance().transactions);
  await page.goto('/');
  await expect(page.locator('[data-ui="remaining-budget-card"]')).toBeVisible();
  await page.getByRole('button', { name: 'Dùng thử' }).click();
  await expect(page.locator('[data-ui="simple-overview"]')).toBeVisible();
  await expect.poll(() => api.finance().preferences.experience).toBe('simple');
  await page.getByRole('button', { name: 'Chuyển sang chế độ Đầy đủ' }).click();
  await expect(page.locator('[data-ui="remaining-budget-card"]')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Mới trong bản 2.0' })).toHaveCount(0);
  await expect.poll(() => api.finance().preferences.experience).toBe('full');
  expect(api.finance().transactions).toMatchObject(before);
});

test('switching to simple while on investments returns to the overview', async ({ page }) => {
  await characterFixture(page, { language: 'vi' });
  await page.goto('/');
  await page.getByRole('button', { name: /^Đầu [Tt]ư$/ }).filter({ visible: true }).click();
  await page.getByRole('button', { name: 'Cài đặt hiển thị' }).click();
  await page.getByRole('button', { name: 'Đơn giản', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-ui="simple-overview"]')).toBeVisible();
});

test('an empty account is ready after three questions', async ({ page }, info) => {
  const api = await characterFixture(page, { language: 'vi', light: info.project.name === 'phone-light', prepareFinance: (finance) => {
    const { experience: _, entryForm: __, ...preferences } = finance.preferences;
    return { ...finance, monthlyIncome: 0, transactions: [], jars: DEFAULT_JARS, preferences: { ...preferences, monthlyResetDay: 1 },
      // A cycle that began before this month would be closed on load, and the account would no longer be empty.
      activeCycleStart: `${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 7)}-01` }; } });
  await page.goto('/');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Tiếp tục' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.locator('#welcome-income').fill('10000000');
  await page.screenshot({ path: info.outputPath('welcome.png') });
  await dialog.getByRole('button', { name: 'Tiếp tục' }).click();
  await dialog.getByRole('spinbutton').fill('25');
  await dialog.getByRole('button', { name: 'Tiếp tục' }).click();
  await dialog.getByRole('radio', { name: /Sinh viên/ }).check();
  await noOverflow(page);
  await dialog.getByRole('button', { name: 'Bắt đầu dùng' }).click();
  await expect(page.locator('[data-ui="simple-overview"]')).toBeVisible();
  expect(await digits(page, 'allowance')).toBe('7500000'); // 55 + 15 + 5 percent.
  await expect.poll(() => api.finance().preferences).toMatchObject({ monthlyResetDay: 25, experience: 'simple' });
  expect(api.finance()).toMatchObject({ monthlyIncome: 10000000, activeJarPlanId: 'student-starter' });
  expect(api.finance().jars.reduce((sum, jar) => sum + jar.targetBudget, 0)).toBe(10000000);
  await page.reload();
  await expect(page.locator('[data-ui="simple-overview"]')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('tapping any text in the remaining-money card opens the jars', async ({ page }, info) => {
  await characterFixture(page, { language: 'vi', experience: 'simple', light: info.project.name === 'phone-light' });
  for (const target of ['Hạn mức hũ còn lại', 'budget', 'allowance', 'per-day']) {
    await page.goto('/');
    const hero = page.locator('.simple-hero');
    const text = target.startsWith('Hạn') ? hero.getByText(target, { exact: true }) : hero.locator(`[data-metric=${target}]`);
    const box = (await text.boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + box.height / 2);
    await expect(page.getByRole('heading', { name: 'Quản lý hũ tài chính' })).toBeVisible();
  }
});

test('Simple mode, Full mode and the jars page show the same money', async ({ page }, info) => {
  await characterFixture(page, { language: 'vi', experience: 'simple', light: info.project.name === 'phone-light' });
  await page.goto('/');
  const simple = { budget: await digits(page, 'budget'), allowance: await digits(page, 'allowance') };
  expect(simple.budget).toBe('9900000');
  await page.getByRole('button', { name: 'Xem các hũ' }).click();
  await expect(page.getByText('Thặng Dư Còn Lại').locator('..')).toContainText('9.900.000');
  await page.goto('/');
  await page.getByRole('button', { name: 'Chuyển sang chế độ Đầy đủ' }).click();
  await expect(page.locator('[data-ui="remaining-budget-card"]')).toBeVisible();
  expect(await digits(page, 'budget')).toBe(simple.budget);
  expect(await digits(page, 'allowance')).toBe(simple.allowance);
});
