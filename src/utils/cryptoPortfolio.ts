import type { BankAccount, CryptoAsset, Jar, Transaction } from '../types';
import { toLocalDateKey } from './monthlyCycle';

export function cryptoPurchaseTransactionId(assetId: string) { return `crypto-buy-${assetId}`; }

export function groupCryptoAssets(assets: CryptoAsset[], usdVndRate: number) {
  const groups = new Map<string, CryptoAsset[]>();
  for (const asset of assets) {
    const symbol = asset.symbol.trim().toUpperCase();
    const group = groups.get(symbol);
    if (group) group.push(asset); else groups.set(symbol, [asset]);
  }
  return [...groups].map(([symbol, lots]) => {
    const amountHeld = lots.reduce((sum, lot) => sum + lot.amountHeld, 0);
    const costUSD = lots.reduce((sum, lot) => sum + lot.amountHeld * lot.buyPriceUSD, 0);
    const costVND = lots.reduce((sum, lot) => sum + (lot.purchaseCostVND ?? lot.amountHeld * lot.buyPriceUSD * usdVndRate), 0);
    return { symbol, name: lots[0].name, amountHeld, buyPriceUSD: amountHeld > 0 ? costUSD / amountHeld : 0, costUSD, costVND, lots };
  });
}

export function createCryptoPurchaseTransaction(asset: CryptoAsset, jars: Jar[], accounts: BankAccount[]): Transaction | null {
  const cost = asset.purchaseCostVND;
  if (!Number.isFinite(asset.amountHeld) || asset.amountHeld <= 0 || !Number.isFinite(asset.buyPriceUSD) || asset.buyPriceUSD < 0 ||
    asset.amountHeld > 1e15 || asset.buyPriceUSD > 1e15 || asset.amountHeld * asset.buyPriceUSD > 1e15 ||
    !Number.isFinite(cost) || cost! < 0 || cost! > 1_000_000_000_000_000) throw new Error('Dữ liệu mua coin không hợp lệ.');
  const date = asset.buyDate || '';
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || date > toLocalDateKey(new Date())) throw new Error('Ngày mua coin không hợp lệ hoặc nằm trong tương lai.');
  if (asset.buyPriceUSD === 0) {
    if (cost !== 0) throw new Error('Coin miễn phí không được ghi khoản chi.');
    return null;
  }
  if (!cost || !asset.buyDate) throw new Error('Hãy nhập số tiền thực chi và ngày mua.');
  const jar = asset.linkedJarId ? jars.find(item => item.id === asset.linkedJarId) : jars.find(item => item.code === asset.linkedJarCode);
  if (!jar) throw new Error('Hũ mua coin không còn hoạt động.');
  const account = asset.fundingBankAccountId ? accounts.find(item => item.id === asset.fundingBankAccountId) : undefined;
  if (asset.fundingBankAccountId && !account) throw new Error('Tài khoản chi tiền không hợp lệ.');
  return { id: cryptoPurchaseTransactionId(asset.id), cryptoAssetId: asset.id, type: 'expense', amount: cost,
    jarId: jar.id, bankAccountId: account?.id, paymentMethodCode: account?.bankCode || 'CASH', bankName: account?.bankName || 'Tiền mặt',
    category: 'Tài sản số', categoryId: 'default-expense-ffa-crypto', categoryIcon: 'coins', date: asset.buyDate,
    description: `Mua ${asset.amountHeld} ${asset.symbol.toUpperCase()} · ${asset.exchange || 'Binance'}` };
}
