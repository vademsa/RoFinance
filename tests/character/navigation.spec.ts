import { test, expect, type Page } from '@playwright/test';
import { characterFixture, startDraw } from './fixture';

async function setup(page: Page, vi: boolean, hash = '') {
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en' });
  await page.goto('/' + hash);
  await expect(page.getByRole('heading', { name: vi ? 'Tổng quan' : 'Overview', exact: true })).toBeVisible();
  await expect.poll(() => fixture.writes()).toBeGreaterThan(0); // The first automatic save.
  await page.waitForTimeout(600);
  return fixture;
}
const back = async (page: Page) => { await page.evaluate(() => history.back()); };
const forward = async (page: Page) => { await page.evaluate(() => history.forward()); };

test('remaining budget and Manage jars are prominent above the fold, respect privacy and fit narrow screens', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const fixture = await setup(page, vi);
  const original = structuredClone(fixture.finance()), writes = fixture.writes();
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  for (const width of [320, 375, 768, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const budget = page.locator('[data-metric="budget"]');
    const manage = page.getByRole('button', { name: vi ? 'Quản lý hũ' : 'Manage jars', exact: true });
    const amountBounds = await budget.boundingBox(), buttonBounds = await manage.boundingBox();
    expect(amountBounds!.y + amountBounds!.height).toBeLessThan(650);
    expect(buttonBounds!.y + buttonBounds!.height).toBeLessThan(750);
    expect(buttonBounds!.height).toBeGreaterThanOrEqual(44);
    expect(await budget.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(30);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.setViewportSize({ width: vi ? 375 : 1280, height: vi ? 812 : 900 });
  await page.screenshot({ path: info.outputPath('dashboard-balances.png') });
  await page.getByRole('button', { name: vi ? 'Ẩn toàn bộ số tiền' : 'Hide all amounts', exact: true }).click();
  for (const metric of await page.locator('[data-metric]').all()) await expect(metric).toContainText('••••');
  expect(fixture.writes()).toBeGreaterThanOrEqual(writes); // privacy preference may autosave
  expect(fixture.finance().jars).toEqual(original.jars);
  expect(fixture.finance().transactions).toEqual(original.transactions);
  expect(errors).toEqual([]);
});

test('browser Back/Forward navigates views and nested settings popup, without phantom close steps or finance writes', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const fixture = await setup(page, vi);
  const original = structuredClone(fixture.finance()), writes = fixture.writes();
  await page.getByRole('button', { name: vi ? 'Quản lý hũ' : 'Manage jars', exact: true }).click();
  const jars = page.getByRole('heading', { name: vi ? 'Quản lý hũ tài chính' : 'Manage financial jars', exact: true });
  await expect(jars).toBeVisible(); await expect(page).toHaveURL(/#\/jars$/);
  await page.getByRole('button', { name: vi ? 'Cài đặt hiển thị' : 'Display Settings', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await back(page); await expect(page.getByRole('dialog')).toHaveCount(0); await expect(jars).toBeVisible();
  await forward(page); await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: vi ? 'Đóng cài đặt' : 'Close Settings', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => history.state.rofinanceNavigation.entry)).not.toBe('');
  await back(page); await expect(page.getByRole('heading', { name: vi ? 'Tổng quan' : 'Overview', exact: true })).toBeVisible();
  await forward(page); await expect(jars).toBeVisible();
  await page.getByRole('button', { name: /^(Transactions|Giao dịch)$/ }).click();
  await expect(page).toHaveURL(/#\/transactions$/);
  await back(page); await expect(jars).toBeVisible();
  await forward(page); await expect(page).toHaveURL(/#\/transactions$/);
  expect(fixture.finance()).toEqual(original); expect(fixture.writes()).toBe(writes);
});

test('Back dismisses unsaved transaction and Forward reopens without submitting or leaking financial details into history', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const fixture = await setup(page, vi);
  const original = structuredClone(fixture.finance()), writes = fixture.writes();
  await page.getByRole('button', { name: vi ? 'Ghi chi' : 'Add expense', exact: true }).click();
  await page.getByRole('dialog').locator('#transaction-amount').fill('1234567');
  await back(page); await expect(page.getByRole('dialog')).toHaveCount(0);
  await forward(page); await expect(page.getByRole('dialog')).toBeVisible();
  const state = await page.evaluate(() => JSON.stringify(history.state));
  expect(state).not.toMatch(/1234567|amount|bankAccount|transaction-amount|jar-nec/);
  expect(new URL(page.url()).hash).toBe('#/overview');
  await back(page); await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(fixture.finance()).toEqual(original); expect(fixture.writes()).toBe(writes);
});

test('public view deep links survive reload, while reload never resurrects an old form', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  await setup(page, vi);
  await page.getByRole('button', { name: vi ? 'Quản lý hũ' : 'Manage jars', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: vi ? 'Quản lý hũ tài chính' : 'Manage financial jars', exact: true })).toBeVisible();
  await page.getByRole('button', { name: vi ? 'Cài đặt hiển thị' : 'Display Settings', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.reload(); await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: vi ? 'Quản lý hũ tài chính' : 'Manage financial jars', exact: true })).toBeVisible();
});

test('Back restores dashboard scroll and date/scope filters after leaving the view', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  await setup(page, vi);
  await page.getByRole('button', { name: vi ? 'Ngoài hũ' : 'Outside jars', exact: true }).click();
  await page.evaluate(() => window.scrollTo(0, 650));
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(600);
  await page.getByRole('button', { name: /^(Transactions|Giao dịch)$/ }).click();
  await expect(page).toHaveURL(/#\/transactions$/);
  await back(page);
  await expect(page.getByRole('heading', { name: vi ? 'Tổng quan' : 'Overview', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: vi ? 'Ngoài hũ' : 'Outside jars', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(600);
});

test('analytics category jump restores through Back/Forward without changing transactions', async ({ page }, info) => {
  const vi = info.project.name === 'phone-light';
  const fixture = await setup(page, vi);
  const before = structuredClone(fixture.finance().transactions);
  await page.getByRole('button', { name: /^(Analytics|Thống kê)$/i }).click();
  const expenses = page.getByRole('region', { name: vi ? 'Chi tiêu theo danh mục' : 'Where the money went', exact: true });
  const focus = page.getByRole('group', { name: vi ? 'Lọc theo danh mục' : 'Category filter', exact: true });
  await expenses.getByRole('button', { name: /^(View transactions|Xem giao dịch) · / }).first().click();
  await expect(focus).toBeVisible();
  await back(page); await expect(expenses).toBeVisible();
  await forward(page); await expect(focus).toBeVisible();
  await back(page); await expect(expenses).toBeVisible();
  await back(page); await expect(page.getByRole('heading', { name: vi ? 'Tổng quan' : 'Overview', exact: true })).toBeVisible();
  await forward(page); await expect(expenses).toBeVisible();
  await forward(page); await expect(focus).toBeVisible();
  expect(fixture.finance().transactions).toEqual(before);
});

test('Back can hide a confirmed draw without leaving it stuck or spending points again', async ({ page }, info) => {
  test.setTimeout(60000);
  const vi = info.project.name === 'phone-light';
  const fixture = await characterFixture(page, { light: vi, language: vi ? 'vi' : 'en', bonusPoints: 200 });
  await page.goto('/');
  await page.getByRole('button', { name: vi ? 'Hồ sơ nhân vật' : 'Character profile', exact: true }).click();
  await expect(page.getByRole('heading', { name: vi ? 'Hồ sơ nhân vật' : 'Character profile', exact: true })).toBeVisible();
  await page.getByRole('button', { name: vi ? 'Quay thưởng' : 'Rewards', exact: true }).click();
  await startDraw(page, vi ? 'vi' : 'en');
  await expect.poll(() => fixture.drawRequests.length).toBe(1);
  await back(page); await expect(page.getByRole('dialog')).toHaveCount(0);
  const trigger = page.getByRole('button', { name: vi ? /Quay thưởng ·/ : /Draw an item/ });
  await expect(trigger).toBeEnabled({ timeout: 20000 });
  await trigger.click(); await expect(page.getByRole('dialog')).toBeVisible();
  expect(fixture.drawRequests).toHaveLength(1);
});
