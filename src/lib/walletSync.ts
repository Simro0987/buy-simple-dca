import { supabase } from '@/integrations/supabase/client';
import type { AdvisorSymbol } from '@/lib/advisorAssets';

export type WalletType = 'ARBITRUM_EOA' | 'DEFI_SAVER_ARBITRUM' | 'SOLANA' | 'BTC_ADDRESS';

export const WALLET_TYPE_META: Record<
  WalletType,
  { labelSk: string; shortLabel: string; placeholder: string; networkBadge: 'ARBITRUM' | 'SOLANA' | 'BTC' }
> = {
  ARBITRUM_EOA: {
    labelSk: 'Arbitrum One (EOA peňaženka)',
    shortLabel: 'Arbitrum EOA',
    placeholder: '0x71C... (42 znakov)',
    networkBadge: 'ARBITRUM',
  },
  DEFI_SAVER_ARBITRUM: {
    labelSk: 'DeFi Saver Smart Wallet (Arbitrum Aave V3)',
    shortLabel: 'DeFi Saver Aave V3',
    placeholder: '0x... (DSProxy / Safe adresa)',
    networkBadge: 'ARBITRUM',
  },
  SOLANA: {
    labelSk: 'Solana (hlavná peňaženka)',
    shortLabel: 'Solana',
    placeholder: 'So11... (32–44 znakov Base58)',
    networkBadge: 'SOLANA',
  },
  BTC_ADDRESS: {
    labelSk: 'BTC Cold Storage (verejná adresa)',
    shortLabel: 'BTC Cold Storage',
    placeholder: 'bc1q... / bc1p... / 1... / 3...',
    networkBadge: 'BTC',
  },
};

export const WALLET_TYPE_LABELS_SK: Record<WalletType, string> = {
  ARBITRUM_EOA: WALLET_TYPE_META.ARBITRUM_EOA.shortLabel,
  DEFI_SAVER_ARBITRUM: WALLET_TYPE_META.DEFI_SAVER_ARBITRUM.shortLabel,
  SOLANA: WALLET_TYPE_META.SOLANA.shortLabel,
  BTC_ADDRESS: WALLET_TYPE_META.BTC_ADDRESS.shortLabel,
};

export interface DefiSaverOnChainData {
  walletAddress: string;
  collateralWbtc: number;
  collateralUsd: number;
  debtUsdc: number;
  debtUsd: number;
  currentLtvPct: number;
  collateralRatioPct: number | null;
  healthFactor: number | null;
  liquidationThresholdPct: number;
  syncedAt: string;
}

export interface WalletSyncSnapshot {
  balances: Partial<Record<AdvisorSymbol | 'ETH' | 'USDC', number>>;
  defiSaver?: DefiSaverOnChainData | null;
  rpcSource?: string;
  error?: string | null;
  syncedAt: string;
}

export interface UserWalletRow {
  id: string;
  user_id?: string;
  label: string;
  wallet_type: WalletType;
  address: string;
  last_synced_at: string | null;
  last_sync_snapshot: WalletSyncSnapshot | Record<string, unknown>;
  created_at: string;
}

export interface WalletValidationResult {
  valid: boolean;
  normalizedAddress: string;
  errorSk: string | null;
  rejectedReason?: 'PRIVATE_KEY' | 'SEED_PHRASE' | 'INVALID_FORMAT';
}

export interface PortfolioDriftItem {
  symbol: AdvisorSymbol;
  onChainQty: number;
  ledgerQty: number;
  diffQty: number;
  priceUsd: number;
  diffUsd: number;
}

export interface WalletDriftSummary {
  aggregatedOnChain: Partial<Record<AdvisorSymbol, number>>;
  latestDefiSaver: DefiSaverOnChainData | null;
  drifts: PortfolioDriftItem[];
}

// ── Verified Arbitrum One Contract Addresses ──────────────────────────────────
export const ARBITRUM_AAVE_V3_POOL = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
export const ARBITRUM_AAVE_A_WBTC = '0x078f358208685046a11C85e8ad32895DED33A249';
export const ARBITRUM_AAVE_VAR_DEBT_USDC = '0xf611aEb5013fD2c0511c9CD55c7dc5C1140741A6';
export const ARBITRUM_AAVE_VAR_DEBT_USDC_E = '0xFCCf3cAbbe80101232d343252614b6A3eE81C989';

export const ARBITRUM_ERC20_CONTRACTS: ReadonlyArray<{
  symbol: AdvisorSymbol | 'USDC';
  address: string;
  decimals: number;
}> = [
  { symbol: 'BTC', address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', decimals: 8 }, // WBTC
  { symbol: 'wstETH', address: '0x5979D7b546E38E414F7E9822514be443A4800529', decimals: 18 },
  { symbol: 'AAVE', address: '0xba5DdD1f9d7F570dc94a51479a000E3BCE967196', decimals: 18 },
  { symbol: 'LINK', address: '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4', decimals: 18 },
  { symbol: 'PENDLE', address: '0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8', decimals: 18 },
  { symbol: 'UNI', address: '0xFa7F8980b0f1E64A2062791cc3b0871572f1F7f0', decimals: 18 },
  { symbol: 'USDC', address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
  { symbol: 'sUSDS', address: '0xddb46999f8891663a8f2828d25298f70416d7610', decimals: 18 },
];

export const SOLANA_SPL_MINTS: ReadonlyArray<{
  symbol: AdvisorSymbol | 'USDC';
  mint: string;
}> = [
  { symbol: 'USDC', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
  { symbol: 'RENDER', mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof' },
  { symbol: 'MSTRx', mint: 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ' },
  { symbol: 'GLDx', mint: 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re' },
  { symbol: 'SPYx', mint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W' },
  { symbol: 'BRK.Bx', mint: 'Xs6B6zawENwAbWVi7w92rjazLuAr5Az59qgWKcNb45x' },
];

const EVM_ADDRESS_RX = /^0x[0-9a-fA-F]{40}$/;
const HEX_PRIVATE_KEY_RX = /^(0x)?[0-9a-fA-F]{64}$/;
const SOLANA_PUBLIC_KEY_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SOLANA_PRIVATE_KEY_BASE58_RX = /^[1-9A-HJ-NP-Za-km-z]{85,90}$/;
const BTC_BECH32_RX = /^(bc1)[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{25,87}$/;
const BTC_BASE58_RX = /^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/;
const BTC_WIF_PRIVKEY_RX = /^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/;

/**
 * Strictly validates PUBLIC wallet addresses only and explicitly blocks
 * 64-hex private keys, BIP-39 seed phrases, WIF keys, and Solana secret key arrays.
 */
export function validatePublicWalletAddress(
  walletType: WalletType,
  rawAddress: string,
): WalletValidationResult {
  const trimmed = String(rawAddress ?? '').trim();
  if (!trimmed) {
    return {
      valid: false,
      normalizedAddress: '',
      errorSk: 'Zadaj verejnú adresu peňaženky.',
      rejectedReason: 'INVALID_FORMAT',
    };
  }

  // 1. Block seed phrases / mnemonics (any multi-word phrase or JSON byte array)
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 3 || (trimmed.startsWith('[') && trimmed.endsWith(']') && trimmed.includes(','))) {
    return {
      valid: false,
      normalizedAddress: '',
      errorSk:
        'BEZPEČNOSTNÝ BLOK: Nikdy nevkladaj seed frázu ani súkromný kľúč! Systém je 100 % Read-Only — vlož iba verejnú adresu.',
      rejectedReason: 'SEED_PHRASE',
    };
  }

  // 2. Block 64-hex private keys, BTC WIF private keys, and 64-byte Solana base58 private keys
  if (
    HEX_PRIVATE_KEY_RX.test(trimmed) ||
    BTC_WIF_PRIVKEY_RX.test(trimmed) ||
    SOLANA_PRIVATE_KEY_BASE58_RX.test(trimmed)
  ) {
    return {
      valid: false,
      normalizedAddress: '',
      errorSk:
        'BEZPEČNOSTNÝ BLOK: Toto vyzerá ako súkromný kľúč (64-hex / WIF / secret key). Vlož výhradne VEREJNÚ adresu peňaženky!',
      rejectedReason: 'PRIVATE_KEY',
    };
  }

  // 3. Per-network public address validation
  if (walletType === 'ARBITRUM_EOA' || walletType === 'DEFI_SAVER_ARBITRUM') {
    if (!EVM_ADDRESS_RX.test(trimmed)) {
      return {
        valid: false,
        normalizedAddress: '',
        errorSk: 'Neplatná Arbitrum / EVM adresa — musí začínať 0x a mať presne 42 znakov.',
        rejectedReason: 'INVALID_FORMAT',
      };
    }
    return { valid: true, normalizedAddress: trimmed, errorSk: null };
  }

  if (walletType === 'SOLANA') {
    if (!SOLANA_PUBLIC_KEY_RX.test(trimmed)) {
      return {
        valid: false,
        normalizedAddress: '',
        errorSk: 'Neplatná verejná Solana adresa (očakáva sa 32–44 znakov v Base58).',
        rejectedReason: 'INVALID_FORMAT',
      };
    }
    return { valid: true, normalizedAddress: trimmed, errorSk: null };
  }

  if (walletType === 'BTC_ADDRESS') {
    const lower = trimmed.toLowerCase();
    const isBech32 = BTC_BECH32_RX.test(lower);
    const isBase58 = BTC_BASE58_RX.test(trimmed);
    if (!isBech32 && !isBase58) {
      return {
        valid: false,
        normalizedAddress: '',
        errorSk: 'Neplatná verejná BTC adresa (podporované: bc1q..., bc1p..., 1..., 3...).',
        rejectedReason: 'INVALID_FORMAT',
      };
    }
    return { valid: true, normalizedAddress: isBech32 ? lower : trimmed, errorSk: null };
  }

  return {
    valid: false,
    normalizedAddress: '',
    errorSk: 'Nepodporovaný typ peňaženky.',
    rejectedReason: 'INVALID_FORMAT',
  };
}

export interface DecodedAaveAccountData {
  totalCollateralUsd: number;
  totalDebtUsd: number;
  availableBorrowsUsd: number;
  liquidationThresholdPct: number;
  maxLtvPct: number;
  healthFactor: number | null;
  currentLtvPct: number;
  collateralRatioPct: number | null;
}

/**
 * Pure ABI decoder for Aave V3 Pool `getUserAccountData(address)` (6 x uint256).
 * Base currency on Aave V3 Arbitrum is USD with 8 decimals (1e8).
 * Health factor is WAD (1e18); values > 1e6 represent "no debt" (infinite HF).
 */
export function parseAaveUserAccountDataHex(hexResult: string): DecodedAaveAccountData | null {
  if (!hexResult || !hexResult.startsWith('0x')) return null;
  const clean = hexResult.slice(2);
  if (clean.length < 64 * 6) return null;

  try {
    const word = (idx: number) => BigInt('0x' + clean.slice(idx * 64, (idx + 1) * 64));
    const totalCollateralUsd = Number(word(0)) / 1e8;
    const totalDebtUsd = Number(word(1)) / 1e8;
    const availableBorrowsUsd = Number(word(2)) / 1e8;
    const liquidationThresholdPct = Number(word(3)) / 100; // bps -> %
    const maxLtvPct = Number(word(4)) / 100; // bps -> %
    const rawHf = word(5);

    const hfNum = rawHf > BigInt('1000000000000000000000000') ? null : Number(rawHf) / 1e18;
    const healthFactor =
      totalDebtUsd <= 0.01
        ? null
        : hfNum !== null && Number.isFinite(hfNum) && hfNum < 1000
          ? Number(hfNum.toFixed(2))
          : null;

    const currentLtvPct =
      totalCollateralUsd > 0 ? Number(((totalDebtUsd / totalCollateralUsd) * 100).toFixed(2)) : 0;
    const collateralRatioPct =
      totalDebtUsd > 0.01 ? Number(((totalCollateralUsd / totalDebtUsd) * 100).toFixed(1)) : null;

    return {
      totalCollateralUsd: Number(totalCollateralUsd.toFixed(2)),
      totalDebtUsd: Number(totalDebtUsd.toFixed(2)),
      availableBorrowsUsd: Number(availableBorrowsUsd.toFixed(2)),
      liquidationThresholdPct: Number(liquidationThresholdPct.toFixed(2)),
      maxLtvPct: Number(maxLtvPct.toFixed(2)),
      healthFactor,
      currentLtvPct,
      collateralRatioPct,
    };
  } catch {
    return null;
  }
}

export function parseErc20Uint256Hex(hexResult: string | undefined, decimals: number): number {
  if (!hexResult || !hexResult.startsWith('0x') || hexResult.length < 3) return 0;
  try {
    const raw = BigInt(hexResult);
    if (raw <= 0n) return 0;
    const divisor = 10 ** decimals;
    return Number(raw) / divisor;
  } catch {
    return 0;
  }
}

/**
 * Aggregates all synced read-only wallet balances and computes drift vs recorded ledger holdings.
 */
export function computeWalletLedgerDrift(params: {
  wallets: readonly UserWalletRow[];
  ledgerQuantities: Partial<Record<AdvisorSymbol, number>>;
  pricesUsd: Partial<Record<AdvisorSymbol, number>>;
  minUsdThreshold?: number;
}): {
  aggregatedOnChain: Partial<Record<AdvisorSymbol, number>>;
  latestDefiSaver: DefiSaverOnChainData | null;
  drifts: PortfolioDriftItem[];
} {
  const minUsd = params.minUsdThreshold ?? 5;
  const aggregatedOnChain: Partial<Record<AdvisorSymbol, number>> = {};
  let latestDefiSaver: DefiSaverOnChainData | null = null;

  for (const w of params.wallets) {
    const snap = w.last_sync_snapshot as WalletSyncSnapshot | undefined;
    if (!snap || typeof snap !== 'object') continue;
    if (snap.balances && typeof snap.balances === 'object') {
      for (const [rawSym, rawQty] of Object.entries(snap.balances)) {
        if (rawSym === 'ETH' || rawSym === 'USDC') continue;
        const qty = Number(rawQty);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const sym = rawSym as AdvisorSymbol;
        aggregatedOnChain[sym] = Number(((aggregatedOnChain[sym] ?? 0) + qty).toFixed(8));
      }
    }
    if (w.wallet_type === 'DEFI_SAVER_ARBITRUM' && snap.defiSaver) {
      if (!latestDefiSaver || snap.defiSaver.syncedAt >= latestDefiSaver.syncedAt) {
        latestDefiSaver = snap.defiSaver;
      }
    }
  }

  const allSymbols = new Set<AdvisorSymbol>([
    ...(Object.keys(aggregatedOnChain) as AdvisorSymbol[]),
  ]);

  const drifts: PortfolioDriftItem[] = [];
  for (const sym of allSymbols) {
    const onChainQty = aggregatedOnChain[sym] ?? 0;
    const ledgerQty = params.ledgerQuantities[sym] ?? 0;
    const diffQty = Number((onChainQty - ledgerQty).toFixed(8));
    const priceUsd = params.pricesUsd[sym] ?? 0;
    const diffUsd = Number((diffQty * priceUsd).toFixed(2));
    if (Math.abs(diffUsd) >= minUsd && Math.abs(diffQty) > 1e-7) {
      drifts.push({
        symbol: sym,
        onChainQty,
        ledgerQty,
        diffQty,
        priceUsd,
        diffUsd,
      });
    }
  }

  drifts.sort((a, b) => Math.abs(b.diffUsd) - Math.abs(a.diffUsd));
  return { aggregatedOnChain, latestDefiSaver, drifts };
}

// ── Direct Free Public RPC Read-Only Client Fallback (6s strict timeout) ─────
async function fetchJsonTimeout<T>(url: string, init?: RequestInit, timeoutMs = 6000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function encodeAddressArg(address: string): string {
  return address.toLowerCase().replace(/^0x/, '').padStart(64, '0');
}

async function arbEthCall(to: string, data: string): Promise<string | null> {
  const rpcs = ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com'];
  for (const rpc of rpcs) {
    const res = await fetchJsonTimeout<{ result?: string }>(rpc, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_call',
        params: [{ to, data }, 'latest'],
      }),
    });
    if (res?.result && res.result.startsWith('0x')) return res.result;
  }
  return null;
}

async function arbEthBalance(address: string): Promise<number> {
  const res = await fetchJsonTimeout<{ result?: string }>('https://arb1.arbitrum.io/rpc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_getBalance',
      params: [address, 'latest'],
    }),
  });
  return parseErc20Uint256Hex(res?.result, 18);
}

async function syncSingleWalletDirect(wallet: UserWalletRow): Promise<WalletSyncSnapshot> {
  const syncedAt = new Date().toISOString();
  const balances: Partial<Record<AdvisorSymbol | 'ETH' | 'USDC', number>> = {};

  if (wallet.wallet_type === 'ARBITRUM_EOA') {
    const arg = encodeAddressArg(wallet.address);
    const [ethBal, ...tokenResults] = await Promise.all([
      arbEthBalance(wallet.address),
      ...ARBITRUM_ERC20_CONTRACTS.map((t) => arbEthCall(t.address, `0x70a08231${arg}`)),
    ]);
    if (ethBal > 0) balances.ETH = Number(ethBal.toFixed(6));
    ARBITRUM_ERC20_CONTRACTS.forEach((t, idx) => {
      const val = parseErc20Uint256Hex(tokenResults[idx] ?? undefined, t.decimals);
      if (val > 0) balances[t.symbol] = Number(val.toFixed(8));
    });
    return { balances, rpcSource: 'Arbitrum One RPC', syncedAt, error: null };
  }

  if (wallet.wallet_type === 'DEFI_SAVER_ARBITRUM') {
    const arg = encodeAddressArg(wallet.address);
    // getUserAccountData(address) selector = 0xbf92857c
    const [acctHex, aWbtcHex, debtUsdcHex, debtUsdceHex] = await Promise.all([
      arbEthCall(ARBITRUM_AAVE_V3_POOL, `0xbf92857c${arg}`),
      arbEthCall(ARBITRUM_AAVE_A_WBTC, `0x70a08231${arg}`),
      arbEthCall(ARBITRUM_AAVE_VAR_DEBT_USDC, `0x70a08231${arg}`),
      arbEthCall(ARBITRUM_AAVE_VAR_DEBT_USDC_E, `0x70a08231${arg}`),
    ]);

    const decoded = acctHex ? parseAaveUserAccountDataHex(acctHex) : null;
    const collateralWbtc = Number(parseErc20Uint256Hex(aWbtcHex ?? undefined, 8).toFixed(8));
    const debtUsdc = Number(
      (
        parseErc20Uint256Hex(debtUsdcHex ?? undefined, 6) +
        parseErc20Uint256Hex(debtUsdceHex ?? undefined, 6)
      ).toFixed(2),
    );

    if (collateralWbtc > 0) balances.BTC = collateralWbtc;
    const defiSaver: DefiSaverOnChainData = {
      walletAddress: wallet.address,
      collateralWbtc,
      collateralUsd: decoded?.totalCollateralUsd ?? 0,
      debtUsdc: debtUsdc > 0 ? debtUsdc : (decoded?.totalDebtUsd ?? 0),
      debtUsd: decoded?.totalDebtUsd ?? debtUsdc,
      currentLtvPct: decoded?.currentLtvPct ?? 0,
      collateralRatioPct: decoded?.collateralRatioPct ?? null,
      healthFactor: decoded?.healthFactor ?? null,
      liquidationThresholdPct: decoded?.liquidationThresholdPct ?? 78,
      syncedAt,
    };
    return { balances, defiSaver, rpcSource: 'Arbitrum Aave V3 Pool', syncedAt, error: null };
  }

  if (wallet.wallet_type === 'SOLANA') {
    const rpc = 'https://api.mainnet-beta.solana.com';
    const [solBalRes, splRes] = await Promise.all([
      fetchJsonTimeout<{ result?: { value?: number } }>(rpc, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [wallet.address] }),
      }),
      fetchJsonTimeout<{
        result?: {
          value?: Array<{
            account?: { data?: { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmount?: number } } } } };
          }>;
        };
      }>(rpc, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'getTokenAccountsByOwner',
          params: [
            wallet.address,
            { programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' },
            { encoding: 'jsonParsed' },
          ],
        }),
      }),
    ]);

    const lamports = solBalRes?.result?.value ?? 0;
    if (lamports > 0) balances.SOL = Number((lamports / 1e9).toFixed(6));

    const mintMap = new Map(SOLANA_SPL_MINTS.map((m) => [m.mint, m.symbol]));
    for (const acct of splRes?.result?.value ?? []) {
      const info = acct.account?.data?.parsed?.info;
      const sym = info?.mint ? mintMap.get(info.mint) : undefined;
      const uiAmt = Number(info?.tokenAmount?.uiAmount ?? 0);
      if (sym && uiAmt > 0) {
        balances[sym] = Number(((balances[sym] ?? 0) + uiAmt).toFixed(8));
      }
    }
    return { balances, rpcSource: 'Solana Mainnet RPC', syncedAt, error: null };
  }

  // BTC_ADDRESS via Mempool.space public API
  const mempool = await fetchJsonTimeout<{
    chain_stats?: { funded_txo_sum?: number; spent_txo_sum?: number };
  }>(`https://mempool.space/api/address/${encodeURIComponent(wallet.address)}`);
  const funded = mempool?.chain_stats?.funded_txo_sum ?? 0;
  const spent = mempool?.chain_stats?.spent_txo_sum ?? 0;
  const confirmedBtc = Math.max(0, funded - spent) / 1e8;
  if (confirmedBtc > 0) balances.BTC = Number(confirmedBtc.toFixed(8));

  return {
    balances,
    rpcSource: 'Mempool.space API',
    syncedAt,
    error: mempool ? null : 'Mempool.space API dočasne nedostupné',
  };
}

/**
 * Syncs all user wallets read-only via Edge Function `sync-wallets-readonly`,
 * seamlessly falling back to direct public RPC calls if the Edge Function is unavailable.
 */
export async function syncWalletsReadOnly(wallets: UserWalletRow[]): Promise<UserWalletRow[]> {
  if (wallets.length === 0) return [];

  try {
    const { data, error } = await supabase.functions.invoke('sync-wallets-readonly', {
      body: {
        wallets: wallets.map((w) => ({
          id: w.id,
          label: w.label,
          wallet_type: w.wallet_type,
          address: w.address,
        })),
      },
    });
    if (!error && data && Array.isArray((data as { wallets?: unknown }).wallets)) {
      const byId = new Map<string, { last_synced_at: string; last_sync_snapshot: WalletSyncSnapshot }>();
      for (const item of (data as { wallets: Array<{ id: string; last_synced_at: string; last_sync_snapshot: WalletSyncSnapshot }> }).wallets) {
        byId.set(item.id, item);
      }
      return wallets.map((w) => {
        const updated = byId.get(w.id);
        return updated
          ? { ...w, last_synced_at: updated.last_synced_at, last_sync_snapshot: updated.last_sync_snapshot }
          : w;
      });
    }
  } catch {
    // Fall through to direct read-only public RPCs
  }

  const snapshots = await Promise.all(wallets.map((w) => syncSingleWalletDirect(w)));
  return wallets.map((w, idx) => ({
    ...w,
    last_synced_at: snapshots[idx].syncedAt,
    last_sync_snapshot: snapshots[idx],
  }));
}
