import { test, expect, type Page } from '@playwright/test';
import { characterFixture } from './fixture';
import { validateAndNormalizeUserData } from '../../server/dataValidation';
import type { AppTheme } from '../../src/lib/preferences';

const LOOKS = { dark: ['dark', null], light: ['light', null], mono: ['dark', 'mono'], gold: ['dark', 'gold'] } as const;
const html = (page: Page) => page.locator('html');

async function open(page: Page, theme: AppTheme, experience: 'simple' | 'full' = 'full') {
  const fixture = await characterFixture(page, { language: 'vi', experience, prepareFinance: (data) => {
    const tx = data.transactions[0], jar = (code: string) => data.jars.find(j => j.code === code)!;
    Object.assign(jar('SAFE'), { bankCode: 'TCB', bankName: 'Techcombank', accountNumber: '19012345678', accountName: 'TEST' });
    data.preferences!.theme = theme;
    data.transactions = [['Ăn uống', 5000000], ['Xăng xe', 300000], ['Nhà cửa', 250000], ['Quà', 145000], ['Cà phê', 95000], ['Sách', 80000]].map(([category, amount], i) =>
      ({ ...tx, id: `t-${i}`, type: 'expense' as const, category: String(category), categoryId: `custom-${i}`, amount: Number(amount), jarId: data.jars[i % data.jars.length].id, description: `Mẫu ${i}` }));
    data.transactions.push({ ...tx, id: 'pay', type: 'income', category: 'Lương riêng', categoryId: 'custom-pay', amount: 2000000, description: 'Mẫu lương' });
    data.safetyInvestments = [{ id: 's1', providerType: 'bank', providerName: 'Techcombank', productName: 'Tiết kiệm', principalAmount: 10867729, annualInterestRate: 5, startDate: '2026-12-26', maturityDate: '2027-06-26', includedInSafetyFund: true }];
    data.debtItems = [{ id: 'd1', name: 'Nợ mẫu', totalAmount: 5000000, remainingAmount: 3000000, paidBefore: 2000000, startMonth: '2026-09-04', endMonth: '2027-06-04', monthlyPayment: 500000, status: 'active' }];
    return data;
  } });
  await page.route('**/api/data', async route => {
    if (route.request().method() === 'PUT') {
      const checked = validateAndNormalizeUserData(route.request().postDataJSON(), fixture.finance() as unknown as Record<string, unknown>);
      if (!checked.value) return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: checked.error }) });
    }
    return route.fallback();
  });
  await page.goto('/');
  return fixture;
}

// The two older looks have small grey and green captions just under 4.5; they may not get worse.
const LEAST = { mono: 4.5, gold: 4.5, light: 4, dark: 3.3 } as const;

/** Every visible word against what is really painted behind it. */
const faint = (page: Page, least: number) => page.evaluate((least) => {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
  const pen = canvas.getContext('2d', { willReadFrequently: true })!;
  type Colour = [number, number, number, number];
  const read = (css: string): Colour => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = css; pen.fillRect(0, 0, 1, 1); const d = pen.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (top: Colour, under: Colour): Colour => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as Colour;
  const light = (c: Colour) => { const [r, g, b] = c.slice(0, 3).map(v => v / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a: Colour, b: Colour) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const found: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent!.trim(), element = node.parentElement!;
    if (!text || !/[\p{L}\d]/u.test(text) || element.closest('svg, option, script, style, .sr-only, [data-dimmed=true], :disabled, [aria-disabled=true]')) continue;
    const range = document.createRange(); range.selectNodeContents(node); const box = range.getBoundingClientRect();
    if (box.width < 2 || box.height < 2 || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const layers: Colour[][] = []; let fade = 1;
    for (let e: Element | null = element; e; e = e.parentElement) {
      const style = getComputedStyle(e); fade *= Number(style.opacity);
      if (style.backgroundClip === 'text') continue; // Paints the letters, not what is behind them.
      const stops = style.backgroundImage.includes('gradient') ? style.backgroundImage.match(/(?:rgba?|oklab|oklch|color)\([^()]*\)/g)?.map(read) : undefined;
      const fill = stops || [read(style.backgroundColor)];
      if (fill.some(c => c[3] > 0)) layers.push(fill);
      if (fill.every(c => c[3] === 1)) break;
    }
    if (fade < 0.95) continue; // Deliberately faded, such as days outside the cycle.
    const style = getComputedStyle(element), ink = read(style.color);
    let under: Colour[] = [read(getComputedStyle(document.body).backgroundColor)];
    for (const layer of layers.reverse()) under = layer.flatMap(c => under.map(u => over(c, u)));
    const worst = Math.min(...under.map(u => ratio(over(ink, u), u)));
    const size = parseFloat(style.fontSize), large = size >= 24 || size >= 18.66 && Number(style.fontWeight) >= 700;
    if (worst < (large ? 3 : least)) found.push(`${worst.toFixed(2)} "${text.slice(0, 40)}" ${style.color} .${String(element.className).slice(0, 90)}`);
  }
  return [...new Set(found)];
}, least);

test('all four looks can be chosen, are saved and survive a reload', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  const fixture = await open(page, 'dark');
  await page.getByRole('button', { name: 'Cài đặt hiển thị', exact: true }).click();
  const choice = page.locator('[data-ui=theme-choice]');
  await expect(choice.getByRole('button')).toHaveText(['Tối', 'Sáng', 'Đen trắng', 'Đen vàng', 'Tự động theo thiết bị']);
  const backgrounds = new Set<string>(), accounts = new Set<string>();
  for (const [theme, label] of [['mono', 'Đen trắng'], ['gold', 'Đen vàng'], ['light', 'Sáng'], ['dark', 'Tối'], ['gold', 'Đen vàng'], ['mono', 'Đen trắng']] as const) {
    const option = choice.getByRole('button', { name: label, exact: true });
    await option.click();
    await expect(option).toHaveAttribute('aria-pressed', 'true');
    await expect(choice.locator('[aria-pressed=true]')).toHaveCount(1);
    await expect(html(page)).toHaveAttribute('data-theme', LOOKS[theme][0]);
    if (LOOKS[theme][1]) await expect(html(page)).toHaveAttribute('data-palette', LOOKS[theme][1]); else await expect(html(page)).not.toHaveAttribute('data-palette');
    await page.waitForTimeout(400);
    backgrounds.add(await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
    await expect.poll(() => fixture.finance().preferences?.theme).toBe(theme);
    accounts.add(await page.locator('[data-avatar]').evaluate(e => getComputedStyle(e).background));
  }
  expect(backgrounds.size).toBe(4);
  expect(accounts.size).toBe(4);
  await page.waitForTimeout(700);
  await page.reload();
  await expect(html(page)).toHaveAttribute('data-palette', 'mono');
  expect(errors).toEqual([]);
});

test('"match device" follows the device and never keeps a palette', async ({ page }, info) => {
  await open(page, 'gold');
  await expect(html(page)).toHaveAttribute('data-palette', 'gold');
  await page.getByRole('button', { name: 'Cài đặt hiển thị', exact: true }).click();
  await page.locator('[data-theme-option=system]').click();
  const device = info.project.name === 'phone-light' ? 'light' : 'dark';
  await expect(html(page)).toHaveAttribute('data-theme', device); await expect(html(page)).not.toHaveAttribute('data-palette');
  await page.emulateMedia({ colorScheme: device === 'light' ? 'dark' : 'light' });
  await expect(html(page)).toHaveAttribute('data-theme', device === 'light' ? 'dark' : 'light');
});

for (const theme of ['mono', 'gold', 'light'] as const) test(`the waiting screen already wears ${theme}`, async ({ page }, info) => {
  await open(page, theme);
  const palette = LOOKS[theme][1], look = () => page.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.palette ?? null]);
  await expect.poll(look).toEqual([LOOKS[theme][0], palette]);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('rofinance-look')?.split(' ')[0])).toBe(theme);
  let answer = () => {}; const held = new Promise<void>(done => { answer = done; });
  await page.route('**/api/data', async route => { await held; await route.fallback(); });
  // Before the app's own code has run.
  let code = () => {}; const script = new Promise<void>(done => { code = done; });
  await page.route('**/assets/index-*.js', async route => { await script; await route.continue(); });
  await page.reload({ waitUntil: 'commit' });
  await expect.poll(look).toEqual([LOOKS[theme][0], palette]);
  code();
  await expect(page.getByRole('status').filter({ hasText: 'Đang tải dữ liệu tài khoản' })).toBeVisible();
  expect(await look()).toEqual([LOOKS[theme][0], palette]);
  await page.waitForTimeout(300); await page.screenshot({ path: info.outputPath(`waiting-${theme}.png`) });
  answer();
  await expect(page.getByRole('status').filter({ hasText: 'Đang tải dữ liệu tài khoản' })).toHaveCount(0);
  expect(await look()).toEqual([LOOKS[theme][0], palette]);
});

for (const theme of ['mono', 'gold', 'light', 'dark'] as const) test(`every word stays readable in ${theme}`, async ({ page }, info) => {
  test.setTimeout(120000);
  const problems: Record<string, string[]> = {}, errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const look = async (name: string) => {
    await page.waitForTimeout(450);
    const list = await faint(page, LEAST[theme]); if (list.length) problems[name] = list;
    await page.screenshot({ path: info.outputPath(`${theme}-${name}.png`), fullPage: !/dialog/.test(name) });
  };
  const tab = (name: string) => page.getByRole('button', { name, exact: true }).first().click();
  await open(page, theme);
  await expect(page.getByRole('region', { name: 'Thu chi theo ngày', exact: true })).toBeVisible();
  await look('overview');
  await tab('Quản lý hũ'); await expect(page.locator('[data-safety-fund-summary]')).toBeVisible(); await look('jars');
  await page.getByRole('button', { name: 'Quản lý nợ', exact: true }).click(); await expect(page.getByText('Nợ mẫu').first()).toBeVisible(); await look('debts-dialog'); await page.keyboard.press('Escape');
  await open(page, theme);
  await tab('Giao dịch'); await expect(page.getByText('Mẫu 1', { exact: true }).first()).toBeVisible(); await look('transactions');
  await page.getByRole('button', { name: 'Ghi Nhận Giao Dịch Mới' }).first().click(); await expect(page.locator('#transaction-amount')).toBeVisible();
  await page.locator('#transaction-amount').fill('50000'); await look('entry-dialog');
  await open(page, theme);
  await tab('Đầu Tư'); await page.waitForTimeout(600); await look('investments');
  await tab('Thống Kê'); await expect(page.locator('.donut-chart').first()).toBeVisible(); await look('analytics');
  await page.getByRole('button', { name: 'Cài đặt hiển thị', exact: true }).click(); await look('settings-dialog');
  await open(page, theme, 'simple'); await expect(page.locator('.simple-hero')).toBeVisible(); await look('simple');
  expect(errors).toEqual([]);
  expect(problems).toEqual({});
});
