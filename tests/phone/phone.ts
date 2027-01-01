import { readFileSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { characterFixture } from '../character/fixture';

const user = { id: '11111111-1111-4111-8111-111111111111', email: 'fixture@example.com', displayName: 'Private account', avatarUrl: null };
const tokens = { accessToken: 'access', refreshToken: 'refresh', tokenType: 'Bearer', expiresIn: 900 };
const bridge = readFileSync(new URL('../../node_modules/@capacitor/android/capacitor/src/main/assets/native-bridge.js', import.meta.url), 'utf8');

/** Runs the real phone bundle with Capacitor's own bridge; only the native side of two storage plugins is imitated. */
async function imitatePhone(context: BrowserContext) {
  await context.addInitScript(() => {
    const names = { Filesystem: ['writeFile', 'deleteFile'], Share: ['share'], Media: ['createAlbum', 'getAlbumsPath', 'savePhoto'], Preferences: ['get', 'set', 'remove', 'keys'], SecureStorage: ['setSynchronizeKeychain', 'internalGetItem', 'internalSetItem', 'internalRemoveItem', 'internalGetPrefixedKeys'],
      LocalNotifications: ['requestPermissions', 'checkPermissions', 'getPending', 'getDeliveredNotifications', 'cancel', 'removeDeliveredNotificationsById', 'removeAllDeliveredNotifications', 'createChannel', 'registerActionTypes', 'schedule', 'addListener', 'removeListener'] };
    const page = window as any, store = { get: (key: string) => localStorage.getItem(key), keys: (prefix: string) => Object.keys(localStorage).filter((key) => key.startsWith(prefix)) };
    page.Capacitor = { PluginHeaders: Object.entries(names).map(([name, methods]) => ({ name, methods: methods.map((method) => ({ name: method, rtype: method === 'addListener' ? 'callback' : 'promise' })) })) };
    const run = (plugin: string, method: string, options: any): unknown => {
      if (plugin === 'Filesystem') {
        if (method === 'writeFile') { page.cached = options.data; return { uri: 'file:///cache/' + options.path }; }
        if (!page.cached) throw new Error('File does not exist'); page.cached = null; return;
      }
      if (plugin === 'Share') {
        if (page.shareError) throw new Error(page.shareError);
        if (options.files?.[0] !== 'file:///cache/vietqr.png') throw new Error('No file');
        (page.pictures ||= []).push('data:image/png;base64,' + page.cached); return { activityType: 'bank' };
      }
      if (plugin === 'Media') {
        if (method === 'createAlbum') { if (page.album) throw new Error('Album already exists'); page.album = options.name; return; }
        if (method === 'getAlbumsPath') return { path: '/media' };
        if (page.refusePictures) throw new Error('accessDenied');
        if (options.albumIdentifier !== `/media/${page.album}`) throw new Error('No such album');
        (page.pictures ||= []).push(options.path); return { filePath: 'x' };
      }
      if (plugin === 'Preferences') {
        const key = `prefs|${options.key}`;
        if (method === 'get') return { value: store.get(key) };
        if (method === 'set') return localStorage.setItem(key, options.value);
        if (method === 'remove') return localStorage.removeItem(key);
        return { keys: store.keys('prefs|').map((name) => name.slice(6)) };
      }
      if (plugin === 'LocalNotifications') {
        const scheduled = () => JSON.parse(store.get('notices') || '[]');
        if (method === 'requestPermissions') localStorage.setItem('notices-allowed', localStorage.getItem('notices-denied') ? 'denied' : 'granted');
        if (method.endsWith('Permissions')) return { display: store.get('notices-allowed') || 'prompt' };
        if (method === 'getPending') return { notifications: scheduled() };
        if (method === 'getDeliveredNotifications') return { notifications: JSON.parse(store.get('notices-shown') || '[]') }; // Android returns no extra here.
        if (method === 'removeDeliveredNotificationsById') localStorage.setItem('notices-shown', JSON.stringify(JSON.parse(store.get('notices-shown') || '[]').filter((item: any) => !options.ids.includes(item.id))));
        if (method === 'removeAllDeliveredNotifications') localStorage.removeItem('notices-shown');
        if (method === 'cancel') { const ids = options.notifications.map((item: any) => item.id); localStorage.setItem('notices', JSON.stringify(scheduled().filter((item: any) => !ids.includes(item.id)))); }
        if (method === 'schedule') localStorage.setItem('notices', JSON.stringify([...scheduled().filter((item: any) => !options.notifications.some((next: any) => next.id === item.id)), ...options.notifications]));
        return {};
      }
      const key = `secure|${options.prefixedKey}`;
      if (method === 'internalGetItem') return { data: store.get(key) };
      if (method === 'internalSetItem') return localStorage.setItem(key, options.data);
      if (method === 'internalRemoveItem') { const success = store.get(key) !== null; localStorage.removeItem(key); return { success }; }
      if (method === 'internalGetPrefixedKeys') return { keys: store.keys(`secure|${options.prefix}`).map((name) => name.slice(7)) };
    };
    page.androidBridge = { postMessage: (text: string) => {
      const call = JSON.parse(text); if (!call.pluginId) return;
      if (call.methodName === 'addListener') {
        // The system hands over the tap that opened the app once somebody listens.
        page.tapNotice = (data: any) => page.androidBridge.onmessage({ data: JSON.stringify({ callbackId: call.callbackId, pluginId: call.pluginId, methodName: 'addListener', success: true, save: true, data }) });
        const waiting = localStorage.getItem('notice-tap'); if (waiting) { localStorage.removeItem('notice-tap'); setTimeout(() => page.tapNotice(JSON.parse(waiting))); }
        return;
      }
      let result: object;
      try { result = { success: true, data: run(call.pluginId, call.methodName, call.options) ?? {} }; } catch (error) { result = { success: false, error: { message: (error as Error).message } }; }
      setTimeout(() => page.androidBridge.onmessage({ data: JSON.stringify({ callbackId: call.callbackId, pluginId: call.pluginId, methodName: call.methodName, ...result }) }));
    } };
  });
  await context.addInitScript({ content: bridge });
}

export async function openPhone(page: Page, options: Parameters<typeof characterFixture>[1] = {}) {
  await imitatePhone(page.context());
  const api = await characterFixture(page, { language: 'vi', experience: 'simple', entryForm: 'quick', light: true, ...options });
  let signedIn = true;
  const network = { online: true, slow: false };
  await page.context().route('**/api/mobile/auth/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/refresh')) return signedIn ? route.fulfill({ json: tokens }) : route.fulfill({ status: 401, json: { error: 'x' } });
    if (path.endsWith('/me')) return signedIn ? route.fulfill({ json: { user } }) : route.fulfill({ status: 401, json: { error: 'x' } });
    if (path.endsWith('/login')) { signedIn = true; return route.fulfill({ json: { ...tokens, user } }); }
    if (path.endsWith('/logout')) { signedIn = false; return route.fulfill({ json: { success: true } }); }
    return route.fulfill({ json: { google: false, apple: false, googleClientId: null } });
  });
  await page.context().route('**/api/data', (route) => signedIn ? route.fallback() : route.fulfill({ status: 401, json: { error: 'x' } }));
  // Last registered, so asked first: nothing but the app's own files ever leaves this page.
  await page.context().route((url) => url.hostname !== '127.0.0.1', async (route) => {
    if (!network.online) return route.abort('internetdisconnected');
    if (network.slow) return; // Never answered.
    return route.request().url().includes('/api/') ? route.fallback() : route.abort();
  });
  await page.goto('/');
  await page.evaluate(() => { localStorage.setItem('prefs|rofinance-mobile-installed-v1', '1'); localStorage.setItem('secure|capacitor-storage_rofinance-mobile-refresh', '"refresh"'); });
  await page.reload();
  return { api, network, endSession: () => { signedIn = false; },
    stored: () => page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.includes('rofinance-offline')))) };
}
