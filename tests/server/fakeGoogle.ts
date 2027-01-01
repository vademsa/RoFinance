import { SHEET_SCOPE } from '../../server/googleSheets';

/** An in-memory stand-in for the few Google calls RoFinance makes. */
export function fakeGoogle() {
  type Tab = { title: string; rowCount: number; columnCount: number; cells: any[][]; hidden?: boolean };
  const files = new Map<string, Map<number, Tab>>();
  type Entry = { name?: string; mimeType: string; parents: string[]; appProperties: Record<string, string>; trashed?: boolean };
  const drive = new Map<string, Entry>();
  const state = { files, drive, calls: [] as string[], requests: [] as any[], scope: `openid ${SHEET_SCOPE}`, subject: 'g-1', revoked: false, down: false, disabled: false, loseAnswer: false, corrupt: false, trashed: false, refuseLooks: false, refuseChart: false,
    /** Runs once while a save is on its way. */
    pause: undefined as undefined | (() => Promise<unknown>), delay: 0, busy: 0 };
  let made = 0;
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const tab = (p: any): Tab => ({ title: p.title, rowCount: p.gridProperties.rowCount, columnCount: p.gridProperties.columnCount, cells: [] });
  const http = (async (input: any, init: any = {}) => {
    const url = new URL(String(input)), method = init.method || 'GET';
    state.calls.push(`${method} ${url.pathname}`);
    if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay));
    if (state.down) throw new TypeError('network');
    if (state.busy && url.hostname === 'sheets.googleapis.com') { state.busy--; return reply({ error: { status: 'RESOURCE_EXHAUSTED' } }, 429); }
    if (url.pathname === '/token') {
      const code = init.body.get('grant_type') === 'authorization_code';
      if (!code && state.revoked) return reply({ error: 'invalid_grant' }, 400);
      return reply({ access_token: 'access', expires_in: 3600, scope: state.scope, ...(code ? { refresh_token: 'refresh' } : {}) });
    }
    if (url.pathname === '/revoke') return reply({});
    if (init.headers?.Authorization !== 'Bearer access' ) return reply({}, 401);
    if (url.pathname.endsWith('/userinfo')) return reply({ sub: state.subject, email: 'owner@example.com' });
    if (state.revoked) return reply({}, 401);
    if (state.disabled) return reply({ error: { status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] } }, 403);
    const body = init.body ? JSON.parse(init.body) : null;
    if (url.pathname === '/drive/v3/files' && method === 'POST') { const id = `folder${drive.size + 1}`; drive.set(id, { parents: ['root'], ...body }); return reply({ id }); }
    if (url.pathname === '/drive/v3/files') {
      const [, type, key, value] = /^mimeType='([^']+)' and trashed=false and 'me' in owners and appProperties has \{ key='(\w+)' and value='(\w+)' \}$/.exec(url.searchParams.get('q')!)!;
      return reply({ files: [...drive].filter(([, item]) => item.mimeType === type && !item.trashed && item.appProperties[key] === value).map(([id]) => ({ id })).reverse().slice(0, 1) });
    }
    if (url.pathname === '/v4/spreadsheets') {
      const id = `book${++made}`;
      drive.set(id, { mimeType: 'application/vnd.google-apps.spreadsheet', parents: ['root'], appProperties: {} });
      files.set(id, new Map(body.sheets.map((s: any) => [s.properties.sheetId, tab(s.properties)])));
      return reply({ spreadsheetId: id });
    }
    const id = /(book\d+)/.exec(url.pathname)?.[1] || '', book = files.get(id);
    if (!book) return reply({ error: { status: 'NOT_FOUND' } }, 404);
    if (url.pathname.startsWith('/drive/')) { 
      const item = drive.get(id)!;
      if (method === 'DELETE') { files.delete(id); drive.delete(id); }
      if (method === 'PATCH') {
        Object.assign(item.appProperties, body.appProperties);
        const gone = url.searchParams.get('removeParents')?.split(',') || [], added = url.searchParams.get('addParents');
        item.parents = [...item.parents.filter((parent) => !gone.includes(parent)), ...(added ? [added] : [])];
      }
      return reply({ trashed: state.trashed, parents: item.parents, appProperties: item.appProperties }); }
    if (url.pathname.endsWith(':batchUpdate')) {
      if (state.pause) { const pause = state.pause; state.pause = undefined; await pause(); }
      const next = structuredClone(book);
      for (const request of body.requests) {
        const invalid = () => reply({ error: { status: 'INVALID_ARGUMENT' } }, 400);
        state.requests.push(request);
        if (state.refuseLooks && request.repeatCell) return invalid();
        if (request.addSheet) {
          const { sheetId, title } = request.addSheet.properties;
          if (next.has(sheetId) || [...next.values()].some((item) => item.title === title)) return invalid();
          next.set(sheetId, tab(request.addSheet.properties)); continue;
        }
        if (request.deleteSheet) { if (!next.delete(request.deleteSheet.sheetId) || ![...next.values()].some((item) => !item.hidden)) return invalid(); continue; }
        if (request.addChart) {
          const { spec, position } = request.addChart.chart, cell = position.overlayPosition.anchorCell, sheet = next.get(cell.sheetId);
          const ranges = [...spec.basicChart.domains.map((item: any) => item.domain), ...spec.basicChart.series.map((item: any) => item.series)].flatMap((item: any) => item.sourceRange.sources);
          if (state.refuseChart || !sheet || cell.rowIndex >= sheet.rowCount || cell.columnIndex >= sheet.columnCount ||
            ranges.some((item: any) => !next.get(item.sheetId) || item.endRowIndex > next.get(item.sheetId)!.rowCount || item.endColumnIndex > next.get(item.sheetId)!.columnCount)) return invalid();
          continue;
        }
        const body = Object.values(request)[0] as any, range = body.range || body.start || body.protectedRange?.range;
        const change = request.updateSheetProperties?.properties, target = next.get(change?.sheetId ?? range?.sheetId);
        if (!target) return invalid();
        // Google refuses any range outside the grid.
        if ((range?.endRowIndex ?? 0) > target.rowCount || (range?.endColumnIndex ?? 0) > target.columnCount || body.start && body.start.rowIndex + body.rows.length > target.rowCount) return invalid();
        if (change) {
          if (change.title && [...next.values()].some((item) => item !== target && item.title === change.title)) return invalid();
          const { sheetId: _id, gridProperties, index, ...rest } = change; Object.assign(target, rest, gridProperties);
          if (index !== undefined) { const order = [...next].filter(([id]) => id !== change.sheetId); order.splice(index, 0, [change.sheetId, target]); next.clear(); order.forEach(([id, item]) => next.set(id, item)); }
        } else if (request.updateCells?.fields.startsWith('userEnteredValue')) {
          const rows = request.updateCells.rows;
          if (rows.length > target.rowCount || rows.some((row: any) => row.values.length > target.columnCount ||
            row.values.some((cell: any) => (cell.userEnteredValue?.stringValue?.length || 0) > 50_000))) return reply({ error: { status: 'INVALID_ARGUMENT' } }, 400);
          target.cells = rows.map((row: any) => row.values);
        }
      }
      if (state.corrupt) next.get(900)!.cells[1][0].userEnteredValue.stringValue += 'x';
      files.set(id, next);
      if (state.loseAnswer) { state.loseAnswer = false; throw new TypeError('timeout'); }
      return reply({});
    }
    if (url.pathname.endsWith('values:batchGetByDataFilter')) {
      const data = book.get(body.dataFilters[0].gridRange.sheetId);
      if (!data) return reply({ error: { status: 'INVALID_ARGUMENT' } }, 400);
      return reply({ valueRanges: [{ valueRange: { values: [data.cells.map((row) => row[0]?.userEnteredValue?.stringValue)] } }] });
    }
    return reply({ sheets: [...book].map(([sheetId, item]) => ({ properties: { sheetId, title: item.title } })) });
  }) as typeof fetch;
  return { state, http };
}
