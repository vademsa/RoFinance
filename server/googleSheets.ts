import { createHash } from 'node:crypto';
import { sheetMessage, type SheetErrorCode } from '../shared/financeStorage';
import { Pace } from './pace';
import { contentRequests, gridSize, isCycleTabId, setupRequests, sheetTabs, tabColor, type SheetTab } from './sheetLayout';

export const SHEET_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export class SheetError extends Error {
  constructor(readonly code: SheetErrorCode) { super(sheetMessage(code)); }
}

type Finance = Record<string, unknown>;
const DATA_TAB = 900;
const DATA_TITLE = '_RoFinance (không sửa)';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const FOLDER_TYPE = 'application/vnd.google-apps.folder', SHEET_TYPE = 'application/vnd.google-apps.spreadsheet';
const FOLDER_NAME = 'RoFinance – Sổ thu chi';
// Notes on Drive files that only RoFinance can see.
const OWNER_NOTE = 'rofinanceOwner', PLACED_NOTE = 'rofinancePlaced', FOLDER_NOTE = 'rofinanceFolder';
// Google allows 300 reads and 300 writes a minute for the whole app; the rest is left for retries.
const PER_MINUTE = 270, PATIENCE_MS = 12_000;
const CHUNK = 40_000; // A Google cell holds at most 50,000 characters.
/** Everything needed to rebuild the books, as plain ASCII text split over cells. */
export function packFinance(data: Finance, revision: string, savedAt = new Date().toISOString()) {
  const json = JSON.stringify(data).replace(/[\u007f-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const chunks: string[] = [];
  for (let at = 0; at < json.length; at += CHUNK) chunks.push(`#${json.slice(at, at + CHUNK)}`);
  const meta = { app: 'RoFinance', version: 1, revision, savedAt, chunks: chunks.length, sha256: createHash('sha256').update(json).digest('hex') };
  return [JSON.stringify(meta), ...chunks];
}

export function unpackFinance(cells: unknown[]): { data: Finance; revision: string } {
  try {
    const meta = JSON.parse(String(cells[0]));
    const chunks = cells.slice(1, 1 + meta.chunks).map(String);
    const json = chunks.map((chunk) => { if (chunk[0] !== '#') throw new Error('chunk'); return chunk.slice(1); }).join('');
    if (meta.app !== 'RoFinance' || meta.version !== 1 || !/^\d{1,18}$/.test(meta.revision) || chunks.length !== meta.chunks ||
      createHash('sha256').update(json).digest('hex') !== meta.sha256) throw new Error('checksum');
    const data = JSON.parse(json);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('shape');
    return { data, revision: meta.revision };
  } catch { throw new SheetError('SHEET_DAMAGED'); }
}

const protect = (sheetId: number) => ({ addProtectedRange: { protectedRange: { range: { sheetId }, warningOnly: true, description: 'RoFinance tự ghi bảng này. Sửa ở đây không làm đổi dữ liệu trong app.' } } });
const LEGACY_TABS = [101];
const managed = (id: number) => id >= 102 && id <= 106 || LEGACY_TABS.includes(id) || isCycleTabId(id);
const tabKey = (tabs: SheetTab[]) => JSON.stringify(tabs.map((tab) => [tab.id, tab.title, tab.current]));

export function dataRequests(data: Finance, revision: string) {
  const rows = packFinance(data, revision).map((value) => ({ values: [{ userEnteredValue: { stringValue: value } }] }));
  return [
    { updateSheetProperties: { properties: { sheetId: DATA_TAB, gridProperties: { rowCount: rows.length + 20, columnCount: 1 } }, fields: 'gridProperties(rowCount,columnCount)' } },
    { updateCells: { range: { sheetId: DATA_TAB }, rows, fields: 'userEnteredValue' } },
  ];
}

/** Adds, removes, names and orders RoFinance's own tabs. Tabs made by the owner are never touched. */
export function arrangeRequests(tabs: SheetTab[], existing: { sheetId: number; title: string }[]) {
  const wanted = new Set(tabs.map((tab) => tab.id)), kept = existing.filter((sheet) => !managed(sheet.sheetId) || wanted.has(sheet.sheetId));
  const titles = new Map(kept.map((sheet) => [sheet.title, sheet.sheetId]));
  const free = (tab: SheetTab) => { let title = tab.title; while (titles.has(title) && titles.get(title) !== tab.id) title += ' (RoFinance)'; titles.set(title, tab.id); return title; };
  const present = new Set(kept.map((sheet) => sheet.sheetId));
  // Files made before the monthly layout keep their shared tabs, resized once.
  const older = existing.some((sheet) => LEGACY_TABS.includes(sheet.sheetId));
  return [
    ...tabs.filter((tab) => !present.has(tab.id)).flatMap((tab) => [{ addSheet: { properties: { sheetId: tab.id, title: free(tab), gridProperties: gridSize(tab) } } }, ...setupRequests(tab), protect(tab.id)]),
    ...existing.filter((sheet) => !kept.includes(sheet)).map((sheet) => ({ deleteSheet: { sheetId: sheet.sheetId } })),
    ...tabs.filter((tab) => present.has(tab.id)).map((tab) => ({ updateSheetProperties: { properties: { sheetId: tab.id, title: free(tab) }, fields: 'title' } })),
    ...(older ? tabs.filter((tab) => present.has(tab.id)).flatMap((tab) => [{ updateSheetProperties: { properties: { sheetId: tab.id, gridProperties: gridSize(tab) }, fields: 'gridProperties(rowCount,columnCount,frozenRowCount,hideGridlines)' } }, ...setupRequests(tab)]) : []),
    ...tabs.map((tab, index) => ({ updateSheetProperties: { properties: { sheetId: tab.id, index, tabColorStyle: tabColor(tab) }, fields: 'index,tabColorStyle' } })),
    { updateSheetProperties: { properties: { sheetId: DATA_TAB, hidden: true }, fields: 'hidden' } },
  ];
}

export interface GoogleApp { clientId: string; clientSecret: string }
export interface GoogleGrant { refreshToken: string; accessToken: string; subject: string; email: string }

/** Talks to Google with an already granted permission; never logs tokens or finances. */
export class GoogleSheets {
  private readonly access = new Map<string, { token: string; until: number }>();
  /** The tabs each file had after the last save, to skip asking Google again. */
  private readonly arranged = new Map<string, string>();
  /** Files whose overview Google refused; their other tabs are still kept up to date. */
  private readonly withoutOverview = new Set<string>();
  private readonly pace = { read: new Pace(PER_MINUTE), write: new Pace(PER_MINUTE) };
  constructor(private readonly app: () => Promise<GoogleApp | undefined>, private readonly http: typeof fetch = (input, init) => fetch(input, init)) {}

  private async send(url: string, init: RequestInit = {}) {
    try { return await this.http(url, { ...init, signal: AbortSignal.timeout(20_000) }); }
    catch { throw new SheetError('SHEET_UNAVAILABLE'); }
  }

  private async token(body: Record<string, string>) {
    const app = await this.app();
    if (!app) throw new SheetError('SHEET_API_DISABLED');
    const response = await this.send('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, ...body }) });
    const result = await response.json().catch(() => ({})) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string };
    if (!response.ok || !result.access_token) throw new SheetError(result.error === 'invalid_grant' ? 'SHEET_RECONNECT' : 'SHEET_UNAVAILABLE');
    return result;
  }

  async grant(code: string, redirectUri: string): Promise<GoogleGrant> {
    const tokens = await this.token({ code, redirect_uri: redirectUri, grant_type: 'authorization_code' });
    if (!tokens.scope?.split(' ').includes(SHEET_SCOPE)) throw new SheetError('SHEET_DENIED');
    if (!tokens.refresh_token) throw new SheetError('SHEET_RECONNECT');
    const response = await this.send('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tokens.access_token}` } });
    const profile = await response.json().catch(() => ({})) as { sub?: string; email?: string };
    if (!response.ok || !profile.sub || !profile.email) throw new SheetError('SHEET_UNAVAILABLE');
    this.remember(tokens.refresh_token, tokens.access_token!, tokens.expires_in);
    return { refreshToken: tokens.refresh_token, accessToken: tokens.access_token!, subject: profile.sub, email: profile.email };
  }

  private remember(refreshToken: string, token: string, seconds = 3600) {
    if (this.access.size > 1000) this.access.clear();
    this.access.set(refreshToken, { token, until: Date.now() + (seconds - 120) * 1000 });
  }

  private async call<T>(refreshToken: string, url: string, init: RequestInit = {}): Promise<T> {
    const sheets = url.startsWith('https://sheets.googleapis.com/');
    for (let attempt = 0, busy = 0; ; attempt++) {
      let access = this.access.get(refreshToken);
      if (!access || access.until < Date.now()) {
        const tokens = await this.token({ refresh_token: refreshToken, grant_type: 'refresh_token' });
        this.remember(refreshToken, tokens.access_token!, tokens.expires_in);
        access = this.access.get(refreshToken)!;
      }
      const pace = (init.method || 'GET') === 'GET' || url.endsWith(':batchGetByDataFilter') ? this.pace.read : this.pace.write;
      if (sheets && !await pace.turn(PATIENCE_MS)) throw new SheetError('SHEET_UNAVAILABLE');
      const response = await this.send(url, { ...init, headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${access.token}` } });
      if (response.ok) return await response.json().catch(() => ({})) as T;
      if (response.status === 401 && attempt === 0) { this.access.delete(refreshToken); continue; }
      if (response.status === 429 && busy < 3) { // Too many at once: wait a little, each for a different time.
        await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** busy++ * (0.5 + Math.random())));
        continue;
      }
      const reason = JSON.stringify(await response.json().catch(() => ''));
      console.error('Google Sheets request failed:', response.status, /"status":"([A-Z_]+)"/.exec(reason)?.[1] || '', /Invalid requests\[\d+\]\.\w+/.exec(reason)?.[0] || '');
      if (response.status === 401 || /ACCESS_TOKEN_SCOPE_INSUFFICIENT/.test(reason)) throw new SheetError('SHEET_RECONNECT');
      if (/SERVICE_DISABLED|accessNotConfigured/.test(reason)) throw new SheetError('SHEET_API_DISABLED');
      if (response.status === 404 || response.status === 403 && /PERMISSION_DENIED/.test(reason)) throw new SheetError('SHEET_MISSING');
      if (response.status === 400) throw new SheetError('SHEET_DAMAGED');
      throw new SheetError('SHEET_UNAVAILABLE');
    }
  }

  private post<T>(refreshToken: string, url: string, body: unknown) { return this.call<T>(refreshToken, url, { method: 'POST', body: JSON.stringify(body) }); }
  private book(id: string) { return `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`; }

  async create(refreshToken: string) {
    const created = await this.post<{ spreadsheetId?: string }>(refreshToken, 'https://sheets.googleapis.com/v4/spreadsheets?fields=spreadsheetId', {
      properties: { title: 'RoFinance – Sổ thu chi', locale: 'vi_VN', timeZone: 'Asia/Ho_Chi_Minh' },
      // The readable tabs are added by the first save.
      sheets: [{ properties: { sheetId: DATA_TAB, title: DATA_TITLE, gridProperties: { rowCount: 50, columnCount: 1 } }, protectedRanges: [protect(DATA_TAB).addProtectedRange.protectedRange] }],
    });
    if (!created.spreadsheetId) throw new SheetError('SHEET_UNAVAILABLE');
    return created.spreadsheetId;
  }

  /** One batch: Google applies all of it or none of it. */
  async write(refreshToken: string, id: string, data: Finance, revision: string): Promise<void> {
    const tabs = sheetTabs(data).filter((tab) => !tab.custom || !this.withoutOverview.has(id)), key = tabKey(tabs), content = [...tabs.flatMap(contentRequests), ...dataRequests(data, revision)];
    const send = (requests: object[]) => this.post(refreshToken, `${this.book(id)}:batchUpdate`, { requests, includeSpreadsheetInResponse: false });
    const known = this.arranged.get(id) === key;
    this.arranged.delete(id);
    const arrange = async () => {
      const book = await this.call<{ sheets?: { properties: { sheetId?: number; title: string } }[] }>(refreshToken, `${this.book(id)}?fields=sheets.properties(sheetId,title)`);
      await send([...arrangeRequests(tabs, (book.sheets || []).map(({ properties }) => ({ sheetId: properties.sheetId || 0, title: properties.title }))), ...content]);
    };
    const refused = (error: unknown) => { if (!(error instanceof SheetError) || error.code !== 'SHEET_DAMAGED') throw error; };
    if (known) {
      // The owner may have deleted one of the readable tabs: then put it back below.
      try { await send(content); this.arranged.set(id, key); return; } catch (error) { refused(error); }
    }
    try { await arrange(); }
    catch (error) {
      // How the file looks must never stop the books themselves from being saved.
      refused(error);
      if (!this.withoutOverview.has(id)) { this.withoutOverview.add(id); return this.write(refreshToken, id, data, revision); }
      await send(dataRequests(data, revision));
      return;
    }
    if (this.arranged.size > 1000) this.arranged.clear();
    this.arranged.set(id, key);
  }

  async read(refreshToken: string, id: string) {
    const result = await this.post<{ valueRanges?: { valueRange?: { values?: unknown[][] } }[] }>(refreshToken, `${this.book(id)}/values:batchGetByDataFilter`,
      { dataFilters: [{ gridRange: { sheetId: DATA_TAB, startColumnIndex: 0, endColumnIndex: 1 } }], majorDimension: 'COLUMNS', valueRenderOption: 'UNFORMATTED_VALUE' });
    return unpackFinance(result.valueRanges?.[0]?.valueRange?.values?.[0] || []);
  }

  private async search(refreshToken: string, type: string, note: string, value: string) {
    const q = `mimeType='${type}' and trashed=false and 'me' in owners and appProperties has { key='${note}' and value='${value}' }`;
    const found = await this.call<{ files?: { id: string }[] }>(refreshToken, `${DRIVE}?${new URLSearchParams({ q, orderBy: 'modifiedTime desc', pageSize: '1', fields: 'files(id)' })}`);
    return found.files?.[0]?.id;
  }

  /** The file this account used before, unless it was deleted or put in the trash. */
  async find(refreshToken: string, owner: string) {
    try {
      const id = await this.search(refreshToken, SHEET_TYPE, OWNER_NOTE, owner);
      if (id) this.arranged.delete(id); // Look at its tabs again: it may have changed since.
      return id;
    }
    catch (error) {
      if (error instanceof SheetError && error.code === 'SHEET_API_DISABLED') return undefined;
      throw error; // Better to try again later than to leave another file behind.
    }
  }

  /** Notes whose file this is and puts it in RoFinance's folder once; a file its owner moved later stays there. Best effort. */
  async place(refreshToken: string, id: string, owner: string) {
    const url = `${DRIVE}/${encodeURIComponent(id)}`;
    try {
      const file = await this.call<{ parents?: string[]; appProperties?: Record<string, string> }>(refreshToken, `${url}?fields=parents,appProperties`);
      if (file.appProperties?.[OWNER_NOTE] !== owner) await this.change(refreshToken, url, { [OWNER_NOTE]: owner });
      if (file.appProperties?.[PLACED_NOTE]) return;
      const folder = await this.search(refreshToken, FOLDER_TYPE, FOLDER_NOTE, 'books')
        || (await this.post<{ id: string }>(refreshToken, `${DRIVE}?fields=id`, { name: FOLDER_NAME, mimeType: FOLDER_TYPE, appProperties: { [FOLDER_NOTE]: 'books' } })).id;
      await this.change(refreshToken, `${url}?${new URLSearchParams({ addParents: folder, ...(file.parents?.length ? { removeParents: file.parents.join(',') } : {}) })}`, { [PLACED_NOTE]: '1' });
    } catch { /* The books are safe wherever the file is. */ }
  }
  private change(refreshToken: string, url: string, appProperties: Record<string, string>) { return this.call(refreshToken, url, { method: 'PATCH', body: JSON.stringify({ appProperties }) }); }

  /** Best effort: works only when the Drive API is enabled too. */
  async trashed(refreshToken: string, id: string) {
    return this.call<{ trashed?: boolean }>(refreshToken, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=trashed`)
      .then((file) => file.trashed === true, () => false);
  }
  async discard(refreshToken: string, id: string) {
    await this.call(refreshToken, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => undefined);
  }
  forget(refreshToken: string) { this.access.delete(refreshToken); }
}
