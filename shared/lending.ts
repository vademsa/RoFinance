import type { BankAccount, Jar, Transaction } from '../src/types';

export interface LoanEvent {
  id: string;
  kind: 'opening' | 'disbursement' | 'repayment';
  date: string;
  principal: number;
  interest: number;
  bankAccountId?: string;
  jarId?: string;
  linkedTransactionId?: string;
  notes: string;
}
export interface Loan {
  id: string;
  borrower: string;
  title: string;
  startDate: string;
  dueDate?: string;
  interestTerms: string;
  notes: string;
  events: LoanEvent[];
}

export const lendingToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export function loanBalance(loan: Loan) {
  return Math.max(0, loan.events.reduce((sum, event) => sum + (event.kind === 'repayment' ? -event.principal : event.principal), 0));
}
export function loanStatus(loan: Loan, today = lendingToday()) {
  if (loanBalance(loan) < .005) return 'settled';
  return loan.dueDate && loan.dueDate < today ? 'overdue' : 'active';
}
export function isLoanPrincipal(tx: { loanComponent?: unknown }) { return tx.loanComponent === 'disbursement' || tx.loanComponent === 'principal'; }
export function lendingTotals(transactions: Transaction[]) {
  const result = { lent: 0, recovered: 0, interest: 0, net: 0 };
  for (const tx of transactions) {
    if (tx.loanComponent === 'disbursement') result.lent += tx.amount;
    if (tx.loanComponent === 'principal') result.recovered += tx.amount;
    if (tx.loanComponent === 'interest') result.interest += tx.amount;
  }
  result.net = result.recovered + result.interest - result.lent;
  return result;
}
export function loanDescription(tx: Transaction, english = false) {
  const separator = tx.description.indexOf(' · ');
  return tx.loanId ? loanTransactionLabel(tx, english) + (separator >= 0 ? tx.description.slice(separator) : ` · ${tx.description}`) : tx.description;
}
export function loanTransactionLabel(tx: { loanComponent?: unknown }, english = false) {
  return tx.loanComponent === 'disbursement' ? (english ? 'Loan disbursement' : 'Cho vay')
    : tx.loanComponent === 'principal' ? (english ? 'Principal recovered' : 'Thu hồi gốc')
    : tx.loanComponent === 'interest' ? (english ? 'Interest received' : 'Nhận lãi cho vay') : '';
}

/** Principal is an external asset movement, not consumption or new income. */
export function buildLoanTransactions(loan: Loan, accounts: BankAccount[], previous: Transaction[] = []): Transaction[] {
  return loan.events.flatMap(event => {
    if (event.kind === 'opening') return [];
    const account = accounts.find(item => item.id === event.bankAccountId);
    const common = { loanId: loan.id, loanEventId: event.id, date: event.date,
      bankAccountId: event.bankAccountId, paymentMethodCode: account?.bankCode || 'CASH', bankName: account?.bankName || 'Tiền mặt',
      categoryIcon: 'coins' as const };
    const result: Transaction[] = [];
    if (event.principal > 0) {
      const id = event.linkedTransactionId || `loan-${event.id}-p`;
      const component = event.kind === 'disbursement' ? 'disbursement' : 'principal';
      const old = previous.find(tx => tx.id === id);
      result.push({ ...old, ...common, id, type: 'transfer', jarId: event.kind === 'disbursement' ? event.jarId || '' : '',
        loanComponent: component, amount: event.principal, category: loanTransactionLabel({ loanComponent: component }),
        description: `${loanTransactionLabel({ loanComponent: component })} · ${loan.borrower} · ${loan.title}`,
        categoryId: undefined, allocations: undefined, transferToJarId: undefined });
    }
    if (event.interest > 0) result.push({ ...common, id: `loan-${event.id}-i`, type: 'income', jarId: '',
      loanComponent: 'interest', amount: event.interest, category: 'Lãi cho vay',
      description: `Nhận lãi cho vay · ${loan.borrower} · ${loan.title}` });
    return result;
  });
}

type Row = Record<string, unknown>;
const row = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const safe = (v: unknown, max = 100, empty = false): v is string => typeof v === 'string' && (empty || !!v.trim()) && Array.from(v).length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const cash = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e15 && /^\d+(\.\d{1,2})?$/.test(String(v));
const cents = (v: number) => { const [whole, fraction = ''] = String(v).split('.'); return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')); };
const date = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** Called on the authenticated user's complete, revision-locked finance snapshot. */
export function validateLendingData(raw: unknown, txs: unknown[], jars: { id?: unknown }[], accounts: { id?: unknown }[], previousLoans: unknown = [], previousTxs: unknown = []): string | null {
  if (raw === undefined) raw = [];
  if (!Array.isArray(raw) || raw.length > 2000) return 'Danh sách cho vay không hợp lệ.';
  const today = lendingToday();
  const loanIds = new Set<string>(), eventIds = new Set<string>(), linkedIds = new Set<string>();
  const expected = new Map<string, { loan: Row; event: Row; component: string; amount: number }>();
  const oldLoans = Array.isArray(previousLoans) ? previousLoans.filter(row) : [];
  const oldTxs = new Map((Array.isArray(previousTxs) ? previousTxs.filter(row) : []).map(tx => [tx.id, tx]));
  for (const loan of raw) {
    if (!row(loan) || !safe(loan.id, 80) || loanIds.has(loan.id) || !safe(loan.borrower) || !safe(loan.title) ||
      !safe(loan.notes, 1000, true) || !safe(loan.interestTerms, 500, true) || !date(loan.startDate) || loan.startDate > today ||
      (loan.dueDate !== undefined && (!date(loan.dueDate) || loan.dueDate < loan.startDate)) ||
      !Array.isArray(loan.events) || loan.events.length > 2000) return 'Thông tin khoản cho vay không hợp lệ.';
    loanIds.add(loan.id);
    const movements = new Map<string, { added: bigint; repaid: bigint }>();
    let total = 0;
    for (const event of loan.events) {
      if (!row(event) || !safe(event.id, 80) || eventIds.has(event.id) || typeof event.kind !== 'string' || !['opening', 'disbursement', 'repayment'].includes(event.kind) ||
        !date(event.date) || event.date < loan.startDate || event.date > today || !cash(event.principal) || !cash(event.interest) ||
        event.principal + event.interest <= 0 || event.principal + event.interest > 1e15 || !safe(event.notes, 500, true) ||
        (event.bankAccountId !== undefined && !accounts.some(account => account.id === event.bankAccountId)) ||
        (event.jarId !== undefined && !jars.some(jar => jar.id === event.jarId))) return 'Lịch sử cho vay hoặc tài khoản, hũ liên kết không hợp lệ.';
      eventIds.add(event.id);
      if (event.kind !== 'repayment' && (event.principal <= 0 || event.interest !== 0) ||
        event.kind !== 'disbursement' && event.jarId !== undefined ||
        event.kind === 'opening' && (event.bankAccountId !== undefined || event.linkedTransactionId !== undefined) ||
        event.kind === 'repayment' && event.linkedTransactionId !== undefined) return 'Loại phát sinh cho vay không khớp với dữ liệu.';
      const movement = movements.get(event.date) || { added: 0n, repaid: 0n };
      if (event.kind === 'repayment') movement.repaid += cents(event.principal); else movement.added += cents(event.principal);
      movements.set(event.date, movement);
      total += event.principal + event.interest;
      if (!Number.isFinite(total) || total > 1e15) return 'Tổng khoản cho vay vượt giới hạn.';
      if (event.kind === 'opening') continue;
      if (event.linkedTransactionId !== undefined) {
        if (!safe(event.linkedTransactionId) || linkedIds.has(event.linkedTransactionId)) return 'Giao dịch liên kết cho vay bị trùng hoặc không hợp lệ.';
        linkedIds.add(event.linkedTransactionId);
        const previous = oldTxs.get(event.linkedTransactionId);
        const wasLinked = oldLoans.some(oldLoan => oldLoan.id === loan.id && Array.isArray(oldLoan.events) && oldLoan.events.some(oldEvent => row(oldEvent) && oldEvent.id === event.id && oldEvent.linkedTransactionId === event.linkedTransactionId));
        if (!wasLinked && (!previous || previous.type !== 'expense' || previous.loanId || previous.cryptoAssetId || previous.salaryCycleStart ||
          previous.amount !== event.principal || previous.date !== event.date || (previous.jarId || undefined) !== event.jarId || previous.bankAccountId !== event.bankAccountId)) return 'Hãy chọn giao dịch chi có sẵn của bạn, không liên kết giao dịch đã được sử dụng.';
      }
      if (event.principal > 0) {
        const id = String(event.linkedTransactionId || `loan-${event.id}-p`);
        if (expected.has(id)) return 'Giao dịch liên kết cho vay bị trùng hoặc không hợp lệ.';
        expected.set(id, { loan, event, component: event.kind === 'disbursement' ? 'disbursement' : 'principal', amount: event.principal });
      }
      if (event.interest > 0) {
        if (expected.has(`loan-${event.id}-i`)) return 'Giao dịch liên kết cho vay bị trùng hoặc không hợp lệ.';
        expected.set(`loan-${event.id}-i`, { loan, event, component: 'interest', amount: event.interest });
      }
    }
    let remaining = 0n;
    for (const [, movement] of [...movements].sort(([a], [b]) => a.localeCompare(b))) {
      remaining += movement.added - movement.repaid;
      if (remaining < 0n) return 'Tiền gốc trả vượt số còn nợ tại ngày nhận tiền.';
    }
  }
  const seen = new Set<string>();
  for (const tx of txs) {
    if (!row(tx)) return 'Giao dịch cho vay không hợp lệ.';
    if (tx.loanId === undefined && tx.loanEventId === undefined && tx.loanComponent === undefined) {
      if (expected.has(String(tx.id))) return 'Giao dịch và khoản cho vay phải được cập nhật đồng bộ.';
      continue;
    }
    const target = expected.get(String(tx.id));
    if (!target || seen.has(String(tx.id))) return 'Giao dịch cho vay không có phát sinh tương ứng.';
    seen.add(String(tx.id));
    const { loan, event, component, amount } = target;
    const oldTx = oldTxs.get(tx.id);
    if (oldTx && !oldTx.loanId && event.linkedTransactionId !== tx.id) return 'Không được ghi đè giao dịch có sẵn khi tạo khoản vay.';
    if (tx.loanId !== loan.id || tx.loanEventId !== event.id || tx.loanComponent !== component || tx.amount !== amount ||
      tx.date !== event.date || tx.type !== (component === 'interest' ? 'income' : 'transfer') ||
      tx.jarId !== (component === 'disbursement' ? event.jarId || '' : '') || tx.bankAccountId !== event.bankAccountId ||
      tx.category !== (component === 'interest' ? 'Lãi cho vay' : loanTransactionLabel({ loanComponent: component })) || tx.categoryId !== undefined || tx.categoryIcon !== 'coins' ||
      tx.allocations !== undefined || tx.transferToJarId !== undefined || tx.transferToBankAccountId !== undefined || tx.cryptoAssetId !== undefined || tx.salaryCycleStart !== undefined || tx.salarySource !== undefined) return 'Giao dịch và khoản cho vay phải được cập nhật đồng bộ.';
  }
  if (seen.size !== expected.size) return 'Thiếu giao dịch giải ngân hoặc nhận tiền trả.';
  const retained = new Set(txs.filter(row).map(tx => tx.id));
  for (const old of oldTxs.values()) if (old.loanId && retained.has(old.id) && !expected.has(String(old.id))) return 'Xóa khoản vay phải hủy đồng bộ các giao dịch liên kết.';
  return null;
}

export function replaceLoan(loans: Loan[], transactions: Transaction[], next: Loan | null, id: string, jars: Jar[], accounts: BankAccount[]) {
  const old = loans.find(loan => loan.id === id);
  const oldIds = new Set(old ? buildLoanTransactions(old, accounts, transactions).map(tx => tx.id) : []);
  const generated = next ? buildLoanTransactions(next, accounts, transactions) : [];
  const replacedIds = new Set([...oldIds, ...generated.map(tx => tx.id)]);
  const nextLoans = next ? [...loans.filter(loan => loan.id !== id), next] : loans.filter(loan => loan.id !== id);
  const nextTxs = [...generated, ...transactions.filter(tx => !replacedIds.has(tx.id))];
  const error = validateLendingData(nextLoans, nextTxs, jars, accounts, loans, transactions);
  if (error) throw new Error(error);
  return { loans: nextLoans, transactions: nextTxs };
}
