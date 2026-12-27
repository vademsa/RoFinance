import { cryptoPurchaseTransactionId } from '../src/utils/cryptoPortfolio';

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max = 100, empty = false): value is string => typeof value === 'string' &&
  (empty || value.trim().length > 0) && Array.from(value).length <= max && !/[\u0000-\u001f\u007f]/.test(value);
const money = (value: unknown, zero = false): value is number => typeof value === 'number' && Number.isFinite(value) && value >= (zero ? 0 : Number.MIN_VALUE) && value <= 1e15;
const dateKey = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** The holdings lot and its expense are one logical purchase, never independently mutable. */
export function validateCryptoPurchases(raw: unknown, transactions: Row[], jars: Row[], accounts: Row[], previous: unknown): string | null {
  if (raw === undefined) raw = [];
  if (!Array.isArray(raw) || raw.length > 10000) return 'Danh sách tài sản số không hợp lệ';
  const ids = new Set<string>(); const links = new Set<string>();
  const txById = new Map(transactions.map(tx => [tx.id, tx]));
  const old = Array.isArray(previous) ? previous.filter(record) : [];
  const oldById = new Map(old.map(asset => [asset.id, asset]));
  const assetsById = new Map<string, Row>();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  for (const asset of raw) {
    if (!record(asset) || !text(asset.id) || ids.has(asset.id) || !text(asset.symbol, 30) || !/^[A-Za-z0-9]{1,30}$/.test(asset.symbol) ||
      !text(asset.name) || !money(asset.amountHeld) || !money(asset.buyPriceUSD, true) || !money(asset.amountHeld * asset.buyPriceUSD, true) ||
      (asset.notes !== undefined && !text(asset.notes, 1000, true)) ||
      (asset.buyDate !== undefined && (!dateKey(asset.buyDate) || asset.buyDate > today))) return 'Dữ liệu lần mua coin không hợp lệ';
    ids.add(asset.id);
    assetsById.set(asset.id, asset);
    const previousAsset = oldById.get(asset.id);
    if (previousAsset?.purchaseTransactionId && asset.purchaseTransactionId !== previousAsset.purchaseTransactionId) return 'Không được bỏ hoặc đổi liên kết khoản chi của lần mua coin';
    if (asset.linkedJarId !== undefined && !jars.some(jar => jar.id === asset.linkedJarId && jar.code === asset.linkedJarCode)) return 'Hũ mua coin không hợp lệ';
    if (asset.fundingBankAccountId !== undefined && !accounts.some(account => account.id === asset.fundingBankAccountId)) return 'Tài khoản mua coin không hợp lệ';
    if (asset.purchaseCostVND === undefined && asset.purchaseTransactionId === undefined && asset.fundingBankAccountId === undefined) continue; // Preserved legacy holdings.
    if (!money(asset.purchaseCostVND, true)) return 'Số tiền thực chi mua coin không hợp lệ';
    if (asset.buyPriceUSD === 0) {
      if (asset.purchaseCostVND !== 0 || asset.purchaseTransactionId !== undefined || asset.fundingBankAccountId !== undefined) return 'Airdrop không được có khoản chi';
      continue;
    }
    if (!asset.purchaseCostVND || !dateKey(asset.buyDate) || !text(asset.purchaseTransactionId) ||
      asset.purchaseTransactionId !== cryptoPurchaseTransactionId(asset.id) || links.has(asset.purchaseTransactionId)) return 'Liên kết khoản chi mua coin không hợp lệ';
    links.add(asset.purchaseTransactionId);
    const tx = txById.get(asset.purchaseTransactionId);
    if (!tx || tx.cryptoAssetId !== asset.id || tx.type !== 'expense' || tx.salaryCycleStart !== undefined ||
      tx.amount !== asset.purchaseCostVND || tx.date !== asset.buyDate || tx.jarId !== asset.linkedJarId ||
      tx.bankAccountId !== asset.fundingBankAccountId || tx.categoryId !== 'default-expense-ffa-crypto' ||
      tx.allocations !== undefined || tx.transferToJarId !== undefined) return 'Khoản chi và lần mua coin không khớp; hãy sửa chúng đồng bộ';
  }
  for (const tx of transactions) {
    if (tx.cryptoAssetId !== undefined && (!text(tx.cryptoAssetId) || assetsById.get(tx.cryptoAssetId)?.purchaseTransactionId !== tx.id)) return 'Khoản chi mua coin không có lần mua tương ứng';
  }
  for (const asset of old) {
    if (asset.purchaseTransactionId && !ids.has(String(asset.id)) && txById.has(asset.purchaseTransactionId)) return 'Xóa lần mua coin phải hoàn lại khoản chi liên kết';
  }
  return null;
}
