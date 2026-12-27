import assert from 'node:assert/strict';
import test from 'node:test';
import { validateAndNormalizeUserData } from '../../server/dataValidation';
import { createCryptoPurchaseTransaction, cryptoPurchaseTransactionId } from '../../src/utils/cryptoPortfolio';
import type { CryptoAsset, Jar, BankAccount } from '../../src/types';

const jar: Jar = { id: 'jar-ffa', code: 'FFA', name: 'Synthetic FFA', percentage: 100, bankName: '', bankCode: '', accountNumber: '', accountName: '', color: '#10B981', description: '', targetBudget: 5000000, currentSpent: 0 };
const bank: BankAccount = { id: 'synthetic-bank', bankCode: 'TCB', bankName: 'Techcombank', accountNumber: '123456789', accountHolder: 'SYNTHETIC', balance: 10000000, openingBalance: 10000000, balanceReconciled: true, status: 'connected', lastSynced: '' };
const asset: CryptoAsset = { id: 'crypto-test', symbol: 'BTC', name: 'Bitcoin', amountHeld: 1, buyPriceUSD: 100, buyDate: '2026-01-01', linkedJarId: jar.id, linkedJarCode: jar.code,
  purchaseCostVND: 2600000, purchaseTransactionId: cryptoPurchaseTransactionId('crypto-test'), fundingBankAccountId: bank.id };
const expense = createCryptoPurchaseTransaction(asset, [jar], [bank])!;
const data = { jars: [jar], bankAccounts: [bank], cryptoAssets: [asset], transactions: [expense] };

test('backend validates both halves of a funded crypto purchase and derives the real account balance once', () => {
  const result = validateAndNormalizeUserData(data);
  assert.equal(result.error, undefined);
  assert.equal((result.value?.bankAccounts as BankAccount[])[0].balance, 7400000);
  assert.equal((result.value?.transactions as any[])[0].cryptoAssetId, asset.id);
  const repeat = validateAndNormalizeUserData(result.value!, result.value!);
  assert.equal(repeat.error, undefined);
  assert.equal((repeat.value?.bankAccounts as BankAccount[])[0].balance, 7400000);
});

test('partial edits, deletions, foreign IDs, duplicated links and malformed costs are rejected', () => {
  const check = (patch: Record<string, unknown>) => validateAndNormalizeUserData({ ...data, ...patch }, data);
  assert.ok(check({ transactions: [] }).error);
  assert.ok(check({ cryptoAssets: [] }).error);
  assert.ok(check({ transactions: [{ ...expense, amount: 1 }] }).error);
  assert.ok(check({ transactions: [{ ...expense, date: '2026-01-02' }] }).error);
  assert.ok(check({ transactions: [{ ...expense, cryptoAssetId: 'foreign' }] }).error);
  assert.ok(check({ transactions: [{ ...expense, categoryId: 'default-expense-nec-food' }] }).error);
  assert.ok(check({ transactions: [{ ...expense, bankAccountId: undefined, paymentMethodCode: 'CASH', bankName: 'Tiền mặt' }] }).error);
  for (const patch of [{ fundingBankAccountId: 'foreign' }, { linkedJarId: 'foreign' }, { purchaseCostVND: -1 },
    { amountHeld: Infinity }, { buyPriceUSD: NaN }, { purchaseCostVND: '2600000' },
    { linkedJarCode: 'NEC' }, { buyDate: '2026-02-30' }, { buyDate: '2099-01-01' },
    { purchaseTransactionId: 'a-manual-transaction' }, { purchaseTransactionId: undefined, purchaseCostVND: undefined, fundingBankAccountId: undefined }]) {
    assert.ok(check({ cryptoAssets: [{ ...asset, ...patch }] }).error, JSON.stringify(patch));
  }
  assert.ok(check({ cryptoAssets: [asset, { ...asset, id: 'other' }] }).error);
  assert.equal(check({ cryptoAssets: [], transactions: [] }).error, undefined);
  const next = { ...asset, amountHeld: 2, purchaseCostVND: 5200000 };
  assert.equal(check({ cryptoAssets: [next], transactions: [createCryptoPurchaseTransaction(next, [jar], [bank])] }).error, undefined);
});

test('old holdings and old manually logged expenses are preserved without retroactive charges', () => {
  const legacy = { ...asset, purchaseCostVND: undefined, purchaseTransactionId: undefined, fundingBankAccountId: undefined };
  const legacyData = { ...data, cryptoAssets: [legacy], transactions: [] };
  const result = validateAndNormalizeUserData(legacyData);
  assert.equal(result.error, undefined);
  assert.equal((result.value?.transactions as any[]).length, 0);
  assert.equal((result.value?.bankAccounts as BankAccount[])[0].balance, 10000000);
  const drop = { ...legacy, buyPriceUSD: 0, purchaseCostVND: 0 };
  assert.equal(validateAndNormalizeUserData({ ...legacyData, cryptoAssets: [drop] }).error, undefined);
  assert.ok(validateAndNormalizeUserData({ ...legacyData, cryptoAssets: [{ ...drop, purchaseCostVND: 1 }] }).error);
  assert.equal(validateAndNormalizeUserData(data, { ...legacyData, cryptoAssets: [drop] }).error, undefined);
});
