import { test, expect } from '@playwright/test';
import { openPhone } from './phone';

test('the phone app offers every look, colours its bottom bar and keeps the choice', async ({ page }, info) => {
  await openPhone(page);
  const bar = page.locator('.mobile-bottom-nav'), root = page.locator('html');
  await expect(bar).toBeVisible();
  const colours = async () => [await bar.evaluate(e => getComputedStyle(e).backgroundColor), await bar.locator('.bg-indigo-600').evaluate(e => getComputedStyle(e).backgroundColor)].join(' ');
  const seen = new Set<string>();
  for (const theme of ['dark', 'light', 'gold', 'mono'] as const) {
    await page.getByRole('button', { name: 'Cài đặt hiển thị', exact: true }).click();
    await page.locator(`[data-theme-option=${theme}]`).click();
    await page.getByRole('button', { name: 'Hoàn tất', exact: true }).click();
    await page.waitForTimeout(500);
    seen.add(await colours());
    await page.screenshot({ path: info.outputPath(`phone-${theme}.png`) });
  }
  expect(seen.size).toBe(4);
  await page.reload();
  await expect(bar).toBeVisible();
  await expect(root).toHaveAttribute('data-palette', 'mono');
});
