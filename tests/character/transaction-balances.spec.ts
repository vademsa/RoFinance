import { test, expect, type Page } from '@playwright/test';
import { characterFixture } from './fixture';
import { validateAndNormalizeUserData } from '../../server/dataValidation';
import { createMonthlyCycleSummary, getFinancialCycleStart, getPreviousFinancialCycleStart, toLocalDateKey } from '../../src/utils/monthlyCycle';

async function setup(page: Page, vi: boolean, hidden = false) {
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en' });
  const data = fixture.finance();
  data.bankAccounts = ['TCB', 'VCB'].map((code, i) => ({ id: `bank-${code}`, bankCode: code, bankName: code === 'TCB' ? 'Techcombank' : 'Vietcombank',
    accountNumber: i ? '987654321' : '123456789', accountHolder: 'SYNTHETIC', balance: i ? 123456 : 8765432,
    openingBalance: i ? 123456 : 8765432, balanceReconciled: !i, lastSynced: '', status: 'connected' as const, isManuallyAdded: true }));
  data.jars[0] = { ...data.jars[0], bankCode: 'TCB', bankName: 'Techcombank', accountNumber: '123456789', accountName: 'SYNTHETIC' };
  data.isAmountsHidden = hidden;
  const previous = getPreviousFinancialCycleStart(new Date(), 25);
  const summary = createMonthlyCycleSummary(previous, getFinancialCycleStart(new Date(), 25), [], data.jars, data.monthlyIncome);
  summary.jarBreakdown![0].availableBudget = 500000;
  summary.jarBreakdown![0].spent = 320000;
  summary.jarBreakdown![0].remaining = 180000;
  data.monthlySummaries = [summary];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/data', async route => {
    if (route.request().method() === 'PUT') {
      const checked = validateAndNormalizeUserData(route.request().postDataJSON(), fixture.finance() as unknown as Record<string, unknown>);
      if (!checked.value) { errors.push(checked.error!); return route.fulfill({ status: 400, json: { error: checked.error } }); }
    }
    return route.fallback();
  });
  await page.goto('/'); await page.getByRole('button', { name: /^(Transactions|Giao dịch)$/ }).click();
  await page.waitForTimeout(1000);
  return { fixture, errors, previous: toLocalDateKey(previous), open: () => page.locator('#new-transaction-button').click() };
}

test('actual account balances are separate from Max jar budgets; saved/edit transactions use Max without double counting', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { fixture, errors, open } = await setup(page, vi);
  await open(); const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[data-transaction-account-balance]')).toContainText(vi ? '8.765.432' : '8,765,432');
  await expect(dialog.locator('#transaction-payment-method option[value="bank-VCB"]')).toContainText(vi ? '123.456' : '123,456');
  const jar = fixture.finance().jars[0]; const remaining = jar.targetBudget - jar.currentSpent;
  const before = structuredClone(fixture.finance());
  await dialog.locator('#transaction-max').click();
  const numeric = async () => Number((await dialog.locator('#transaction-amount').inputValue()).replace(/\D/g, ''));
  await expect.poll(numeric).toBe(remaining);
  expect(fixture.finance()).toEqual(before);
  await dialog.locator('#transaction-payment-method').selectOption('bank-VCB');
  await expect(dialog.locator('[data-transaction-account-balance]')).toContainText(vi ? '123.456' : '123,456');
  await expect(dialog.locator('[data-transaction-account-balance]')).toContainText(vi ? 'Chưa đối soát' : 'Not reconciled');
  await dialog.locator('#transaction-max').click(); await expect.poll(numeric).toBe(remaining); // Not capped to bank money.
  await dialog.locator('#transaction-payment-method').selectOption('bank-TCB');
  const caption = dialog.locator('label[for="expense-destination"]');
  await expect(caption).toHaveCSS('color', vi ? 'rgb(51, 65, 85)' : 'rgb(228, 228, 231)');
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.screenshot({ path: info.outputPath('transaction-max-balances.png') });
  await dialog.locator('input[maxlength="500"]').fill('Synthetic max expense');
  await dialog.getByRole('button', { name: /^(Save Transaction|Lưu Giao Dịch)$/ }).click();
  await expect.poll(() => fixture.finance().transactions.some(tx => tx.description === 'Synthetic max expense')).toBe(true);
  await expect.poll(() => fixture.finance().bankAccounts[0].balance).toBe(8765432 - remaining);
  await page.getByRole('row').filter({ hasText: 'Synthetic max expense' }).getByRole('button').first().click();
  await expect(dialog.locator('#transaction-max')).toBeEnabled();
  await dialog.locator('#transaction-max').click(); await expect.poll(numeric).toBe(remaining);
  await dialog.getByRole('button', { name: /^(Save Changes|Lưu Thay Đổi)$/ }).click();
  await expect.poll(() => fixture.finance().transactions.filter(tx => tx.description === 'Synthetic max expense').length).toBe(1);
  expect(fixture.finance().bankAccounts[0].balance).toBe(8765432 - remaining);
  expect(errors).toEqual([]);
});

test('historical Max uses the selected cycle; empty jars disable Max and income/bank-only modes do not show a jar Max', async ({ page }, info) => {
  const { errors, previous, open } = await setup(page, info.project.name === 'phone-light');
  await open(); const dialog = page.getByRole('dialog');
  await dialog.locator('#transaction-date').fill(previous);
  await dialog.locator('#transaction-max').click();
  await expect.poll(async () => Number((await dialog.locator('#transaction-amount').inputValue()).replace(/\D/g, ''))).toBe(180000);
  await dialog.locator('#transaction-jar').selectOption('jar-safe');
  await expect(dialog.locator('#transaction-max')).toBeDisabled();
  await dialog.locator('#expense-destination').selectOption('bank');
  await expect(dialog.locator('#transaction-max')).toHaveCount(0);
  await expect(dialog.locator('[data-transaction-account-balance]')).toBeVisible();
  await dialog.getByRole('button', { name: /^(Income|Thu Nhập)$/ }).click();
  await expect(dialog.locator('#transaction-max')).toHaveCount(0);
  await dialog.locator('#income-destination').selectOption('bank');
  await expect(dialog.locator('#income-bank-account option[value="bank-TCB"]')).toContainText(/8[.,]765[.,]432/);
  await dialog.locator('#income-bank-account').selectOption('bank-VCB');
  await expect(dialog.locator('[data-transaction-account-balance]')).toContainText(/123[.,]456/);
  expect(errors).toEqual([]);
});

test('hidden balances stay hidden in every option and helper; Max fills a masked amount and cash does not invent a bank balance', async ({ page }, info) => {
  const { fixture, errors, open } = await setup(page, info.project.name === 'phone-light', true);
  await open(); const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[data-transaction-account-balance]')).toContainText('••••');
  expect(await dialog.innerText()).not.toMatch(/8[.,]765[.,]432|123[.,]456|3[.,]900[.,]000/);
  await dialog.locator('#transaction-max').click();
  await expect(dialog.locator('#transaction-amount')).toHaveAttribute('type', 'password');
  await expect.poll(async () => Number((await dialog.locator('#transaction-amount').inputValue()).replace(/\D/g, ''))).toBe(fixture.finance().jars[0].targetBudget - fixture.finance().jars[0].currentSpent);
  await dialog.locator('#transaction-payment-method').selectOption('CASH');
  await expect(dialog.locator('[data-transaction-account-balance]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
