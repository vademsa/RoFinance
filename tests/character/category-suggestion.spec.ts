import { test, expect } from '@playwright/test';
import { characterFixture } from './fixture';

test('a repeated time and amount preselects its category, a manual choice wins, and saving keeps it', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en' });
  const data = fixture.finance(), base = data.transactions[0];
  // 12:10 in Vietnam on the fixture's current day, with lunches on the previous four days.
  const noon = Date.parse(`${base.date}T12:10:00+07:00`), day = 86_400_000;
  data.transactions = [1, 2, 3, 4].map(offset => {
    const time = noon - offset * day + offset * 60_000;
    return { ...base, id: `tx-${time}`, amount: offset % 2 ? 35000 : 50000, category: 'Ăn trưa', categoryId: 'default-expense-nec-lunch',
      date: new Date(time + 7 * 3_600_000).toISOString().slice(0, 10), description: 'Synthetic lunch' };
  });
  await page.clock.setFixedTime(noon);
  await page.goto('/');
  const open = () => page.getByRole('button', { name: vi ? 'Ghi chi' : 'Add expense', exact: true }).first().click();
  await open();
  const dialog = page.getByRole('dialog', { name: vi ? 'Thêm Giao Dịch Mới' : 'Add Transaction' });
  const picker = dialog.locator('[data-ui="category-picker-trigger"]'), hint = dialog.locator('[data-category-suggestion]');
  const lunch = vi ? 'Ăn trưa' : 'Lunch', amount = dialog.locator('#transaction-amount');
  await expect(picker).toContainText(lunch); await expect(hint).toBeVisible();
  await amount.fill('900000');
  await expect(hint).toHaveCount(0); await expect(picker).not.toContainText(lunch);
  await amount.fill('35000');
  await expect(picker).toContainText(lunch); await expect(hint).toContainText('12:');
  await hint.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('suggestion.png') });

  await picker.click();
  await dialog.locator('[data-category-id$="coffee"] button').first().click();
  await expect(hint).toHaveCount(0);
  await amount.fill('50000');
  await expect(picker).not.toContainText(lunch);

  await page.keyboard.press('Escape');
  await page.reload(); await open();
  await amount.fill('35000'); await expect(picker).toContainText(lunch);
  await dialog.getByRole('button', { name: vi ? 'Lưu Giao Dịch' : 'Save Transaction', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => fixture.finance().transactions.length).toBe(5);
  expect(fixture.finance().transactions[0]).toMatchObject({ amount: 35000, category: 'Ăn trưa', categoryId: 'default-expense-nec-lunch' });
});
