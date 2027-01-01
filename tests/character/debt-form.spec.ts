import { test, expect, type Page } from '@playwright/test';
import { characterFixture } from './fixture';
import { validateAndNormalizeUserData } from '../../server/dataValidation';

const rates: Record<string, number> = { NEC: 50, SAFE: 15, FFA: 15, PLAY: 10, EDU: 7, GIVE: 3 };
async function setup(page: Page, vi: boolean, options: { income?: number; experience?: 'simple' | 'full' } = {}) {
  const income = options.income ?? 10_000_000;
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en', experience: options.experience || 'simple' });
  const data = fixture.finance();
  // A plan without a debt jar, like the one a new account starts from.
  data.monthlyIncome = income; data.transactions = [];
  data.jars = data.jars.filter((jar) => rates[jar.code]).map((jar) => ({ ...jar, percentage: rates[jar.code], currentSpent: 0, carryovers: [], transferredIn: [],
    cycleAllocation: rates[jar.code] * income / 100, targetBudget: rates[jar.code] * income / 100 }));
  const rejected: string[] = [], errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/data', async (route) => {
    if (route.request().method() === 'PUT') {
      const checked = validateAndNormalizeUserData(route.request().postDataJSON(), fixture.finance() as unknown as Record<string, unknown>);
      if (!checked.value) { rejected.push(checked.error!); return route.fulfill({ status: 400, json: { error: checked.error } }); }
    }
    return route.fallback();
  });
  await page.goto('/');
  const rate = (code: string) => fixture.finance().jars.find((jar) => jar.code === code)?.percentage;
  return { fixture, rejected, errors, rate, form: page.locator('[data-debt-form]') };
}
const label = (vi: boolean, a: string, b: string) => vi ? a : b;

test('a newcomer adds a monthly debt and its payment is reserved before investing and giving', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { fixture, rejected, errors, rate, form } = await setup(page, vi);
  await page.locator('[data-debt-card]').click();
  await expect(form).toBeVisible();
  await form.getByRole('button', { name: label(vi, 'Lưu khoản nợ', 'Save debt'), exact: true }).click();
  await expect(form.getByRole('alert')).toBeVisible();
  await form.getByRole('button', { name: label(vi, 'Trả góp', 'Instalments'), exact: true }).click();
  await form.locator('#debt-amount').fill('12000000');
  await form.getByRole('button', { name: '12', exact: true }).click();
  await expect(form.locator('[data-debt-payment]')).toContainText(/1[.,]000[.,]000/);
  await form.getByText(label(vi, 'Có lãi suất', 'It has interest'), { exact: true }).click();
  await form.locator('#debt-rate').fill('12');
  await form.getByText(label(vi, 'Có phí', 'It has a fee'), { exact: true }).click();
  await form.locator('#debt-fee').fill('240000');
  // 12,000,000 + 12% + 240,000 over 12 months.
  await expect(form.locator('[data-debt-payment]')).toContainText(/1[.,]140[.,]000/);
  await expect(form.locator('[data-jar-change]')).toHaveCount(3);
  await expect(form.locator('[data-jar-change="NEC"]')).toHaveCount(0);
  for (const width of [320, 375, 1280]) { await page.setViewportSize({ width, height: 812 }); expect(await form.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true); }
  await page.setViewportSize(vi ? { width: 375, height: 812 } : { width: 1280, height: 900 });
  await form.screenshot({ path: info.outputPath('form.png') });
  await form.getByRole('button', { name: label(vi, 'Lưu và chia lại hũ', 'Save and adjust jars'), exact: true }).click();
  await expect.poll(() => rate('DEBT')).toBe(11.4);
  expect([rate('FFA'), rate('GIVE'), rate('PLAY'), rate('SAFE'), rate('EDU'), rate('NEC')]).toEqual([5.5, 1.1, 10, 15, 7, 50]);
  expect(fixture.finance().debtItems[0]).toMatchObject({ repayment: 'monthly', totalAmount: 13_680_000, monthlyPayment: 1_140_000 });
  await page.screenshot({ path: info.outputPath('list.png') });

  // A shorter term raises the payment; finishing the debt offers everything back.
  await page.getByRole('button', { name: /^(Sửa khoản nợ|Edit debt) ·/ }).click();
  await form.locator('#debt-months').fill('6');
  await form.getByRole('button', { name: label(vi, 'Lưu và chia lại hũ', 'Save and adjust jars'), exact: true }).click();
  await expect.poll(() => rate('FFA')).toBe(0);
  expect(fixture.finance().debtItems).toHaveLength(1);
  await page.getByRole('button', { name: /^(Đánh dấu đã hoàn thành|Mark as paid) ·/ }).click();
  await page.locator('[data-debt-gap]').getByRole('button', { name: label(vi, 'Trả lại cho các hũ khác', 'Return it to the other jars'), exact: true }).click();
  await expect.poll(() => rate('FFA')).toBe(15);
  for (const [code, value] of Object.entries(rates)) expect(rate(code)).toBe(value);
  expect(rejected).toEqual([]); expect(errors).toEqual([]);
});

test('a debt paid once leaves the jars alone and shows its due date', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { fixture, rejected, errors, form } = await setup(page, vi);
  const before = structuredClone(fixture.finance().jars);
  await page.locator('[data-debt-card]').click();
  await form.locator('#debt-amount').fill('5000000');
  await form.getByText(label(vi, 'Trả một lần vào cuối', 'Once, at the end'), { exact: true }).click();
  await expect(form.locator('#debt-months')).toHaveCount(0);
  await form.getByRole('button', { name: label(vi, 'Lưu khoản nợ', 'Save debt'), exact: true }).click();
  await expect.poll(() => fixture.finance().debtItems[0]?.repayment).toBe('once');
  await expect(page.locator('[data-debt-id]')).toContainText(label(vi, 'Phải trả ngày', 'Due on'));
  await expect(page.locator('[data-debt-gap]')).toHaveCount(0);
  expect(fixture.finance().jars.map((jar) => jar.percentage)).toEqual(before.map((jar) => jar.percentage));
  expect(rejected).toEqual([]); expect(errors).toEqual([]);
});

test('a lower salary cannot be saved until the debt payment is reserved', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { fixture, rejected, errors, rate, form } = await setup(page, vi, { income: 0 });
  await page.locator('[data-debt-card]').click();
  await form.locator('#debt-amount').fill('12000000');
  await form.getByRole('button', { name: label(vi, 'Lưu khoản nợ', 'Save debt'), exact: true }).click();
  await expect.poll(() => fixture.finance().debtItems.length).toBe(1);
  const gap = page.locator('[data-debt-gap]');
  await gap.getByRole('button', { name: label(vi, 'Nhập thu nhập', 'Enter income'), exact: true }).click();
  const income = page.getByRole('dialog');
  await income.locator('#salary-income-amount').fill('20000000');
  await income.locator('[data-debt-short]').getByRole('button').click();
  await income.locator('.bg-indigo-600').last().click();
  await expect.poll(() => fixture.finance().monthlyIncome).toBe(20_000_000);
  await expect.poll(() => rate('DEBT')).toBe(5);
  await page.locator('[data-ui="simple-overview"]').getByRole('button', { name: label(vi, 'Quản lý hũ', 'Manage jars'), exact: true }).click();
  await page.getByRole('button', { name: label(vi, 'Cập Nhật Thu Nhập', 'Update Income'), exact: true }).click();
  await income.locator('#salary-income-amount').fill('10000000');
  await expect(income.locator('[data-debt-short]')).toBeVisible();
  await income.locator('.bg-indigo-600').last().click();
  await expect(income).toContainText(label(vi, 'chưa đủ tiền trả nợ', 'cannot cover'));
  expect(fixture.finance().monthlyIncome).toBe(20_000_000);
  await income.locator('[data-debt-short]').getByRole('button').click();
  await income.locator('.bg-indigo-600').last().click();
  await expect.poll(() => fixture.finance().monthlyIncome).toBe(10_000_000);
  expect(rate('DEBT')).toBe(10); expect(rate('NEC')).toBe(50);
  expect(rejected).toEqual([]); expect(errors).toEqual([]);
});
