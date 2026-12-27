import type { SafetyInvestment, SafetyInvestmentWithdrawal } from '../types';

export function getSafetyInvestmentWithdrawn(investment: SafetyInvestment) {
  return (investment.withdrawals || []).reduce(
    (total, withdrawal) => total + Math.max(0, Number(withdrawal.amount) || 0),
    0,
  );
}

export function getSafetyInvestmentRemaining(investment: SafetyInvestment) {
  return Math.max(0, investment.principalAmount + getSafetyInvestmentDeposited(investment) - getSafetyInvestmentWithdrawn(investment));
}

export function getSafetyInvestmentDeposited(investment: SafetyInvestment) {
  return (investment.deposits || []).reduce((sum, deposit) => sum + deposit.amount, 0);
}

export function getSafetyFundPrincipal(investments: SafetyInvestment[]) {
  return investments.filter(item => item.includedInSafetyFund === true)
    .reduce((sum, item) => sum + getSafetyInvestmentRemaining(item), 0);
}

export function safetyProductKey(investment: Pick<SafetyInvestment, 'providerType' | 'providerName' | 'productName'>) {
  const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').normalize('NFC').toLowerCase();
  return JSON.stringify([investment.providerType, normalize(investment.providerName), normalize(investment.productName)]);
}

export function groupSafetyProducts(investments: SafetyInvestment[]) {
  const groups = new Map<string, SafetyInvestment[]>();
  for (const item of investments) {
    const key = safetyProductKey(item);
    groups.set(key, [...(groups.get(key) || []), item]);
  }
  return [...groups.values()];
}

export function getSafetyInvestmentAvailableAt(investment: SafetyInvestment, date: string) {
  if (date < investment.startDate) return 0;
  const events = [...(investment.deposits || []).map(item => ({ date: item.date, amount: item.amount })),
    ...(investment.withdrawals || []).map(item => ({ date: item.date, amount: -item.amount }))]
    .sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
  let balance = investment.principalAmount;
  for (const event of events.filter(item => item.date <= date)) balance += event.amount;
  let available = balance;
  for (const event of events.filter(item => item.date > date)) {
    balance += event.amount;
    available = Math.min(available, balance);
  }
  return Math.max(0, available);
}

/** Spread a product-level withdrawal over preserved legacy entries without merging their IDs. */
export function withdrawSafetyProduct(investments: SafetyInvestment[], withdrawal: SafetyInvestmentWithdrawal) {
  if (!Number.isFinite(withdrawal.amount) || withdrawal.amount <= 0 ||
    withdrawal.amount > investments.reduce((sum, item) => sum + getSafetyInvestmentAvailableAt(item, withdrawal.date), 0)) {
    throw new Error('Số tiền rút không được vượt quá vốn còn lại tại ngày rút.');
  }
  let amount = withdrawal.amount;
  return investments.map((item, index) => {
    const part = Math.min(amount, getSafetyInvestmentAvailableAt(item, withdrawal.date));
    if (part <= 0) return item;
    amount -= part;
    return addSafetyInvestmentWithdrawal(item, { ...withdrawal, id: `${withdrawal.id}-${index}`, amount: part });
  });
}

/** Same-day deposits precede withdrawals; future funding cannot cover past withdrawals. */
export function validateSafetyInvestmentCashflow(investment: SafetyInvestment) {
  let balance = investment.principalAmount;
  if (!Number.isFinite(balance) || balance <= 0 || balance + getSafetyInvestmentDeposited(investment) > 1_000_000_000_000_000) {
    throw new Error('Vốn gốc và tổng tiền nạp vượt giới hạn hợp lệ.');
  }
  const events = [...(investment.deposits || []).map(item => ({ date: item.date, amount: item.amount })),
    ...(investment.withdrawals || []).map(item => ({ date: item.date, amount: -item.amount }))]
    .sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
  for (const event of events) {
    if (event.date < investment.startDate) throw new Error('Ngày giao dịch không được trước ngày bắt đầu khoản gửi.');
    balance += event.amount;
    if (!Number.isFinite(balance) || balance < 0 || balance > 1_000_000_000_000_000) {
      throw new Error('Số tiền rút không được vượt quá vốn còn lại tại ngày rút.');
    }
  }
}

function validateMovement(investment: SafetyInvestment, movement: SafetyInvestmentWithdrawal) {
  if (!Number.isFinite(movement.amount) || movement.amount <= 0 || movement.amount > 1_000_000_000_000_000) {
    throw new Error('Số tiền phải lớn hơn 0 và trong giới hạn hợp lệ.');
  }
  const parsed = new Date(`${movement.date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(movement.date) || !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== movement.date || movement.date < investment.startDate) {
    throw new Error('Ngày giao dịch không hợp lệ hoặc trước ngày bắt đầu khoản gửi.');
  }
  if (!movement.id || [...(investment.deposits || []), ...(investment.withdrawals || [])].some(item => item.id === movement.id)) {
    throw new Error('Mã giao dịch đã tồn tại hoặc không hợp lệ.');
  }
}

export function addSafetyInvestmentDeposit(investment: SafetyInvestment, deposit: SafetyInvestmentWithdrawal) {
  validateMovement(investment, deposit);
  const updated = { ...investment, deposits: [...(investment.deposits || []), deposit] };
  validateSafetyInvestmentCashflow(updated);
  return updated;
}

export function calculateSafetyInvestmentReturn(investment: SafetyInvestment) {
  const start = new Date(`${investment.startDate}T00:00:00`);
  const end = new Date(`${investment.maturityDate}T00:00:00`);
  const durationDays = Math.max(
    0,
    Math.round((end.getTime() - start.getTime()) / 86_400_000),
  );
  const remainingPrincipal = getSafetyInvestmentRemaining(investment);
  const lots = [{ amount: investment.principalAmount, date: investment.startDate }, ...(investment.deposits || [])]
    .map(item => ({ amount: item.amount, date: item.date })).sort((a, b) => a.date.localeCompare(b.date));
  let withdrawn = getSafetyInvestmentWithdrawn(investment);
  for (const lot of lots) {
    const used = Math.min(withdrawn, lot.amount);
    lot.amount -= used;
    withdrawn -= used;
  }
  const expectedInterest = lots.reduce((sum, lot) => {
    const fundedAt = new Date(`${lot.date}T00:00:00`);
    const days = Math.max(0, Math.round((end.getTime() - fundedAt.getTime()) / 86_400_000));
    return sum + lot.amount * (Math.max(0, investment.annualInterestRate) / 100) * days / 365;
  }, 0);
  return {
    durationDays,
    remainingPrincipal,
    expectedInterest: Math.round(expectedInterest),
    maturityValue: Math.round(remainingPrincipal + expectedInterest),
  };
}

export function addSafetyInvestmentWithdrawal(
  investment: SafetyInvestment,
  withdrawal: SafetyInvestmentWithdrawal,
) {
  validateMovement(investment, withdrawal);
  const remaining = getSafetyInvestmentRemaining(investment);
  if (withdrawal.amount > remaining) {
    throw new Error('Số tiền rút không được vượt quá vốn còn lại.');
  }
  const updated = {
    ...investment,
    withdrawals: [...(investment.withdrawals || []), withdrawal],
  };
  validateSafetyInvestmentCashflow(updated);
  return updated;
}
