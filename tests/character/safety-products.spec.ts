import { test, expect } from '@playwright/test';
import { characterFixture } from './fixture';
import { validateAndNormalizeUserData } from '../../server/dataValidation';
import { getSafetyFundPrincipal, getSafetyInvestmentRemaining } from '../../src/utils/safetyInvestments';

test('selected savings products track top-ups and withdrawals without changing bank money or jar budgets', async ({ page }, info) => {
  test.setTimeout(90000);
  const vi = info.project.name === 'phone-light';
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en' });
  const initial = { id: 'synthetic-flex', providerType: 'tikop' as const, providerName: 'Tikop', productName: 'Synthetic Flexible',
    principalAmount: 1000000, annualInterestRate: 6, startDate: '2026-01-01', maturityDate: '2027-12-31' };
  fixture.finance().safetyInvestments = [initial, { ...initial, id: 'synthetic-term', productName: 'Synthetic Term', principalAmount: 2000000 }];
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/data', async route => {
    if (route.request().method() === 'PUT') {
      const result = validateAndNormalizeUserData(route.request().postDataJSON(), fixture.finance() as unknown as Record<string, unknown>);
      if (!result.value) return route.fulfill({ status: 400, json: { error: result.error } });
    }
    return route.fallback();
  });
  await page.goto('/');
  await page.getByRole('button', { name: vi ? 'Quản lý hũ' : 'Manage jars', exact: true }).click();
  const summary = page.locator('[data-safety-fund-summary]');
  await summary.locator('summary').click();
  await summary.getByRole('checkbox', { name: 'Tikop · Synthetic Flexible' }).check();
  await expect.poll(() => getSafetyFundPrincipal(fixture.finance().safetyInvestments)).toBe(1000000);
  await expect(summary.locator('[data-safety-fund-total]')).toContainText(vi ? '1.000.000' : '1,000,000');
  const baseline = structuredClone({ jars: fixture.finance().jars, bank: fixture.finance().bankAccounts, tx: fixture.finance().transactions, income: fixture.finance().monthlyIncome });
  await page.getByRole('button', { name: /^(Investments|Đầu Tư)$/ }).click();
  await page.getByRole('button', { name: /^(Interest-bearing Safety Fund|Quỹ An Toàn Sinh Lãi)$/i }).click();
  const product = page.locator('[data-safety-investment="synthetic-flex"]');
  await product.getByRole('button', { name: vi ? 'Nạp tiền' : 'Deposit', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#safety-deposit-amount').fill('500000');
  await dialog.locator('#safety-deposit-notes').fill('Synthetic top-up');
  await dialog.screenshot({ path: info.outputPath('safety-deposit.png') });
  await dialog.getByRole('button', { name: vi ? 'Xác nhận nạp tiền' : 'Confirm deposit', exact: true }).click();
  await expect.poll(() => getSafetyInvestmentRemaining(fixture.finance().safetyInvestments[0])).toBe(1500000);
  expect(fixture.finance().safetyInvestments).toHaveLength(2);
  expect(fixture.finance().safetyInvestments[0].principalAmount).toBe(1000000);
  expect(fixture.finance().safetyInvestments[0].deposits).toHaveLength(1);
  await product.getByRole('button', { name: /^(Rút tiền|Withdraw)$/ }).click();
  await dialog.locator('#safety-withdrawal-amount').fill('200000');
  await dialog.getByRole('button', { name: /^(Xác nhận rút tiền|Confirm withdrawal)$/ }).click();
  await expect.poll(() => getSafetyFundPrincipal(fixture.finance().safetyInvestments)).toBe(1300000);
  expect(fixture.finance().jars).toEqual(baseline.jars);
  expect(fixture.finance().bankAccounts).toEqual(baseline.bank);
  expect(fixture.finance().transactions).toEqual(baseline.tx);
  expect(fixture.finance().monthlyIncome).toBe(baseline.income);
  await page.reload();
  await page.getByRole('button', { name: /^(Overview|Tổng quan)$/ }).click();
  await page.getByRole('button', { name: vi ? 'Quản lý hũ' : 'Manage jars', exact: true }).click();
  await expect(summary.locator('[data-safety-fund-total]')).toContainText(vi ? '1.300.000' : '1,300,000');
  await summary.screenshot({ path: info.outputPath('safety-savings.png') });
  await page.getByRole('button', { name: vi ? 'Ẩn toàn bộ số tiền' : 'Hide all amounts', exact: true }).click();
  await expect(summary.locator('[data-safety-fund-total]')).toContainText('••••');
  expect(await summary.innerText()).not.toMatch(/1[.,]300[.,]000/);
  expect(errors).toEqual([]);
});

test('same products are grouped without deleting legacy IDs; Add Deposit redirects to a confirmed top-up', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en' });
  const item = { id: 'old-one', providerType: 'tikop' as const, providerName: 'Tikop', productName: 'Synthetic Flexible',
    principalAmount: 1000000, annualInterestRate: 5, startDate: '2026-01-01', maturityDate: '2027-12-31' };
  fixture.finance().safetyInvestments = [item, { ...item, id: 'old-two' }, { ...item, id: 'different', productName: 'Synthetic Term' }];
  await page.route('**/api/data', async route => {
    if (route.request().method() === 'PUT') {
      const result = validateAndNormalizeUserData(route.request().postDataJSON(), fixture.finance() as unknown as Record<string, unknown>);
      if (!result.value) return route.fulfill({ status: 400, json: { error: result.error } });
    }
    return route.fallback();
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(Investments|Đầu Tư)$/ }).click();
  await page.getByRole('button', { name: /^(Interest-bearing Safety Fund|Quỹ An Toàn Sinh Lãi)$/i }).click();
  await expect(page.locator('[data-safety-product]')).toHaveCount(2);
  await page.getByRole('button', { name: /^(Add Deposit|Thêm Khoản Gửi)$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[maxlength="100"]').last().fill('Synthetic Flexible');
  await dialog.locator('input[placeholder="10.000.000"]').fill('300000');
  await dialog.getByRole('button', { name: /^(Save Deposit|Lưu Khoản Gửi)$/ }).click();
  await expect(dialog.locator('#safety-deposit-amount')).toBeVisible();
  expect(fixture.finance().safetyInvestments[0].deposits).toBeUndefined();
  await dialog.getByRole('button', { name: vi ? 'Xác nhận nạp tiền' : 'Confirm deposit', exact: true }).click();
  await expect.poll(() => fixture.finance().safetyInvestments[0].deposits?.length).toBe(1);
  expect(fixture.finance().safetyInvestments.map(entry => entry.id)).toEqual(['old-one', 'old-two', 'different']);
  expect(fixture.finance().safetyInvestments[1]).toEqual({ ...item, id: 'old-two' });
  expect(fixture.finance().safetyInvestments[0].annualInterestRate).toBe(5);
  await expect(page.locator('[data-safety-product]')).toHaveCount(2);
  const group = page.locator('[data-safety-product]').filter({ hasText: 'Synthetic Flexible' });
  await group.getByRole('button', { name: /^(Rút tiền|Withdraw)$/ }).first().click();
  await dialog.locator('#safety-withdrawal-amount').fill('1500000');
  await dialog.getByRole('button', { name: /^(Xác nhận rút tiền|Confirm withdrawal)$/ }).click();
  await expect.poll(() => getSafetyInvestmentRemaining(fixture.finance().safetyInvestments[1])).toBe(800000);
  expect(getSafetyInvestmentRemaining(fixture.finance().safetyInvestments[0])).toBe(0);
  expect(fixture.finance().safetyInvestments.map(entry => entry.id)).toEqual(['old-one', 'old-two', 'different']);
  await page.getByRole('button', { name: /^(Add Deposit|Thêm Khoản Gửi)$/ }).click();
  await dialog.locator('input[maxlength="100"]').last().fill('Synthetic New Product');
  await dialog.locator('input[placeholder="10.000.000"]').fill('500000');
  await dialog.getByRole('checkbox', { name: vi ? 'Tính vào hũ An toàn' : 'Include in Safety jar', exact: true }).check();
  await dialog.getByRole('button', { name: /^(Save Deposit|Lưu Khoản Gửi)$/ }).click();
  await expect.poll(() => fixture.finance().safetyInvestments.length).toBe(4);
  await expect(page.locator('[data-safety-product]')).toHaveCount(3);
  expect(fixture.finance().safetyInvestments[3].includedInSafetyFund).toBe(true);
});
