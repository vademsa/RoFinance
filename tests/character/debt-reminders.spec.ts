import { expect, test } from '@playwright/test';
import { characterFixture } from './fixture';

const day = (offset: number) => new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

for (const experience of ['simple', 'full'] as const) test(`a debt close to its due date is shown until its payment is recorded, and AI is not offered (${experience})`, async ({ page }, info) => {
  const api = await characterFixture(page, { language: 'vi', experience, entryForm: experience === 'simple' ? 'quick' : 'full', light: info.project.name === 'phone-light',
    prepareFinance: (finance) => ({ ...finance, debtItems: [{ id: 'gym', name: 'Nợ Synthetic', totalAmount: 1_200_000, remainingAmount: 1_200_000, paidBefore: 0, monthlyPayment: 100_000,
      repayment: 'monthly', startMonth: day(2), endMonth: day(2 + 330), status: 'active' }] }) });
  await page.goto('/');
  const banner = page.locator('[data-ui="debt-due"]');
  await expect(banner).toContainText('còn 2 ngày đến hạn');
  await expect(page.getByRole('button', { name: /AI/ })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('due.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await banner.getByRole('button', { name: 'Đã thanh toán · Nợ Synthetic' }).click();
  await page.getByRole('dialog', { name: 'Đã thanh toán' }).getByRole('button', { name: 'Ghi khoản chi này' }).click();
  const form = page.getByRole('dialog');
  await expect(form.locator('#transaction-amount')).toHaveValue('100.000');
  await expect(form.locator('[data-debt-choice="gym"] [role="checkbox"]')).toHaveAttribute('aria-checked', 'true');
  await page.screenshot({ path: info.outputPath('entry.png') });
  await form.getByRole('button', { name: 'Lưu Giao Dịch' }).click();
  await expect(form).toHaveCount(0); await expect(banner).toHaveCount(0);
  await expect.poll(() => api.finance().debtItems[0].remainingAmount).toBe(1_100_000);
  const entry = api.finance().transactions.find((item) => item.debtPayments?.length)!;
  expect(entry).toMatchObject({ amount: 100_000, category: 'Trả góp', jarId: 'jar-debt', debtPayments: [{ debtId: 'gym', amount: 100_000 }] });
  await page.reload(); await expect(page.locator('main')).toBeVisible(); await expect(banner).toHaveCount(0);
});
