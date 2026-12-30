import { randomBytes } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { SheetError } from './googleSheets';
import { isSheetErrorCode, sheetMessage, type SheetErrorCode } from '../shared/financeStorage';

type Language = 'vi' | 'en';
export type SheetResult = 'connected' | SheetErrorCode;
interface Attempt { id: string; owner: string; email: string; language: Language; until: number; result: SheetResult | null }
const TICKET_MS = 10 * 60_000;
const LIMIT = 1000;

/**
 * The phone app has no browser session, and Google refuses to ask inside an app's own web view.
 * The app is therefore given a short-lived, single-use address to open in the phone's browser.
 */
export class SheetHandoff {
  private readonly tickets = new Map<string, Attempt>();
  private readonly attempts = new Map<string, Attempt>();
  constructor(private readonly now: () => number = Date.now) {}

  private sweep() {
    for (const map of [this.tickets, this.attempts]) for (const [key, item] of map) if (item.until <= this.now() || map.size > LIMIT) map.delete(key);
  }
  create(owner: string, email: string, language: Language) {
    this.sweep();
    for (const [key, item] of this.tickets) if (item.owner === owner) this.tickets.delete(key); // Only the latest request counts.
    const ticket = randomBytes(32).toString('base64url');
    const attempt: Attempt = { id: randomBytes(16).toString('base64url'), owner, email, language, until: this.now() + TICKET_MS, result: null };
    this.tickets.set(ticket, attempt); this.attempts.set(attempt.id, attempt);
    return { ticket, attempt: attempt.id };
  }
  /** Looking does not use the ticket up, so a link preview cannot spoil it. */
  peek(ticket: unknown) { const item = typeof ticket === 'string' ? this.tickets.get(ticket) : undefined; return item && item.until > this.now() ? item : undefined; }
  take(ticket: unknown) { const item = this.peek(ticket); if (item) { this.tickets.delete(ticket as string); item.until = this.now() + TICKET_MS; } return item; }
  pending(id: string) { const item = this.attempts.get(id); return item && item.until > this.now() && !item.result ? item : undefined; }
  finish(id: string, result: SheetResult) { const item = this.attempts.get(id); if (item) item.result = result; }
  /** Told only to the account that asked. */
  result(id: unknown, owner: string): SheetResult | null {
    const item = typeof id === 'string' ? this.attempts.get(id) : undefined;
    return item?.owner === owner ? item.result : null;
  }
}

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const page = (language: Language, title: string, body: string) => `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${escape(title)} · RoFinance</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.6 system-ui,sans-serif;background:#f4f4f5;color:#18181b}main{box-sizing:border-box;width:100%;max-width:26rem;padding:1.5rem}h1{font-size:1.35rem;line-height:1.35;margin:0 0 .75rem}p{margin:0 0 1rem;overflow-wrap:anywhere}button{width:100%;min-height:3rem;border:0;border-radius:1rem;background:#5a55e3;color:#fff;font:inherit;font-weight:700;cursor:pointer}
@media(prefers-color-scheme:dark){body{background:#09090b;color:#f4f4f5}}</style></head><body><main><h1>${escape(title)}</h1>${body}</main></body></html>`;

const donePath = (result: SheetResult, language: Language) => `/api/storage/browser/done?result=${result}&lang=${language}`;

/** Pages shown in the phone's browser. They need no sign-in: the ticket stands for the account that asked. */
export function createSheetBrowserRouter(handoff: SheetHandoff, googleUrl: (state: string, email: string) => Promise<string>) {
  const router = Router();
  router.use(rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false }));
  router.use((_req, res, next) => {
    // form-action is left out: some browsers also apply it to the redirect to Google.
    res.set({ 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
    next();
  });
  const expired = page('vi', 'Liên kết đã hết hạn', '<p>Hãy quay lại app RoFinance và bấm kết nối lần nữa.</p><p lang="en">This link has expired. Go back to the RoFinance app and connect again.</p>');
  router.get('/start', (req, res) => {
    const item = handoff.peek(req.query.ticket);
    if (!item) { res.status(410).send(expired); return; }
    const en = item.language === 'en';
    res.send(page(item.language, en ? 'Connect Google Sheets' : 'Kết nối Google Sheet',
      `<p>${en ? 'The books of this RoFinance account will be kept in your Google Drive:' : 'Sổ thu chi của tài khoản RoFinance này sẽ được lưu trong Google Drive của bạn:'}<br><strong>${escape(item.email)}</strong></p>
      <p>${en ? 'If this is not your account, close this page.' : 'Nếu đây không phải tài khoản của bạn, hãy đóng trang này.'}</p>
      <form method="post" action="/api/storage/browser/start"><input type="hidden" name="ticket" value="${escape(String(req.query.ticket))}"><button type="submit">${en ? 'Continue with Google' : 'Tiếp tục với Google'}</button></form>`));
  });
  router.post('/start', async (req, res) => {
    const item = handoff.take(req.body?.ticket);
    if (!item) { res.status(410).send(expired); return; }
    try {
      const state = randomBytes(32).toString('hex');
      req.session.oauthState = state;
      req.session.oauthProvider = 'google';
      req.session.oauthStorageUser = undefined;
      req.session.oauthStorageAttempt = item.id;
      res.redirect(303, await googleUrl(state, item.email));
    }
    catch (error) {
      console.error('Sheet handoff error:', error instanceof Error ? error.message : 'unknown');
      handoff.finish(item.id, 'SHEET_FAILED'); res.redirect(303, donePath('SHEET_FAILED', item.language));
    }
  });
  router.get('/done', (req, res) => {
    const language: Language = req.query.lang === 'en' ? 'en' : 'vi', en = language === 'en';
    const code = isSheetErrorCode(req.query.result) ? req.query.result : null;
    if (!code && req.query.result !== 'connected') { res.status(400).send(expired); return; }
    const back = en ? 'The RoFinance app continues by itself. If this page stays open, close it.' : 'App RoFinance sẽ tự tiếp tục. Nếu trang này không tự đóng, bạn hãy đóng nó.';
    res.send(code ? page(language, en ? 'Not connected' : 'Chưa kết nối được', `<p>${escape(sheetMessage(code, language))}</p><p>${back}</p>`)
      : page(language, en ? 'Google Sheets is connected' : 'Đã kết nối Google Sheet', `<p>${back}</p>`));
  });
  return router;
}

/** Google's answer to a request that began in the phone app; any other answer is passed on. */
export function finishSheetAttempt(handoff: SheetHandoff, connect: (owner: string, code: string) => Promise<void>): RequestHandler {
  return async (req, res, next) => {
    const id = req.session.oauthStorageAttempt;
    if (!id) { next(); return; }
    const attempt = handoff.pending(id);
    const valid = req.session.oauthProvider === 'google' && typeof req.query.state === 'string' && req.query.state === req.session.oauthState;
    req.session.oauthState = undefined;
    req.session.oauthStorageAttempt = undefined;
    let result: SheetResult = 'connected';
    try {
      if (!valid || !attempt) throw new SheetError('SHEET_FAILED');
      if (typeof req.query.code !== 'string') throw new SheetError('SHEET_DENIED');
      await connect(attempt.owner, req.query.code);
    } catch (error) {
      if (!(error instanceof SheetError)) console.error('Sheet connection error:', error instanceof Error ? error.message : 'unknown');
      result = error instanceof SheetError ? error.code : 'SHEET_FAILED';
    }
    if (attempt) handoff.finish(attempt.id, result);
    res.redirect(donePath(result, attempt?.language || 'vi'));
  };
}
