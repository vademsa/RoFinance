import { test, expect, type Page } from '@playwright/test';
import { characterFixture } from './fixture';
import { validateAndNormalizeUserData } from '../../server/dataValidation';

const day = (offset: number) => { const date = new Date(); date.setDate(date.getDate() + offset); return date.toLocaleDateString('en-CA'); };
const debts = [{ id: 'debt-a', name: 'Synthetic phone', totalAmount: 6_000_000, monthlyPayment: 500_000 }, { id: 'debt-b', name: 'Synthetic gym', totalAmount: 3_600_000, monthlyPayment: 300_000 }];

async function setup(page: Page, vi: boolean, entryForm: 'quick' | 'full') {
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en', entryForm });
  const data = fixture.finance();
  // Saved by the previous version: no record of what was paid.
  data.debtItems = debts.map((debt) => ({ ...debt, remainingAmount: debt.totalAmount, startMonth: day(-70), endMonth: day(270), status: 'active', calculationMode: 'total' }));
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
  const remaining = (id: string) => fixture.finance().debtItems.find((debt) => debt.id === id)!.remainingAmount;
  const openDebts = async () => {
    await page.getByRole('button', { name: vi ? 'Quản lý hũ' : 'Manage jars', exact: true }).click();
    await page.getByRole('button', { name: vi ? 'Quản lý nợ' : 'Manage debts', exact: true }).click();
    return page.getByRole('dialog', { name: vi ? 'Quản lý nợ' : 'Manage debts', exact: true });
  };
  return { fixture, rejected, errors, remaining, openDebts };
}

test('an expense from the debt jar lowers the matching debts, and deleting it puts them back', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { fixture, rejected, errors, remaining, openDebts } = await setup(page, vi, 'full');
  const form = page.locator('[data-transaction-form]');
  await page.getByRole('button', { name: vi ? /^(Thêm giao dịch|Ghi)/i : /^(Add transaction|Record|Add)/i }).first().click();
  await expect(form).toBeVisible();
  const section = form.locator('[data-debt-payments]');
  await expect(section).toHaveCount(0);
  await form.locator('#transaction-jar').selectOption(fixture.finance().jars.find((jar) => jar.code === 'DEBT')!.id);
  await expect(section).toBeVisible();
  await form.locator('#transaction-amount').fill('800000');
  for (const debt of debts) await expect(section.getByRole('checkbox', { name: debt.name, exact: true })).toHaveAttribute('aria-checked', 'true');
  await page.screenshot({ path: info.outputPath('form.png') });
  // The user's own choice replaces the match and stays when the amount changes.
  await section.getByRole('checkbox', { name: debts[1].name, exact: true }).click();
  await form.locator('#transaction-amount').fill('500000');
  await expect(section.getByRole('checkbox', { name: debts[1].name, exact: true })).toHaveAttribute('aria-checked', 'false');
  await form.locator('button[type="submit"]').click();
  await expect(form).toHaveCount(0);
  await expect.poll(() => remaining('debt-a')).toBe(5_500_000);
  expect(remaining('debt-b')).toBe(3_600_000);
  const saved = fixture.finance().transactions.find((item) => item.debtPayments)!;
  expect(saved.debtPayments).toEqual([{ debtId: 'debt-a', amount: 500_000 }]);

  await page.reload();
  const manager = await openDebts();
  const card = manager.locator('[data-debt-id="debt-a"]');
  await expect(card.locator('[data-debt-progress]')).toBeVisible();
  await expect(card.locator('[data-debt-paid]')).toContainText(/500[.,]000/);
  await card.getByRole('button', { name: vi ? '1 giao dịch đã trừ' : '1 linked entry', exact: true }).click();
  await expect(card.locator('[data-debt-entries] li')).toHaveCount(1);
  await card.scrollIntoViewIfNeeded(); await page.screenshot({ path: info.outputPath('debts.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await manager.getByRole('button', { name: vi ? 'Đóng' : 'Close', exact: true }).click();
  await page.getByRole('button', { name: vi ? 'Giao dịch' : 'Transactions', exact: true }).first().click();
  await page.getByRole('button', { name: /^(Xóa giao dịch|Delete transaction)$/ }).first().click();
  await page.getByRole('alertdialog').getByRole('button', { name: /^(Xóa giao dịch|Delete transaction)$/ }).click();
  await expect.poll(() => remaining('debt-a')).toBe(6_000_000);
  expect(rejected).toEqual([]); expect(errors).toEqual([]);
});

test('past payments are recorded in one tap, by hand, and survive marking a debt paid and back', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { fixture, rejected, errors, remaining, openDebts } = await setup(page, vi, 'quick');
  const manager = await openDebts();
  const [first, second] = debts.map((debt) => manager.locator(`[data-debt-id="${debt.id}"]`));
  await first.getByRole('button', { name: vi ? /^Đã trả đủ \d+ kỳ/ : /^Paid all \d+/ }).click();
  await expect(first.locator('[data-debt-catch-up]')).toHaveCount(0);
  await expect.poll(() => remaining('debt-a')).toBeLessThan(6_000_000);
  const afterCatchUp = remaining('debt-a');
  await second.getByRole('button', { name: vi ? /^Sửa số đã trả/ : /^Edit amount paid/ }).click();
  const input = second.locator('input').last();
  await input.fill('9000000'); await second.locator('button[type="submit"]').click();
  await expect(second.getByRole('alert')).toBeVisible();
  await input.fill('600000'); await second.locator('button[type="submit"]').click();
  await expect.poll(() => remaining('debt-b')).toBe(3_000_000);
  await first.getByRole('button', { name: vi ? /^Đánh dấu đã hoàn thành/ : /^Mark as paid/ }).click();
  await expect.poll(() => fixture.finance().debtItems[0].status).toBe('paid');
  await first.getByRole('button', { name: vi ? /^Đánh dấu chưa trả hết/ : /^Mark as unpaid/ }).click();
  await expect.poll(() => remaining('debt-a')).toBe(afterCatchUp);
  expect(rejected).toEqual([]); expect(errors).toEqual([]);
});
