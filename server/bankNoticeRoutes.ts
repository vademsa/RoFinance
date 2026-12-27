import express, { Router, type Request, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { MAX_NOTICE_LENGTH, normalizeBankCode } from '../shared/bankNotice';
import type { BankNoticeStore } from './bankNoticeStore';

function noticeText(body: unknown) {
  if (typeof body === 'string') return body;
  if (!body || typeof body !== 'object') return '';
  const { title, text } = body as Record<string, unknown>;
  return [title, text].filter((part): part is string => typeof part === 'string').join('\n');
}

export function createBankNoticeRouter(store: BankNoticeStore, authenticate: RequestHandler, baseUrl: () => string) {
  const router = Router();
  const handle = (action: (req: Request) => Promise<{ status?: number; body: unknown }>): RequestHandler => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { const result = await action(req); res.status(result.status || 200).json(result.body); }
    // The address carries a private key, so request details are never logged.
    catch (error) { console.error('Bank notice error:', error instanceof Error ? error.message : 'unknown'); res.status(500).json({ error: 'BANK_NOTICE_UNAVAILABLE' }); }
  };

  // The phone has no session. Its key can only add entries waiting for review.
  router.post('/in/:token', rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'BANK_NOTICE_RATE_LIMIT' } }),
    express.text({ type: 'text/*', limit: '16kb' }), handle(async (req) => {
      const owner = await store.ownerOf(String(req.params.token));
      if (!owner) return { status: 404, body: { error: 'UNKNOWN_CONNECTION' } };
      const text = noticeText(req.body).trim();
      if (!text || text.length > MAX_NOTICE_LENGTH * 2) return { status: 400, body: { error: 'NOTICE_TEXT_REQUIRED' } };
      return { body: { status: await store.receive(owner, text, normalizeBankCode(req.query.bank)) } };
    }));

  router.use(authenticate);
  router.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false, keyGenerator: (req) => req.authUserId!, message: { error: 'BANK_NOTICE_RATE_LIMIT' } }));
  router.get('/', handle(async (req) => ({ body: { notices: await store.pending(req.authUserId!) } })));
  router.get('/connection', handle(async (req) => ({ body: await store.connection(req.authUserId!, baseUrl()) })));
  router.post('/connection', handle(async (req) => { await store.connect(req.authUserId!); return { body: await store.connection(req.authUserId!, baseUrl()) }; }));
  router.delete('/connection', handle(async (req) => { await store.disconnect(req.authUserId!); return { body: { url: null, last: null } }; }));
  router.post('/:id/dismiss', handle(async (req) => {
    if (!/^[0-9a-f-]{36}$/i.test(String(req.params.id))) return { status: 404, body: { error: 'NOTICE_NOT_FOUND' } };
    await store.dismiss(req.authUserId!, String(req.params.id));
    return { body: { success: true } };
  }));
  return router;
}
