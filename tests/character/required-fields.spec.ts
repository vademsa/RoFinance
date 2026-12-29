import { test, expect, type Page, type Locator } from '@playwright/test';
import { characterFixture } from './fixture';
import { validateAndNormalizeUserData } from '../../server/dataValidation';

async function setup(page: Page, vi: boolean, mismatchedAccounts = false) {
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en' });
  const data = fixture.finance();
  data.jars = data.jars.map((jar, i) => ({ ...jar, bankCode: i === 1 ? 'VCB' : 'TCB', bankName: i === 1 ? 'Vietcombank' : 'Techcombank',
    accountNumber: i === 3 ? '999999999' : '123456789', accountName: 'SYNTHETIC' }));
  data.bankAccounts = ['TCB', 'VCB'].map(code => ({ id: `bank-${code}`, bankCode: code, bankName: code === 'TCB' ? 'Techcombank' : 'Vietcombank',
    accountNumber: '123456789', accountHolder: 'SYNTHETIC', balance: 10000000, openingBalance: 10000000,
    balanceReconciled: true, lastSynced: '', status: 'connected' as const, isManuallyAdded: true }));
  if (mismatchedAccounts) data.transactions.push(
    { ...data.transactions[0], id: 'synthetic-different-bank', bankAccountId: 'bank-VCB', paymentMethodCode: 'VCB', bankName: 'Vietcombank', description: 'Synthetic different paying bank' },
    { ...data.transactions[0], id: 'synthetic-legacy-bank', bankAccountId: undefined, paymentMethodCode: 'TCB', bankName: 'Techcombank', description: 'Synthetic legacy paying bank' },
  );
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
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
  const open = () => page.getByRole('button', { name: /^(New transaction|Ghi Nhận Giao Dịch Mới)$/ }).click();
  return { fixture, errors, open };
}

async function expectRequired(control: Locator) {
  await expect.poll(() => control.evaluate(el => {
    const labels = (el as HTMLInputElement).labels;
    if (labels?.length) return [...labels].some(label => label.matches('[data-required-field]') || label.querySelector('[data-required-field]'));
    return el.parentElement?.parentElement?.querySelector('[data-required-field]') != null;
  })).toBeTruthy();
}

test('expense defaults to linked bank, switches with jar, preserves manual Cash when editing', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { fixture, errors, open } = await setup(page, vi);
  await open();
  const dialog = page.getByRole('dialog');
  const account = dialog.locator('#transaction-payment-method');
  await expect(account).toHaveValue('bank-TCB');
  await expect(dialog.locator('label[for="transaction-payment-method"]')).toHaveText(vi ? 'Tài khoản chi' : 'Paying account');
  for (const id of ['transaction-amount', 'transaction-jar', 'transaction-date', 'transaction-payment-method']) await expectRequired(dialog.locator(`#${id}`));
  await expect(dialog.locator('input[maxlength="500"]')).not.toHaveAttribute('required');
  const starColor = await dialog.locator('label[for="transaction-amount"]').evaluate(el => getComputedStyle(el, '::before').color);
  expect(starColor).toBe(vi ? 'rgb(190, 18, 60)' : 'rgb(251, 113, 133)');
  await dialog.locator('#transaction-jar').selectOption('jar-safe');
  await expect(account).toHaveValue('bank-VCB');
  await account.selectOption('CASH');
  await dialog.locator('#transaction-amount').fill('200000');
  await expect(account).toHaveValue('CASH');
  await dialog.locator('input[maxlength="500"]').fill('Synthetic cash with linked jar');
  await dialog.screenshot({ path: info.outputPath('required-expense-form.png') });
  await dialog.getByRole('button', { name: /^(Save Transaction|Lưu Giao Dịch)$/ }).click();
  await expect.poll(() => fixture.finance().transactions.some(tx => tx.description === 'Synthetic cash with linked jar')).toBe(true);
  expect(fixture.finance().transactions.find(tx => tx.description === 'Synthetic cash with linked jar')?.bankAccountId).toBeUndefined();
  expect(fixture.finance().bankAccounts.filter(a => ['bank-TCB', 'bank-VCB'].includes(a.id)).every(a => a.balance === 10000000)).toBe(true);
  await page.getByRole('row').filter({ hasText: 'Synthetic cash with linked jar' }).getByRole('button').first().click();
  await expect(account).toHaveValue('CASH');
  await dialog.locator('#transaction-jar').selectOption('jar-nec');
  await expect(account).toHaveValue('bank-TCB');
  await dialog.getByRole('button', { name: /^(Save Changes|Lưu Thay Đổi)$/ }).click();
  await expect.poll(() => fixture.finance().transactions.find(tx => tx.description === 'Synthetic cash with linked jar')?.bankAccountId).toBe('bank-TCB');
  await expect.poll(() => fixture.finance().bankAccounts.find(a => a.id === 'bank-TCB')?.balance).toBe(9800000);
  expect(errors).toEqual([]);
});

test('income has a receiving label and mixed-account allocations require an explicit bank choice', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { fixture, errors, open } = await setup(page, vi);
  await open();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^(Income|Thu Nhập)$/ }).click();
  const account = dialog.locator('#transaction-payment-method');
  await expect(dialog.locator('label[for="transaction-payment-method"]')).toHaveText(vi ? 'Tài khoản nhận' : 'Receiving account');
  await expect(account).toHaveValue('bank-TCB');
  const jars = dialog.locator('[aria-labelledby="income-jars-label"]');
  await jars.getByRole('button').nth(2).click();
  await expect(account).toHaveValue('bank-TCB');
  await jars.getByRole('button').nth(1).click();
  await expect(account).toHaveValue('');
  await dialog.locator('#transaction-amount').fill('300000');
  await dialog.locator('input[maxlength="500"]').fill('Synthetic split income');
  await dialog.getByRole('button', { name: /^(Save Transaction|Lưu Giao Dịch)$/ }).click();
  await expect(dialog).toBeVisible();
  expect(fixture.finance().transactions.some(tx => tx.description === 'Synthetic split income')).toBe(false);
  await account.selectOption('bank-VCB');
  await dialog.getByRole('button', { name: /^(Save Transaction|Lưu Giao Dịch)$/ }).click();
  await expect.poll(() => fixture.finance().transactions.find(tx => tx.description === 'Synthetic split income')?.bankAccountId).toBe('bank-VCB');
  await expect.poll(() => fixture.finance().bankAccounts.find(a => a.id === 'bank-VCB')?.balance).toBe(10300000);
  expect(fixture.finance().bankAccounts.find(a => a.id === 'bank-TCB')?.balance).toBe(10000000);
  expect(errors).toEqual([]);
});

test('newly synchronized jar links auto-select their account; account editing, loans and optional fields have correct stars', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { errors, open } = await setup(page, vi);
  await open();
  let dialog = page.getByRole('dialog');
  await dialog.locator('#transaction-jar').selectOption('jar-play');
  await expect(dialog.locator('#transaction-payment-method')).toHaveValue('bank-jar-play');
  await dialog.getByRole('button', { name: /^(Cancel|Hủy)$/ }).click();
  await page.getByRole('button', { name: /^(Account balances|Số dư \d+ tài khoản)/ }).click();
  await page.getByRole('button', { name: /^(Manage accounts|Quản lý tài khoản)$/ }).click();
  const manager = page.locator('.max-w-3xl').filter({ has: page.getByRole('heading', { name: /^(Accounts & Balances|Tài Khoản & Số Dư)$/ }) });
  await manager.getByRole('button', { name: /^(Add Account|Thêm tài khoản)/ }).click();
  await expectRequired(manager.getByRole('combobox'));
  await expectRequired(manager.locator('input[placeholder="Nhập 6–19 chữ số"], input[placeholder="Enter 6–19 digits"]'));
  await expect(manager.locator('#bank-opening-balance')).not.toHaveAttribute('required'); // Initial balance can be omitted.
  await manager.getByRole('button', { name: /^(Close|Đóng)$/ }).click();
  await page.getByRole('button', { name: vi ? 'Công nợ · Cho vay' : 'Lending', exact: true }).click();
  await page.getByRole('button', { name: /^(Add loan|Thêm khoản cho vay)$/ }).click();
  dialog = page.getByRole('dialog');
  for (const id of ['loan-borrower', 'loan-title', 'loan-principal', 'loan-start-date', 'loan-bank-account']) await expectRequired(dialog.locator(`#${id}`));
  await expect(dialog.locator('#loan-due-date')).toHaveCount(0);
  await expect(dialog.locator('#loan-interest-terms')).not.toHaveAttribute('required');
  await expect(dialog.locator('#loan-jar').locator('..')).not.toHaveAttribute('data-required-field');
  await dialog.locator('#loan-jar').selectOption('jar-safe');
  await expect(dialog.locator('#loan-bank-account')).toHaveValue('bank-VCB');
  await dialog.locator('#loan-due-mode').selectOption('dated');
  await expectRequired(dialog.locator('#loan-due-date'));
  await dialog.locator('#loan-due-mode').selectOption('none');
  await expect(dialog.locator('#loan-due-date')).toHaveCount(0);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.screenshot({ path: info.outputPath('required-loan-form.png') });
  expect(errors).toEqual([]);
});

test('required captions update dynamically and do not mark optional, disabled or hidden fields', async ({ page }, info) => {
  await setup(page, info.project.name === 'phone-light');
  await page.evaluate(() => {
    const host = document.createElement('section'); host.id = 'synthetic-required-audit';
    host.innerHTML = '<label for="req-a">Required</label><input id="req-a" required>' +
      '<label>Wrapped<input required></label><label><span>Caption</span><select required><option>A</option></select></label>' +
      '<div><label>Adorned</label><div><input required></div></div>' +
      '<label>Optional<input></label><label>Disabled<input required disabled></label><label>Hidden<input type="hidden" required></label>' +
      '<span id="req-custom-label">Custom</span><div role="combobox" aria-labelledby="req-custom-label" aria-required="true"></div>';
    document.body.append(host);
  });
  const audit = page.locator('#synthetic-required-audit');
  await expect(audit.locator('[data-required-field]')).toHaveCount(5);
  await expect(audit.locator('label').nth(2)).not.toHaveAttribute('data-required-field');
  await expect(audit.locator('label').nth(2).locator('span')).toHaveAttribute('data-required-field', 'true');
  await audit.locator('#req-a').evaluate(el => el.removeAttribute('required'));
  await expect(audit.locator('[data-required-field]')).toHaveCount(4);
  await audit.locator('input[disabled]').evaluate(el => el.removeAttribute('disabled'));
  await expect(audit.locator('[data-required-field]')).toHaveCount(5);
  await audit.locator('[aria-required]').evaluate(el => el.setAttribute('aria-required', 'false'));
  await expect(audit.locator('[data-required-field]')).toHaveCount(4);
});

test('salary, debt and safety deposit forms mark actual mandatory fields without marking optional notes or zero-interest inputs', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { errors } = await setup(page, vi);
  await page.getByRole('button', { name: /^(Overview|Tổng quan)$/ }).click();
  await page.getByRole('button', { name: vi ? 'Quản lý hũ' : 'Manage jars', exact: true }).click();
  await page.getByRole('button', { name: vi ? 'Cập Nhật Thu Nhập' : 'Update Income', exact: true }).click();
  await expectRequired(page.locator('#salary-income-amount'));
  await expectRequired(page.locator('#salary-bank-account'));
  await expectRequired(page.locator('#salary-received-date'));
  await page.getByRole('button', { name: /^(Cancel|Hủy)$/ }).click();
  await page.getByRole('button', { name: vi ? 'Tự Tính % Hũ DEBT & Quản Lý Nợ' : 'Calculate DEBT % & Manage Debt', exact: true }).click();
  const debt = page.getByRole('dialog', { name: vi ? 'Quản lý nợ & phân bổ hũ' : 'Manage debts & jar allocation', exact: true });
  await debt.getByRole('button', { name: /^(Add Debt|Thêm khoản nợ mới)$/ }).click();
  for (const input of await debt.locator('form input[required]').all()) await expectRequired(input);
  await expect(debt.locator('form [data-required-field]')).toHaveCount(4);
  await debt.getByRole('button', { name: /^(Close debt management|Đóng quản lý nợ)$/ }).click();
  await page.getByRole('button', { name: /^(Investments|Đầu Tư)$/ }).click();
  await page.getByRole('button', { name: /^(Interest-bearing Safety Fund|Quỹ An Toàn Sinh Lãi)$/i }).click();
  await page.getByRole('button', { name: /^(Add Deposit|Thêm Khoản Gửi)$/ }).click();
  const safety = page.getByRole('dialog');
  for (const input of await safety.locator('input[required]').all()) await expectRequired(input);
  await expect(safety.locator('[data-required-field]')).toHaveCount(5);
  await expect(safety.locator('textarea')).not.toHaveAttribute('required');
  await expect(safety.locator('input[type="number"]')).not.toHaveAttribute('required');
  expect(await safety.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await safety.screenshot({ path: info.outputPath('required-safety-form.png') });
  expect(errors).toEqual([]);
});

test('editing preserves an account different from the jar and an unresolved legacy payment method', async ({ page }, info) => {
  const { fixture, errors } = await setup(page, info.project.name === 'phone-light', true);
  const before = structuredClone(fixture.finance());
  const dialog = page.getByRole('dialog');
  await page.getByRole('row').filter({ hasText: 'Synthetic different paying bank' }).getByRole('button').first().click();
  await expect(dialog.locator('#transaction-jar')).toHaveValue('jar-nec');
  await expect(dialog.locator('#transaction-payment-method')).toHaveValue('bank-VCB');
  await dialog.locator('#transaction-amount').fill('150000');
  await dialog.getByRole('button', { name: /^(Save Changes|Lưu Thay Đổi)$/ }).click();
  await expect.poll(() => fixture.finance().transactions.find(tx => tx.id === 'synthetic-different-bank')?.amount).toBe(150000);
  await expect.poll(() => fixture.finance().bankAccounts.find(a => a.id === 'bank-VCB')?.balance).toBe(before.bankAccounts.find(a => a.id === 'bank-VCB')!.balance - 50000);
  expect(fixture.finance().bankAccounts.find(a => a.id === 'bank-TCB')?.balance).toBe(before.bankAccounts.find(a => a.id === 'bank-TCB')!.balance);
  await page.getByRole('row').filter({ hasText: 'Synthetic legacy paying bank' }).getByRole('button').first().click();
  await expect(dialog.locator('#transaction-payment-method')).toHaveValue('LEGACY');
  await dialog.getByRole('button', { name: /^(Cancel|Hủy)$/ }).click();
  expect(errors).toEqual([]);
});

test('bulk entry auto-selects a shared jar account and requires a deliberate account for mixed jars', async ({ page }, info) => {
  const { fixture, errors } = await setup(page, info.project.name === 'phone-light');
  await page.getByRole('button', { name: /^(Bulk entry|Ghi hàng loạt)$/i }).click();
  const dialog = page.getByRole('dialog');
  const account = dialog.locator('#bulk-bank-account');
  await expect(account).toHaveValue('bank-TCB');
  await expectRequired(account);
  await dialog.getByRole('button', { name: /^(Add row|Thêm dòng)$/i }).click();
  const jars = dialog.locator('select').filter({ has: page.locator('option[value="jar-safe"]') });
  await jars.last().selectOption('jar-safe');
  await expect(account).toHaveValue('');
  await expect(dialog.getByRole('button', { name: /^(Confirm|Xác nhận) 2$/ })).toBeDisabled();
  await account.selectOption('bank-VCB');
  const amounts = dialog.locator('input[type="number"]');
  await amounts.first().fill('50000');
  await amounts.last().fill('60000');
  const descriptions = dialog.locator('input:not([type])');
  await descriptions.first().fill('Synthetic batch first');
  await descriptions.last().fill('Synthetic batch second');
  await expect(account).toHaveValue('bank-VCB');
  await dialog.getByRole('button', { name: /^(Confirm|Xác nhận) 2$/ }).click();
  await expect.poll(() => fixture.finance().transactions.filter(tx => tx.description.startsWith('Synthetic batch')).length).toBe(2);
  expect(fixture.finance().transactions.filter(tx => tx.description.startsWith('Synthetic batch')).every(tx => tx.bankAccountId === 'bank-VCB')).toBe(true);
  expect(errors).toEqual([]);
});
