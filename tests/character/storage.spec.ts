import { expect, test, type Page } from '@playwright/test';
import { characterFixture } from './fixture';

const appStatus = { available: true, mode: 'app', email: null, url: null, lastSavedAt: null, trashed: false };
const sheetStatus = { ...appStatus, mode: 'sheet', email: 'owner@example.com', url: 'https://docs.google.com/spreadsheets/d/x/edit', lastSavedAt: new Date().toISOString() };
const openSettings = async (page: Page) => {
  await page.getByRole('button', { name: 'Cài đặt hiển thị' }).click();
  await page.getByRole('button', { name: 'Nơi lưu dữ liệu' }).click();
  return page.getByRole('dialog', { name: 'Nơi lưu dữ liệu' });
};

test('choosing Google Sheet asks Google, then confirms where the data is', async ({ page }, info) => {
  await characterFixture(page, { language: 'vi', light: info.project.name === 'phone-light' });
  let status: object = appStatus;
  await page.context().route('**/api/storage', (route) => route.fulfill({ json: status }));
  await page.context().route('**/api/storage/google', (route) => { status = sheetStatus; return route.fulfill({ json: { url: '/?storage=connected' } }); });
  await page.goto('/');
  const dialog = await openSettings(page);
  await expect(dialog.getByText('Máy chủ RoFinance', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('choose.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await dialog.getByRole('button', { name: 'Chuyển sang Google Sheet' }).click();
  await expect(page.getByText('Đã kết nối Google Sheet.')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Mở Google Sheet' })).toHaveAttribute('href', sheetStatus.url);
  expect(new URL(page.url()).search).toBe('');
  await page.screenshot({ path: info.outputPath('connected.png') });
});

test('a refused permission is explained and nothing changes', async ({ page }, info) => {
  await characterFixture(page, { language: 'vi', light: info.project.name === 'phone-light' });
  await page.context().route('**/api/storage', (route) => route.fulfill({ json: appStatus }));
  await page.goto('/?storage=SHEET_DENIED');
  const dialog = page.getByRole('dialog', { name: 'Nơi lưu dữ liệu' });
  await expect(dialog.getByRole('alert')).toContainText('chưa cho phép');
  await expect(dialog.locator('[data-storage-mode="app"]')).toBeVisible();
});

const stored = (page: Page) => page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open('RoFinanceDevice'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  if (!db.objectStoreNames.length) { db.close(); return []; }
  const rows = await new Promise<any[]>((resolve) => { const request = db.transaction([...db.objectStoreNames]).objectStore(db.objectStoreNames[0]).getAll(); request.onsuccess = () => resolve(request.result); });
  db.close();
  return rows.map((row) => row.body ? new TextDecoder('latin1').decode(row.body) : JSON.stringify(row));
});

test('unsent entries are sealed on this device only while Google is unreachable', async ({ page }, info) => {
  const api = await characterFixture(page, { language: 'vi', experience: 'simple', entryForm: 'quick', light: info.project.name === 'phone-light' });
  // An earlier version left a readable copy; it must disappear.
  await page.route('**/seed', (route) => route.fulfill({ contentType: 'text/html', body: '<p>seed</p>' }));
  await page.goto('/seed');
  await page.evaluate(() => new Promise<void>((resolve) => { const request = indexedDB.open('RoFinanceDevice', 1); request.onupgradeneeded = () => request.result.createObjectStore('books'); request.onsuccess = () => { const tx = request.result.transaction('books', 'readwrite'); tx.objectStore('books').put({ data: 'READABLE' }, 'x'); tx.oncomplete = () => { request.result.close(); resolve(); }; }; }));
  let failing = '', storage = 'sheet', loggedOut = 0; const moved: any[] = [];
  await page.context().route('**/api/storage', (route) => route.fulfill({ json: storage === 'sheet' ? sheetStatus : appStatus }));
  await page.context().route('**/api/storage/device-key', (route) => route.fulfill({ json: { key: Buffer.alloc(32, 7).toString('base64') } }));
  await page.context().route('**/api/auth/logout', (route) => { loggedOut++; return route.fulfill({ json: { success: true } }); });
  await page.context().route('**/api/storage/app', (route) => {
    const body = route.request().postDataJSON(); moved.push(body);
    if (!body.data) return route.fulfill({ status: 409, json: { error: 'x', code: 'SHEET_RECONNECT' } });
    storage = 'app'; failing = ''; return route.fulfill({ json: { success: true } });
  });
  let revision = 1, saved: any = null;
  await page.context().route('**/api/data', (route) => {
    if (failing) return route.fulfill({ status: 503, json: { error: 'x', code: failing } });
    if (route.request().method() === 'PUT') { saved = { ...(saved || api.finance()), ...route.request().postDataJSON() }; revision++; return route.fulfill({ json: { success: true, revision: String(revision), dailyRewardGranted: false } }); }
    return route.fulfill({ json: { data: saved || api.finance(), revision: String(revision), storage } });
  });
  const overview = page.locator('[data-ui="simple-overview"]'), banner = page.locator('[data-ui="storage-banner"]');
  const addExpense = async (amount: string) => {
    await page.getByRole('button', { name: 'Ghi chi', exact: true }).click();
    const form = page.getByRole('dialog');
    await form.locator('#transaction-amount').fill(amount);
    await form.getByRole('button', { name: 'Mục khác…' }).click();
    await form.locator('[data-ui="category-picker-trigger"]').click();
    await page.locator('[data-ui="category-picker-option"]').filter({ hasText: 'Học phí' }).click();
    await form.getByRole('button', { name: 'Lưu Giao Dịch' }).click();
    await expect(form).toHaveCount(0);
  };
  await page.goto('/');
  await expect(overview).toBeVisible();
  await page.waitForTimeout(800); // Let the first automatic save settle.
  expect(await stored(page)).toEqual([]);

  failing = 'SHEET_UNAVAILABLE';
  await addExpense('43000');
  await expect(banner).toContainText('đã mã hóa');
  const sealed = await stored(page);
  expect(sealed).toHaveLength(1); expect(sealed[0]).not.toContain('transactions');
  await page.screenshot({ path: info.outputPath('offline.png') });
  await page.reload();
  await expect(overview).toContainText('43.000'); // The unsent entry survives a reload.

  await page.getByRole('button', { name: 'Hồ sơ của Private account' }).click();
  await page.getByRole('button', { name: 'Đăng Xuất Tài Khoản' }).click();
  await expect(page.getByText('Có khoản ghi chưa gửi được')).toBeVisible();
  await page.screenshot({ path: info.outputPath('sign-out.png') });
  await page.getByRole('button', { name: 'Gửi rồi đăng xuất' }).click();
  await expect(page.getByText('Vẫn chưa gửi được.')).toBeVisible();
  expect(loggedOut).toBe(0);
  await page.getByRole('button', { name: 'Ở lại' }).click();
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(banner).toBeVisible();
  failing = '';
  // The app may send by itself first; the button does the same at once.
  await expect(async () => {
    if (await banner.count()) await banner.getByRole('button', { name: 'Thử lại' }).click({ timeout: 1000 });
    await expect(banner).toHaveCount(0, { timeout: 2000 });
  }).toPass();
  expect(saved.transactions.some((item: any) => item.amount === 43000)).toBe(true);
  expect(await stored(page)).toEqual([]);

  // The permission ended: the books open in this browser can still be moved back.
  failing = 'SHEET_RECONNECT';
  await addExpense('44000');
  await banner.getByRole('button', { name: 'Xử lý' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nơi lưu dữ liệu' });
  await dialog.getByRole('button', { name: 'Chuyển về máy chủ RoFinance…' }).click();
  await dialog.getByRole('button', { name: 'Chuyển', exact: true }).click();
  await dialog.getByRole('button', { name: 'Dùng bản trên máy này…' }).click();
  await dialog.getByRole('button', { name: 'Chuyển', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(overview).toBeVisible();
  expect(moved).toHaveLength(2); expect(moved[1].data.transactions.some((item: any) => item.amount === 44000)).toBe(true);
  await expect(banner).toHaveCount(0);
  expect(await stored(page)).toEqual([]);
});

test('the phone app waits for the browser, explains a refusal, then confirms the sheet', async ({ page }, info) => {
  await characterFixture(page, { language: 'vi', light: info.project.name === 'phone-light' });
  let status: object = appStatus, result: string | null = null; const opened: string[] = [];
  await page.context().route('**/api/storage', (route) => route.fulfill({ json: status }));
  await page.context().route('**/api/storage/google', (route) => { opened.push(route.request().postDataJSON().language); return route.fulfill({ json: { url: '/phone-browser', attempt: 'one' } }); });
  // Like the app's web view: the address opens elsewhere and this page stays as it is.
  await page.context().route('**/phone-browser', (route) => route.fulfill({ status: 204 }));
  await page.context().route('**/api/storage/google/result?attempt=one', (route) => route.fulfill({ json: { result } }));
  await page.goto('/');
  const dialog = await openSettings(page);
  await dialog.getByRole('button', { name: 'Chuyển sang Google Sheet' }).click();
  await expect(dialog.getByText('Hãy trả lời trên trang Google vừa mở. Xong là app tự tiếp tục.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('waiting.png') });
  result = 'SHEET_DENIED';
  await expect(dialog.getByRole('alert')).toContainText('chưa cho phép');
  result = null;
  await dialog.getByRole('button', { name: 'Chuyển sang Google Sheet' }).click();
  await expect(dialog.getByRole('button', { name: 'Mở lại trang Google' })).toBeVisible();
  status = sheetStatus; result = 'connected';
  await expect(page.getByText('Đã kết nối Google Sheet.')).toBeVisible();
  await expect(page.locator('[data-storage-mode="sheet"]')).toBeVisible();
  expect(opened).toEqual(['vi', 'vi']);
});

test('an entry made just before the move to app storage goes along', async ({ page }, info) => {
  const api = await characterFixture(page, { language: 'vi', experience: 'simple', entryForm: 'quick', light: info.project.name === 'phone-light' });
  const moved: any[] = []; let storage = 'sheet', ended = false;
  await page.context().route('**/api/storage', (route) => route.fulfill({ json: storage === 'sheet' ? sheetStatus : appStatus }));
  await page.context().route('**/api/storage/device-key', (route) => route.fulfill({ json: { key: Buffer.alloc(32, 7).toString('base64') } }));
  await page.context().route('**/api/storage/app', (route) => {
    const body = route.request().postDataJSON(); moved.push(body);
    if (!body.data) return route.fulfill({ status: 409, json: { error: 'x', code: 'SHEET_RECONNECT' } });
    storage = 'app'; ended = false; return route.fulfill({ json: { success: true } });
  });
  await page.context().route('**/api/data', async (route) => {
    if (ended) { await new Promise((resolve) => setTimeout(resolve, 2500)); return route.fulfill({ status: 503, json: { error: 'x', code: 'SHEET_RECONNECT' } }).catch(() => undefined); }
    if (route.request().method() === 'PUT') return route.fulfill({ json: { success: true, revision: '1', dailyRewardGranted: false } });
    return route.fulfill({ json: { data: api.finance(), revision: '1', storage } });
  });
  await page.goto('/');
  await expect(page.locator('[data-ui="simple-overview"]')).toBeVisible();
  await page.waitForTimeout(800);
  ended = true;
  const banner = page.locator('[data-ui="storage-banner"]');
  const add = async (amount: string) => {
    await page.getByRole('button', { name: 'Ghi chi', exact: true }).click();
    const form = page.getByRole('dialog');
    await form.locator('#transaction-amount').fill(amount);
    await form.getByRole('button', { name: 'Mục khác…' }).click();
    await form.locator('[data-ui="category-picker-trigger"]').click();
    await page.locator('[data-ui="category-picker-option"]').filter({ hasText: 'Học phí' }).click();
    await form.getByRole('button', { name: 'Lưu Giao Dịch' }).click();
    await expect(form).toHaveCount(0);
  };
  await add('45000');
  await expect(banner).toBeVisible();
  await add('46000'); // Its own save is still on the way during the move below.
  await banner.getByRole('button', { name: 'Xử lý' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nơi lưu dữ liệu' });
  await dialog.getByRole('button', { name: 'Chuyển về máy chủ RoFinance…' }).click();
  await dialog.getByRole('button', { name: 'Chuyển', exact: true }).click();
  await dialog.getByRole('button', { name: 'Dùng bản trên máy này…' }).click();
  await dialog.getByRole('button', { name: 'Chuyển', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const amounts = moved[1].data.transactions.map((item: any) => item.amount);
  expect(amounts).toContain(45000); expect(amounts).toContain(46000);
});
