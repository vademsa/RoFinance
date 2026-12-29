import { test, expect } from '@playwright/test';
import { characterFixture } from './fixture';
import { validateAndNormalizeUserData } from '../../server/dataValidation';

test('Viettel Money can be saved and used for receipts after reload without changing jar budgets', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en' });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/data', async route => {
    if (route.request().method() === 'PUT') {
      const result = validateAndNormalizeUserData(route.request().postDataJSON(), fixture.finance() as unknown as Record<string, unknown>);
      if (!result.value) return route.fulfill({ status: 400, json: { error: result.error } });
    }
    return route.fallback();
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(Transactions|Giao dịch)$/ }).click();
  await page.getByRole('button', { name: /^(Account balances|Số dư \d+ tài khoản)/ }).click();
  await page.getByRole('button', { name: /^(Manage accounts|Quản lý tài khoản)$/ }).click();
  const manager = page.locator('.max-w-3xl').filter({ has: page.getByRole('heading', { name: /^(Accounts & Balances|Tài Khoản & Số Dư)$/ }) });
  await manager.getByRole('button', { name: /^(Add Account|Thêm tài khoản)/ }).click();
  await manager.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Viettel Money', exact: true }).click();
  await manager.getByLabel(vi ? 'Số tài khoản' : 'Account number', { exact: true }).fill('0990000001');
  await manager.getByLabel(vi ? 'Tên chủ tài khoản' : 'Account Holder', { exact: true }).fill('SYNTHETIC');
  await manager.getByLabel(vi ? 'Số dư hiện tại' : 'Current Balance', { exact: true }).fill('500000');
  await manager.getByRole('button', { name: /^(Save Account|Lưu tài khoản)$/ }).click();
  await expect.poll(() => fixture.finance().bankAccounts.find(account => account.bankCode === 'VIETTELMONEY')?.balance).toBe(500000);
  const wallet = fixture.finance().bankAccounts.find(account => account.bankCode === 'VIETTELMONEY')!;
  expect(wallet.bankName).toBe('Viettel Money');
  expect(wallet.accountNumber).toBe('0990000001');
  await manager.locator('header button').click();
  await page.reload();
  await page.getByRole('button', { name: /^(Transactions|Giao dịch)$/ }).click();
  const jars = structuredClone(fixture.finance().jars);
  await page.getByRole('button', { name: /^(New transaction|Ghi Nhận Giao Dịch Mới)$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^(Income|Thu Nhập)$/ }).click();
  await dialog.locator('#income-destination').selectOption('bank');
  await expect(dialog.locator('#income-bank-account option', { hasText: 'Viettel Money' })).toHaveCount(1);
  await dialog.locator('#income-bank-account').selectOption(wallet.id);
  await dialog.locator('#transaction-amount').fill('200000');
  await dialog.locator('input[maxlength="500"]').fill('Synthetic Viettel receipt');
  await dialog.getByRole('button', { name: /^(Save Transaction|Lưu Giao Dịch)$/ }).click();
  await expect.poll(() => fixture.finance().bankAccounts.find(account => account.id === wallet.id)?.balance).toBe(700000);
  const receipt = fixture.finance().transactions.find(transaction => transaction.description === 'Synthetic Viettel receipt')!;
  expect(receipt.bankAccountId).toBe(wallet.id);
  expect(receipt.paymentMethodCode).toBe('VIETTELMONEY');
  expect(receipt.jarId).toBe('');
  expect(fixture.finance().jars).toEqual(jars);
  expect(errors).toEqual([]);
});
