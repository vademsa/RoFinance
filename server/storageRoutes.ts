import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { needsOwnerAction } from '../shared/financeStorage';
import type { FinanceStorage } from './financeStorage';
import { SheetError } from './googleSheets';
import { phoneApp, type PhoneApp, type SheetHandoff } from './sheetHandoff';

const FINANCE_KEYS = ['monthlyIncome', 'jars', 'transactions', 'bankAccounts', 'cryptoAssets', 'safetyInvestments', 'debtItems', 'isAmountsHidden', 'preferences',
  'activeCycleStart', 'monthlySummaries', 'customCategories', 'archivedJars', 'activeJarPlanId', 'jarPlanSnapshots', 'loans'];

export function createStorageRouter(storage: FinanceStorage, authenticate: RequestHandler, available: () => Promise<boolean>, authorize: (req: Parameters<RequestHandler>[0]) => Promise<string>,
  phone: { handoff: SheetHandoff; begin: (owner: string, language: 'vi' | 'en', app: PhoneApp) => Promise<{ url: string; attempt: string }> }) {
  const router = Router();
  const handle = (action: (req: Parameters<RequestHandler>[0]) => Promise<unknown>): RequestHandler => async (req, res) => {
    try { res.json(await action(req)); }
    catch (error) {
      if (error instanceof SheetError) { res.status(needsOwnerAction(error.code) ? 409 : 503).json({ error: error.message, code: error.code }); return; }
      console.error('Storage error:', error instanceof Error ? error.message : 'unknown');
      res.status(500).json({ error: 'Chưa thực hiện được. Vui lòng thử lại.' });
    }
  };
  router.use(authenticate);
  router.use(rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false, keyGenerator: (req) => req.authUserId!, message: { error: 'Thao tác quá nhanh. Thử lại sau một phút.' } }));
  router.get('/', handle(async (req) => storage.status(req.authUserId!, await available())));
  router.get('/device-key', handle(async (req) => ({ key: storage.deviceKey(req.authUserId!) })));
  router.post('/google', handle(async (req) => {
    // The phone app continues in the phone's browser, on a page made for this one request.
    if (req.mobileSessionId) return phone.begin(req.authUserId!, req.body?.language === 'en' ? 'en' : 'vi', phoneApp(req.body?.app));
    // Google returns to this browser, so a signed-in browser session is required.
    if (req.session?.userId !== req.authUserId) throw new SheetError('SHEET_FAILED');
    return { url: await authorize(req) };
  }));
  router.get('/google/result', handle(async (req) => ({ result: phone.handoff.result(req.query.attempt, req.authUserId!) })));
  router.post('/app', handle(async (req) => {
    const { data, empty } = (req.body || {}) as { data?: unknown; empty?: unknown };
    const replacement = data && typeof data === 'object' && !Array.isArray(data)
      ? { data: Object.fromEntries(Object.entries(data).filter(([key]) => FINANCE_KEYS.includes(key))) } : empty === true ? { empty: true as const } : undefined;
    await storage.useApp(req.authUserId!, replacement);
    return { success: true };
  }));
  return router;
}
