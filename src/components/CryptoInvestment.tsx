import React, { useState, useEffect, useCallback } from 'react';
import { useNavigationState } from '../hooks/useNavigationState';
import { BankAccount, CryptoAsset, BinanceTicker, Jar } from '../types';
import { groupCryptoAssets } from '../utils/cryptoPortfolio';
import { bankAccountKey } from '../utils/bankAccounts';
import { CryptoPurchaseHistory } from './CryptoPurchaseHistory';
import { CurrencyInput } from './CurrencyInput';
import { localizeText } from './TranslationLayer';
import {
  POPULAR_BINANCE_SYMBOLS,
  DEFAULT_USD_VND_RATE,
} from '../constants/defaultData';
import { formatVND, formatUSD } from '../utils/formatters';
import { getDisplayCurrencyCode } from '../lib/preferences';
import { getRuntimePreferences } from '../lib/preferences';
import { toLocalDateKey } from '../utils/monthlyCycle';
import { COMMON_COIN_ICON_IDS } from '../utils/coinIcons';
import { apiFetch } from '@platform';
import { CoinIcon } from './CoinIcon';
import {
  TrendingUp,
  TrendingDown,
  RefreshCw,
  Plus,
  History,
  Coins,
  Search,
  Zap,
  DollarSign,
  ArrowUpRight,
  ArrowDownRight,
  ShieldCheck,
  ExternalLink,
  X,
  Check,
} from 'lucide-react';

interface CryptoInvestmentProps {
  bankAccounts?: BankAccount[];
  cryptoAssets: CryptoAsset[];
  onAddCryptoAsset: (asset: Omit<CryptoAsset, 'id'>) => string | void;
  onUpdateCryptoAsset: (asset: CryptoAsset) => string | void;
  onDeleteCryptoAsset: (id: string) => string | void;
  isAmountsHidden: boolean;
  jars: Jar[];
  onMetricsChange?: (metrics: { currentValueVND: number; investedVND: number; pnlVND: number; pnlPercent: number }) => void;
}

interface CryptoSearchResult {
  exchange: 'Binance' | 'OKX' | 'Bybit';
  symbol: string;
  pair: string;
  price: number;
}

export const CryptoInvestment: React.FC<CryptoInvestmentProps> = ({
  bankAccounts = [],
  cryptoAssets,
  onAddCryptoAsset,
  onUpdateCryptoAsset,
  onDeleteCryptoAsset,
  isAmountsHidden,
  jars,
  onMetricsChange,
}) => {
  const usdVndRate = getRuntimePreferences().usdVndRate || DEFAULT_USD_VND_RATE;
  const en = getRuntimePreferences().language === 'en';
  const t = (vi: string, english: string) => en ? english : vi;
  const [historySymbol, setHistorySymbol] = useNavigationState<string | null>('overlay.cryptoHistory', null);
  const [formError, setFormError] = useState('');
  const [formBuyDate, setFormBuyDate] = useState(() => toLocalDateKey(new Date()));
  const [formCostVND, setFormCostVND] = useState<number | ''>('');
  const [manualCost, setManualCost] = useState(false);
  const [formBankAccountId, setFormBankAccountId] = useState('CASH');
  const [tickers, setTickers] = useState<Record<string, BinanceTicker>>({});
  const [exchangePrices, setExchangePrices] = useState<Record<string, number>>({});
  const [isLoadingPrices, setIsLoadingPrices] = useState<boolean>(false);
  const [isLiveConnected, setIsLiveConnected] = useState<boolean>(false);
  const [lastUpdated, setLastUpdated] = useState<string>('');
  const [activeSubTab, setActiveSubTab] = useState<'portfolio' | 'market'>('portfolio');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useNavigationState('overlay.cryptoPurchase', false);
  const [editingAssetId, setEditingAssetId] = useNavigationState<string | null>('crypto.editingAsset', null, 'context');
  const editingAsset = cryptoAssets.find(item => item.id === editingAssetId) || null;
  const setEditingAsset = (item: CryptoAsset | null) => setEditingAssetId(item?.id || null);

  // Form Fields
  const [formSymbol, setFormSymbol] = useState<string>('BTC');
  const [formName, setFormName] = useState<string>('Bitcoin');
  const [formAmount, setFormAmount] = useState<string>('1');
  const [formBuyPrice, setFormBuyPrice] = useState<string>('60000');
  const [formLinkedJarCode, setFormLinkedJarCode] = useState<string>('FFA');
  const [formNotes, setFormNotes] = useState<string>('Đầu tư tích sản từ Hũ Tự Do Tài Chính (FFA)');
  const [formExchange, setFormExchange] = useState<'Binance' | 'OKX' | 'Bybit'>('Binance');
  const [formMarketPair, setFormMarketPair] = useState<string>('BTCUSDT');
  const [coinSearch, setCoinSearch] = useState<string>('BTC');
  const [coinSearchResults, setCoinSearchResults] = useState<CryptoSearchResult[]>([]);
  const [isSearchingCoins, setIsSearchingCoins] = useState(false);
  const [coinSearchError, setCoinSearchError] = useState('');
  const [coinIconIds, setCoinIconIds] = useState<Record<string, number>>(COMMON_COIN_ICON_IDS);
  useEffect(() => {
    if (manualCost) return;
    const cost = Number(formAmount) * Number(formBuyPrice) * usdVndRate;
    setFormCostVND(Number.isFinite(cost) ? Math.round(cost) : '');
  }, [formAmount, formBuyPrice, usdVndRate, manualCost]);
  const positions = groupCryptoAssets(cryptoAssets, usdVndRate);

  const iconSymbols = [...new Set([
    ...cryptoAssets.map((asset) => asset.symbol.toUpperCase()),
    ...coinSearchResults.map((coin) => coin.symbol.toUpperCase()),
    formSymbol.toUpperCase(),
  ])].filter((symbol) => /^[A-Z0-9]{1,30}$/.test(symbol) && !COMMON_COIN_ICON_IDS[symbol]);
  const iconSymbolsKey = iconSymbols.join(',');

  useEffect(() => {
    if (!iconSymbolsKey) return;
    const controller = new AbortController();
    const symbols = iconSymbolsKey.split(',');
    void Promise.all(Array.from({ length: Math.ceil(symbols.length / 25) }, (_, index) =>
      apiFetch(`/api/crypto/icons?symbols=${encodeURIComponent(symbols.slice(index * 25, index * 25 + 25).join(','))}`,
        { signal: controller.signal })
        .then(async (response) => response.ok ? response.json() as Promise<{ ids?: Record<string, number> }> : null)
    )).then((responses) => {
      if (controller.signal.aborted) return;
      const ids: Record<string, number> = {};
      for (const response of responses) {
        for (const [symbol, id] of Object.entries(response?.ids || {})) {
          if (/^[A-Z0-9]{1,30}$/.test(symbol) && Number.isSafeInteger(id) && id > 0) ids[symbol] = id;
        }
      }
      setCoinIconIds((current) => ({ ...current, ...ids }));
    }).catch(() => undefined);
    return () => controller.abort();
  }, [iconSymbolsKey]);

  useEffect(() => {
    if (!isModalOpen || editingAsset || coinSearch.trim().length < 1) {
      setCoinSearchResults([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsSearchingCoins(true);
      setCoinSearchError('');
      try {
        const response = await apiFetch(`/api/crypto/search?q=${encodeURIComponent(coinSearch.trim())}`, {
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Không thể tìm coin');
        setCoinSearchResults(data.items || []);
      } catch (error: any) {
        if (error.name !== 'AbortError') setCoinSearchError(error.message);
      } finally {
        if (!controller.signal.aborted) setIsSearchingCoins(false);
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [coinSearch, editingAsset, isModalOpen]);

  // Fetch prices initial snapshot via REST API
  const fetchBinancePrices = useCallback(async () => {
    setIsLoadingPrices(true);
    try {
      const symbolsToFetch = Array.from(
        new Set([
          ...POPULAR_BINANCE_SYMBOLS.map((s) => s.symbol),
          ...cryptoAssets.map((a) => `${a.symbol.toUpperCase()}USDT`),
        ])
      );

      const res = await apiFetch(
        `/api/crypto/binance/tickers?symbols=${encodeURIComponent(symbolsToFetch.join(','))}`
      );

      if (res.ok) {
        const payload = await res.json();
        const data: BinanceTicker[] = payload.items || [];
        const tickerMap: Record<string, BinanceTicker> = {};
        data.forEach((t) => {
          tickerMap[t.symbol] = t;
        });
        setTickers((prev) => ({ ...prev, ...tickerMap }));
        setLastUpdated(new Date().toLocaleTimeString('vi-VN'));
        setIsLiveConnected(true);
      } else {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload.error || `RoFinance market API trả về HTTP ${res.status}`);
      }
    } catch (error) {
      setIsLiveConnected(false);
      console.error('Lỗi kết nối RoFinance market API:', error);
    } finally {
      setIsLoadingPrices(false);
    }
  }, [cryptoAssets]);

  // Poll through the RoFinance backend to avoid browser CORS and regional blocks.
  useEffect(() => {
    fetchBinancePrices();
    const pollingInterval = window.setInterval(fetchBinancePrices, 15_000);
    return () => window.clearInterval(pollingInterval);
  }, [fetchBinancePrices]);

  useEffect(() => {
    let active = true;
    const refreshExchangePrices = async () => {
      const symbols = [...new Set(cryptoAssets.map((asset) => asset.symbol.toUpperCase()))];
      const responses = await Promise.allSettled(
        symbols.map(async (symbol) => {
          const response = await apiFetch(`/api/crypto/search?q=${encodeURIComponent(symbol)}`);
          if (!response.ok) return [];
          const data = await response.json();
          return (data.items || []) as CryptoSearchResult[];
        })
      );
      if (!active) return;
      const nextPrices: Record<string, number> = {};
      responses.forEach((result) => {
        if (result.status !== 'fulfilled') return;
        result.value.forEach((item) => {
          nextPrices[`${item.exchange}:${item.pair}`] = item.price;
        });
      });
      setExchangePrices(nextPrices);
    };
    refreshExchangePrices();
    const interval = window.setInterval(refreshExchangePrices, 30_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [cryptoAssets]);

  const getAssetCurrentPrice = (asset: CryptoAsset) => {
    const exchange = asset.exchange || 'Binance';
    const pair = asset.marketPair || `${asset.symbol.toUpperCase()}USDT`;
    return (
      exchangePrices[`${exchange}:${pair}`] ||
      (tickers[`${asset.symbol.toUpperCase()}USDT`]
        ? parseFloat(tickers[`${asset.symbol.toUpperCase()}USDT`].lastPrice)
        : asset.buyPriceUSD)
    );
  };

  // Calculate portfolio totals
  let totalInvestedUSD = 0;
  let totalCurrentValUSD = 0;

  cryptoAssets.forEach((asset) => {
    const currentPriceUSD = getAssetCurrentPrice(asset);

    totalInvestedUSD += asset.amountHeld * asset.buyPriceUSD;
    totalCurrentValUSD += asset.amountHeld * currentPriceUSD;
  });

  const totalInvestedVND = positions.reduce((sum, position) => sum + position.costVND, 0);
  const totalCurrentValVND = totalCurrentValUSD * usdVndRate;
  const totalPnLVND = totalCurrentValVND - totalInvestedVND;
  const totalPnLPercent =
    totalInvestedVND > 0 ? (totalPnLVND / totalInvestedVND) * 100 : 0;

  useEffect(() => {
    onMetricsChange?.({
      currentValueVND: totalCurrentValVND,
      investedVND: totalInvestedVND,
      pnlVND: totalPnLVND,
      pnlPercent: totalPnLPercent,
    });
  }, [onMetricsChange, totalCurrentValVND, totalInvestedVND, totalPnLVND, totalPnLPercent]);

  // Open modal for add/edit
  const handleOpenAddModal = (symbolDefault = 'BTC', nameDefault = 'Bitcoin', priceDefault?: string) => {
    setEditingAsset(null);
    setFormSymbol(symbolDefault);
    setFormName(nameDefault);
    setFormAmount('');
    const fundingJar = jars.find(jar => jar.code === 'FFA') || jars[0];
    setFormLinkedJarCode(fundingJar?.code || '');
    setFormBankAccountId(bankAccounts.find(account => fundingJar && bankAccountKey(account) === bankAccountKey(fundingJar))?.id || 'CASH');
    setManualCost(false); setFormError(''); setFormBuyDate(toLocalDateKey(new Date()));
    setFormExchange('Binance');
    setFormMarketPair(`${symbolDefault.toUpperCase()}USDT`);
    setCoinSearch(symbolDefault);

    const liveTicker = tickers[`${symbolDefault.toUpperCase()}USDT`];
    const initialPrice = priceDefault || (liveTicker ? liveTicker.lastPrice : '60000');
    setFormBuyPrice(initialPrice);
    
    setFormNotes('');
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (asset: CryptoAsset) => {
    setEditingAsset(asset);
    setFormSymbol(asset.symbol);
    setFormName(asset.name);
    setFormAmount(asset.amountHeld.toString());
    setFormBuyPrice(asset.buyPriceUSD.toString());
    setManualCost(true); setFormCostVND(asset.purchaseCostVND ?? Math.round(asset.amountHeld * asset.buyPriceUSD * usdVndRate));
    setFormBuyDate(asset.buyDate || toLocalDateKey(new Date())); setFormBankAccountId(asset.fundingBankAccountId || 'CASH'); setFormError('');
    setFormLinkedJarCode(asset.linkedJarCode || 'FFA');
    setFormNotes(asset.notes || '');
    setFormExchange(asset.exchange || 'Binance');
    setFormMarketPair(asset.marketPair || `${asset.symbol.toUpperCase()}USDT`);
    setIsModalOpen(true);
  };

  const handleSelectSearchResult = (coin: CryptoSearchResult) => {
    setFormSymbol(coin.symbol);
    setFormName(coin.symbol);
    setFormExchange(coin.exchange);
    setFormMarketPair(coin.pair);
    setFormBuyPrice(String(coin.price));
    setCoinSearch(coin.symbol);
    setCoinSearchResults([]);
  };

  const handleSelectCoin = (coinSymbol: string) => {
    const selectedCoin = POPULAR_BINANCE_SYMBOLS.find((s) => s.coin === coinSymbol);
    if (selectedCoin) {
      setFormSymbol(selectedCoin.coin);
      setFormName(selectedCoin.name);
      const liveTicker = tickers[`${selectedCoin.coin}USDT`];
      if (liveTicker && parseFloat(liveTicker.lastPrice) > 0) {
        setFormBuyPrice(liveTicker.lastPrice);
      }
    } else {
      setFormSymbol(coinSymbol);
    }
  };

  const handleSelectJar = (jarCode: string) => {
    setFormLinkedJarCode(jarCode);
    const selectedJar = jars.find((j) => j.code === jarCode);
    if (selectedJar) {
      setFormBankAccountId(bankAccounts.find(account => bankAccountKey(account) === bankAccountKey(selectedJar))?.id || 'CASH');
    }
  };

  const handleFillLivePrice = async () => {
    try {
      const response = await apiFetch(`/api/crypto/search?q=${encodeURIComponent(formSymbol)}`);
      const data = await response.json();
      const market = (data.items || []).find(
        (item: CryptoSearchResult) =>
          item.exchange === formExchange && item.pair === formMarketPair
      );
      if (!response.ok || !market?.price) throw new Error();
      setFormBuyPrice(String(market.price));
    } catch {
      alert(`Chưa lấy được giá ${formSymbol} trên ${formExchange}. Vui lòng thử lại!`);
    }
  };

  const handleSaveAsset = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingAssetId && !editingAsset) {
      setFormError(t('Khoản mua này không còn tồn tại. Hãy đóng form và mở lại.', 'This purchase no longer exists. Close the form and reopen it.')); return;
    }
    const amount = Number(formAmount);
    const price = formBuyPrice.trim() ? Number(formBuyPrice) : NaN;

    if (!Number.isFinite(amount) || !Number.isFinite(price) || amount <= 0 || price < 0 ||
      (!editingAsset || editingAsset.purchaseCostVND !== undefined) && price > 0 && (!formCostVND || formCostVND <= 0)) {
      setFormError(t('Số lượng, giá mua và số tiền thực chi phải hợp lệ.', 'Enter a valid quantity, price and actual cash cost.'));
      return;
    }

    let result: string | void;
    if (editingAsset) {
      result = onUpdateCryptoAsset({
        ...editingAsset,
        symbol: formSymbol.toUpperCase(),
        name: formName,
        amountHeld: amount,
        buyPriceUSD: price,
        buyDate: formBuyDate,
        linkedJarId: jars.find(jar => jar.code === formLinkedJarCode)?.id,
        purchaseCostVND: editingAsset.purchaseCostVND !== undefined ? (price === 0 ? 0 : Number(formCostVND)) : undefined,
        fundingBankAccountId: editingAsset.purchaseCostVND !== undefined && price > 0 && formBankAccountId !== 'CASH' ? formBankAccountId : undefined,
        linkedJarCode: formLinkedJarCode,
        notes: formNotes,
        exchange: formExchange,
        marketPair: formMarketPair,
      });
    } else {
      result = onAddCryptoAsset({
        symbol: formSymbol.toUpperCase(),
        name: formName,
        amountHeld: amount,
        buyPriceUSD: price,
        buyDate: formBuyDate,
        linkedJarId: jars.find(jar => jar.code === formLinkedJarCode)?.id,
        purchaseCostVND: price === 0 ? 0 : Number(formCostVND),
        fundingBankAccountId: price > 0 && formBankAccountId !== 'CASH' ? formBankAccountId : undefined,
        linkedJarCode: formLinkedJarCode,
        notes: formNotes,
        exchange: formExchange,
        marketPair: formMarketPair,
      });
    }
    if (result) { setFormError(localizeText(result, en ? 'en' : 'vi')); return; }
    setIsModalOpen(false);
  };

  // Filtered market tickers
  const filteredPopularCoins = POPULAR_BINANCE_SYMBOLS.filter(
    (c) =>
      c.coin.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.symbol.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Header Banner */}
      <div className="bg-[#121214] border border-zinc-800 rounded-3xl sm:rounded-[32px] p-4 sm:p-6 shadow-2xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-96 h-96 bg-amber-500/5 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
          <div className="flex items-center space-x-4">
            <div className="hidden sm:flex shrink-0 w-12 h-12 rounded-2xl bg-gradient-to-tr from-amber-500 to-yellow-400 items-center justify-center shadow-lg shadow-amber-500/20 text-zinc-950 font-black">
              <Coins className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-black text-white tracking-tight">
                  Đầu Tư Tài Sản Số<span className="max-sm:hidden"> (Crypto Portfolio)</span>
                </h2>
                {isLiveConnected ? (
                  <span className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                    <span>Giá sàn qua RoFinance API</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-400 border border-amber-500/20">
                    <Zap className="w-3 h-3 animate-pulse text-amber-400" />
                    <span>Đang kết nối API giá</span>
                  </span>
                )}
              </div>
              <p className="hidden sm:block text-xs text-zinc-400 mt-1">
                Theo dõi biến động thị trường & tính lợi nhuận danh mục tài sản mã hóa realtime
              </p>
            </div>
          </div>

          <div className="grid grid-cols-[1fr_auto] gap-2 shrink-0 sm:flex sm:items-center sm:gap-3">
            {/* USD/VND exchange rate config */}
            <div className="flex min-h-11 items-center justify-center space-x-2 whitespace-nowrap bg-[#1c1c20] px-3.5 py-2 rounded-2xl border border-zinc-800">
              <span className="text-[11px] font-bold text-zinc-400">1 USDT =</span>
              <input
                type="number"
                value={usdVndRate}
                readOnly
                className="w-20 bg-[#121214] border border-zinc-700 rounded-lg text-center font-mono font-bold text-xs text-amber-400 py-1"
              />
              <span className="text-[11px] font-bold text-zinc-400">VNĐ</span>
            </div>

            <button
              onClick={fetchBinancePrices}
              disabled={isLoadingPrices}
              aria-label="Làm mới giá" className="min-h-11 min-w-11 justify-center px-3.5 py-2 bg-[#1c1c20] hover:bg-zinc-800 text-zinc-300 text-xs font-bold rounded-2xl border border-zinc-800 transition-all flex items-center space-x-2 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${isLoadingPrices ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Làm Mới</span>
            </button>

            <button
              onClick={() => handleOpenAddModal('BTC', 'Bitcoin', '60000')}
              className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-extrabold text-xs rounded-2xl transition-all shadow-lg shadow-amber-500/20 flex min-h-11 items-center justify-center space-x-1.5 max-sm:col-span-2"
            >
              <Plus className="w-4 h-4 stroke-[3]" />
              <span>Thêm Tài Sản</span>
            </button>
          </div>
        </div>

        {/* Bento Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-4 mt-4 sm:mt-6">
          {/* Card 1: Total Portfolio Value */}
          <div className="bg-[#18181b] p-4 sm:p-5 rounded-2xl border border-zinc-800 sm:col-span-2 lg:col-span-2">
            <div className="flex items-center justify-between text-xs text-zinc-400 font-semibold">
              <span>Tổng Giá Trị Hiện Tại</span>
              <DollarSign className="w-4 h-4 text-amber-400" />
            </div>
            <div className="text-3xl font-black font-mono text-white mt-3 sm:text-4xl">
              {formatVND(totalCurrentValVND, isAmountsHidden)}
            </div>
            <div className="mt-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Lãi / lỗ chưa thực hiện</div>
                <div className={`mt-1 font-mono text-sm font-black ${totalPnLVND >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {totalPnLVND >= 0 ? '+' : ''}{formatVND(totalPnLVND, isAmountsHidden)} <span className="whitespace-nowrap">({totalPnLVND >= 0 ? '+' : ''}{totalPnLPercent.toFixed(2)}%)</span>
                </div>
              </div>
            </div>
            <div className="mt-2 text-[11px] font-mono font-bold text-amber-400">≈ {formatUSD(totalCurrentValUSD, isAmountsHidden)}</div>
          </div>

          {/* Card 2: Total Capital Invested */}
          <div className="bg-[#18181b] p-4 sm:p-5 rounded-2xl border border-zinc-800">
            <div className="flex items-center justify-between text-xs text-zinc-400 font-semibold">
              <span>Vốn Đầu Tư Ban Đầu</span>
              <ShieldCheck className="w-4 h-4 text-indigo-400" />
            </div>
            <div className="text-2xl font-black font-mono text-zinc-200 mt-2">
              {formatVND(totalInvestedVND, isAmountsHidden)}
            </div>
            <div className="text-xs font-mono font-semibold text-zinc-400 mt-1">
              ≈ {formatUSD(totalInvestedUSD, isAmountsHidden)}
            </div>
          </div>

          {/* Purchases consume the selected jar budget, not necessarily FFA. */}
          <div className="bg-[#18181b] p-4 sm:p-5 rounded-2xl border border-zinc-800 flex flex-col justify-between">
            <div data-no-translate="true" className="flex items-center justify-between text-xs text-zinc-400 font-semibold">
              <span>{t('Nguồn vốn mua coin', 'Purchase funding')}</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                {t('Theo hũ đã chọn', 'Selected jar')}
              </span>
            </div>
            <div data-no-translate="true" className="mt-2 text-xs text-zinc-300 leading-relaxed">
              {t('Lần mua mới tự ghi khoản chi từ hũ và tài khoản đã chọn. Các khoản cũ không bị trừ tiền lại.', 'New purchases automatically record an expense against the selected jar and account. Legacy holdings are not charged again.')}
            </div>
            <div className="text-[10px] text-zinc-500 mt-2 font-mono">
              Binance Sync: {lastUpdated ? lastUpdated : 'Đang tải...'}
            </div>
          </div>
        </div>
      </div>

      {/* Sub Tabs: My Portfolio vs Binance Live Market */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center justify-between border-b border-zinc-800 pb-3">
        <div className="grid grid-cols-2 gap-1.5 sm:flex sm:items-center bg-[#121214] p-1.5 rounded-2xl border border-zinc-800">
          <button
            onClick={() => setActiveSubTab('portfolio')}
            className={`px-2 sm:px-4 min-h-11 sm:min-h-0 justify-center py-2 rounded-xl text-xs font-bold transition-all flex items-center space-x-2 ${
              activeSubTab === 'portfolio'
                ? 'bg-amber-500 text-zinc-950 shadow-md shadow-amber-500/20'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
            }`}
          >
            <Coins className="w-4 h-4" />
            <span><span className="sm:hidden">Đang giữ</span><span className="max-sm:hidden">Danh Mục Đang Nắm Giữ</span> ({positions.length})</span>
          </button>

          <button
            onClick={() => setActiveSubTab('market')}
            className={`px-2 sm:px-4 min-h-11 sm:min-h-0 justify-center py-2 rounded-xl text-xs font-bold transition-all flex items-center space-x-2 ${
              activeSubTab === 'market'
                ? 'bg-amber-500 text-zinc-950 shadow-md shadow-amber-500/20'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
            }`}
          >
            <Zap className="w-4 h-4" />
            <span className="sm:hidden">Bảng giá</span><span className="max-sm:hidden">Bảng Giá Binance Realtime</span>
          </button>
        </div>

        {activeSubTab === 'market' && (
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm kiếm đồng coin..."
              className="w-full pl-9 pr-4 py-2 bg-[#121214] border border-zinc-800 rounded-2xl text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400 transition-all"
            />
          </div>
        )}
      </div>

      {/* SUB-TAB 1: PORTFOLIO HOLDINGS */}
      {activeSubTab === 'portfolio' && (
        <div className="bg-[#121214] border border-zinc-800 rounded-[32px] overflow-hidden shadow-2xl">
          <div className="p-5 border-b border-zinc-800 flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-white uppercase tracking-wider">
              Chi Tiết Danh Mục Đầu Tư Tài Sản Mã Hóa
            </h3>
            <button
              onClick={() => handleOpenAddModal('BTC', 'Bitcoin', '60000')}
              className="shrink-0 whitespace-nowrap min-h-10 px-3.5 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 text-xs font-bold rounded-xl border border-amber-500/20 transition-all flex items-center space-x-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm Coin Mới</span>
            </button>
          </div>

          {cryptoAssets.length === 0 ? (
            <div className="p-12 text-center text-zinc-500 space-y-3">
              <Coins className="w-12 h-12 mx-auto text-zinc-600" />
              <p className="text-sm font-semibold">Chưa có tài sản số nào trong danh mục</p>
              <button
                onClick={() => handleOpenAddModal('BTC', 'Bitcoin', '60000')}
                className="px-4 py-2 bg-amber-500 text-zinc-950 font-bold text-xs rounded-xl shadow-md"
              >
                + Thêm Coin Đầu Tiên
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-[#18181b] text-zinc-400 border-b border-zinc-800 uppercase font-mono tracking-wider">
                    <th className="py-3.5 px-6 font-bold">Tài Sản</th>
                    <th className="py-3.5 px-4 font-bold text-right">Số Lượng</th>
                    <th data-no-translate="true" className="py-3.5 px-4 font-bold text-right">{t('Giá vốn bình quân', 'Average entry price')}</th>
                    <th className="py-3.5 px-4 font-bold text-right">Giá Sàn Live</th>
                    <th className="py-3.5 px-4 font-bold text-right">Giá Trị Hiện Tại ({getDisplayCurrencyCode()})</th>
                    <th className="py-3.5 px-4 font-bold text-right">Lãi / Lỗ (PnL)</th>
                    <th className="py-3.5 px-6 font-bold text-center">Thao Tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60 font-medium text-zinc-200">
                  {positions.map((position) => {
                    const asset = { ...position.lots[0], symbol: position.symbol, amountHeld: position.amountHeld, buyPriceUSD: position.buyPriceUSD };
                    const symbolUSDT = `${asset.symbol.toUpperCase()}USDT`;
                    const ticker = tickers[symbolUSDT];
                    const livePriceUSD = position.lots.reduce((sum, lot) => sum + lot.amountHeld * getAssetCurrentPrice(lot), 0) / position.amountHeld;
                    const priceChange24h =
                      (asset.exchange || 'Binance') === 'Binance' && ticker
                        ? parseFloat(ticker.priceChangePercent)
                        : 0;

                    const currentValUSD = asset.amountHeld * livePriceUSD;
                    const currentValVND = currentValUSD * usdVndRate;
                    const pnlVND = currentValVND - position.costVND;
                    const pnlPercent =
                      position.costVND > 0
                        ? (pnlVND / position.costVND) * 100
                        : 0;

                    return (
                      <tr key={position.symbol} data-crypto-position={position.symbol} className="hover:bg-[#18181b] transition-colors">
                        <td className="py-4 px-6">
                          <div className="flex items-center space-x-3">
                            <CoinIcon symbol={asset.symbol} coinMarketCapId={coinIconIds[asset.symbol.toUpperCase()]} />
                            <div>
                              <div className="font-extrabold text-white text-sm">
                                {asset.name} ({asset.symbol})
                              </div>
                              <div data-no-translate="true" className="text-[10px] text-zinc-400">
                                {position.lots.length} {t('lần ghi nhận', 'purchase lots')} · {t('Hũ', 'Jars')}: {[...new Set(position.lots.map(lot => lot.linkedJarCode).filter(Boolean))].join(', ') || '—'}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td data-position-quantity className="py-4 px-4 text-right font-mono font-bold text-white">
                          {isAmountsHidden ? '••••' : asset.amountHeld} {asset.symbol}
                        </td>

                        <td data-position-average className="py-4 px-4 text-right font-mono text-zinc-400">
                          {asset.buyPriceUSD === 0 ? (
                            <span className="inline-flex rounded-full border border-sky-500/20 bg-sky-500/10 px-2 py-1 text-[10px] font-bold text-sky-400">
                              Airdrop · {formatUSD(0, isAmountsHidden)}
                            </span>
                          ) : (
                            formatUSD(asset.buyPriceUSD, isAmountsHidden)
                          )}
                        </td>

                        <td className="py-4 px-4 text-right font-mono">
                          <div className="font-bold text-amber-400">
                            {formatUSD(livePriceUSD, isAmountsHidden)}
                          </div>
                          {ticker && (
                            <span
                              className={`text-[10px] font-bold ${
                                priceChange24h >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              24h: {priceChange24h >= 0 ? '+' : ''}
                              {priceChange24h.toFixed(2)}%
                            </span>
                          )}
                        </td>

                        <td className="py-4 px-4 text-right font-mono font-bold text-white">
                          <div>{formatVND(currentValVND, isAmountsHidden)}</div>
                          <div className="text-[10px] text-zinc-400">
                            ≈ {formatUSD(currentValUSD, isAmountsHidden)}
                          </div>
                        </td>

                        <td className="py-4 px-4 text-right font-mono">
                          <div
                            className={`font-bold inline-flex items-center space-x-1 ${
                              pnlVND >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            <span>{pnlVND >= 0 ? '+' : ''}</span>
                            <span>{formatVND(pnlVND, isAmountsHidden)}</span>
                          </div>
                          <div
                            className={`text-[10px] font-bold ${
                              pnlVND >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {asset.buyPriceUSD === 0
                              ? 'Lợi nhuận từ airdrop'
                              : `${pnlVND >= 0 ? '+' : ''}${pnlPercent.toFixed(2)}%`}
                          </div>
                        </td>

                        <td className="py-4 px-6 text-center">
                          <div className="flex items-center justify-center space-x-2">
                            <button
                              onClick={() => setHistorySymbol(position.symbol)}
                              className="min-h-11 min-w-11 cursor-pointer p-2 text-zinc-400 hover:text-white hover:bg-zinc-800 rounded-lg transition-colors"
                              title={t('Lịch sử mua', 'Purchase history')} aria-label={t('Lịch sử mua', 'Purchase history') + ' ' + position.symbol}
                            >
                              <History className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleOpenAddModal(position.symbol, position.name, String(livePriceUSD || position.buyPriceUSD))}
                              className="min-h-11 min-w-11 cursor-pointer rounded-lg p-2 text-amber-400 hover:bg-zinc-800"
                              title={t('Mua thêm', 'Buy more')} aria-label={t('Mua thêm', 'Buy more') + ' ' + position.symbol}
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: BINANCE LIVE MARKET TABLE */}
      {activeSubTab === 'market' && (
        <div className="bg-[#121214] border border-zinc-800 rounded-[32px] overflow-hidden shadow-2xl">
          <div className="p-5 border-b border-zinc-800 flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <Zap className="w-4 h-4 text-amber-400 animate-pulse" />
              <h3 className="text-sm font-extrabold text-white uppercase tracking-wider">
                Bảng Giá Nhanh Binance Ticker (USDT Pairs)
              </h3>
            </div>
            <span className="text-xs text-zinc-400 font-mono">
              Cập nhật lúc: {lastUpdated || 'Đang kết nối API...'}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-[#18181b] text-zinc-400 border-b border-zinc-800 uppercase font-mono tracking-wider">
                  <th className="py-3.5 px-6 font-bold">Cặp Giao Dịch</th>
                  <th className="py-3.5 px-4 font-bold text-right">Giá Binance (USD)</th>
                  <th className="py-3.5 px-4 font-bold text-right">Giá Trị Quy Đổi ({getDisplayCurrencyCode()})</th>
                  <th className="py-3.5 px-4 font-bold text-right">Biến Động 24h</th>
                  <th className="py-3.5 px-4 font-bold text-right">Cao / Thấp 24h</th>
                  <th className="py-3.5 px-6 font-bold text-center">Hành Động</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60 font-medium text-zinc-200">
                {filteredPopularCoins.map((coinItem) => {
                  const ticker = tickers[coinItem.symbol];
                  const livePriceUSD = ticker ? parseFloat(ticker.lastPrice) : 0;
                  const livePriceVND = livePriceUSD * usdVndRate;
                  const priceChangePercent = ticker ? parseFloat(ticker.priceChangePercent) : 0;
                  const high24h = ticker ? parseFloat(ticker.highPrice) : 0;
                  const low24h = ticker ? parseFloat(ticker.lowPrice) : 0;

                  return (
                    <tr key={coinItem.symbol} className="hover:bg-[#18181b] transition-colors">
                      <td className="py-4 px-6">
                        <div className="flex items-center space-x-3">
                          <CoinIcon symbol={coinItem.coin} coinMarketCapId={coinIconIds[coinItem.coin]} />
                          <div>
                            <div className="font-extrabold text-white text-sm">
                              {coinItem.name}
                            </div>
                            <div className="text-[10px] text-zinc-400 font-mono">
                              {coinItem.symbol}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-4 px-4 text-right font-mono font-bold text-amber-400 text-sm">
                        {ticker ? formatUSD(livePriceUSD, isAmountsHidden) : 'Đang tải...'}
                      </td>

                      <td className="py-4 px-4 text-right font-mono font-bold text-white">
                        {ticker ? formatVND(livePriceVND, isAmountsHidden) : '---'}
                      </td>

                      <td className="py-4 px-4 text-right font-mono">
                        {ticker ? (
                          <span
                            className={`px-2.5 py-1 rounded-full text-xs font-bold inline-flex items-center space-x-1 ${
                              priceChangePercent >= 0
                                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                                : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                            }`}
                          >
                            {priceChangePercent >= 0 ? (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowDownRight className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {priceChangePercent >= 0 ? '+' : ''}
                              {priceChangePercent.toFixed(2)}%
                            </span>
                          </span>
                        ) : (
                          '---'
                        )}
                      </td>

                      <td className="py-4 px-4 text-right font-mono text-[11px] text-zinc-400">
                        {ticker ? (
                          <>
                            <div className="text-emerald-400 font-semibold">H: ${high24h}</div>
                            <div className="text-rose-400 font-semibold">L: ${low24h}</div>
                          </>
                        ) : (
                          '---'
                        )}
                      </td>

                      <td className="py-4 px-6 text-center">
                        <button
                          onClick={() =>
                            handleOpenAddModal(
                              coinItem.coin,
                              coinItem.name,
                              livePriceUSD ? livePriceUSD.toString() : '100'
                            )
                          }
                          className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-xs rounded-xl shadow-md transition-all flex items-center space-x-1 mx-auto"
                        >
                          <Plus className="w-3.5 h-3.5 stroke-[3]" />
                          <span>Thêm Danh Mục</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: ADD / EDIT CRYPTO ASSET */}
      {historySymbol && <CryptoPurchaseHistory symbol={historySymbol} lots={cryptoAssets.filter(asset => asset.symbol.toUpperCase() === historySymbol)} hidden={isAmountsHidden}
        onClose={() => setHistorySymbol(null)} onEdit={asset => { setHistorySymbol(null); handleOpenEditModal(asset); }} onDelete={onDeleteCryptoAsset} />}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 overflow-y-auto" onMouseDown={event => { if (event.target === event.currentTarget) setIsModalOpen(false); }}>
          <div role="dialog" aria-modal="true" aria-label={t('Ghi nhận mua coin', 'Record crypto purchase')} className="bg-[#18181b] rounded-[32px] shadow-2xl max-w-md w-full overflow-hidden border border-zinc-800 text-zinc-100 my-auto">
            <div className="bg-[#121214] p-5 flex items-center justify-between border-b border-zinc-800">
              <div className="flex items-center space-x-3">
                <div className="p-2.5 bg-amber-500/10 text-amber-400 rounded-2xl border border-amber-500/20">
                  <Coins className="w-5 h-5" />
                </div>
                <h3 className="text-base font-black tracking-tight text-white">
                  {editingAsset ? 'Chỉnh Sửa Tài Sản Mã Hóa' : 'Thêm Tài Sản Số Mới'}
                </h3>
              </div>
              <button
                type="button" aria-label={t('Đóng', 'Close')}
                onClick={() => setIsModalOpen(false)}
                className="text-zinc-400 hover:text-white p-1.5 rounded-xl hover:bg-zinc-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveAsset} className="max-h-[75dvh] overflow-y-auto p-6 space-y-4">
              {formError && <p role="alert" data-no-translate="true" className="rounded-xl border border-rose-500/30 p-3 text-xs text-rose-300">{formError}</p>}
              {/* 1. Coin Selector */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase text-zinc-400">
                  1. Tìm Coin Trên Binance, OKX hoặc Bybit
                </label>
                {editingAsset ? (
                  <div className="p-3 bg-[#121214] border border-zinc-700 rounded-2xl text-xs">
                    <span className="inline-flex items-center gap-2">
                      <CoinIcon symbol={formSymbol} coinMarketCapId={coinIconIds[formSymbol.toUpperCase()]} size="sm" />
                      <strong className="text-white">{formSymbol}</strong>
                    </span>
                    <span className="ml-2 text-zinc-400">{formExchange} · {formMarketPair}</span>
                  </div>
                ) : (
                  <div className="relative">
                    <Search className="absolute left-3.5 top-3.5 w-4 h-4 text-zinc-500" />
                    <input
                      type="search"
                      aria-required="true" value={coinSearch}
                      onChange={(event) => setCoinSearch(event.target.value)}
                      placeholder="Nhập BTC, ETH, PEPE..."
                      autoComplete="off"
                      className="w-full pl-10 pr-4 p-3 bg-[#121214] border border-zinc-700 rounded-2xl font-bold text-xs text-white focus:outline-none focus:border-amber-400"
                    />
                    {(isSearchingCoins || coinSearchResults.length > 0 || coinSearchError) && (
                      <div className="absolute z-20 left-0 right-0 top-full mt-1 max-h-60 overflow-y-auto bg-[#18181b] border border-zinc-700 rounded-2xl shadow-2xl">
                        {isSearchingCoins && (
                          <div className="p-3 text-xs text-zinc-400">Đang tìm trên 3 sàn...</div>
                        )}
                        {coinSearchError && (
                          <div className="p-3 text-xs text-rose-400">{coinSearchError}</div>
                        )}
                        {!isSearchingCoins && coinSearchResults.map((coin) => (
                          <button
                            key={`${coin.exchange}-${coin.pair}`}
                            type="button"
                            onClick={() => handleSelectSearchResult(coin)}
                            className="w-full px-3 py-2.5 flex items-center justify-between gap-3 hover:bg-zinc-800 text-left border-b border-zinc-800/60 last:border-0"
                          >
                            <span className="inline-flex items-center gap-2">
                              <CoinIcon symbol={coin.symbol} coinMarketCapId={coinIconIds[coin.symbol.toUpperCase()]} size="sm" />
                              <span>
                                <strong className="text-white text-xs">{coin.symbol}</strong>
                                <span className="block text-[10px] text-zinc-500">{coin.pair}</span>
                              </span>
                            </span>
                            <span className="text-right">
                              <strong className="block text-xs font-mono text-amber-400">
                                {formatUSD(coin.price, isAmountsHidden)}
                              </strong>
                              <span className="text-[10px] text-zinc-400">{coin.exchange}</span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-500">Coin đã chọn</span>
                  <strong className="inline-flex items-center gap-1.5 text-amber-400">
                    <CoinIcon symbol={formSymbol} coinMarketCapId={coinIconIds[formSymbol.toUpperCase()]} size="xs" />
                    {formSymbol} · {formExchange}
                  </strong>
                </div>
              </div>

              {/* 2. Buy Price USD with live price button */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="crypto-unit-price" className="block text-xs font-bold uppercase text-zinc-400">
                    2. Giá Vốn (USD)
                  </label>
                  <button
                    type="button"
                    onClick={handleFillLivePrice}
                    className="text-[11px] font-bold text-amber-400 hover:underline flex items-center space-x-1"
                  >
                    <Zap className="w-3 h-3" />
                    <span>Lấy Giá {formExchange} Live</span>
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="crypto-unit-price"
                    type={isAmountsHidden ? 'password' : 'number'}
                    min="0"
                    step="any"
                    value={formBuyPrice}
                    onChange={(e) => setFormBuyPrice(e.target.value)}
                    placeholder={isAmountsHidden ? '••••' : '60000'}
                    required
                    className="w-full pl-4 pr-14 p-3 bg-[#121214] border border-zinc-700 rounded-2xl font-black font-mono text-sm text-amber-400 focus:outline-none focus:border-amber-400"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">
                    USD
                  </span>
                </div>
                <p className="text-[10px] text-zinc-500">
                  Nhập 0 nếu coin được nhận miễn phí từ airdrop hoặc phần thưởng.
                </p>
              </div>

              {/* 3. Amount held */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase text-zinc-400">
                  3. Số Lượng Nắm Giữ
                </label>
                <input
                  id="crypto-quantity"
                  type={isAmountsHidden ? 'password' : 'number'}
                  step="any"
                  value={formAmount}
                  onChange={(e) => setFormAmount(e.target.value)}
                  placeholder={isAmountsHidden ? '••••' : '1.0'}
                  required
                  className="w-full p-3 bg-[#121214] border border-zinc-700 rounded-2xl font-black font-mono text-sm text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              {/* 4. Linked Jar Selector */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase text-zinc-400">
                  4. Trích Từ Hũ Tài Chính Nào?
                </label>
                <select
                  id="crypto-funding-jar" required
                  value={formLinkedJarCode}
                  onChange={(e) => handleSelectJar(e.target.value)}
                  className="w-full p-3 bg-[#121214] border border-zinc-700 rounded-2xl font-bold text-xs text-white focus:outline-none focus:border-amber-400 cursor-pointer"
                >
                  {jars.map((j) => (
                    <option key={j.id} value={j.code} className="bg-[#18181b] text-white">
                      [{j.code}] Hũ {j.name} ({j.percentage}%)
                    </option>
                  ))}
                </select>
              </div>

              <div data-no-translate="true" className="space-y-3">
                <label className="block text-xs font-bold text-zinc-300"><span>{t('Ngày mua', 'Purchase date')}</span><input id="crypto-purchase-date" type="date" required max={toLocalDateKey(new Date())} value={formBuyDate} onChange={event => setFormBuyDate(event.target.value)} className="form-input mt-2" /></label>
                {(!editingAsset || editingAsset.purchaseCostVND !== undefined) && Number(formBuyPrice) > 0 ? <>
                  <label className="block text-xs font-bold text-zinc-300"><span>{t('Số tiền thực chi', 'Actual cash paid')} ({getDisplayCurrencyCode()})</span><CurrencyInput id="crypto-cash-cost" required value={formCostVND} onValueChange={value => { setManualCost(true); setFormCostVND(value); }} min={0} hideAmount={isAmountsHidden} className="form-input mt-2 font-mono" /></label>
                  <label className="block text-xs font-bold text-zinc-300"><span>{t('Tài khoản chi tiền', 'Paying account')}</span><select id="crypto-paying-account" required value={formBankAccountId} onChange={event => setFormBankAccountId(event.target.value)} className="form-input mt-2"><option value="CASH">{t('Tiền mặt / tài khoản chưa khai báo', 'Cash / untracked account')}</option>{bankAccounts.map(account => <option key={account.id} value={account.id}>{account.bankName} · {account.accountNumber}</option>)}</select></label>
                  <p className="rounded-xl border border-amber-500/30 p-3 text-[11px] leading-relaxed text-amber-300">{t('Lưu lần mua sẽ ghi một khoản chi từ hũ đã chọn và trừ số dư tài khoản chi tiền nếu có. Có thể sửa số tiền thực chi để bao gồm phí và tỷ giá thực tế.', 'Saving this purchase records one jar expense and deducts from the selected account, if any. Adjust actual cash paid for fees and the real exchange rate.')}</p>
                </> : <p className="rounded-xl border border-zinc-700 p-3 text-[11px] text-zinc-400">{editingAsset && editingAsset.purchaseCostVND === undefined ? t('Bản ghi cũ: chỉ sửa thông tin coin; không tự ghi thêm khoản chi đã có thể được bạn nhập thủ công.', 'Legacy holding: only updates the holding; does not create an expense you may have already recorded.') : t('Coin miễn phí / airdrop: không trừ tiền hũ hoặc tài khoản.', 'Free coins / airdrop: no jar or account deduction.')}</p>}
              </div>

              {/* 5. Notes */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold uppercase text-zinc-400">
                  Ghi Chú (Tùy chọn)
                </label>
                <input
                  type="text"
                  value={formNotes}
                  maxLength={1000}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="VD: Mua tích sản tháng này"
                  className="w-full p-3 bg-[#121214] border border-zinc-700 rounded-2xl font-medium text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="pt-3 flex items-center justify-end space-x-3 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2.5 rounded-2xl border border-zinc-700 text-zinc-300 font-bold text-xs hover:bg-zinc-800 transition-colors"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-6 py-2.5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-extrabold text-xs shadow-lg shadow-amber-500/20 transition-all"
                >
                  Lưu Tài Sản
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
