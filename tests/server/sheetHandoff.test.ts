import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import session from 'express-session';
import { SheetError } from '../../server/googleSheets';
import { createSheetBrowserRouter, finishSheetAttempt, SheetHandoff } from '../../server/sheetHandoff';
import { createStorageRouter } from '../../server/storageRoutes';

async function setup() {
  let time = Date.now(), failure: Error | null = null;
  const handoff = new SheetHandoff(() => time), connected: string[][] = [], app = express();
  app.use(express.json(), express.urlencoded({ extended: false }), session({ secret: 'x'.repeat(40), resave: false, saveUninitialized: false }));
  app.use('/api/storage/browser', createSheetBrowserRouter(handoff, async (state, email) => `https://google.test/?state=${state}&hint=${email}`));
  app.use('/api/storage', createStorageRouter({} as any, (req, _res, next) => { req.authUserId = req.get('x-user')!; if (req.get('x-phone')) req.mobileSessionId = 'm'; next(); }, async () => true, async () => 'https://web.test/',
    { handoff, begin: async (owner, language, app) => { const made = handoff.create(owner, `${owner}<b>@example.com`, language, app); return { url: `/api/storage/browser/start?ticket=${made.ticket}`, attempt: made.attempt }; } }));
  app.get('/api/auth/google/callback', finishSheetAttempt(handoff, async (owner, code) => { if (failure) throw failure; connected.push([owner, code]); }), (_req, res) => { res.send('sign-in'); });
  const server = app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (path: string, headers: Record<string, string> = {}) => fetch(base + path, { redirect: 'manual', headers });
  const post = (path: string, body: object, headers: Record<string, string> = {}) => fetch(base + path, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const begin = async (user = 'a', app?: string) => { const made = await (await post('/api/storage/google', { language: 'vi', app }, { 'x-user': user, 'x-phone': '1' })).json(); return { ...made, ticket: new URL(made.url, base).searchParams.get('ticket')! }; };
  const toGoogle = async (ticket: string) => { const res = await post('/api/storage/browser/start', { ticket }); return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0] || '', state: res.status === 303 ? new URL(res.headers.get('location')!).searchParams.get('state')! : '' }; };
  const outcome = async (attempt: string, user = 'a') => (await (await get(`/api/storage/google/result?attempt=${attempt}`, { 'x-user': user })).json()).result;
  return { connected, get, post, begin, toGoogle, outcome, later: (ms: number) => { time += ms; }, fail: (error: Error | null) => { failure = error; }, close: () => server.close() };
}

test('a phone request connects only the account that asked, once', async () => {
  const s = await setup();
  try {
    const { ticket, attempt } = await s.begin();
    const shown = await s.get(`/api/storage/browser/start?ticket=${ticket}`), html = await shown.text();
    assert.equal(shown.status, 200); assert.match(html, /a&#60;b&#62;@example\.com/); assert.doesNotMatch(html, /<b>/);
    assert.equal(shown.headers.get('x-frame-options'), 'DENY');
    assert.equal(await s.outcome(attempt), null);
    const { cookie, state } = await s.toGoogle(ticket);
    assert.equal((await s.toGoogle(ticket)).status, 410); // Single use.
    const done = await s.get(`/api/auth/google/callback?state=${state}&code=ok`, { cookie });
    assert.equal(done.headers.get('location'), '/api/storage/browser/done?result=connected&lang=vi');
    assert.deepEqual(s.connected, [['a', 'ok']]);
    assert.equal(await s.outcome(attempt), 'connected'); assert.equal(await s.outcome(attempt, 'b'), null);
    assert.equal(await (await s.get(`/api/auth/google/callback?state=${state}&code=ok`, { cookie })).text(), 'sign-in'); // Replay is no longer ours.
    assert.equal(s.connected.length, 1);
  } finally { s.close(); }
});

test('a wrong browser, forged state, refusal, failure or old ticket connects nothing', async () => {
  const s = await setup();
  try {
    let asked = await s.begin(), google = await s.toGoogle(asked.ticket);
    assert.equal(await (await s.get(`/api/auth/google/callback?state=${google.state}&code=x`)).text(), 'sign-in'); // Another browser.
    await s.get('/api/auth/google/callback?state=forged&code=x', { cookie: google.cookie });
    assert.equal(await s.outcome(asked.attempt), 'SHEET_FAILED');
    asked = await s.begin(); google = await s.toGoogle(asked.ticket);
    await s.get(`/api/auth/google/callback?state=${google.state}&error=access_denied`, { cookie: google.cookie });
    assert.equal(await s.outcome(asked.attempt), 'SHEET_DENIED');
    s.fail(new SheetError('SHEET_WRONG_ACCOUNT')); asked = await s.begin(); google = await s.toGoogle(asked.ticket);
    await s.get(`/api/auth/google/callback?state=${google.state}&code=x`, { cookie: google.cookie });
    assert.equal(await s.outcome(asked.attempt), 'SHEET_WRONG_ACCOUNT'); s.fail(null);
    const first = await s.begin(), second = await s.begin();
    assert.equal((await s.toGoogle(first.ticket)).status, 410); // A newer request replaces it.
    s.later(11 * 60_000); assert.equal((await s.toGoogle(second.ticket)).status, 410);
    assert.equal(s.connected.length, 0);
    assert.equal((await s.post('/api/storage/google', {}, { 'x-user': 'a' })).status, 503); // No phone token and no browser session.
    assert.equal((await s.get('/api/storage/browser/done?result=%3Cscript%3E')).status, 400);
  } finally { s.close(); }
});

test('the last page counts down and returns only to the Android app', async () => {
  const s = await setup();
  try {
    const asked = await s.begin('a', 'android'), google = await s.toGoogle(asked.ticket);
    const done = (await s.get(`/api/auth/google/callback?state=${google.state}&code=ok`, { cookie: google.cookie })).headers.get('location')!;
    assert.match(done, /&app=android$/);
    const android = await s.get(done), html = await android.text(), nonce = /script-src 'nonce-([^']+)'/.exec(android.headers.get('content-security-policy')!)![1];
    assert.ok(html.includes(`<script nonce="${nonce}">`)); assert.match(html, /href="rofinance:\/\/google-done"/); assert.match(html, />3<\/b> giây/);
    const ios = await (await s.get('/api/storage/browser/done?result=connected&app=ios')).text();
    assert.match(ios, />3<\/b> giây/); assert.doesNotMatch(ios, /rofinance:/);
    const other = await (await s.get('/api/storage/browser/done?result=connected&app=x')).text();
    assert.doesNotMatch(other, /<script|rofinance:/);
  } finally { s.close(); }
});
