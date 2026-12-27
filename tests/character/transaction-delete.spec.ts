import { test, expect, type Page } from '@playwright/test';
import { characterFixture } from './fixture';
import { validateAndNormalizeUserData } from '../../server/dataValidation';
import { formatDateVI, formatVND } from '../../src/utils/formatters';
import { DEFAULT_APP_PREFERENCES, setRuntimePreferences } from '../../src/lib/preferences';

test.afterEach(() => setRuntimePreferences(DEFAULT_APP_PREFERENCES));

async function setup(page: Page, vi: boolean, income = false) {
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en' });
  const data = fixture.finance();
  data.bankAccounts = [{ id: 'delete-test-bank', bankCode: 'TCB', bankName: 'Techcombank', accountNumber: '123456789', accountHolder: 'SYNTHETIC',
    balance: 1000000, openingBalance: 1000000, balanceReconciled: true, lastSynced: '', status: 'connected', isManuallyAdded: true }];
  data.jars[0] = { ...data.jars[0], bankCode: 'TCB', bankName: 'Techcombank', accountNumber: '123456789', accountName: 'SYNTHETIC' };
  data.transactions[0] = { ...data.transactions[0], bankAccountId: 'delete-test-bank', paymentMethodCode: 'TCB', bankName: 'Techcombank',
    description: income ? 'Synthetic income to review' : 'Synthetic lunch to review', ...(income ? { type: 'income', jarId: '', amount: 250000, category: 'Thu nhập khác' } : {}) };
  data.isAmountsHidden = income;
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/data', async route => {
    if (route.request().method() === 'PUT') {
      const checked = validateAndNormalizeUserData(route.request().postDataJSON(), fixture.finance() as unknown as Record<string, unknown>);
      if (!checked.value) { errors.push(checked.error!); return route.fulfill({ status: 400, json: { error: checked.error } }); }
    }
    return route.fallback();
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(Transactions|Giao dịch)$/ }).click();
  await page.waitForTimeout(1000);
  setRuntimePreferences({ ...DEFAULT_APP_PREFERENCES, language: vi ? 'vi' : 'en' });
  return { fixture, errors };
}

test('delete requires explicit confirmation; Cancel, Enter, Escape, close and backdrop leave all finances untouched', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { fixture, errors } = await setup(page, vi);
  const before = structuredClone(fixture.finance());
  const writes = fixture.writes();
  const row = page.getByRole('row').filter({ hasText: 'Synthetic lunch to review' });
  const trigger = row.getByRole('button').last();
  const dialog = page.getByRole('alertdialog');
  await trigger.click();
  await expect(dialog).toContainText('Synthetic lunch to review');
  await expect(dialog).toContainText(formatDateVI(before.transactions[0].date));
  await expect(dialog).toContainText('NEC');
  await expect(dialog).toContainText('Techcombank · 123456789');
  await expect(dialog.locator('[data-delete-amount]')).toContainText(formatVND(100000));
  await expect(dialog.getByRole('button', { name: /^(Cancel|Hủy)$/ })).toBeFocused();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.screenshot({ path: info.outputPath('delete-confirmation.png') });
  await page.keyboard.press('Enter'); // Safest default: Enter cancels, it never deletes.
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click(); await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  await trigger.click(); await dialog.getByRole('button', { name: /^(Close delete confirmation|Đóng xác nhận xóa)$/ }).click();
  await expect(dialog).toHaveCount(0);
  await trigger.click(); await page.mouse.click(2, 2); await expect(dialog).toHaveCount(0);
  expect(fixture.finance()).toEqual(before); expect(fixture.writes()).toBe(writes);
  await trigger.click();
  await dialog.getByRole('button', { name: /^(Delete transaction|Xóa giao dịch)$/ }).evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => fixture.finance().transactions.length).toBe(0);
  expect(fixture.finance().bankAccounts[0].balance).toBe(before.bankAccounts[0].balance + 100000);
  expect(fixture.finance().jars[0].currentSpent).toBe(0);
  await expect(page.locator('#new-transaction-button')).toBeFocused();
  expect(errors).toEqual([]);
});

test('income deletion preserves amount privacy and only updates the account after confirmation', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { fixture, errors } = await setup(page, vi, true);
  const before = structuredClone(fixture.finance());
  const row = page.getByRole('row').filter({ hasText: 'Synthetic income to review' });
  await row.getByRole('button').last().click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(vi ? 'Khoản thu' : 'Income');
  await expect(dialog).toContainText(vi ? 'Tài khoản nhận' : 'Receiving account');
  await expect(dialog).toContainText(vi ? 'Ngoài hũ' : 'Outside jars');
  await expect(dialog.locator('[data-delete-amount]')).toContainText('••••');
  expect(await dialog.innerText()).not.toMatch(/250[.,]000/);
  expect(fixture.finance()).toEqual(before);
  await dialog.getByRole('button', { name: /^(Delete transaction|Xóa giao dịch)$/ }).click();
  await expect.poll(() => fixture.finance().transactions.length).toBe(0);
  expect(fixture.finance().bankAccounts[0].balance).toBe(before.bankAccounts[0].balance - 250000);
  expect(fixture.finance().jars).toEqual(before.jars);
  expect(fixture.finance().monthlyIncome).toBe(before.monthlyIncome);
  expect(errors).toEqual([]);
});

test('jar transfers show both jars and confirmation restores budgets without moving bank money', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { fixture, errors } = await setup(page, vi);
  const before = structuredClone(fixture.finance());
  await page.locator('#new-transaction-button').click();
  const entry = page.getByRole('dialog');
  await entry.getByRole('button', { name: /^(Transfer|Chuyển Hũ)$/ }).click();
  await entry.locator('#transaction-amount').fill('100000');
  await entry.locator('select').filter({ has: page.locator('option[value="jar-ffa"]') }).nth(1).selectOption('jar-ffa');
  await entry.locator('input[maxlength="500"]').fill('Synthetic budget transfer');
  await entry.getByRole('button', { name: /^(Save Transaction|Lưu Giao Dịch)$/ }).click();
  await expect.poll(() => fixture.finance().transactions.length).toBe(before.transactions.length + 1);
  const row = page.getByRole('row').filter({ hasText: 'Synthetic budget transfer' });
  await row.getByRole('button').last().click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(vi ? 'Chuyển hạn mức hũ' : 'Jar budget transfer');
  await expect(dialog).toContainText('NEC'); await expect(dialog).toContainText('FFA');
  await expect(dialog).not.toContainText(vi ? 'Tài khoản chi' : 'Paying account');
  await dialog.getByRole('button', { name: /^(Delete transaction|Xóa giao dịch)$/ }).click();
  await expect.poll(() => fixture.finance().transactions.length).toBe(before.transactions.length);
  expect(fixture.finance().jars).toEqual(before.jars);
  expect(fixture.finance().bankAccounts).toEqual(before.bankAccounts);
  expect(errors).toEqual([]);
});
