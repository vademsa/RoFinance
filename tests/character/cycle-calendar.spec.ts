import { test, expect, type Page } from '@playwright/test';
import { characterFixture } from './fixture';
import { getFinancialCycleStart, getPreviousFinancialCycleStart, toLocalDateKey } from '../../src/utils/monthlyCycle';
import { getDailyGuide } from '../../src/utils/dashboard';

const cycle = getFinancialCycleStart(new Date(), 25), today = toLocalDateKey(new Date());
const shift = (from: Date, days: number) => { const day = new Date(from); day.setDate(day.getDate() + days); return day; };
const start = toLocalDateKey(cycle), previous = toLocalDateKey(getPreviousFinancialCycleStart(new Date(), 25)), lastEnd = toLocalDateKey(shift(cycle, -1));

async function open(page: Page, experience: 'simple' | 'full', light: boolean) {
  let guide = 0;
  const fixture = await characterFixture(page, { language: 'vi', experience, light, prepareFinance: (data) => {
    const tx = data.transactions[0], jar = (code: string) => data.jars.find((item) => item.code === code)!.id;
    const next = new Date(cycle); next.setMonth(next.getMonth() + 1);
    guide = getDailyGuide(data.jars.map((item) => ({ code: item.code, budget: item.targetBudget })), { start, end: toLocalDateKey(shift(next, -1)) })!;
    data.transactions = [
      { ...tx, id: 'first-day', date: start, amount: 125000000, jarId: jar('NEC'), description: 'Synthetic big day' },
      { ...tx, id: 'pay', type: 'income', date: start, amount: 20000000, jarId: '', category: 'Lương', description: 'Synthetic pay' },
      { ...tx, id: 'now', date: today, amount: guide, jarId: jar('NEC'), description: 'Synthetic lunch today' },
      { ...tx, id: 'old', date: lastEnd, amount: 70000, jarId: jar('NEC'), category: 'Khoản kỳ trước', categoryId: 'custom-old', description: 'Synthetic last cycle' },
    ];
    return data;
  } });
  await page.goto('/');
  const calendar = page.getByRole('region', { name: 'Lịch giao dịch', exact: true });
  await expect(calendar).toBeVisible();
  return { fixture, calendar, day: (date: string) => calendar.locator(`[data-date="${date}"]`) };
}

for (const experience of ['simple', 'full'] as const) test(`the ${experience} overview shows the pay cycle as one calendar coloured by this person's guide`, async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const { calendar, day } = await open(page, experience, info.project.name === 'phone-light');
  const dates = await calendar.locator('[data-date]').evaluateAll((items) => items.map((item) => item.getAttribute('data-date')!));
  expect(dates[0]).toBe(start); expect(dates).toEqual([...dates].sort()); expect(dates.length).toBeGreaterThanOrEqual(28); expect(dates).not.toContain(lastEnd);
  if (today !== start) {
    await expect(day(start)).toHaveAttribute('data-level', 'high'); await expect(day(start)).toHaveAttribute('aria-label', /Vượt nhiều/);
    await expect(day(today)).toHaveAttribute('data-level', 'good');
  }
  await expect(day(start).locator('[data-calendar-income]')).toBeVisible();
  await expect(day(today)).toHaveAttribute('aria-pressed', 'true'); await expect(calendar.locator('[aria-pressed=true]')).toHaveCount(1);
  // Nothing in a cell may be cut off, on any screen.
  for (const width of info.project.name === 'phone-light' ? [320, 375, 430] : [768, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    expect(await calendar.locator('.day-tile, .day-amount').evaluateAll((items) => items.filter((item) => item.scrollWidth > item.clientWidth + 1).map((item) => `${innerWidth} ${item.className} ${item.textContent} ${item.scrollWidth}>${item.clientWidth}`))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await day(start).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await calendar.getByRole('button', { name: 'Chu kỳ trước' }).click();
  await expect(day(previous)).toBeVisible(); await expect(day(lastEnd)).toHaveAttribute('aria-pressed', 'true'); await expect(day(lastEnd)).toContainText('70k');
  const back = calendar.getByRole('button', { name: 'Chu kỳ trước' });
  await expect(back).toHaveAttribute('aria-disabled', 'true'); await back.focus(); await page.keyboard.press('Enter'); await expect(back).toBeFocused(); await expect(day(previous)).toBeVisible();
  await calendar.getByRole('button', { name: 'Chu kỳ sau' }).click();
  await expect(day(today)).toHaveAttribute('aria-pressed', 'true'); await expect(calendar.getByRole('button', { name: 'Chu kỳ sau' })).toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('button', { name: 'Ẩn toàn bộ số tiền' }).click();
  await expect(calendar.locator('[data-date]:not([data-level=plain])')).toHaveCount(0);
  expect(await calendar.innerText()).not.toMatch(/\d(k|tr)\b|\d{1,3}(\.\d{3})+/);
  expect(errors).toEqual([]);
});

test('in simple mode a tapped day lists its entries and takes a forgotten one', async ({ page }, info) => {
  test.skip(today === start, 'Needs an earlier day in this cycle.');
  const { fixture, calendar, day } = await open(page, 'simple', info.project.name === 'phone-light');
  const detail = calendar.locator('[data-ui="calendar-day"]');
  await expect(detail.getByRole('heading')).toHaveText('Hôm nay'); await expect(detail.getByRole('listitem')).toHaveCount(1);
  await expect(detail.getByRole('button', { name: 'Ghi bù ngày này' })).toHaveCount(0);
  await day(start).click();
  await expect(detail.getByRole('listitem')).toHaveCount(2); await expect(detail.getByRole('heading')).not.toHaveText('Hôm nay');
  await detail.getByRole('button', { name: 'Ghi bù ngày này' }).click();
  await expect(page.getByRole('dialog').locator('#transaction-date')).toHaveValue(start);
  await page.evaluate(() => history.back()); await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(day(start)).toHaveAttribute('aria-pressed', 'true');
  // Coming back from the list keeps the day.
  await calendar.getByRole('button', { name: 'Xem tất cả giao dịch' }).click(); await expect(calendar).toHaveCount(0);
  await page.evaluate(() => history.back()); await expect(day(start)).toHaveAttribute('aria-pressed', 'true');
  await calendar.getByRole('button', { name: 'Chu kỳ trước' }).click();
  await expect(detail.getByText('Synthetic last cycle')).toBeVisible();
  expect(fixture.finance().transactions).toHaveLength(4);
});

for (const language of ['vi', 'en'] as const) test(`dollar amounts fit their cells (${language})`, async ({ page }, info) => {
  await characterFixture(page, { language, experience: 'full', light: info.project.name === 'phone-light', prepareFinance: (data) => {
    data.preferences!.currency = 'USD'; const tx = data.transactions[0];
    data.transactions = [100, 250000, 312000, 9950000, 99900000, 999000000, 1234000000000].map((amount, i) => ({ ...tx, id: `usd-${i}`, date: toLocalDateKey(shift(cycle, i)), amount }));
    return data;
  } });
  await page.goto('/');
  const amounts = page.locator('.day-amount'); await expect(amounts.first()).toBeVisible();
  for (const width of info.project.name === 'phone-light' ? [320, 375, 430] : [640, 1024, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    expect(await amounts.evaluateAll((items) => items.filter((item) => item.scrollWidth > item.clientWidth).map((item) => `${innerWidth} ${item.textContent}`))).toEqual([]);
  }
  for (const text of await amounts.allTextContents()) expect(text).toMatch(/^(<1¢|\$\d+(\.\d)?[KMB]?)$/);
});

for (const experience of ['simple', 'full'] as const) test(`a page left open overnight moves on to the new day (${experience})`, async ({ page }) => {
  test.skip(today.endsWith('-24'), 'The cycle itself ends tonight.');
  await page.clock.install({ time: new Date(`${today}T23:58:00+07:00`) }); // The browser runs on Vietnamese time.
  const { day } = await open(page, experience, false);
  await expect(day(today)).toHaveAttribute('aria-pressed', 'true');
  await page.clock.fastForward(5 * 60_000); await page.clock.runFor(61_000);
  await expect(day(toLocalDateKey(shift(new Date(), 1)))).toHaveAttribute('aria-pressed', 'true');
});
