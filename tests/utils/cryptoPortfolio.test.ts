import assert from 'node:assert/strict';
import test from 'node:test';
import type { CryptoAsset, Jar, BankAccount } from '../../src/types';
import { createCryptoPurchaseTransaction, cryptoPurchaseTransactionId, groupCryptoAssets } from '../../src/utils/cryptoPortfolio';

const lot: CryptoAsset = { id: 'crypto-test', symbol: 'BTC', name: 'Bitcoin', amountHeld: 1, buyPriceUSD: 100,
  buyDate: '2026-01-01', linkedJarCode: 'FFA', linkedJarId: 'jar-ffa', purchaseCostVND: 2600000 };
const jar = { id: 'jar-ffa', code: 'FFA' } as Jar;
const account = { id: 'bank-test', bankCode: 'TCB', bankName: 'Techcombank' } as BankAccount;

test('same symbols merge for display but preserve lot IDs and weighted rather than arithmetic entry price', () => {
  const assets = [lot, { ...lot, id: 'lot-2', symbol: 'btc', amountHeld: 3, buyPriceUSD: 200, purchaseCostVND: 15000000, exchange: 'OKX' as const },
    { ...lot, id: 'ETH', symbol: 'ETH', amountHeld: 2 }];
  const before = structuredClone(assets);
  const positions = groupCryptoAssets(assets, 27000);
  assert.equal(positions.length, 2);
  assert.equal(positions[0].amountHeld, 4);
  assert.equal(positions[0].buyPriceUSD, 175);
  assert.equal(positions[0].costUSD, 700);
  assert.equal(positions[0].costVND, 17600000);
  assert.deepEqual(positions[0].lots.map(item => item.id), ['crypto-test', 'lot-2']);
  assert.deepEqual(assets, before);
});

test('free coins average in at zero cost; legacy positions use an explicit conversion fallback without inventing expenses', () => {
  const positions = groupCryptoAssets([lot, { ...lot, id: 'drop', amountHeld: 1, buyPriceUSD: 0, purchaseCostVND: 0 }], 30000);
  assert.equal(positions[0].buyPriceUSD, 50);
  assert.equal(positions[0].costVND, 2600000);
  assert.equal(groupCryptoAssets([{ ...lot, purchaseCostVND: undefined }], 30000)[0].costVND, 3000000);
  assert.equal(createCryptoPurchaseTransaction({ ...lot, buyPriceUSD: 0, purchaseCostVND: 0 }, [jar], []), null);
});

test('a purchase creates exactly one identified jar expense using actual VND cost and an optional owned paying account', () => {
  const expense = createCryptoPurchaseTransaction({ ...lot, fundingBankAccountId: account.id }, [jar], [account])!;
  assert.equal(expense.id, cryptoPurchaseTransactionId(lot.id));
  assert.equal(expense.cryptoAssetId, lot.id);
  assert.equal(expense.amount, 2600000);
  assert.equal(expense.jarId, jar.id);
  assert.equal(expense.bankAccountId, account.id);
  assert.equal(expense.categoryId, 'default-expense-ffa-crypto');
  assert.equal(expense.type, 'expense');
  const cash = createCryptoPurchaseTransaction(lot, [jar], [])!;
  assert.equal(cash.bankAccountId, undefined);
  assert.equal(cash.paymentMethodCode, 'CASH');
  for (const purchaseCostVND of [NaN, -1, 0, Infinity, 1e16]) assert.throws(() => createCryptoPurchaseTransaction({ ...lot, purchaseCostVND }, [jar], []));
  assert.throws(() => createCryptoPurchaseTransaction({ ...lot, fundingBankAccountId: 'foreign' }, [jar], [account]));
  assert.throws(() => createCryptoPurchaseTransaction({ ...lot, linkedJarId: 'foreign' }, [jar], []));
  assert.throws(() => createCryptoPurchaseTransaction({ ...lot, buyDate: '2026-02-30' }, [jar], []));
});
