import { test, expect, type Page } from '@playwright/test';
import { characterFixture } from './fixture';

const open = async (page: Page, light: boolean) => {
  const fixture = await characterFixture(page, { light, language: 'vi' });
  const data = fixture.finance(), tx = data.transactions[0];
  data.transactions = [['Ăn uống', 500000], ['Xăng xe', 300000], ['Nhà cửa', 150000], ['Quà', 45000], ['Lặt vặt', 5000]].map(([category, amount], i) =>
    ({ ...tx, id: `slice-${i}`, type: 'expense' as const, category: String(category), categoryId: `custom-${i}`, amount: Number(amount), description: `Synthetic ${i}` }));
  data.transactions.push({ ...tx, id: 'pay', type: 'income', category: 'Lương riêng', categoryId: 'custom-pay', amount: 2000000, description: 'Synthetic pay' });
  const day = (back: number) => new Date(Date.now() + 7 * 3600_000 - back * 86_400_000).toISOString().slice(0, 10);
  data.monthlySummaries = [1, 2, 3, 4, 5].map(i => ({ id: `past-${i}`, cycleStart: day(i * 31 + 7), cycleEnd: day(i * 31 - 23), income: 9000000 + i * 800000, expense: 4000000 + (i % 3) * 2500000, transactionCount: 1,
    spendingByJar: [{ jarId: tx.jarId, amount: 4000000 + (i % 3) * 2500000 }], createdAt: new Date().toISOString() }));
  await page.goto('/');
  return fixture;
};
const analytics = (page: Page) => page.getByRole('button', { name: 'Thống Kê', exact: true }).click();

test('a donut slice rises under the pointer or finger and opens its transactions without a text box', async ({ page }, info) => {
  const phone = info.project.name === 'phone-light';
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await open(page, phone); await analytics(page);
  const region = page.getByRole('region', { name: 'Chi tiêu theo danh mục', exact: true });
  const chart = region.getByRole('img');
  await expect(region.locator('.chart-slice')).toHaveCount(5);
  await chart.scrollIntoViewIfNeeded();
  await chart.screenshot({ path: info.outputPath('donut-rest.png') });
  const spot = async (x: number, y: number) => { const box = (await region.locator('.donut-chart').boundingBox())!; return [box.x + box.width * x, box.y + box.height * y] as const; };
  // Half of the spending is the first slice: the whole right side of the ring.
  const first = () => spot(0.85, 0.5);
  if (phone) await page.touchscreen.tap(...await first()); else await page.mouse.move(...await first());
  await expect(region.locator('.chart-slice[data-active=true]')).toHaveCount(1);
  await expect(region.locator('.chart-slice[data-dimmed=true]')).toHaveCount(4);
  await expect(region.locator('.chart-slice[data-active=true]')).toHaveCSS('transform', /^matrix\(1\.06/);
  await expect(chart).toContainText('Ăn uống'); await expect(chart).toContainText('50%'); await expect(chart).toContainText('500.000');
  await expect(page.locator('.recharts-tooltip-wrapper')).toHaveCount(0);
  await expect(page).not.toHaveURL(/transactions/);
  await region.screenshot({ path: info.outputPath('donut-raised.png') });
  if (phone) {
    // Another slice replaces it; touching elsewhere lowers it again.
    await page.touchscreen.tap(...await spot(0.2, 0.68));
    await expect(chart).toContainText('Xăng xe');
    await region.getByText('Tổng đã ghi chép').tap();
    await expect(region.locator('.chart-slice[data-active=true]')).toHaveCount(0);
    await page.touchscreen.tap(...await first()); await expect(chart).toContainText('Ăn uống');
    await page.touchscreen.tap(...await first());
  } else {
    await region.getByRole('button', { name: 'Xem giao dịch · Xăng xe', exact: true }).hover();
    await expect(chart).toContainText('30%');
    await page.mouse.click(...await first());
  }
  await expect(page).toHaveURL(/#\/transactions$/);
  await expect(page.getByRole('group', { name: 'Lọc theo danh mục', exact: true })).toContainText('Ăn uống');
  expect(errors).toEqual([]);
});

test('a column rises and shows its amounts above the chart', async ({ page }, info) => {
  const phone = info.project.name === 'phone-light';
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await open(page, phone);
  const daily = page.getByRole('region', { name: 'Thu chi theo ngày', exact: true });
  await expect(daily).toContainText('Chạm vào cột để xem số tiền.');
  await daily.screenshot({ path: info.outputPath('daily.png') });
  await analytics(page);
  const trend = page.locator('section, div').filter({ has: page.getByRole('group', { name: 'Kiểu biểu đồ', exact: true }) }).last();
  const readout = trend.locator('[data-chart-readout]');
  await expect(readout).toBeVisible();
  await page.screenshot({ path: info.outputPath('analytics-top.png') });
  for (const mode of ['Dòng tiền', 'Ngân sách / thực chi']) {
    await trend.getByRole('button', { name: mode, exact: true }).click();
    const bar = trend.locator('.chart-bar').last();
    await bar.scrollIntoViewIfNeeded();
    const b = (await bar.boundingBox())!;
    const point = [b.x + b.width / 2, b.y + b.height / 2] as const;
    if (phone) await page.touchscreen.tap(...point); else await page.mouse.move(...point);
    await expect(readout).toContainText(/Chi tiêu|Đã chi/); await expect(readout.locator('strong')).not.toHaveCount(0);
    await expect(trend.locator('.chart-bar[data-active=true]').first()).toBeAttached();
    await expect(page.locator('.recharts-tooltip-wrapper')).toHaveCount(0);
    await trend.screenshot({ path: info.outputPath(`trend-${mode === 'Dòng tiền' ? 'flow' : 'budget'}.png`) });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
