import type { CategoryIconKey } from '../shared/category';

export type BankCode = string;

export interface JarCarryover {
  sourceCycleStart: string;
  sourceCycleEnd: string;
  amount: number;
  sourceJarId?: string;
  sourceJarCode?: string;
  sourceJarName?: string;
}

export interface TransactionCategory {
  id: string;
  name: string;
  type: 'expense' | 'income';
  icon: CategoryIconKey;
  jarCode?: string; // Legacy category provenance; categories are shared across jars.
  isCustom?: boolean;
  createdAt?: string;
}

export interface Jar {
  id: string;
  code: 'NEC' | 'SAFE' | 'FFA' | 'PLAY' | 'GIVE' | 'EDU' | 'DEBT' | string;
  name: string;
  percentage: number; // e.g. 40, 9.30, 9.45, 5, 10, 26.25
  debtCut?: number; // Percentage points given up for debt payments, returned when they are no longer needed
  bankName: string;
  bankCode: BankCode;
  accountNumber: string;
  accountName: string;
  color: string;
  description: string;
  targetBudget: number; // Calculated based on income or user override
  currentSpent: number;
  cycleAllocation?: number;
  carryovers?: JarCarryover[];
  transferredIn?: JarCarryover[];
  lastRolloverCycleStart?: string;
}

export interface JarPlanSnapshot {
  id: string;
  name: string;
  sourcePlanId: string;
  jars: Jar[];
  createdAt: string;
}

export interface Transaction {
  id: string;
  loanId?: string;
  loanEventId?: string;
  loanComponent?: 'disbursement' | 'principal' | 'interest';
  cryptoAssetId?: string; // Linked purchase; edit/delete through the crypto purchase history.
  type: 'income' | 'expense' | 'transfer';
  amount: number;
  jarId: string;
  bankAccountId?: string; // Direct bank income/expense uses an empty jarId and no allocations.
  transferToBankAccountId?: string; // Internal cash transfer; never changes jar limits or income/expense totals.
  salaryCycleStart?: string; // Links the salary receipt(s) and their internal transfers for a financial cycle; other internal transfers have none.
  salarySource?: 'external'; // Salary from an untracked account, received directly by allocated accounts.
  category: string;
  categoryId?: string;
  categoryIcon?: CategoryIconKey;
  date: string; // ISO format or YYYY-MM-DD
  description: string;
  paymentMethodCode?: string;
  legacyPaymentLabel?: string;
  bankName?: string;
  recipientAccount?: string;
  recipientBank?: string;
  sourceAccountNumber?: string;
  counterpartyName?: string;
  transferToJarId?: string;
  sourceBankCode?: string;
  destinationBankCode?: string;
  bankTransactionId?: string;
  allocations?: { jarId: string; amount: number }[];
  debtPayments?: { debtId: string; amount: number }[]; // Debts this expense pays; an empty list means the user chose none.
}

export interface BankAccount {
  id: string;
  bankName: string;
  bankCode: BankCode;
  accountNumber: string;
  accountHolder: string;
  balance: number;
  openingBalance?: number; // Independent ledger baseline; never calculated from jar limits.
  balanceReconciled?: boolean; // False for legacy jar-derived balances until the user confirms a real balance.
  unallocatedOpeningBalance?: number; // Reconciled funds outside jars, before bank-only receipts.
  lastSynced: string;
  status: 'connected' | 'disconnected' | 'syncing';
  logoUrl?: string;
  linkedJarCode?: string;
  bin?: string;
  isManuallyAdded?: boolean;
}

export interface MonthlyIncomeRecord {
  id: string;
  monthYear: string; // e.g. "2026-07"
  incomeAmount: number;
  allocations: {
    jarId: string;
    allocatedAmount: number;
    percentage: number;
    isTransferred: boolean;
  }[];
  createdAt: string;
}

export interface MonthlyCycleSummary {
  id: string;
  cycleStart: string;
  cycleEnd: string;
  income: number;
  unallocatedIncome?: number; // Bank-only receipts already included in income; avoids double counting.
  unallocatedExpense?: number; // Direct bank expenses already included in expense, never in jar spending.
  expense: number;
  transactionCount: number;
  spendingByJar: { jarId: string; amount: number }[];
  jarBreakdown?: {
    jarId: string;
    jarCode: string;
    jarName: string;
    openingCarryover: number;
    openingCarryovers?: JarCarryover[];
    transferredIn?: JarCarryover[];
    transferredInAmount?: number;
    cycleAllocation: number;
    availableBudget: number;
    spent: number;
    remaining: number;
    closingCarryovers: JarCarryover[];
    isArchived?: boolean;
    manualOpeningBalance?: number;
  }[];
  carriedForward?: number;
  createdAt: string;
}

export interface AlertNotification {
  id: string;
  jarId: string;
  jarName: string;
  level: 'warning' | 'danger'; // warning: >=80%, danger: >=100%
  spentPercentage: number;
  message: string;
  date: string;
}

export interface CryptoAsset {
  id: string;
  symbol: string; // e.g. 'BTC', 'ETH', 'SOL', 'BNB'
  name: string; // e.g. 'Bitcoin', 'Ethereum'
  amountHeld: number; // e.g. 0.15
  buyPriceUSD: number; // Entry price in USD
  buyDate?: string;
  notes?: string;
  linkedJarCode?: string; // e.g. 'FFA'
  linkedJarId?: string;
  purchaseCostVND?: number; // Actual historical cash paid, not revalued when FX changes.
  purchaseTransactionId?: string;
  fundingBankAccountId?: string;
  exchange?: 'Binance' | 'OKX' | 'Bybit';
  marketPair?: string;
}

export interface SafetyInvestment {
  id: string;
  providerType: 'tikop' | 'bank' | 'other';
  providerName: string;
  productName: string;
  principalAmount: number;
  annualInterestRate: number;
  startDate: string;
  maturityDate: string;
  notes?: string;
  withdrawals?: SafetyInvestmentWithdrawal[];
  deposits?: SafetyInvestmentWithdrawal[];
  includedInSafetyFund?: boolean;
}

export interface SafetyInvestmentWithdrawal {
  id: string;
  amount: number;
  date: string;
  notes?: string;
  createdAt: string;
}

export interface BinanceTicker {
  symbol: string; // e.g. 'BTCUSDT'
  lastPrice: string; // '64200.50'
  priceChange: string;
  priceChangePercent: string; // '2.45'
  highPrice: string;
  lowPrice: string;
  volume: string;
  quoteVolume: string;
}

export interface DebtItem {
  id: string;
  name: string; // e.g. "Vay mua xe", "Trả góp điện thoại"
  totalAmount: number; // e.g. 60,000,000
  remainingAmount: number; // Derived from paidBefore and the entries linked to this debt; see syncDebtPayments.
  paidBefore?: number; // Paid without a linked entry, e.g. before payments were tracked
  paidAsOf?: string; // Day paidBefore was last set; older entries are already part of it
  paidThrough?: string; // Latest due date confirmed as paid without an entry; its reminders stop
  repayment?: 'monthly' | 'once'; // Older debts without it are paid monthly; 'once' is due in full on endMonth
  settled?: true; // Marked as paid off by hand
  startMonth: string; // ISO date ("2026-01-15"); legacy "YYYY-MM" remains supported
  endMonth: string; // ISO date ("2026-12-15"); legacy "YYYY-MM" remains supported
  monthlyPayment: number; // e.g. 5,000,000
  conversionFee?: number; // installment conversion fee charged by the bank
  conversionFeeMode?: 'upfront' | 'distributed'; // one-time or spread across installments
  calculationMode?: 'total' | 'calculated';
  principalAmount?: number; // amount converted to installments before interest and fees
  interestRate?: number;
  interestRatePeriod?: 'annual' | 'monthly';
  interestAmount?: number;
  conversionFeePercent?: number;
  status: 'active' | 'paid';
  notes?: string;
  reallocateTargetCode?: 'FFA' | 'PROPORTIONAL' | string;
}
