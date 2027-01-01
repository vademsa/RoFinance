import { vietnamDate } from '../shared/character';
import { loanTransactionLabel, type Loan } from '../shared/lending';
import type { BankAccount, CryptoAsset, DebtItem, Jar, MonthlyCycleSummary, SafetyInvestment, Transaction, TransactionCategory } from '../src/types';
import { buildAnalyticsCycles, type AnalyticsCycle } from '../src/utils/analytics';
import { deduplicateBankAccounts, getBankAccountBalance } from '../src/utils/bankAccounts';
import { getFinancialCycleStart, getNextFinancialCycleStart, parseLocalDate, toLocalDateKey } from '../src/utils/monthlyCycle';
import { overviewTab } from './sheetOverview';

/** How the readable tabs look. The colours are the app's own (light theme). */
export const COLOR = { brand: '4f46e5', brandSoft: 'eef2ff', brandText: '3730a3', onBrand: 'ffffff', onBrandSoft: 'e0e7ff', ink: '18181b', muted: '71717a', line: 'e4e4e7', card: 'f7f7fb', income: '059669', expense: 'e11d48', warning: 'b45309', idle: 'd4d4d8' };
export type Tone = 'income' | 'expense' | 'warning' | 'brand' | 'muted';
type Kind = 'text' | 'wrap' | 'date' | 'money' | 'signed' | 'percent';
interface Cell { value: string | number; tone?: Tone }
interface Column { title: string; width: number; kind: Kind }
export interface SheetTab {
  id: number; title: string; heading: string; subtitle: string; current?: boolean;
  cards?: { label: string; value: number; kind: 'money' | 'text'; tone?: Tone }[]; note?: string;
  columns: Column[]; rows: Cell[][]; total?: Cell[]; empty: string;
  /** A tab that is not one table brings its own requests. */
  custom?: { gridProperties: { rowCount: number; columnCount: number; frozenRowCount: number; hideGridlines: boolean }; setup: object[]; content: object[] };
}

export const rgb = (hex: string) => ({ rgbColor: { red: parseInt(hex.slice(0, 2), 16) / 255, green: parseInt(hex.slice(2, 4), 16) / 255, blue: parseInt(hex.slice(4, 6), 16) / 255 } });
const list = <T>(value: unknown): T[] => Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') as T[] : [];
const money = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0;
const text = (value: unknown): Cell => ({ value: typeof value === 'string' ? value : '' });
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const slash = (key: string) => key.split('-').reverse().join('/');
const day = (value: unknown): Cell => {
  const key = /^\d{4}-\d{2}-\d{2}/.exec(String(value || ''))?.[0];
  return { value: key ? Date.parse(`${key}T00:00:00Z`) / 86_400_000 + 25_569 : String(value || '') };
};

const CYCLE_ID = /^(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/;
export const isCycleTabId = (id: number) => CYCLE_ID.test(String(id));
export function cycleTitle(start: string, end: string) {
  if (start.endsWith('-01') && start.slice(0, 7) === end.slice(0, 7)) return `Tháng ${start.slice(5, 7)}/${start.slice(0, 4)}`;
  return `${start.slice(8)}/${start.slice(5, 7)} – ${end.slice(8)}/${end.slice(5, 7)}/${end.slice(0, 4)}`;
}

/** The app's own cycles, plus any older entries that no cycle covers. */
export function sheetCycles(data: Record<string, unknown>, today = vietnamDate()): AnalyticsCycle[] {
  const transactions = list<Transaction>(data.transactions), jars = list<Jar>(data.jars);
  const resetDay = Number((data.preferences as { monthlyResetDay?: number } | undefined)?.monthlyResetDay) || 1;
  const cycles = buildAnalyticsCycles({ jars, jarRegistry: [...jars, ...list<Jar>(data.archivedJars)], transactions, summaries: list<MonthlyCycleSummary>(data.monthlySummaries),
    monthlyIncome: money(data.monthlyIncome), resetDay, now: new Date(`${today}T12:00:00`) });
  const covered = new Set(cycles.flatMap((cycle) => cycle.transactions.map((item) => item.id)));
  const byStart = new Map(cycles.map((cycle) => [cycle.start, cycle])), totalled = new Set(byStart.keys());
  for (const item of transactions) {
    const date = covered.has(item.id) ? null : parseLocalDate(item.date);
    if (!date) continue;
    const start = getFinancialCycleStart(date, resetDay), next = getNextFinancialCycleStart(start, resetDay), key = toLocalDateKey(start);
    next.setDate(next.getDate() - 1);
    const cycle = byStart.get(key) || { id: key, start: key, end: toLocalDateKey(next), isCurrent: false, income: 0, expense: 0, net: 0, budget: null, allocation: null, opening: null, carryover: null, transactionCount: 0, transactions: [], jars: [] };
    byStart.set(key, { ...cycle, transactions: [...cycle.transactions, item], transactionCount: cycle.transactionCount + 1,
      // A cycle the app already totals keeps the app's totals.
      ...(totalled.has(key) ? {} : { income: cycle.income + (item.type === 'income' ? money(item.amount) : 0), expense: cycle.expense + (item.type === 'expense' ? money(item.amount) : 0) }) });
  }
  return [...byStart.values()].map((cycle) => ({ ...cycle, net: cycle.income - cycle.expense })).sort((a, b) => b.start.localeCompare(a.start));
}

export function sheetTabs(data: Record<string, unknown>, today = vietnamDate()): SheetTab[] {
  const jars = list<Jar>(data.jars), accounts = list<BankAccount>(data.bankAccounts), debts = list<DebtItem>(data.debtItems), cycles = sheetCycles(data, today);
  // The balances the app shows, which follow the recorded entries.
  const balances = deduplicateBankAccounts(accounts.filter((account) => typeof account.accountNumber === 'string' && typeof account.bankCode === 'string'))
    .map((account) => ({ account, balance: money(getBankAccountBalance(jars, account, list<Transaction>(data.transactions))) }));
  const jarNames = new Map([...list<Jar>(data.archivedJars), ...jars].map((jar) => [jar.id, jar.name]));
  const bankNames = new Map(accounts.map((account) => [account.id, account.bankName]));
  const updated = `Cập nhật ${slash(today)}`;
  const months = cycles.map((cycle): SheetTab => {
    const rows = [...cycle.transactions].sort((a, b) => String(b.date).slice(0, 10).localeCompare(String(a.date).slice(0, 10)));
    const listed = (type: string) => sum(rows.filter((item) => item.type === type).map((item) => money(item.amount)));
    return {
      id: Number(cycle.start.replaceAll('-', '')), title: cycleTitle(cycle.start, cycle.end), current: cycle.isCurrent,
      heading: 'RoFinance · Sổ thu chi', subtitle: `Chu kỳ ${slash(cycle.start)} – ${slash(cycle.end)}${cycle.isCurrent ? ' · Đang diễn ra' : ''}`,
      cards: [{ label: 'TỔNG THU', value: cycle.income, kind: 'money', tone: 'income' }, { label: 'TỔNG CHI', value: cycle.expense, kind: 'money', tone: 'expense' },
        { label: 'CÒN LẠI', value: cycle.net, kind: 'money', tone: cycle.net < 0 ? 'expense' : 'brand' }, { label: 'SỐ GIAO DỊCH', value: rows.length, kind: 'text' }],
      note: listed('income') !== cycle.income || listed('expense') !== cycle.expense ? 'Tổng lấy theo app, gồm cả khoản không có giao dịch riêng trong bảng dưới.' : undefined,
      columns: [{ title: 'Ngày', width: 100, kind: 'date' }, { title: 'Loại', width: 90, kind: 'text' }, { title: 'Danh mục', width: 190, kind: 'text' }, { title: 'Nội dung', width: 300, kind: 'wrap' },
        { title: 'Hũ', width: 170, kind: 'text' }, { title: 'Tài khoản', width: 190, kind: 'text' }, { title: 'Số tiền', width: 160, kind: 'signed' }],
      rows: rows.map((item) => {
        const tone: Tone = item.type === 'income' ? 'income' : item.type === 'expense' ? 'expense' : 'muted';
        const jarIds = item.jarId ? [item.jarId] : list<{ jarId: string }>(item.allocations).map((part) => part.jarId);
        return [day(item.date), { value: item.type === 'income' ? 'Thu' : item.type === 'expense' ? 'Chi' : loanTransactionLabel(item) || 'Chuyển', tone },
          text(item.category), text([item.description, item.counterpartyName].filter((part, index, all) => part && all.indexOf(part) === index).join(' · ')),
          text(jarIds.map((id) => jarNames.get(id)).filter(Boolean).join(', ')), text([bankNames.get(item.bankAccountId!), bankNames.get(item.transferToBankAccountId!)].filter(Boolean).join(' → ')),
          { value: item.type === 'expense' ? -money(item.amount) : money(item.amount), tone }];
      }),
      empty: 'Chưa có giao dịch trong chu kỳ này.',
    };
  });
  const rest = jars.map((jar) => money(jar.targetBudget) - money(jar.currentSpent));
  const used = (spent: number, budget: number): Cell => { const ratio = budget > 0 ? spent / budget : spent > 0 ? 1 : 0; return { value: ratio, tone: ratio >= 1 ? 'expense' : ratio >= 0.8 ? 'warning' : undefined }; };
  const left = (value: number): Cell => ({ value, tone: value < 0 ? 'expense' : undefined });
  const budget = sum(jars.map((jar) => money(jar.targetBudget))), spent = sum(jars.map((jar) => money(jar.currentSpent)));
  const paid = (debt: DebtItem) => Math.max(0, money(debt.totalAmount) - money(debt.remainingAmount));
  const paidTotal = sum(debts.map(paid)), owedTotal = sum(debts.map((debt) => money(debt.totalAmount)));
  const debtSum = (key: 'totalAmount' | 'remainingAmount' | 'monthlyPayment') => ({ value: sum(debts.map((debt) => money(debt[key]))) });
  const overview = overviewTab({ jars, accounts: balances, debts, cycles, today, cycleName: cycleTitle, loans: list<Loan>(data.loans), savings: list<SafetyInvestment>(data.safetyInvestments), coins: list<CryptoAsset>(data.cryptoAssets),
    customCategories: list<TransactionCategory>(data.customCategories), resetDay: Number((data.preferences as { monthlyResetDay?: number } | undefined)?.monthlyResetDay) || 1 });
  return [overview, ...months,
    { id: 102, title: 'Hũ', heading: 'Hũ chi tiêu', subtitle: `Chu kỳ hiện tại · ${updated}`, empty: 'Chưa có hũ nào.',
      columns: [{ title: 'Hũ', width: 230, kind: 'text' }, { title: 'Hạn mức', width: 160, kind: 'money' }, { title: 'Đã chi', width: 160, kind: 'money' }, { title: 'Còn lại', width: 160, kind: 'money' }, { title: 'Đã dùng', width: 100, kind: 'percent' }, { title: 'Ngân hàng', width: 190, kind: 'text' }],
      rows: jars.map((jar, index) => [text(jar.name), { value: money(jar.targetBudget) }, { value: money(jar.currentSpent) }, left(rest[index]), used(money(jar.currentSpent), money(jar.targetBudget)), text(jar.bankName)]),
      total: [{ value: 'Tổng cộng' }, { value: budget }, { value: spent }, left(budget - spent), used(spent, budget), { value: '' }] },
    { id: 103, title: 'Tài khoản', heading: 'Tài khoản', subtitle: updated, empty: 'Chưa có tài khoản nào.',
      columns: [{ title: 'Ngân hàng', width: 230, kind: 'text' }, { title: 'Số tài khoản', width: 180, kind: 'text' }, { title: 'Chủ tài khoản', width: 230, kind: 'text' }, { title: 'Số dư', width: 170, kind: 'money' }],
      rows: balances.map(({ account, balance }) => [text(account.bankName), text(account.accountNumber), text(account.accountHolder), left(balance)]),
      total: [{ value: 'Tổng cộng' }, { value: '' }, { value: '' }, left(sum(balances.map((item) => item.balance)))] },
    { id: 104, title: 'Chu kỳ', heading: 'So sánh các chu kỳ', subtitle: updated, empty: 'Chưa có chu kỳ nào.',
      columns: [{ title: 'Từ ngày', width: 120, kind: 'date' }, { title: 'Đến ngày', width: 120, kind: 'date' }, { title: 'Tổng thu', width: 170, kind: 'money' }, { title: 'Tổng chi', width: 170, kind: 'money' }, { title: 'Còn lại', width: 170, kind: 'money' }],
      rows: cycles.map((cycle) => [day(cycle.start), day(cycle.end), { value: cycle.income, tone: 'income' }, { value: cycle.expense, tone: 'expense' }, left(cycle.net)]) },
    { id: 105, title: 'Khoản nợ', heading: 'Khoản nợ', subtitle: updated, empty: 'Không có khoản nợ nào.',
      columns: [{ title: 'Tên', width: 260, kind: 'text' }, { title: 'Tổng nợ', width: 170, kind: 'money' }, { title: 'Đã trả', width: 170, kind: 'money' }, { title: 'Còn lại', width: 170, kind: 'money' }, { title: 'Tiến độ', width: 100, kind: 'percent' }, { title: 'Trả hằng tháng', width: 170, kind: 'money' }],
      rows: debts.map((debt) => [text(debt.name), { value: money(debt.totalAmount) }, { value: paid(debt) }, { value: money(debt.remainingAmount) }, { value: money(debt.totalAmount) > 0 ? paid(debt) / money(debt.totalAmount) : 0 }, { value: money(debt.monthlyPayment) }]),
      total: [{ value: 'Tổng cộng' }, debtSum('totalAmount'), { value: paidTotal }, debtSum('remainingAmount'), { value: owedTotal > 0 ? paidTotal / owedTotal : 0 }, debtSum('monthlyPayment')] },
  ];
}

const headerRow = (tab: SheetTab) => tab.cards ? 6 : 3;
/** Cards sit over the table: the first spans the two narrow columns. */
const CARD_COLUMNS = [0, 2, 3, 4];
export const DONG = '#,##0 "₫"';
const PATTERN: Partial<Record<Kind, { type: string; pattern: string }>> = { date: { type: 'DATE', pattern: 'dd/mm/yyyy' }, money: { type: 'NUMBER', pattern: DONG },
  signed: { type: 'NUMBER', pattern: `+${DONG};-${DONG};${DONG}` }, percent: { type: 'PERCENT', pattern: '0%' } };
const isRight = (kind: Kind) => kind === 'money' || kind === 'signed' || kind === 'percent';
export const font = (color: string, fontSize = 10, bold = false) => ({ fontFamily: 'Roboto', fontSize, bold, foregroundColorStyle: rgb(color) });
const value = (cell: Cell) => cell.value === '' ? {} : { userEnteredValue: typeof cell.value === 'number' ? { numberValue: cell.value }
  // stringValue is always literal text, so a description can never become a formula.
  : { stringValue: cell.value.slice(0, 45_000) } };

/** Sizes are set once, so widths the owner adjusts later are kept. */
export function setupRequests(tab: SheetTab): object[] {
  if (tab.custom) return tab.custom.setup;
  const size = (dimension: 'ROWS' | 'COLUMNS', startIndex: number, pixelSize: number) => ({ updateDimensionProperties: { range: { sheetId: tab.id, dimension, startIndex, endIndex: startIndex + 1 }, properties: { pixelSize }, fields: 'pixelSize' } });
  return [...tab.columns.map((column, index) => size('COLUMNS', index, column.width)), size('ROWS', 0, 40), size('ROWS', 1, 28), size('ROWS', headerRow(tab), 32),
    ...(tab.cards ? [size('ROWS', 3, 26), size('ROWS', 4, 36), ...[3, 4].map((row) => ({ mergeCells: { range: { sheetId: tab.id, startRowIndex: row, endRowIndex: row + 1, startColumnIndex: 0, endColumnIndex: 2 }, mergeType: 'MERGE_ALL' } }))] : [])];
}

export const gridSize = (tab: SheetTab) => tab.custom?.gridProperties || ({ rowCount: headerRow(tab) + 1 + Math.max(1, tab.rows.length) + (tab.total && tab.rows.length ? 1 : 0) + 5, columnCount: tab.columns.length, frozenRowCount: headerRow(tab) + 1, hideGridlines: true });

export function contentRequests(tab: SheetTab): object[] {
  if (tab.custom) return tab.custom.content;
  const sheetId = tab.id, width = tab.columns.length, header = headerRow(tab), first = header + 1;
  const total = tab.rows.length ? tab.total : undefined, body = [...tab.rows, ...(total ? [total] : [])], end = first + body.length;
  const area = (startRowIndex: number, endRowIndex: number, startColumnIndex = 0, endColumnIndex = width) => ({ sheetId, startRowIndex, endRowIndex, startColumnIndex, endColumnIndex });
  const paint = (range: object, userEnteredFormat: object, fields = 'userEnteredFormat') => ({ repeatCell: { range, cell: { userEnteredFormat }, fields } });
  const cards = tab.cards || [];
  const cardRow = (pick: (card: NonNullable<SheetTab['cards']>[number]) => Cell) => { const row: Cell[] = tab.columns.map(() => ({ value: '' })); cards.forEach((card, index) => { row[CARD_COLUMNS[index]] = pick(card); }); return row; };
  const grid: Cell[][] = [[{ value: tab.heading }], [{ value: tab.subtitle }], [],
    ...(tab.cards ? [cardRow((card) => ({ value: card.label })), cardRow((card) => ({ value: card.value })), [{ value: tab.note || '' }]] : []),
    tab.columns.map((column) => ({ value: column.title })), ...(body.length ? body : [[{ value: tab.empty }]])];
  const line = { style: 'SOLID', colorStyle: rgb(COLOR.line) };
  return [
    { updateSheetProperties: { properties: { sheetId, gridProperties: gridSize(tab) }, fields: 'gridProperties(rowCount,columnCount,frozenRowCount,hideGridlines)' } },
    { updateCells: { range: { sheetId }, rows: grid.map((row) => ({ values: row.map(value) })), fields: 'userEnteredValue' } },
    paint({ sheetId }, { textFormat: font(COLOR.ink), verticalAlignment: 'MIDDLE' }),
    paint(area(0, 1), { backgroundColorStyle: rgb(COLOR.brand), textFormat: font(COLOR.onBrand, 15, true), verticalAlignment: 'MIDDLE', padding: { left: 12 } }),
    paint(area(1, 2), { backgroundColorStyle: rgb(COLOR.brand), textFormat: font(COLOR.onBrandSoft), verticalAlignment: 'TOP', padding: { left: 12 } }),
    ...(tab.cards ? [
      paint(area(3, 4), { backgroundColorStyle: rgb(COLOR.card), textFormat: font(COLOR.muted, 9, true), verticalAlignment: 'BOTTOM', horizontalAlignment: 'LEFT', padding: { left: 12 } }),
      paint(area(4, 5), { backgroundColorStyle: rgb(COLOR.card), textFormat: font(COLOR.ink, 14, true), verticalAlignment: 'MIDDLE', horizontalAlignment: 'LEFT', padding: { left: 12 }, numberFormat: { type: 'NUMBER', pattern: DONG } }),
      ...cards.flatMap((card, index) => [...(card.tone ? [paint(area(4, 5, CARD_COLUMNS[index], CARD_COLUMNS[index] + 1), { textFormat: { foregroundColorStyle: rgb(COLOR[card.tone]) } }, 'userEnteredFormat.textFormat.foregroundColorStyle')] : []),
        ...(card.kind === 'text' ? [paint(area(4, 5, CARD_COLUMNS[index], CARD_COLUMNS[index] + 1), { numberFormat: { type: 'NUMBER', pattern: '#,##0' } }, 'userEnteredFormat.numberFormat')] : [])]),
      paint(area(5, 6), { textFormat: { ...font(COLOR.muted, 9), italic: true }, verticalAlignment: 'MIDDLE', padding: { left: 12 } }),
    ] : []),
    ...tab.columns.map((column, index) => paint(area(header, first, index, index + 1), { backgroundColorStyle: rgb(COLOR.brandSoft), textFormat: font(COLOR.brandText, 10, true), verticalAlignment: 'MIDDLE', horizontalAlignment: isRight(column.kind) ? 'RIGHT' : 'LEFT', padding: { left: 12, right: 12 } })),
    ...(body.length ? [
      ...tab.columns.map((column, index) => paint(area(first, end, index, index + 1), { textFormat: font(COLOR.ink), verticalAlignment: 'MIDDLE', horizontalAlignment: isRight(column.kind) ? 'RIGHT' : 'LEFT', wrapStrategy: column.kind === 'wrap' ? 'WRAP' : 'CLIP',
        padding: { left: 12, right: 12, top: 5, bottom: 5 }, ...(PATTERN[column.kind] ? { numberFormat: PATTERN[column.kind] } : {}) })),
      { updateBorders: { range: area(first, end), innerHorizontal: line, bottom: line } },
      ...(total ? [paint(area(end - 1, end), { backgroundColorStyle: rgb(COLOR.brandSoft), textFormat: { bold: true } }, 'userEnteredFormat.backgroundColorStyle,userEnteredFormat.textFormat.bold')] : []),
      ...tab.columns.flatMap((_, index) => body.some((row) => row[index]?.tone) ? [{ updateCells: { start: { sheetId, rowIndex: first, columnIndex: index }, fields: `userEnteredFormat.textFormat.foregroundColorStyle${tab.columns[index].kind === 'signed' ? ',userEnteredFormat.numberFormat' : ''}`,
        rows: body.map((row) => ({ values: [{ userEnteredFormat: { textFormat: { foregroundColorStyle: rgb(COLOR[row[index]?.tone || 'ink']) },
          // Money moved between the owner's accounts is neither income nor spending, so it has no sign.
          ...(tab.columns[index].kind === 'signed' ? { numberFormat: PATTERN[row[index]?.tone === 'muted' ? 'money' : 'signed'] } : {}) } }] })) } }] : []),
    ] : [paint(area(first, first + 1), { textFormat: font(COLOR.muted), verticalAlignment: 'MIDDLE', padding: { left: 12, top: 5, bottom: 5 } })]),
  ];
}
export const tabColor = (tab: SheetTab) => rgb(tab.current || tab.custom ? COLOR.brand : isCycleTabId(tab.id) ? COLOR.idle : COLOR.income);
