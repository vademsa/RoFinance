import { test, expect } from '@playwright/test';
import { characterFixture } from './fixture';
import { getFinancialCycleStart, toLocalDateKey } from '../../src/utils/monthlyCycle';

test('a refused save is explained inside the dialog', async ({ page }) => {
  const last = getFinancialCycleStart(new Date(), 25); last.setDate(last.getDate() - 1);
  const api = await characterFixture(page, { language: 'vi', experience: 'simple', prepareFinance: (data) => {
    data.transactions = [{ ...data.transactions[0], id: 'old', date: toLocalDateKey(last), amount: 70000, jarId: data.jars[0].id }]; data.monthlySummaries = []; return data;
  } });
  await page.goto('/');
  await page.getByRole('button', { name: 'Chu kỳ trước' }).click(); await page.getByRole('button', { name: /^Sửa .*70/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Chỉnh Sửa Giao Dịch' });
  await dialog.locator('#transaction-date').fill(toLocalDateKey(new Date()));
  await expect(dialog.locator('[data-save-error]')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Lưu Thay Đổi' }).click();
  const error = dialog.locator('[data-save-error]');
  await expect(error).toContainText('không có đủ dữ liệu hũ'); await expect(error).toBeInViewport();
  expect(api.finance().transactions[0].date).toBe(toLocalDateKey(last));
  // Opened again, the dialog starts clean.
  await dialog.getByRole('button', { name: 'Hủy' }).click(); await page.getByRole('button', { name: /^Sửa .*70/ }).click(); await expect(error).toHaveCount(0);
});
