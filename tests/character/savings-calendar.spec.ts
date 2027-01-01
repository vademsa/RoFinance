import { test, expect } from '@playwright/test';
import { characterFixture } from './fixture';
import { getFinancialCycleStart, getPreviousFinancialCycleStart, toLocalDateKey } from '../../src/utils/monthlyCycle';

test('calendar labels savings separately from consumption without changing stored transactions or balances', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en' });
  const data = fixture.finance(); const base = data.transactions[0];
  const previous = toLocalDateKey(getPreviousFinancialCycleStart(new Date(), 25));
  const cycle = getFinancialCycleStart(new Date(), 25); const end = new Date(cycle); end.setDate(end.getDate() - 1);
  data.transactions = [
    { ...base, id: 'synthetic-savings', jarId: data.jars.find(jar => jar.code === 'SAFE')!.id, amount: 1000000, categoryId: 'default-expense-ffa-savings', category: 'Gửi tiết kiệm', description: 'Synthetic savings transfer' },
    { ...base, id: 'synthetic-health', jarId: data.jars.find(jar => jar.code === 'SAFE')!.id, amount: 100000, categoryId: 'default-expense-safe-emergency-health', category: 'Y tế khẩn cấp', description: 'Synthetic emergency expense' },
    { ...base, id: 'synthetic-old-savings', date: previous, amount: 200000, categoryId: 'default-expense-ffa-savings', category: 'Gửi tiết kiệm', description: 'Synthetic previous savings' },
  ];
  data.monthlySummaries = [{ id: previous, cycleStart: previous, cycleEnd: toLocalDateKey(end), income: 10000000,
    expense: 200000, transactionCount: 1, spendingByJar: [{ jarId: base.jarId, amount: 200000 }], createdAt: new Date().toISOString() }];
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  const calendar = page.getByRole('region', { name: vi ? 'Lịch giao dịch' : 'Transaction calendar', exact: true });
  const daily = page.getByRole('region', { name: vi ? 'Giao dịch trong ngày' : 'Selected day transactions', exact: true });
  const cell = calendar.locator(`[data-date="${base.date}"]`);
  await expect(cell.locator('[data-calendar-other]')).toBeVisible();
  await expect(cell.locator('.day-amount')).toHaveText(vi ? '100k' : '100K'); // The saved million is not spending.
  await expect(cell).toHaveAttribute('aria-label', new RegExp(`${vi ? 'Chi tiêu' : 'Spending'}.*100[.,]000.*${vi ? 'Chuyển vào tiết kiệm' : 'Transfer to savings'}.*1[.,]000[.,]000`));
  const savingsRow = daily.getByRole('listitem').filter({ hasText: 'Synthetic savings transfer' });
  await expect(savingsRow.locator('[data-savings-label]')).toHaveText(vi ? 'Chuyển vào tiết kiệm' : 'Transfer to savings');
  await expect(savingsRow.locator('strong')).toContainText('→');
  await expect(daily.getByRole('listitem').filter({ hasText: 'Synthetic emergency expense' }).locator('[data-savings-label]')).toHaveCount(0);
  await expect(page.locator('[data-metric="expense"]')).toContainText(vi ? '1.100.000' : '1,100,000');
  await expect(daily.locator('[data-day-savings]')).toContainText(vi ? '1.000.000' : '1,000,000');
  await expect(calendar).toContainText(vi ? 'Để dành, cho vay' : 'Saved, lent');
  await page.waitForTimeout(700);
  const before = structuredClone(fixture.finance()); const writes = fixture.writes();
  await calendar.screenshot({ path: info.outputPath('calendar-savings.png') });
  await savingsRow.screenshot({ path: info.outputPath('savings-row.png') });
  await page.getByRole('button', { name: vi ? 'Ẩn toàn bộ số tiền' : 'Hide all amounts', exact: true }).click();
  await expect(cell).toHaveAttribute('aria-label', /Amounts hidden|Số tiền đã ẩn/);
  expect(await cell.getAttribute('aria-label')).not.toMatch(/1[.,]000[.,]000|100[.,]000/);
  await expect(cell.locator('[data-calendar-other]')).toBeVisible(); await expect(cell).toHaveAttribute('data-level', 'plain');
  expect(await calendar.innerText()).not.toMatch(/\d(k|K|tr|M)\b/);
  expect(await daily.innerText()).not.toMatch(/1[.,]000[.,]000|100[.,]000/);
  await page.locator('#dashboard-cycle').selectOption(previous);
  await calendar.locator(`[data-date="${previous}"]`).click();
  await expect(daily.getByText('Synthetic previous savings', { exact: true })).toBeVisible();
  await expect(daily.locator('[data-savings-label]')).toHaveCount(1);
  await page.waitForTimeout(700);
  expect(fixture.finance().transactions).toEqual(before.transactions);
  expect(fixture.finance().jars).toEqual(before.jars);
  expect(fixture.finance().bankAccounts).toEqual(before.bankAccounts);
  // Only the user's hide-amount preference may be saved, never new savings transactions.
  expect(fixture.writes()).toBeLessThanOrEqual(writes + 1);
  expect(errors).toEqual([]);
});
