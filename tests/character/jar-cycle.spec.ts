import { test, expect, type Page } from '@playwright/test';
import { characterFixture } from './fixture';
import { createMonthlyCycleSummary, getFinancialCycleStart, getPreviousFinancialCycleStart, toLocalDateKey } from '../../src/utils/monthlyCycle';

async function setup(page: Page, vi: boolean) {
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en' });
  const data = fixture.finance(), base = data.transactions[0];
  const start = getPreviousFinancialCycleStart(new Date(), 25), end = getFinancialCycleStart(new Date(), 25);
  const previous = toLocalDateKey(start);
  data.transactions.push({ ...base, id: 'old-nec', date: previous, amount: 70000 },
    { ...base, id: 'old-second', date: previous, amount: 30000, jarId: data.jars[1].id });
  data.monthlySummaries = [createMonthlyCycleSummary(start, end, data.transactions, data.jars, 10000000)];
  await page.goto('/');
  await expect(page.locator('#dashboard-cycle')).toBeVisible();
  await page.waitForTimeout(1000);
  return { fixture, previous, jarIds: data.jars.map(jar => jar.id), writes: fixture.writes() };
}

test('jar page follows the overview cycle, can switch cycles itself and keeps past cycles read-only', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { fixture, previous, jarIds, writes } = await setup(page, vi);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  const open = () => page.getByRole('button', { name: vi ? 'Quản lý hũ' : 'Manage jars', exact: true }).click();
  const digits = async (jarId: string, key: string) =>
    (await page.locator(`[data-past-jar="${jarId}"] [data-jar-value="${key}"]`).innerText()).replace(/\D/g, '');
  const updateIncome = page.getByRole('button', { name: vi ? 'Cập Nhật Thu Nhập' : 'Update Income', exact: true });

  await page.locator('#dashboard-cycle').selectOption(previous);
  await open();
  await expect(page.locator('#jar-cycle')).toHaveValue(previous);
  await expect(page.locator('[data-past-jar]')).toHaveCount(jarIds.length);
  expect(await digits(jarIds[0], 'spent')).toBe('70000');
  expect(await digits(jarIds[1], 'spent')).toBe('30000');
  expect((await page.locator('[data-jar-total="spent"]').innerText()).replace(/\D/g, '')).toBe('100000');
  await expect(updateIncome).toHaveCount(0);
  await expect(page.locator('[id^="managed-jar-"]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('past-jars.png'), fullPage: true });

  await page.locator('#jar-cycle').selectOption('CURRENT');
  await expect(updateIncome).toBeVisible();
  await expect(page.locator('[id^="managed-jar-"]')).toHaveCount(jarIds.length);
  const back = page.getByRole('button', { name: vi ? 'Về tổng quan' : 'Back to overview', exact: true });
  await back.click();
  await expect(page.locator('#dashboard-cycle')).toHaveValue('CURRENT');

  await open();
  await expect(page.locator('#jar-cycle')).toHaveValue('CURRENT');
  await page.locator('#jar-cycle').selectOption(previous);
  await back.click();
  await expect(page.locator('#dashboard-cycle')).toHaveValue(previous);
  await open();
  await page.getByRole('button', { name: vi ? 'Về chu kỳ hiện tại' : 'Go to current cycle', exact: true }).click();
  await expect(updateIncome).toBeVisible();
  expect(fixture.writes()).toBe(writes); expect(errors).toEqual([]);
});

test('past jar amounts stay masked and a cycle without jar data says so', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const { fixture, previous } = await setup(page, vi);
  await page.locator('#dashboard-cycle').selectOption(previous);
  await page.getByRole('button', { name: vi ? 'Quản lý hũ' : 'Manage jars', exact: true }).click();
  await page.getByRole('button', { name: vi ? 'Ẩn toàn bộ số tiền' : 'Hide all amounts', exact: true }).click();
  const view = page.getByRole('region', { name: vi ? 'Hũ của chu kỳ cũ' : 'Past cycle jars', exact: true });
  await expect(view.locator('[data-jar-total="spent"]')).toContainText('••••');
  expect(await view.innerText()).not.toMatch(/70[.,]000|100[.,]000/);
  await expect(view.locator('[style*="width:"]')).toHaveCount(0);
  // The debounced privacy save replaces the fixture data; edit it only afterwards.
  await expect.poll(() => fixture.finance().isAmountsHidden).toBe(true);
  const data = fixture.finance();
  data.monthlySummaries = [{ ...data.monthlySummaries![0], jarBreakdown: undefined, spendingByJar: [], expense: 0, transactionCount: 0 }];
  data.transactions = data.transactions.filter(tx => !tx.id.startsWith('old-'));
  await page.reload();
  await page.locator('#jar-cycle').selectOption(previous);
  await expect(view).toContainText(vi ? 'Chưa có dữ liệu hũ' : 'No jar data was saved');
});
