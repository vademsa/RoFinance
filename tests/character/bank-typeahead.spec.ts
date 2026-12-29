import { test, expect } from '@playwright/test';
import { characterFixture } from './fixture';

test('OPEN bank lists jump and scroll to typed prefixes, cycle initials and confirm or cancel correctly', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en' });
  fixture.finance().bankAccounts = [{
    id: 'synthetic-bank', bankCode: 'TCB', bankName: 'Techcombank', accountNumber: '123456789',
    accountHolder: 'SYNTHETIC', balance: 500000, openingBalance: 500000,
    balanceReconciled: true, lastSynced: '', status: 'connected', isManuallyAdded: true,
  }];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: /^(Transactions|Giao dịch)$/ }).click();
  await page.getByRole('button', { name: /^(Account balances|Số dư \d+ tài khoản)/ }).click();
  await page.getByRole('button', { name: /^(Manage accounts|Quản lý tài khoản)$/ }).click();
  const manager = page.locator('.max-w-3xl').filter({ has: page.getByRole('heading', { name: /^(Accounts & Balances|Tài Khoản & Số Dư)$/ }) });
  await manager.getByRole('button', { name: /^(Add Account|Thêm tài khoản)/ }).click();
  const picker = manager.getByRole('combobox');
  const list = page.getByRole('listbox');
  const activeOption = list.locator('[data-active="true"]');
  // Reproduce the actual report: open the list with a click before typing.
  await picker.click();
  await expect(list).toBeVisible();
  await picker.pressSequentially('vcb');
  await expect(activeOption).toHaveAttribute('data-bank-code', 'VCB');
  await expect(list).toBeVisible();
  await picker.press('Enter');
  await expect(picker).toHaveText('Vietcombank');
  await expect(list).toHaveCount(0);
  await picker.click();
  await picker.pressSequentially('tech');
  await expect(activeOption).toHaveAttribute('data-bank-code', 'TCB');
  await picker.press('Escape');
  await expect(picker).toHaveText('Vietcombank'); // Escape never commits the preview.
  await picker.click();
  for (const code of ['SEAB', 'STB', 'SHB', 'SHOPEEPAY', 'SEAB']) {
    await picker.press('s');
    await expect(activeOption).toHaveAttribute('data-bank-code', code);
    expect(await activeOption.evaluate(option => {
      const bounds = option.getBoundingClientRect();
      const viewport = option.parentElement!.getBoundingClientRect();
      return bounds.top >= viewport.top && bounds.bottom <= viewport.bottom;
    })).toBe(true);
  }
  await picker.press('Tab');
  await expect(list).toHaveCount(0);
  await expect(picker).not.toBeFocused();
  await picker.click();
  await picker.pressSequentially('viettelpay');
  await expect(activeOption).toHaveAttribute('data-bank-code', 'VIETTELMONEY');
  await page.waitForTimeout(1100); // The prefix expires after one second.
  await picker.press('u');
  await expect(activeOption).toHaveAttribute('data-bank-code', 'UOB');
  await picker.press('Enter');
  await expect(picker).toHaveText('UOB Việt Nam');
  await picker.click();
  await picker.press('Home');
  await expect(activeOption).toHaveAttribute('data-bank-code', '');
  await picker.press('ArrowDown');
  await expect(activeOption).toHaveAttribute('data-bank-code', 'TCB');
  await picker.press('ArrowDown');
  await expect(activeOption).toHaveAttribute('data-bank-code', 'SEAB');
  await picker.press('End');
  await expect(activeOption).toHaveAttribute('data-bank-code', 'SHOPEEPAY');
  await picker.press('ArrowUp');
  await expect(activeOption).toHaveAttribute('data-bank-code', 'ZALOPAY');
  await page.getByRole('option', { name: 'MBBank', exact: true }).click();
  await expect(picker).toHaveText('MBBank');
  await picker.click();
  await page.getByRole('option', { name: vi ? 'Chọn ngân hàng' : 'Select a bank', exact: true }).click();
  await expect(picker).toHaveText(vi ? 'Chọn ngân hàng' : 'Select a bank');
  await picker.click();
  await manager.getByRole('heading', { name: /^(Accounts & Balances|Tài Khoản & Số Dư)$/ }).click();
  await expect(list).toHaveCount(0);
  await manager.getByRole('article').getByRole('button').last().click();
  const editPicker = manager.locator('form').getByRole('combobox');
  await editPicker.click();
  await editPicker.pressSequentially('cake');
  await expect(activeOption).toHaveAttribute('data-bank-code', 'CAKE');
  await editPicker.screenshot({ path: info.outputPath('bank-trigger.png') });
  await page.screenshot({ path: info.outputPath('bank-list-open.png') });
  for (const width of [375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => list.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= window.innerWidth && rect.top >= 0 && rect.bottom <= window.innerHeight;
    })).toBe(true);
  }
  await editPicker.press('Enter');
  await expect(editPicker).toHaveText('Cake by VPBank');
  expect(fixture.finance().bankAccounts[0].bankCode).toBe('TCB'); // No save means no financial mutation.
  expect(errors).toEqual([]);
});
