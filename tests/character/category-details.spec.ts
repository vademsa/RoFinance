import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import * as XLSX from 'xlsx';
import { strFromU8, unzipSync } from 'fflate';
import { characterFixture } from './fixture';
import { getPreviousFinancialCycleStart, toLocalDateKey } from '../../src/utils/monthlyCycle';

test('chart categories open the transaction history filtered by category, type and cycle', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en' });
  const data = fixture.finance();
  const date = data.transactions[0].date;
  const jarId = data.jars[0].id;
  data.bankAccounts = [{ id: 'actual-source', bankCode: 'VCB', bankName: 'Vietcombank', accountNumber: '123456789', accountHolder: 'TEST', balance: 1000000,
    openingBalance: 1000000, balanceReconciled: true, lastSynced: '', status: 'connected', isManuallyAdded: true }];
  data.transactions = Array.from({ length: 12 }, (_, i) => ({ id: `expense-${String(i).padStart(2, '0')}`, type: 'expense', date, jarId, amount: 30000,
    category: 'Tiền điện riêng', categoryId: 'custom-saved', description: `Synthetic expense ${i}`, bankAccountId: 'actual-source', paymentMethodCode: 'VCB', counterpartyName: 'Test counterparty' }));
  data.transactions.push({ id: 'other-expense', type: 'expense', date, jarId, amount: 1000, category: 'Other test', description: 'Synthetic other category', paymentMethodCode: 'CASH' });
  data.transactions.push({ id: 'current-income', type: 'income', date, jarId, amount: 50000, category: 'Tiền điện riêng', categoryId: 'custom-income', description: 'Synthetic income', paymentMethodCode: 'CASH' });
  const previous = toLocalDateKey(getPreviousFinancialCycleStart(new Date(), 25));
  const end = new Date(`${data.activeCycleStart}T12:00:00`); end.setDate(end.getDate() - 1);
  data.monthlySummaries = [{ id: previous, cycleStart: previous, cycleEnd: toLocalDateKey(end), income: 1000000, expense: 70000, transactionCount: 1,
    spendingByJar: [{ jarId, amount: 70000 }], createdAt: new Date().toISOString() }];
  data.transactions.push({ id: 'historical-expense', type: 'expense', date: previous, jarId, amount: 70000, category: 'Tiền điện riêng', categoryId: 'custom-saved', description: 'Synthetic previous cycle', paymentMethodCode: 'CASH' });
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await page.getByRole('button', { name: vi ? 'Thống Kê' : 'Analytics', exact: true }).click();
  const expense = page.getByRole('region', { name: vi ? 'Chi tiêu theo danh mục' : 'Where the money went', exact: true });
  const income = page.getByRole('region', { name: vi ? 'Nguồn thu đã ghi giao dịch' : 'Recorded income sources', exact: true });
  const trigger = expense.getByRole('button', { name: `${vi ? 'Xem giao dịch' : 'View transactions'} · Tiền điện riêng`, exact: true });
  await expect(trigger).toContainText('12');
  await expect(trigger).not.toContainText('↗');
  await expect(trigger.locator('svg')).toHaveCount(0);
  const countBounds = await trigger.boundingBox();
  expect(countBounds!.height).toBeGreaterThanOrEqual(24);
  expect(countBounds!.height).toBeLessThanOrEqual(26);
  await expense.screenshot({ path: info.outputPath('compact-category-counts.png') });
  // Startup normalises legacy payment labels once; compare against that saved copy.
  await expect.poll(() => fixture.finance().transactions.every(tx => tx.bankName)).toBe(true);
  const transactionsBefore = structuredClone(fixture.finance().transactions);
  const focus = page.getByRole('group', { name: vi ? 'Lọc theo danh mục' : 'Category filter', exact: true });
  const edits = page.getByRole('button', { name: /^(Xóa giao dịch|Delete transaction)$/ });
  const cycleFilter = page.locator('#transaction-cycle-filter');
  const analytics = () => focus.getByRole('button', { name: vi ? 'Về thống kê' : 'Back to analytics', exact: true }).click();

  // The category name itself is clickable, not only the small count.
  await expense.getByText('Tiền điện riêng', { exact: true }).click({ position: { x: 5, y: 5 }, force: true });
  await expect(focus).toContainText('Tiền điện riêng');
  await expect(focus).toBeInViewport();
  await expect(page).toHaveURL(/#\/transactions$/);
  await expect(cycleFilter).toHaveValue('CURRENT_CYCLE');
  await expect(edits).toHaveCount(12);
  await expect(page.getByText('Synthetic expense 11', { exact: true })).toBeVisible();
  await expect(page.getByText('Synthetic income', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Synthetic previous cycle', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Synthetic other category', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // The name keeps a readable line instead of being squeezed by the buttons.
  expect((await focus.getByText('Tiền điện riêng', { exact: true }).boundingBox())!.height).toBeLessThan(30);
  await page.screenshot({ path: info.outputPath('category-transactions.png') });

  // Clearing keeps the cycle and type, and shows the other categories again.
  await focus.getByRole('button', { name: vi ? 'Bỏ lọc danh mục' : 'Clear category', exact: true }).click();
  await expect(focus).toHaveCount(0);
  await expect(edits).toHaveCount(13);
  await page.goBack();
  await expect(trigger).toBeVisible();

  await income.getByRole('button', { name: `${vi ? 'Xem giao dịch' : 'View transactions'} · Tiền điện riêng`, exact: true }).click();
  await expect(page.getByText('Synthetic income', { exact: true })).toBeVisible();
  await expect(edits).toHaveCount(1);
  await analytics();

  await page.locator('#analytics-cycle').selectOption(previous);
  await trigger.click();
  await expect(cycleFilter).toHaveValue(`CYCLE:${previous}`);
  await expect(page.getByText('Synthetic previous cycle', { exact: true })).toBeVisible();
  await expect(edits).toHaveCount(1);
  // Returning keeps the cycle that was being analysed.
  await analytics();
  await expect(page.locator('#analytics-cycle')).toHaveValue(previous);
  await page.locator('#analytics-cycle').selectOption('CURRENT');

  // The largest slice starts at three o'clock and covers almost the whole ring.
  await expense.getByRole('img').scrollIntoViewIfNeeded();
  const ring = (await expense.getByRole('img').boundingBox())!;
  await page.mouse.click(ring.x + ring.width / 2 - 75, ring.y + ring.height / 2);
  await expect(focus).toContainText('Tiền điện riêng');
  await expect(edits).toHaveCount(12);
  // Opening the tab directly always starts unfiltered.
  await page.getByRole('button', { name: vi ? 'Thống Kê' : 'Analytics', exact: true }).click();
  await page.getByRole('button', { name: vi ? 'Giao dịch' : 'Transactions', exact: true }).first().click();
  await expect(edits).toHaveCount(14);
  await expect(focus).toHaveCount(0);
  expect(fixture.finance().transactions).toEqual(transactionsBefore);
  expect(errors).toEqual([]);
});

test('Excel download groups category rows, keeps the selected cycle and includes native chart parts', async ({ page }, info) => {
  const fixture = await characterFixture(page, { light: info.project.name === 'phone-light', language: 'en' });
  const data = fixture.finance();
  const tx = data.transactions[0];
  data.transactions = [
    { ...tx, id: 'one-b', category: 'Custom B', amount: 10000 },
    { ...tx, id: 'one-a', category: 'Custom A', amount: 20000 },
    { ...tx, id: 'two-b', category: 'Custom B', amount: 30000 },
    { ...tx, id: 'one-income', type: 'income', category: 'Custom income', amount: 40000 },
  ];
  await page.goto('/'); await page.getByRole('button', { name: 'Analytics', exact: true }).click();
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export selected cycle to Excel', exact: true }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toContain(data.activeCycleStart);
  const bytes = await readFile((await download.path())!);
  const files = unzipSync(bytes);
  const charts = Object.entries(files).filter(([path]) => /^xl\/charts\/rofinance-chart-\d+\.xml$/.test(path));
  expect(charts).toHaveLength(4);
  expect(charts.filter(([, bytes]) => strFromU8(bytes).includes('<c:pieChart>'))).toHaveLength(2);
  const workbook = XLSX.read(bytes, { type: 'buffer', cellNF: true });
  const rows = XLSX.utils.sheet_to_json<Record<string, string | number>>(workbook.Sheets['Lịch Sử Giao Dịch']);
  expect(rows.map(row => row['Mã Giao Dịch'])).toEqual(['one-a', 'TỔNG DANH MỤC', 'one-b', 'two-b', 'TỔNG DANH MỤC', 'one-income', 'TỔNG DANH MỤC']);
  expect(rows.find(row => row['Mã Giao Dịch'] === 'one-b')?.['Số Tiền (₫)']).toBe(10000);
  expect(workbook.Sheets['Tổng Quan'].B4.v).toBe(60000);
  expect(workbook.Sheets['Danh Mục Thu Chi'].D2.z).toContain('₫');
});
