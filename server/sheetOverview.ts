import { loanBalance, type Loan } from '../shared/lending';
import type { BankAccount, CryptoAsset, DebtItem, Jar, SafetyInvestment, TransactionCategory } from '../src/types';
import { getCategoryTotals, type AnalyticsCycle } from '../src/utils/analytics';
import { getSafetyInvestmentRemaining } from '../src/utils/safetyInvestments';
import { getSpendingAllowance } from '../src/utils/simpleMode';
import { COLOR, DONG, font, rgb, type SheetTab, type Tone } from './sheetLayout';

/** The first tab: the whole picture on one screen. Details stay in the other tabs, one click away. */
export const OVERVIEW_TAB = 106;
const WIDTHS = [225, 130, 130, 130, 75, 130, 24, 170, 130, 130, 130];
const CARDS: [number, number][] = [[0, 1], [1, 3], [3, 6], [7, 11]];
const TOP = 9; // The first row under the cards.
const RIGHT = 7;
const CYCLES = 6; // Always this many rows, so the chart never has to move.
const CHART_ROW = TOP + CYCLES + 3;
const MIN_ROWS = CHART_ROW + 14;
const MAX_LIST = 8;

interface OverviewInput {
  jars: Jar[]; accounts: { account: BankAccount; balance: number }[]; debts: DebtItem[]; loans: Loan[]; savings: SafetyInvestment[]; coins: CryptoAsset[];
  customCategories: TransactionCategory[]; cycles: AnalyticsCycle[]; resetDay: number; today: string; cycleName: (start: string, end: string) => string;
}
type Value = string | number | null;
type Style = { tone?: Tone; bold?: boolean; align?: 'RIGHT' | 'LEFT'; format?: string; fill?: string; size?: number; color?: string; link?: number; line?: boolean; top?: boolean };
const sum = (values: number[]) => values.reduce((total, item) => total + item, 0);
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0;
const bar = (ratio: number) => '█'.repeat(Math.max(ratio > 0 ? 1 : 0, Math.min(10, Math.round(ratio * 10))));

export function overviewTab(input: OverviewInput): SheetTab {
  const { jars, accounts, debts, cycles, today } = input;
  const grid: object[][] = [];
  const put = (row: number, column: number, value: Value, style: Style = {}) => {
    while (grid.length <= row) grid.push(WIDTHS.map(() => ({ userEnteredFormat: { textFormat: font(COLOR.ink) } })));
    const numeric = typeof value === 'number';
    grid[row][column] = {
      ...(value === null || value === '' ? {} : { userEnteredValue: numeric ? { numberValue: value } : { stringValue: value.slice(0, 500) } }),
      userEnteredFormat: {
        textFormat: { ...font(style.color || COLOR[style.tone || 'ink'], style.size || 10, style.bold), ...(style.link ? { link: { uri: `#gid=${style.link}` } } : {}) },
        verticalAlignment: style.top ? 'TOP' : 'MIDDLE', horizontalAlignment: style.align || (numeric ? 'RIGHT' : 'LEFT'), wrapStrategy: 'OVERFLOW_CELL', padding: { left: 10, right: 10 },
        ...(numeric ? { numberFormat: style.format === '0%' ? { type: 'PERCENT', pattern: '0%' } : { type: 'NUMBER', pattern: style.format || DONG } } : {}),
        ...(style.fill ? { backgroundColorStyle: rgb(style.fill) } : {}),
        ...(style.line ? { borders: { bottom: { style: 'SOLID', colorStyle: rgb(COLOR.line) } } } : {}),
      },
    };
  };
  const section = (row: number, from: number, to: number, title: string, link: { to: number; label: string } | null, heads: string[]) => {
    put(row, from, title, { bold: true, size: 12 });
    if (link) put(row, to, `${link.label} →`, { link: link.to, color: COLOR.brand, align: 'RIGHT' });
    for (let column = from; column <= to; column++) put(row + 1, column, heads[column - from] || '', { bold: true, fill: COLOR.brandSoft, color: COLOR.brandText, align: column === from || !heads[column - from] ? 'LEFT' : 'RIGHT' });
  };
  const empty = (row: number, from: number, message: string) => put(row, from, message, { tone: 'muted' });

  const current = cycles.find((cycle) => cycle.isCurrent)!;
  const allowance = getSpendingAllowance(jars.map((jar) => ({ ...jar, targetBudget: number(jar.targetBudget), currentSpent: number(jar.currentSpent) })), input.resetDay, new Date(`${today}T12:00:00`));
  const inBank = sum(accounts.map((item) => item.balance)), owed = sum(debts.map((debt) => number(debt.remainingAmount)));
  const negative = (value: number): Tone | undefined => value < 0 ? 'expense' : undefined;

  WIDTHS.forEach((_, column) => { put(0, column, column ? '' : 'RoFinance · Tổng quan', { bold: true, size: 15, color: COLOR.onBrand, fill: COLOR.brand });
    put(1, column, column ? '' : `Chu kỳ ${input.cycleName(current.start, current.end)} · còn ${allowance.daysLeft} ngày · Cập nhật ${today.split('-').reverse().join('/')}`, { color: COLOR.onBrandSoft, fill: COLOR.brand, top: true }); });
  const cards: [string, number, Tone?][][] = [
    [['HẠN MỨC HŨ CÒN LẠI', allowance.total.remaining, negative(allowance.total.remaining) || 'brand'], ['TRONG ĐÓ ĐỂ CHI TIÊU', allowance.remaining, negative(allowance.remaining)],
      ['TIỀN TRONG TÀI KHOẢN', inBank, negative(inBank)], ['NỢ CÒN PHẢI TRẢ', owed, owed > 0 ? 'warning' : undefined]],
    [['TỔNG THU CHU KỲ NÀY', current.income, 'income'], ['TỔNG CHI CHU KỲ NÀY', current.expense, 'expense'], ['THU TRỪ CHI', current.net, negative(current.net)], ['NÊN CHI MỖI NGÀY, KHOẢNG', allowance.perDay]],
  ];
  cards.forEach((row, index) => row.forEach(([label, value, tone], card) => {
    for (let column = CARDS[card][0]; column < CARDS[card][1]; column++) {
      const first = column === CARDS[card][0];
      put(3 + index * 3, column, first ? label : '', { bold: true, size: 9, tone: 'muted', fill: COLOR.card });
      put(4 + index * 3, column, first ? value : '', { bold: true, size: 15, tone, fill: COLOR.card, align: 'LEFT' });
    }
  }));

  let row = TOP;
  section(row, 0, 5, 'Hũ', { to: 102, label: 'Xem tab Hũ' }, ['Hũ', 'Hạn mức', 'Đã chi', 'Còn lại', 'Đã dùng', '']);
  row += 2;
  const jarRow = (name: string, budget: number, spent: number, total = false) => {
    const ratio = budget > 0 ? spent / budget : spent > 0 ? 1 : 0, tone: Tone | undefined = ratio >= 1 ? 'expense' : ratio >= 0.8 ? 'warning' : undefined;
    const look = { line: true, bold: total, ...(total ? { fill: COLOR.brandSoft } : {}) };
    put(row, 0, name, look); put(row, 1, budget, look); put(row, 2, spent, look); put(row, 3, budget - spent, { ...look, tone: negative(budget - spent) });
    put(row, 4, ratio, { ...look, tone, format: '0%' }); put(row, 5, bar(ratio), { ...look, tone: tone || 'brand' });
    row++;
  };
  jars.forEach((jar) => jarRow(String(jar.name || ''), number(jar.targetBudget), number(jar.currentSpent)));
  if (jars.length) jarRow('Tổng cộng', allowance.total.budget, allowance.total.spent, true); else empty(row++, 0, 'Chưa có hũ nào.');

  row++;
  section(row, 0, 5, 'Chi nhiều nhất chu kỳ này', { to: Number(current.start.replaceAll('-', '')), label: 'Xem giao dịch' }, ['Danh mục', 'Số tiền', 'Số lần', 'Tỉ lệ', '', '']);
  row += 2;
  const categories = getCategoryTotals(current.transactions, 'expense', input.customCategories), others = categories.slice(5);
  const shown = [...categories.slice(0, 5), ...(others.length ? [{ name: `${others.length} danh mục còn lại`, amount: sum(others.map((item) => item.amount)), count: sum(others.map((item) => item.count)) }] : [])];
  const spent = sum(categories.map((item) => item.amount));
  shown.forEach((item) => {
    put(row, 0, item.name, { line: true }); put(row, 1, item.amount, { line: true }); put(row, 2, item.count, { line: true, format: '#,##0' }); put(row, 3, item.amount / spent, { line: true, format: '0%' });
    put(row, 4, bar(item.amount / spent), { line: true, tone: 'expense' }); put(row, 5, '', { line: true }); row++;
  });
  if (!shown.length) empty(row++, 0, 'Chưa có khoản chi nào trong chu kỳ này.');

  row++;
  section(row, 0, 5, 'Tài khoản', { to: 103, label: 'Xem tab Tài khoản' }, ['Ngân hàng', 'Số dư', '', '', '', '']);
  row += 2;
  const line = (label: string, value: number, style: Style = {}, note = '') => {
    for (let column = 0; column < 6; column++) put(row, column, column === 0 ? label : column === 1 ? value : column === 2 ? note : '', { line: true, ...style, ...(column === 1 ? { tone: style.tone || negative(value) } : column === 2 ? { tone: 'muted' } : {}) });
    row++;
  };
  const sorted = [...accounts].sort((a, b) => b.balance - a.balance), more = sorted.length > MAX_LIST ? sorted.slice(MAX_LIST - 1) : [];
  sorted.slice(0, sorted.length - more.length).forEach(({ account, balance }) => line(String(account.bankName || ''), balance));
  if (more.length) line(`${more.length} tài khoản còn lại`, sum(more.map((item) => item.balance)));
  if (accounts.length) line('Tổng cộng', inBank, { bold: true, fill: COLOR.brandSoft }); else empty(row++, 0, 'Chưa có tài khoản nào.');

  const saved = sum(input.savings.map((item) => number(getSafetyInvestmentRemaining(item)))), lent = sum(input.loans.map((loan) => Array.isArray(loan.events) ? number(loanBalance(loan)) : 0));
  const coins = sum(input.coins.map((coin) => number(coin.purchaseCostVND)));
  const rest: [string, number, string][] = ([['Tiết kiệm đang gửi', saved, 'Tiền gốc, chưa tính lãi'], ['Đang cho vay', lent, 'Tiền gốc chưa thu về'], ['Tiền mã hóa', coins, 'Theo giá mua, không phải giá hiện tại'],
    ['Nợ còn phải trả', owed, `Trả hằng tháng ${Math.round(sum(debts.filter((debt) => number(debt.remainingAmount) > 0).map((debt) => number(debt.monthlyPayment)))).toLocaleString('vi-VN')} ₫`]] as [string, number, string][]).filter(([, value]) => value > 0);
  if (rest.length) {
    row++;
    section(row, 0, 5, 'Tiết kiệm, đầu tư và nợ', owed > 0 ? { to: 105, label: 'Xem tab Khoản nợ' } : null, ['Khoản', 'Số tiền', '', '', '', '']);
    row += 2;
    rest.forEach(([label, value, note]) => line(label, value, label.startsWith('Nợ') ? { tone: 'warning' } : {}, note));
  }

  // Oldest first, so the chart reads from left to right. Cycles that have not begun are left out.
  section(TOP, RIGHT, RIGHT + 3, `Thu chi ${CYCLES} chu kỳ gần đây`, { to: 104, label: 'Xem tab Chu kỳ' }, ['Chu kỳ', 'Thu', 'Chi', 'Thu trừ chi']);
  const recent = cycles.filter((cycle) => cycle.start <= current.start).slice(0, CYCLES).reverse();
  for (let index = 0; index < CYCLES; index++) {
    const cycle = recent[index], at = TOP + 2 + index, look = { line: Boolean(cycle), bold: cycle?.isCurrent };
    put(at, RIGHT, cycle ? input.cycleName(cycle.start, cycle.end) : '', look);
    put(at, RIGHT + 1, cycle ? cycle.income : '', { ...look, tone: 'income' }); put(at, RIGHT + 2, cycle ? cycle.expense : '', { ...look, tone: 'expense' }); put(at, RIGHT + 3, cycle ? cycle.net : '', { ...look, tone: cycle ? negative(cycle.net) : undefined });
  }

  const sheetId = OVERVIEW_TAB, rowCount = Math.max(MIN_ROWS, grid.length + 2);
  const gridProperties = { rowCount, columnCount: WIDTHS.length, frozenRowCount: 2, hideGridlines: true };
  const size = (dimension: 'ROWS' | 'COLUMNS', startIndex: number, pixelSize: number, endIndex = startIndex + 1) => ({ updateDimensionProperties: { range: { sheetId, dimension, startIndex, endIndex }, properties: { pixelSize }, fields: 'pixelSize' } });
  const source = (column: number) => ({ sourceRange: { sources: [{ sheetId, startRowIndex: TOP + 1, endRowIndex: TOP + 2 + CYCLES, startColumnIndex: column, endColumnIndex: column + 1 }] } });
  return {
    id: sheetId, title: 'Tổng quan', heading: '', subtitle: '', columns: [], rows: [], empty: '',
    custom: {
      gridProperties,
      setup: [
        ...WIDTHS.map((width, column) => size('COLUMNS', column, width)),
        size('ROWS', 2, 26, rowCount), size('ROWS', 0, 40), size('ROWS', 1, 28), ...[2, 5, 8].map((at) => size('ROWS', at, 12)), ...[4, 7].map((at) => size('ROWS', at, 36)),
        ...[3, 4, 6, 7].flatMap((at) => CARDS.filter(([from, to]) => to - from > 1).map(([from, to]) => ({ mergeCells: { range: { sheetId, startRowIndex: at, endRowIndex: at + 1, startColumnIndex: from, endColumnIndex: to }, mergeType: 'MERGE_ALL' } }))),
        { addChart: { chart: {
          spec: { title: 'Thu và chi theo chu kỳ', fontName: 'Roboto', basicChart: { chartType: 'COLUMN', legendPosition: 'BOTTOM_LEGEND', headerCount: 1,
            domains: [{ domain: source(RIGHT) }], series: [[1, COLOR.income], [2, COLOR.expense]].map(([offset, color]) => ({ series: source(RIGHT + Number(offset)), targetAxis: 'LEFT_AXIS', colorStyle: rgb(String(color)) })) } },
          position: { overlayPosition: { anchorCell: { sheetId, rowIndex: CHART_ROW, columnIndex: RIGHT }, widthPixels: 560, heightPixels: 320 } } } } },
      ],
      content: [
        { updateSheetProperties: { properties: { sheetId, gridProperties }, fields: 'gridProperties(rowCount,columnCount,frozenRowCount,hideGridlines)' } },
        { updateCells: { range: { sheetId }, rows: grid.map((values) => ({ values })), fields: 'userEnteredValue,userEnteredFormat' } },
      ],
    },
  };
}
