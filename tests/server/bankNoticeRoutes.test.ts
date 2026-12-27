import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { test } from 'node:test';
import express from 'express';
import { createBankNoticeRouter } from '../../server/bankNoticeRoutes';
import type { BankNoticeStore } from '../../server/bankNoticeStore';

test('the phone address only accepts alerts, and everything else needs the owner session', async () => {
  const received: unknown[][] = [];
  const store = {
    ownerOf: async (token: string) => token === 'good' ? 'owner' : null,
    receive: async (...args: unknown[]) => { received.push(args); return 'saved'; },
    pending: async (owner: string) => [{ id: owner }], connection: async () => ({ url: 'x', last: null }),
    connect: async () => { throw new Error('PRIVATE DETAIL'); }, dismiss: async () => true, disconnect: async () => undefined,
  } as unknown as BankNoticeStore;
  const app = express(); app.use(express.json());
  app.use('/n', createBankNoticeRouter(store, (req, res, next) => { if (req.get('x-owner') !== 'owner') { res.status(401).json({}); return; } req.authUserId = 'owner'; next(); }, () => 'https://example.test'));
  const server = http.createServer(app).listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/n`;
  const json = { 'Content-Type': 'application/json' };
  const post = (path: string, body: string, headers: Record<string, string> = json) => fetch(base + path, { method: 'POST', headers, body });
  try {
    assert.equal((await post('/in/bad', '{"text":"-1,000VND"}')).status, 404);
    assert.equal((await post('/in/good', '{}')).status, 400);
    assert.equal((await post('/in/good', JSON.stringify({ text: 'x'.repeat(5000) }))).status, 400);
    assert.deepEqual(await (await post('/in/good?bank=tcb', '{"title":"- VND 55,000","text":"TAP HOA"}')).json(), { status: 'saved' });
    await post('/in/good?bank=<script>', '-1,000VND', { 'Content-Type': 'text/plain' });
    assert.deepEqual(received, [['owner', '- VND 55,000\nTAP HOA', 'TCB'], ['owner', '-1,000VND', null]]);
    assert.equal((await fetch(base + '/in/good')).status, 401); // Never readable with the phone key.
    for (const [method, path] of [['GET', '/'], ['GET', '/connection'], ['POST', '/connection'], ['DELETE', '/connection'], ['POST', '/1/dismiss']]) assert.equal((await fetch(base + path, { method })).status, 401);
    assert.deepEqual(await (await fetch(base, { headers: { 'x-owner': 'owner' } })).json(), { notices: [{ id: 'owner' }] });
    const failed = await fetch(base + '/connection', { method: 'POST', headers: { 'x-owner': 'owner' } });
    assert.equal(failed.status, 500); assert.deepEqual(await failed.json(), { error: 'BANK_NOTICE_UNAVAILABLE' });
  } finally { server.close(); await once(server, 'close'); }
});
