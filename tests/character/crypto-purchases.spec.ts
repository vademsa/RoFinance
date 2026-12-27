import { test, expect, type Page } from '@playwright/test';
import { characterFixture } from './fixture';
import { validateAndNormalizeUserData } from '../../server/dataValidation';
import { createMonthlyCycleSummary, getFinancialCycleStart, getPreviousFinancialCycleStart, toLocalDateKey } from '../../src/utils/monthlyCycle';

async function setup(page: Page, vi: boolean, withHistory = false) {
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en' });
  const data = fixture.finance();
  data.bankAccounts = [{ id: 'buy-bank', bankCode: 'TCB', bankName: 'Techcombank', accountNumber: '123456789', accountHolder: 'SYNTHETIC', balance: 10000000, openingBalance: 10000000, balanceReconciled: true, isManuallyAdded: true, lastSynced: '', status: 'connected' }];
  const ffa = data.jars.find(jar => jar.code === 'FFA')!;
  Object.assign(ffa, { bankCode: 'TCB', bankName: 'Techcombank', accountNumber: '123456789', accountName: 'SYNTHETIC' });
  data.cryptoAssets = [
    { id: 'legacy-one', symbol: 'BTC', name: 'Bitcoin', amountHeld: 1, buyPriceUSD: 100, buyDate: '2026-01-01', linkedJarCode: 'FFA' },
    { id: 'legacy-two', symbol: 'BTC', name: 'Bitcoin', amountHeld: 3, buyPriceUSD: 200, buyDate: '2026-02-01', linkedJarCode: 'FFA', exchange: 'OKX' },
  ];
  if (withHistory) {
    data.monthlySummaries = [createMonthlyCycleSummary(getPreviousFinancialCycleStart(new Date(), 25),
      getFinancialCycleStart(new Date(), 25), [], data.jars, data.monthlyIncome)];
  }
  await page.route('**/api/crypto/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/search')) return route.fulfill({ json: { items: [{ symbol: 'BTC', exchange: 'Binance', pair: 'BTCUSDT', price: 300 }] } });
    if (path.endsWith('/tickers')) return route.fulfill({ json: { items: [{ symbol: 'BTCUSDT', lastPrice: '300', priceChange: '0', priceChangePercent: '0', highPrice: '300', lowPrice: '300', volume: '0', quoteVolume: '0' }] } });
    return route.fulfill({ json: { ids: {} } });
  });
  const validationErrors: string[] = [];
  await page.route('**/api/data', async route => {
    if (route.request().method() === 'PUT') {
      const result = validateAndNormalizeUserData(route.request().postDataJSON(), fixture.finance() as unknown as Record<string, unknown>);
      if (!result.value) { validationErrors.push(result.error || 'invalid'); return route.fulfill({ status: 400, json: { error: result.error } }); }
    }
    return route.fallback();
  });
  await page.goto('/'); await page.getByRole('button', { name: /^(Investments|Đầu Tư)$/ }).click();
  return { fixture, validationErrors, ffaId: ffa.id };
}

test('buying, editing and undoing a purchase update one grouped coin, one expense, jar usage and bank money together', async ({ page }, info) => {
  test.setTimeout(120000);
  const vi = info.project.name === 'phone-light';
  const { fixture, validationErrors, ffaId } = await setup(page, vi);
  const position = page.locator('[data-crypto-position="BTC"]');
  await expect(position).toHaveCount(1);
  await expect(position.locator('[data-position-quantity]')).toHaveText('4 BTC');
  await expect(position.locator('[data-position-average]')).toContainText(/175[.,]00/);
  const old = structuredClone(fixture.finance().cryptoAssets);
  await position.getByRole('button', { name: vi ? 'Mua thêm BTC' : 'Buy more BTC', exact: true }).click();
  const form = page.getByRole('dialog', { name: vi ? 'Ghi nhận mua coin' : 'Record crypto purchase' });
  await form.locator('#crypto-quantity').fill('1');
  await form.locator('#crypto-unit-price').fill('300');
  await form.locator('#crypto-cash-cost').fill('3000000');
  await expect(form.locator('#crypto-paying-account')).toHaveValue('buy-bank');
  await form.getByRole('button', { name: /^(Lưu Tài Sản|Save Asset)$/ }).click();
  await expect.poll(() => fixture.finance().cryptoAssets.length).toBe(3);
  const lot = fixture.finance().cryptoAssets.find(asset => asset.purchaseTransactionId)!;
  await expect.poll(() => fixture.finance().jars.find(jar => jar.id === ffaId)?.currentSpent).toBe(3000000);
  expect(fixture.finance().transactions.filter(tx => tx.cryptoAssetId === lot.id)).toHaveLength(1);
  expect(fixture.finance().bankAccounts[0].balance).toBe(7000000);
  await expect(position.locator('[data-position-quantity]')).toHaveText('5 BTC');
  await expect(position.locator('[data-position-average]')).toContainText(/200[.,]00/);
  await page.reload(); await page.getByRole('button', { name: /^(Investments|Đầu Tư)$/ }).click();
  await position.getByRole('button', { name: vi ? 'Lịch sử mua BTC' : 'Purchase history BTC', exact: true }).click();
  const history = page.getByRole('dialog');
  await expect(history.locator('[data-crypto-lot]')).toHaveCount(3);
  await history.locator(`[data-crypto-lot="${lot.id}"]`).getByRole('button', { name: vi ? 'Sửa lần mua' : 'Edit purchase', exact: true }).click();
  await form.locator('#crypto-quantity').fill('2');
  await form.locator('#crypto-unit-price').fill('200');
  await form.locator('#crypto-funding-jar').selectOption('NEC');
  await form.locator('#crypto-paying-account').selectOption('buy-bank');
  await form.locator('#crypto-cash-cost').fill('4000000');
  await form.getByRole('button', { name: /^(Lưu Tài Sản|Save Asset)$/ }).click();
  await expect.poll(() => fixture.finance().bankAccounts[0].balance).toBe(6000000);
  expect(fixture.finance().transactions.filter(tx => tx.cryptoAssetId === lot.id)).toHaveLength(1);
  expect(fixture.finance().jars.find(jar => jar.id === ffaId)?.currentSpent).toBe(0);
  expect(fixture.finance().jars.find(jar => jar.code === 'NEC')?.currentSpent).toBe(4100000);
  await expect(position.locator('[data-position-quantity]')).toHaveText('6 BTC');
  await position.getByRole('button', { name: vi ? 'Lịch sử mua BTC' : 'Purchase history BTC', exact: true }).click();
  await history.screenshot({ path: info.outputPath('crypto-history.png') });
  await history.locator(`[data-crypto-lot="${lot.id}"]`).getByRole('button', { name: vi ? 'Xóa lần mua' : 'Delete purchase', exact: true }).click();
  await history.getByRole('button', { name: vi ? 'Xác nhận xóa lần mua' : 'Confirm purchase deletion', exact: true }).click();
  await expect.poll(() => fixture.finance().cryptoAssets.length).toBe(2);
  expect(fixture.finance().bankAccounts[0].balance).toBe(10000000);
  expect(fixture.finance().jars.find(jar => jar.code === 'NEC')?.currentSpent).toBe(100000);
  expect(fixture.finance().transactions.some(tx => tx.cryptoAssetId === lot.id)).toBe(false);
  expect(fixture.finance().cryptoAssets).toEqual(old);
  expect(validationErrors).toEqual([]);
});

test('legacy edits and airdrops do not create retroactive expenses; history is paginated', async ({ page }, info) => {
  test.setTimeout(90000);
  const vi = info.project.name === 'phone-light';
  const { fixture, validationErrors } = await setup(page, vi);
  const before = structuredClone({ tx: fixture.finance().transactions, jars: fixture.finance().jars, accounts: fixture.finance().bankAccounts });
  await page.locator('[data-crypto-position="BTC"]').getByRole('button', { name: vi ? 'Lịch sử mua BTC' : 'Purchase history BTC', exact: true }).click();
  await page.locator('[data-crypto-lot="legacy-one"]').getByRole('button', { name: vi ? 'Sửa lần mua' : 'Edit purchase', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.locator('#crypto-quantity').fill('2');
  await form.getByRole('button', { name: /^(Lưu Tài Sản|Save Asset)$/ }).click();
  await expect.poll(() => fixture.finance().cryptoAssets.find(asset => asset.id === 'legacy-one')?.amountHeld).toBe(2);
  for (let index = 0; index < 4; index++) {
    await page.locator('[data-crypto-position="BTC"]').getByRole('button', { name: vi ? 'Mua thêm BTC' : 'Buy more BTC', exact: true }).click();
    await form.locator('#crypto-unit-price').fill('0');
    await form.locator('#crypto-quantity').fill('1');
    await form.getByRole('button', { name: /^(Lưu Tài Sản|Save Asset)$/ }).click();
    await expect.poll(() => fixture.finance().cryptoAssets.length).toBe(3 + index);
  }
  expect(fixture.finance().transactions).toEqual(before.tx);
  expect(fixture.finance().jars).toEqual(before.jars);
  expect(fixture.finance().bankAccounts).toEqual(before.accounts);
  await page.locator('[data-crypto-position="BTC"]').getByRole('button', { name: vi ? 'Lịch sử mua BTC' : 'Purchase history BTC', exact: true }).click();
  const history = page.getByRole('dialog');
  await expect(history.locator('[data-crypto-lot]')).toHaveCount(5);
  await history.getByRole('button', { name: vi ? 'Sau' : 'Next', exact: true }).click();
  await expect(history.locator('[data-crypto-lot]')).toHaveCount(1);
  expect(validationErrors).toEqual([]);
});

test('backdated purchases affect the historical cycle and fail atomically without its jar snapshot', async ({ page }, info) => {
  test.setTimeout(90000);
  const vi = info.project.name === 'phone-light';
  const { fixture, validationErrors, ffaId } = await setup(page, vi, true);
  const previous = toLocalDateKey(getPreviousFinancialCycleStart(new Date(), 25));
  const before = structuredClone(fixture.finance());
  const position = page.locator('[data-crypto-position="BTC"]');
  await position.getByRole('button', { name: vi ? 'Mua thêm BTC' : 'Buy more BTC', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.locator('#crypto-quantity').fill('1');
  await form.locator('#crypto-unit-price').fill('100');
  await form.locator('#crypto-cash-cost').fill('100000');
  await form.locator('#crypto-purchase-date').fill('2020-01-01');
  await form.getByRole('button', { name: /^(Lưu Tài Sản|Save Asset)$/ }).click();
  await expect(form.getByRole('alert')).toContainText(vi ? 'Không thể ghi khoản chi' : 'Unable to record the expense');
  expect(fixture.finance().cryptoAssets).toEqual(before.cryptoAssets);
  expect(fixture.finance().transactions).toEqual(before.transactions);
  expect(fixture.finance().bankAccounts).toEqual(before.bankAccounts);
  await form.locator('#crypto-purchase-date').fill(previous);
  await form.getByRole('button', { name: /^(Lưu Tài Sản|Save Asset)$/ }).click();
  await expect.poll(() => fixture.finance().cryptoAssets.length).toBe(3);
  const lot = fixture.finance().cryptoAssets.find(asset => asset.purchaseTransactionId)!;
  expect(fixture.finance().transactions.find(tx => tx.id === lot.purchaseTransactionId)?.date).toBe(previous);
  expect(fixture.finance().bankAccounts[0].balance).toBe(9900000);
  expect(fixture.finance().jars.find(jar => jar.id === ffaId)?.currentSpent).toBe(0);
  expect(fixture.finance().monthlySummaries.find(summary => summary.cycleStart === previous)?.expense).toBe(100000);
  await position.getByRole('button', { name: vi ? 'Lịch sử mua BTC' : 'Purchase history BTC', exact: true }).click();
  await page.locator(`[data-crypto-lot="${lot.id}"]`).getByRole('button', { name: vi ? 'Xóa lần mua' : 'Delete purchase', exact: true }).click();
  await page.getByRole('button', { name: vi ? 'Xác nhận xóa lần mua' : 'Confirm purchase deletion', exact: true }).click();
  await expect.poll(() => fixture.finance().cryptoAssets.length).toBe(2);
  expect(fixture.finance().bankAccounts[0].balance).toBe(10000000);
  expect(fixture.finance().monthlySummaries.find(summary => summary.cycleStart === previous)?.expense).toBe(0);
  expect(fixture.finance().jars.find(jar => jar.id === ffaId)?.currentSpent).toBe(0);
  expect(validationErrors).toEqual([]);
});
