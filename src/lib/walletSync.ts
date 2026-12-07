import { supabase } from '@/integrations/supabase/client';
import { decodeHealthFactor, decodeReserveTokens } from '@/lib/phase7/aaveAccount';
import type { AdvisorSymbol, AdvisorTransaction } from '@/lib/advisorAssets';
import { normalizeRpcUrl, readPhase8Prefs } from '@/lib/phase8/prefs';

export type WalletType =
  | 'ARBITRUM_EOA'
  | 'DEFI_SAVER_ARBITRUM'
  | 'SOLANA'
  | 'ETHEREUM_EOA'
  | 'BTC_ADDRESS';

export const WALLET_TYPE_META: Record<
  WalletType,
  {
    labelSk: string;
    shortLabel: string;
    placeholder: string;
    networkBadge: 'ARBITRUM' | 'SOLANA' | 'ETHEREUM' | 'BTC';
  }
> = {
  ARBITRUM_EOA: {
    labelSk: 'Arbitrum One (EOA peňaženka)',
    shortLabel: 'Arbitrum EOA',
    placeholder: '0x71C... (42 znakov)',
    networkBadge: 'ARBITRUM',
  },
  DEFI_SAVER_ARBITRUM: {
    labelSk: 'DeFi Saver Smart Wallet (Arbitrum)',
    shortLabel: 'DeFi Saver Aave V3',
    placeholder: '0x... (DSProxy / Safe adresa)',
    networkBadge: 'ARBITRUM',
  },
  SOLANA: {
    labelSk: 'Solana (hlavná peňaženka · SPL & Token-2022)',
    shortLabel: 'Solana',
    placeholder: 'So11... (32–44 znakov Base58)',
    networkBadge: 'SOLANA',
  },
  ETHEREUM_EOA: {
    labelSk: 'Ethereum Mainnet (EOA peňaženka)',
    shortLabel: 'Ethereum EOA',
    placeholder: '0x71C... (42 znakov)',
    networkBadge: 'ETHEREUM',
  },
  BTC_ADDRESS: {
    labelSk: 'Bitcoin L1 Cold Storage (verejná adresa)',
    shortLabel: 'BTC Cold Storage',
    placeholder: 'bc1q... / bc1p... / 1... / 3...',
    networkBadge: 'BTC',
  },
};

export const WALLET_TYPE_LABELS_SK: Record<WalletType, string> = {
  ARBITRUM_EOA: WALLET_TYPE_META.ARBITRUM_EOA.shortLabel,
  DEFI_SAVER_ARBITRUM: WALLET_TYPE_META.DEFI_SAVER_ARBITRUM.shortLabel,
  SOLANA: WALLET_TYPE_META.SOLANA.shortLabel,
  ETHEREUM_EOA: WALLET_TYPE_META.ETHEREUM_EOA.shortLabel,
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
  /** Phase 7 — aArbWstETH balance (aToken resolved via getReserveData) */
  collateralWstEth?: number;
  /** Phase 7 — raw getUserAccountData base values (USD, 8 decimals applied) */
  totalCollateralBaseUsd?: number;
  totalDebtBaseUsd?: number;
  /** Phase 7 — unrounded healthFactor / 1e18 */
  healthFactorExact?: number | null;
  /** Phase 7 — where Aave was read from: DeFi Saver Smart Wallet (Settings) or the main Arbitrum address */
  readFrom?: 'SMART_WALLET' | 'MAIN_ARBITRUM';
}

export interface DiscoveredWalletToken {
  /** Stable key: `${network}:${mintOrAddress || symbol}` */
  key: string;
  symbol: string;
  name: string;
  network: 'ARBITRUM' | 'ETHEREUM' | 'SOLANA' | 'BTC';
  walletType: WalletType;
  mintOrAddress: string;
  quantity: number;
  priceUsd: number;
  valueUsd: number;
  change24hPct: number | null;
  marketCapUsd: number | null;
  logoUrl: string | null;
  program?: 'SPL' | 'TOKEN_2022' | 'ERC20' | 'NATIVE';
}

export interface AutoDiscoveredHolding extends DiscoveredWalletToken {
  avgBuyPriceUsd: number;
  isEstimatedCostBasis: boolean;
  pnlUsd: number;
  pnlPct: number;
}

export interface WalletSyncSnapshot {
  balances: Partial<Record<AdvisorSymbol | 'ETH' | 'USDC' | 'USDT' | 'ARB' | 'cbBTC', number>>;
  discoveredTokens?: DiscoveredWalletToken[];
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

// ── Resilient Public RPC Endpoints ────────────────────────────────────────────
export const ARBITRUM_PUBLIC_RPCS: readonly string[] = [
  'https://arb1.arbitrum.io/rpc',
  'https://arbitrum-one-rpc.publicnode.com',
];

export const ETHEREUM_PUBLIC_RPCS: readonly string[] = [
  'https://ethereum-rpc.publicnode.com',
  'https://eth.llamarpc.com',
];

// Phase 8: free CORS-friendly public RPCs (auto-fallback). Most free nodes now block *indexed* calls
// (getTokenAccountsByOwner) — those fall back to a custom RPC from Settings, then to Jupiter Ultra holdings (free).
export const SOLANA_PUBLIC_RPCS: readonly string[] = [
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com',
];

/** Custom RPC from Settings (e.g. Helius) first, then the public list. */
export function solanaRpcList(): string[] {
  const custom = normalizeRpcUrl(readPhase8Prefs().solanaRpcUrl);
  return [...(custom ? [custom] : []), ...SOLANA_PUBLIC_RPCS.filter((r) => r !== custom)];
}

const rpcHost = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

/** Jupiter Ultra holdings → the same jsonParsed shape as getTokenAccountsByOwner (SPL / Token-2022 split). */
export function jupiterHoldingsToAccounts(j: unknown): { spl: SolanaParsedTokenAccount[]; t22: SolanaParsedTokenAccount[]; lamports: number | null } {
  const spl: SolanaParsedTokenAccount[] = [];
  const t22: SolanaParsedTokenAccount[] = [];
  const o = (j ?? {}) as { amount?: string; tokens?: Record<string, Array<{ amount?: string; uiAmount?: number; decimals?: number; programId?: string }>> };
  for (const [mint, rows] of Object.entries(o.tokens ?? {})) {
    for (const r of rows ?? []) {
      const acct: SolanaParsedTokenAccount = { account: { data: { parsed: { info: { mint, tokenAmount: { uiAmount: r.uiAmount ?? null, amount: r.amount, decimals: r.decimals } } } } } };
      (r.programId === SOLANA_TOKEN_2022_PROGRAM_ID ? t22 : spl).push(acct);
    }
  }
  const lamports = o.amount !== undefined && Number.isFinite(Number(o.amount)) ? Number(o.amount) : null;
  return { spl, t22, lamports };
}

export const SOLANA_SPL_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const SOLANA_TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

// ── Verified Arbitrum One & Ethereum Mainnet Contract Addresses ───────────────
export const ARBITRUM_AAVE_V3_POOL = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
// Phase 7: aToken / variable-debt token addresses are resolved live via Pool.getReserveData(asset) — not hardcoded.
// Underlying asset addresses (token identifiers) used for the lookup:
export const ARBITRUM_ASSET_WBTC = '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f';
export const ARBITRUM_ASSET_WSTETH = '0x5979D7b546E38E414F7E9822514be443A4800529';
export const ARBITRUM_ASSET_USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
export const ARBITRUM_ASSET_USDC_E = '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8';

export const ARBITRUM_ERC20_CONTRACTS: ReadonlyArray<{
  symbol: AdvisorSymbol | 'USDC' | 'USDT' | 'ARB';
  name: string;
  address: string;
  decimals: number;
}> = [
  { symbol: 'BTC', name: 'Wrapped BTC (Arbitrum)', address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', decimals: 8 },
  { symbol: 'wstETH', name: 'Wrapped stETH', address: '0x5979D7b546E38E414F7E9822514be443A4800529', decimals: 18 },
  { symbol: 'AAVE', name: 'Aave', address: '0xba5DdD1f9d7F570dc94a51479a000E3BCE967196', decimals: 18 },
  { symbol: 'LINK', name: 'Chainlink', address: '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4', decimals: 18 },
  { symbol: 'PENDLE', name: 'Pendle', address: '0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8', decimals: 18 },
  { symbol: 'UNI', name: 'Uniswap', address: '0xFa7F8980b0f1E64A2062791cc3b0871572f1F7f0', decimals: 18 },
  { symbol: 'ARB', name: 'Arbitrum', address: '0x912CE59144191C1204E64559FE8253a0e49E6548', decimals: 18 },
  { symbol: 'USDC', name: 'USD Coin', address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
  { symbol: 'USDT', name: 'Tether USD', address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6 },
  { symbol: 'sUSDS', name: 'Savings USDS', address: '0xddb46999f8891663a8f2828d25298f70416d7610', decimals: 18 },
];

export const ETHEREUM_ERC20_CONTRACTS: ReadonlyArray<{
  symbol: AdvisorSymbol | 'USDC' | 'USDT' | 'cbBTC';
  name: string;
  address: string;
  decimals: number;
}> = [
  { symbol: 'BTC', name: 'Wrapped BTC (Ethereum)', address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', decimals: 8 },
  { symbol: 'cbBTC', name: 'Coinbase Wrapped BTC', address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', decimals: 8 },
  { symbol: 'wstETH', name: 'Wrapped stETH', address: '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0', decimals: 18 },
  { symbol: 'AAVE', name: 'Aave', address: '0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9', decimals: 18 },
  { symbol: 'LINK', name: 'Chainlink', address: '0x514910771AF9Ca656af840dff83E8264EcF986CA', decimals: 18 },
  { symbol: 'PENDLE', name: 'Pendle', address: '0x808507121B80c02388fAd14726482e061B8da827', decimals: 18 },
  { symbol: 'UNI', name: 'Uniswap', address: '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984', decimals: 18 },
  { symbol: 'USDC', name: 'USD Coin', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
  { symbol: 'USDT', name: 'Tether USD', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 },
  { symbol: 'sUSDS', name: 'Savings USDS', address: '0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD', decimals: 18 },
];

export const SOLANA_SPL_MINTS: ReadonlyArray<{
  symbol: AdvisorSymbol | 'USDC' | 'USDT';
  mint: string;
}> = [
  { symbol: 'USDC', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
  { symbol: 'USDT', mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' },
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
  if (
    walletType === 'ARBITRUM_EOA' ||
    walletType === 'DEFI_SAVER_ARBITRUM' ||
    walletType === 'ETHEREUM_EOA'
  ) {
    if (!EVM_ADDRESS_RX.test(trimmed)) {
      const chainLabel = walletType === 'ETHEREUM_EOA' ? 'Ethereum' : 'Arbitrum / EVM';
      return {
        valid: false,
        normalizedAddress: '',
        errorSk: `Neplatná ${chainLabel} adresa — musí začínať 0x a mať presne 42 znakov.`,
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

export interface SolanaParsedTokenAccount {
  account?: {
    data?: {
      parsed?: {
        info?: {
          mint?: string;
          tokenAmount?: {
            uiAmount?: number | null;
            uiAmountString?: string;
            amount?: string;
            decimals?: number;
          };
        };
      };
    };
  };
}

export interface SolanaDualProgramParseResult {
  knownBalances: Partial<Record<AdvisorSymbol | 'USDC' | 'USDT', number>>;
  unknownMints: Array<{ mint: string; quantity: number; program: 'SPL' | 'TOKEN_2022' }>;
}

/**
 * Pure parser for Solana dual-program token accounts (Standard SPL + Token-2022).
 * Aggregates known Advisor mints AND extracts unknown mints (including xStocks & Token-2022 assets)
 * for automatic portfolio discovery.
 */
export function parseSolanaDualProgramAccounts(
  splAccounts: readonly SolanaParsedTokenAccount[],
  token2022Accounts: readonly SolanaParsedTokenAccount[],
): SolanaDualProgramParseResult {
  const knownBalances: Partial<Record<AdvisorSymbol | 'USDC' | 'USDT', number>> = {};
  const unknownMap = new Map<string, { mint: string; quantity: number; program: 'SPL' | 'TOKEN_2022' }>();
  const mintMap = new Map(SOLANA_SPL_MINTS.map((m) => [m.mint, m.symbol]));

  const ingest = (rows: readonly SolanaParsedTokenAccount[], program: 'SPL' | 'TOKEN_2022') => {
    for (const acct of rows) {
      const info = acct?.account?.data?.parsed?.info;
      const mint = info?.mint?.trim();
      if (!mint) continue;

      const ta = info?.tokenAmount;
      let qty = Number(ta?.uiAmount ?? 0);
      if ((!Number.isFinite(qty) || qty <= 0) && ta?.uiAmountString) {
        qty = Number(ta.uiAmountString);
      }
      if ((!Number.isFinite(qty) || qty <= 0) && ta?.amount && typeof ta.decimals === 'number') {
        qty = Number(ta.amount) / 10 ** ta.decimals;
      }
      if (!Number.isFinite(qty) || qty <= 0) continue;

      const knownSym = mintMap.get(mint);
      if (knownSym) {
        knownBalances[knownSym] = Number(((knownBalances[knownSym] ?? 0) + qty).toFixed(8));
      } else {
        const prev = unknownMap.get(mint);
        unknownMap.set(mint, {
          mint,
          quantity: Number(((prev?.quantity ?? 0) + qty).toFixed(8)),
          program: prev?.program ?? program,
        });
      }
    }
  };

  ingest(splAccounts, 'SPL');
  ingest(token2022Accounts, 'TOKEN_2022');

  return {
    knownBalances,
    unknownMints: Array.from(unknownMap.values()),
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

export function parseAaveUserAccountDataHex(hexResult: string): DecodedAaveAccountData | null {
  if (!hexResult || !hexResult.startsWith('0x')) return null;
  const clean = hexResult.slice(2);
  if (clean.length < 64 * 6) return null;

  try {
    const word = (idx: number) => BigInt('0x' + clean.slice(idx * 64, (idx + 1) * 64));
    const totalCollateralUsd = Number(word(0)) / 1e8;
    const totalDebtUsd = Number(word(1)) / 1e8;
    const availableBorrowsUsd = Number(word(2)) / 1e8;
    const liquidationThresholdPct = Number(word(3)) / 100;
    const maxLtvPct = Number(word(4)) / 100;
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
  const hasSmartWallet = params.wallets.some((w) => w.wallet_type === 'DEFI_SAVER_ARBITRUM');

  const NON_TRACKED_KEYS = new Set(['ETH', 'USDC', 'USDT', 'ARB', 'cbBTC']);

  for (const w of params.wallets) {
    const snap = w.last_sync_snapshot as WalletSyncSnapshot | undefined;
    if (!snap || typeof snap !== 'object') continue;
    if (snap.balances && typeof snap.balances === 'object') {
      for (const [rawSym, rawQty] of Object.entries(snap.balances)) {
        if (NON_TRACKED_KEYS.has(rawSym)) continue;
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
    } else if (w.wallet_type === 'ARBITRUM_EOA' && snap.defiSaver && !hasSmartWallet) {
      // Phase 7: no DeFi Saver Smart Wallet in Settings → Aave V3 read from the main Arbitrum address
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

/**
 * Projects auto-discovered wallet tokens (value >= $1.00) that are NOT yet held in the user's
 * tracked DCA portfolio, without altering DCA strategy weights.
 * Cost basis priority:
 *   1. User custom override (if edited inline)
 *   2. Historical transactions weighted average (if matching symbol buys exist)
 *   3. Current live price (flagged `isEstimatedCostBasis = true` -> "Odhad · upraviť")
 */
export function deriveAutoDiscoveredPortfolioTokens(params: {
  wallets: readonly UserWalletRow[];
  trackedPortfolioSymbols: ReadonlySet<string>;
  transactions: readonly AdvisorTransaction[];
  customAvgPriceOverrides?: Readonly<Record<string, number>>;
  minUsdValue?: number;
}): AutoDiscoveredHolding[] {
  const minUsd = params.minUsdValue ?? 1.0;
  const merged = new Map<string, DiscoveredWalletToken>();

  for (const w of params.wallets) {
    const snap = w.last_sync_snapshot as WalletSyncSnapshot | undefined;
    if (!snap || !Array.isArray(snap.discoveredTokens)) continue;
    for (const tok of snap.discoveredTokens) {
      if (!tok || !tok.symbol || !Number.isFinite(tok.quantity) || tok.quantity <= 0) continue;
      if (params.trackedPortfolioSymbols.has(tok.symbol.toUpperCase())) continue;

      const key = tok.key || `${tok.network}:${tok.mintOrAddress || tok.symbol.toUpperCase()}`;
      const prev = merged.get(key);
      if (prev) {
        const nextQty = Number((prev.quantity + tok.quantity).toFixed(8));
        const px = tok.priceUsd > 0 ? tok.priceUsd : prev.priceUsd;
        merged.set(key, {
          ...prev,
          quantity: nextQty,
          priceUsd: px,
          valueUsd: Number((nextQty * px).toFixed(2)),
          change24hPct: tok.change24hPct ?? prev.change24hPct,
          marketCapUsd: tok.marketCapUsd ?? prev.marketCapUsd,
          logoUrl: tok.logoUrl ?? prev.logoUrl,
        });
      } else {
        merged.set(key, {
          ...tok,
          key,
          valueUsd: Number((tok.quantity * tok.priceUsd).toFixed(2)),
        });
      }
    }
  }

  // Precompute historical weighted average buy price per symbol from transactions
  const histMap = new Map<string, { usd: number; qty: number }>();
  for (const tx of params.transactions) {
    if (tx.tx_type !== 'BUY_DCA' && tx.tx_type !== 'BUY_LIMIT') continue;
    const sym = String(tx.asset_symbol ?? '').toUpperCase();
    if (!sym || tx.quantity <= 0 || tx.total_usd <= 0) continue;
    const prev = histMap.get(sym) ?? { usd: 0, qty: 0 };
    histMap.set(sym, { usd: prev.usd + tx.total_usd, qty: prev.qty + tx.quantity });
  }

  const out: AutoDiscoveredHolding[] = [];
  for (const tok of merged.values()) {
    if (tok.valueUsd < minUsd) continue;

    const customOverride = params.customAvgPriceOverrides?.[tok.key];
    const hist = histMap.get(tok.symbol.toUpperCase());
    const histAvg = hist && hist.qty > 0 ? hist.usd / hist.qty : null;

    let avgBuyPriceUsd = tok.priceUsd;
    let isEstimatedCostBasis = true;

    if (typeof customOverride === 'number' && Number.isFinite(customOverride) && customOverride > 0) {
      avgBuyPriceUsd = customOverride;
      isEstimatedCostBasis = false;
    } else if (histAvg !== null && Number.isFinite(histAvg) && histAvg > 0) {
      avgBuyPriceUsd = Number(histAvg.toFixed(6));
      isEstimatedCostBasis = false;
    }

    const costBasisUsd = tok.quantity * avgBuyPriceUsd;
    const pnlUsd = Number((tok.valueUsd - costBasisUsd).toFixed(2));
    const pnlPct =
      costBasisUsd > 0 ? Number((((tok.valueUsd - costBasisUsd) / costBasisUsd) * 100).toFixed(2)) : 0;

    out.push({
      ...tok,
      avgBuyPriceUsd,
      isEstimatedCostBasis,
      pnlUsd,
      pnlPct,
    });
  }

  out.sort((a, b) => b.valueUsd - a.valueUsd);
  return out;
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

async function evmRpcCall(
  rpcs: readonly string[],
  method: string,
  params: unknown[],
): Promise<{ result: string | null; rpcUsed: string | null }> {
  for (const rpc of rpcs) {
    const res = await fetchJsonTimeout<{ result?: string; error?: unknown }>(rpc, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    if (res && !res.error && typeof res.result === 'string' && res.result.startsWith('0x')) {
      return { result: res.result, rpcUsed: rpc };
    }
  }
  return { result: null, rpcUsed: null };
}

/**
 * Phase 7 — live, read-only Aave V3 (Arbitrum) account read, 1:1 with DeFi Saver:
 * Pool.getUserAccountData(user) + aToken / variable-debt token addresses resolved via Pool.getReserveData(asset),
 * then balanceOf(user) for aArbWBTC, aArbWstETH and the USDC / USDC.e variable debt. No signing, no tx.
 */
export async function readAaveV3ArbitrumAccount(
  address: string,
  syncedAt: string,
  readFrom: 'SMART_WALLET' | 'MAIN_ARBITRUM',
): Promise<DefiSaverOnChainData | null> {
  const arg = encodeAddressArg(address);
  const call = (to: string, data: string) => evmRpcCall(ARBITRUM_PUBLIC_RPCS, 'eth_call', [{ to, data }, 'latest']);
  const reserve = (asset: string) => call(ARBITRUM_AAVE_V3_POOL, `0x35ea6a75${encodeAddressArg(asset)}`);
  const [acctRes, rWbtc, rWst, rUsdc, rUsdce] = await Promise.all([
    call(ARBITRUM_AAVE_V3_POOL, `0xbf92857c${arg}`),
    reserve(ARBITRUM_ASSET_WBTC),
    reserve(ARBITRUM_ASSET_WSTETH),
    reserve(ARBITRUM_ASSET_USDC),
    reserve(ARBITRUM_ASSET_USDC_E),
  ]);
  if (!acctRes.rpcUsed || !acctRes.result) return null;
  const tWbtc = decodeReserveTokens(rWbtc.result);
  const tWst = decodeReserveTokens(rWst.result);
  const tUsdc = decodeReserveTokens(rUsdc.result);
  const tUsdce = decodeReserveTokens(rUsdce.result);
  const bal = (token: string | undefined) => (token ? call(token, `0x70a08231${arg}`) : Promise.resolve({ result: null, rpcUsed: null }));
  const [aWbtcRes, aWstRes, dUsdcRes, dUsdceRes] = await Promise.all([
    bal(tWbtc?.aToken),
    bal(tWst?.aToken),
    bal(tUsdc?.variableDebtToken),
    bal(tUsdce?.variableDebtToken),
  ]);
  const decoded = parseAaveUserAccountDataHex(acctRes.result);
  const clean = acctRes.result.slice(2);
  const hfExact = clean.length >= 64 * 6 ? decodeHealthFactor(BigInt('0x' + clean.slice(5 * 64, 6 * 64))) : null;
  const collateralWbtc = Number(parseErc20Uint256Hex(aWbtcRes.result ?? undefined, 8).toFixed(8));
  const collateralWstEth = Number(parseErc20Uint256Hex(aWstRes.result ?? undefined, 18).toFixed(8));
  const debtUsdc = Number(
    (parseErc20Uint256Hex(dUsdcRes.result ?? undefined, 6) + parseErc20Uint256Hex(dUsdceRes.result ?? undefined, 6)).toFixed(2),
  );
  return {
    walletAddress: address,
    collateralWbtc,
    collateralWstEth,
    collateralUsd: decoded?.totalCollateralUsd ?? 0,
    debtUsdc: debtUsdc > 0 ? debtUsdc : (decoded?.totalDebtUsd ?? 0),
    debtUsd: decoded?.totalDebtUsd ?? debtUsdc,
    currentLtvPct: decoded?.currentLtvPct ?? 0,
    collateralRatioPct: decoded?.collateralRatioPct ?? null,
    healthFactor: decoded?.healthFactor ?? null,
    healthFactorExact: (decoded?.totalDebtUsd ?? 0) > 0.01 ? hfExact : null,
    liquidationThresholdPct: decoded?.liquidationThresholdPct ?? 0,
    totalCollateralBaseUsd: decoded?.totalCollateralUsd ?? 0,
    totalDebtBaseUsd: decoded?.totalDebtUsd ?? 0,
    readFrom,
    syncedAt,
  };
}

async function solanaRpcCall<T>(
  method: string,
  params: unknown[],
): Promise<{ result: T | null; rpcUsed: string | null; errors: string[] }> {
  const errors: string[] = [];
  for (const rpc of solanaRpcList()) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const r = await fetch(rpc, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
      });
      const j = (await r.json().catch(() => null)) as { result?: T; error?: { message?: string } } | null;
      if (r.ok && j && !j.error && j.result !== undefined) return { result: j.result, rpcUsed: rpc, errors };
      errors.push(`${rpcHost(rpc)}: ${j?.error?.message ?? `HTTP ${r.status}`}`);
    } catch (e) {
      errors.push(`${rpcHost(rpc)}: ${controller.signal.aborted ? 'timeout 6 s' : 'sieť / CORS'}`);
    } finally {
      clearTimeout(timer);
    }
  }
  return { result: null, rpcUsed: null, errors };
}

/**
 * Enriches unknown Solana mints or EVM tokens with live USD price, 24h change, market cap & logo
 * via free public DexScreener / Jupiter / CoinGecko APIs (zero paid API keys).
 */
async function enrichSolanaUnknownMints(
  unknownMints: Array<{ mint: string; quantity: number; program: 'SPL' | 'TOKEN_2022' }>,
): Promise<DiscoveredWalletToken[]> {
  if (unknownMints.length === 0) return [];
  const slice = unknownMints.slice(0, 25);
  const mintList = slice.map((m) => m.mint).join(',');

  // Parallel DexScreener (price, 24h%, mcap, name, symbol, logo) + Jupiter Price v2
  const [dexRes, jupRes] = await Promise.all([
    fetchJsonTimeout<{
      pairs?: Array<{
        baseToken?: { address?: string; symbol?: string; name?: string };
        priceUsd?: string;
        priceChange?: { h24?: number };
        marketCap?: number;
        fdv?: number;
        liquidity?: { usd?: number };
        info?: { imageUrl?: string };
      }>;
    }>(`https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(mintList)}`, undefined, 5000),
    fetchJsonTimeout<{
      data?: Record<string, { price?: string }>;
    }>(`https://api.jup.ag/price/v2?ids=${encodeURIComponent(mintList)}`, undefined, 4500),
  ]);

  // Pick highest-liquidity DexScreener pair per mint
  const bestPairByMint = new Map<
    string,
    {
      symbol: string;
      name: string;
      priceUsd: number;
      change24hPct: number | null;
      marketCapUsd: number | null;
      logoUrl: string | null;
      liq: number;
    }
  >();

  for (const pair of dexRes?.pairs ?? []) {
    const addr = pair.baseToken?.address;
    if (!addr) continue;
    const price = Number(pair.priceUsd ?? 0);
    const liq = Number(pair.liquidity?.usd ?? 0);
    const prev = bestPairByMint.get(addr);
    if (!prev || liq > prev.liq) {
      bestPairByMint.set(addr, {
        symbol: pair.baseToken?.symbol?.trim() || addr.slice(0, 5),
        name: pair.baseToken?.name?.trim() || pair.baseToken?.symbol?.trim() || addr.slice(0, 8),
        priceUsd: Number.isFinite(price) ? price : 0,
        change24hPct:
          typeof pair.priceChange?.h24 === 'number' && Number.isFinite(pair.priceChange.h24)
            ? Number(pair.priceChange.h24.toFixed(2))
            : null,
        marketCapUsd:
          typeof pair.marketCap === 'number' && pair.marketCap > 0
            ? pair.marketCap
            : typeof pair.fdv === 'number' && pair.fdv > 0
              ? pair.fdv
              : null,
        logoUrl: pair.info?.imageUrl ?? null,
        liq,
      });
    }
  }

  const out: DiscoveredWalletToken[] = [];
  for (const item of slice) {
    const meta = bestPairByMint.get(item.mint);
    const jupPx = Number(jupRes?.data?.[item.mint]?.price ?? 0);
    const priceUsd = meta && meta.priceUsd > 0 ? meta.priceUsd : Number.isFinite(jupPx) ? jupPx : 0;
    const valueUsd = Number((item.quantity * priceUsd).toFixed(2));
    if (valueUsd < 1.0) continue;

    out.push({
      key: `SOLANA:${item.mint}`,
      symbol: meta?.symbol || item.mint.slice(0, 5).toUpperCase(),
      name: meta?.name || `Solana Token (${item.mint.slice(0, 6)}…)`,
      network: 'SOLANA',
      walletType: 'SOLANA',
      mintOrAddress: item.mint,
      quantity: item.quantity,
      priceUsd,
      valueUsd,
      change24hPct: meta?.change24hPct ?? null,
      marketCapUsd: meta?.marketCapUsd ?? null,
      logoUrl: meta?.logoUrl ?? null,
      program: item.program,
    });
  }
  return out;
}

const COINGECKO_ID_BY_SYMBOL: Record<string, string> = {
  ETH: 'ethereum',
  BTC: 'bitcoin',
  CBBTC: 'coinbase-wrapped-btc',
  WSTETH: 'wrapped-steth',
  AAVE: 'aave',
  LINK: 'chainlink',
  PENDLE: 'pendle',
  UNI: 'uniswap',
  ARB: 'arbitrum',
  USDC: 'usd-coin',
  USDT: 'tether',
  SUSDS: 'susds',
  SOL: 'solana',
};

async function fetchSimpleTokenQuotes(
  symbols: string[],
): Promise<Record<string, { priceUsd: number; change24hPct: number | null; marketCapUsd: number | null }>> {
  const ids = Array.from(
    new Set(symbols.map((s) => COINGECKO_ID_BY_SYMBOL[s.toUpperCase()]).filter(Boolean)),
  );
  if (ids.length === 0) return {};

  const json = await fetchJsonTimeout<
    Record<string, { usd?: number; usd_24h_change?: number; usd_market_cap?: number }>
  >(
    `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids.join(','))}&vs_currencies=usd&include_24hr_change=true&include_market_cap=true`,
    undefined,
    5000,
  );
  if (!json) return {};

  const out: Record<string, { priceUsd: number; change24hPct: number | null; marketCapUsd: number | null }> = {};
  for (const sym of symbols) {
    const id = COINGECKO_ID_BY_SYMBOL[sym.toUpperCase()];
    const row = id ? json[id] : undefined;
    if (row && typeof row.usd === 'number' && row.usd > 0) {
      out[sym.toUpperCase()] = {
        priceUsd: row.usd,
        change24hPct:
          typeof row.usd_24h_change === 'number' ? Number(row.usd_24h_change.toFixed(2)) : null,
        marketCapUsd: typeof row.usd_market_cap === 'number' ? row.usd_market_cap : null,
      };
    }
  }
  return out;
}

async function syncSingleWalletDirect(wallet: UserWalletRow): Promise<WalletSyncSnapshot> {
  const syncedAt = new Date().toISOString();
  const balances: WalletSyncSnapshot['balances'] = {};
  const discoveredTokens: DiscoveredWalletToken[] = [];

  const check = validatePublicWalletAddress(wallet.wallet_type, wallet.address);
  if (!check.valid) {
    return {
      balances: {},
      discoveredTokens: [],
      syncedAt,
      error: check.errorSk ?? 'Neplatná verejná adresa peňaženky.',
    };
  }

  if (wallet.wallet_type === 'ARBITRUM_EOA' || wallet.wallet_type === 'ETHEREUM_EOA') {
    const isEth = wallet.wallet_type === 'ETHEREUM_EOA';
    const rpcs = isEth ? ETHEREUM_PUBLIC_RPCS : ARBITRUM_PUBLIC_RPCS;
    const contracts = isEth ? ETHEREUM_ERC20_CONTRACTS : ARBITRUM_ERC20_CONTRACTS;
    const network: 'ETHEREUM' | 'ARBITRUM' = isEth ? 'ETHEREUM' : 'ARBITRUM';
    const arg = encodeAddressArg(wallet.address);

    const [ethRes, ...tokenResults] = await Promise.all([
      evmRpcCall(rpcs, 'eth_getBalance', [wallet.address, 'latest']),
      ...contracts.map((t) => evmRpcCall(rpcs, 'eth_call', [{ to: t.address, data: `0x70a08231${arg}` }, 'latest'])),
    ]);

    if (!ethRes.rpcUsed && tokenResults.every((r) => !r.rpcUsed)) {
      return {
        balances: {},
        discoveredTokens: [],
        rpcSource: isEth ? 'Ethereum Mainnet RPC' : 'Arbitrum One RPC',
        syncedAt,
        error: isEth
          ? 'Ethereum Mainnet RPC dočasne nedostupné (publicnode / llamarpc).'
          : 'Arbitrum One RPC dočasne nedostupné.',
      };
    }

    const foundNonZero: Array<{ symbol: string; name: string; address: string; quantity: number; program: 'NATIVE' | 'ERC20' }> = [];
    const ethBal = parseErc20Uint256Hex(ethRes.result ?? undefined, 18);
    if (ethBal > 0) {
      balances.ETH = Number(ethBal.toFixed(6));
      foundNonZero.push({ symbol: 'ETH', name: 'Ethereum', address: 'native', quantity: balances.ETH, program: 'NATIVE' });
    }
    contracts.forEach((t, idx) => {
      const val = parseErc20Uint256Hex(tokenResults[idx]?.result ?? undefined, t.decimals);
      if (val > 0) {
        const rounded = Number(val.toFixed(8));
        balances[t.symbol] = rounded;
        foundNonZero.push({ symbol: t.symbol, name: t.name, address: t.address, quantity: rounded, program: 'ERC20' });
      }
    });

    if (foundNonZero.length > 0) {
      const quotes = await fetchSimpleTokenQuotes(foundNonZero.map((x) => x.symbol));
      for (const item of foundNonZero) {
        const q = quotes[item.symbol.toUpperCase()];
        const priceUsd = q?.priceUsd ?? (item.symbol === 'USDC' || item.symbol === 'USDT' ? 1 : 0);
        const valueUsd = Number((item.quantity * priceUsd).toFixed(2));
        if (valueUsd >= 1.0) {
          discoveredTokens.push({
            key: `${network}:${item.address === 'native' ? item.symbol : item.address.toLowerCase()}`,
            symbol: item.symbol,
            name: item.name,
            network,
            walletType: wallet.wallet_type,
            mintOrAddress: item.address,
            quantity: item.quantity,
            priceUsd,
            valueUsd,
            change24hPct: q?.change24hPct ?? null,
            marketCapUsd: q?.marketCapUsd ?? null,
            logoUrl: null,
            program: item.program,
          });
        }
      }
    }

    // Phase 7: Aave V3 is also read from the main Arbitrum address (used when no DeFi Saver Smart Wallet is set)
    let defiSaver: DefiSaverOnChainData | null = null;
    if (!isEth) {
      defiSaver = await readAaveV3ArbitrumAccount(wallet.address, syncedAt, 'MAIN_ARBITRUM').catch(() => null);
      if (defiSaver && !(defiSaver.totalCollateralBaseUsd! > 0)) defiSaver = null;
      if (defiSaver) {
        if (defiSaver.collateralWbtc > 0) balances.BTC = Number(((balances.BTC ?? 0) + defiSaver.collateralWbtc).toFixed(8));
        if ((defiSaver.collateralWstEth ?? 0) > 0) balances.wstETH = Number(((balances.wstETH ?? 0) + defiSaver.collateralWstEth!).toFixed(8));
      }
    }

    return {
      balances,
      discoveredTokens,
      ...(defiSaver ? { defiSaver } : {}),
      rpcSource: isEth ? 'Ethereum Mainnet RPC' : 'Arbitrum One RPC',
      syncedAt,
      error: null,
    };
  }

  if (wallet.wallet_type === 'DEFI_SAVER_ARBITRUM') {
    const defiSaver = await readAaveV3ArbitrumAccount(wallet.address, syncedAt, 'SMART_WALLET');
    if (!defiSaver) {
      return {
        balances: {},
        discoveredTokens: [],
        rpcSource: 'Arbitrum Aave V3 Pool',
        syncedAt,
        error: 'Arbitrum Aave V3 RPC dočasne nedostupné.',
      };
    }
    if (defiSaver.collateralWbtc > 0) balances.BTC = defiSaver.collateralWbtc;
    if ((defiSaver.collateralWstEth ?? 0) > 0) balances.wstETH = defiSaver.collateralWstEth;
    return { balances, discoveredTokens: [], defiSaver, rpcSource: 'Arbitrum Aave V3 Pool', syncedAt, error: null };
  }

  if (wallet.wallet_type === 'SOLANA') {
    const [balRes, splRes, token2022Res] = await Promise.all([
      solanaRpcCall<{ value?: number }>('getBalance', [wallet.address]),
      solanaRpcCall<{ value?: SolanaParsedTokenAccount[] }>('getTokenAccountsByOwner', [
        wallet.address,
        { programId: SOLANA_SPL_TOKEN_PROGRAM_ID },
        { encoding: 'jsonParsed' },
      ]),
      solanaRpcCall<{ value?: SolanaParsedTokenAccount[] }>('getTokenAccountsByOwner', [
        wallet.address,
        { programId: SOLANA_TOKEN_2022_PROGRAM_ID },
        { encoding: 'jsonParsed' },
      ]),
    ]);

    // Phase 8: indexed token calls are blocked on most free nodes → Jupiter Ultra holdings fallback (free, CORS)
    let splRows = splRes.result?.value ?? null;
    let t22Rows = token2022Res.result?.value ?? null;
    let tokenSource = splRes.rpcUsed ? rpcHost(splRes.rpcUsed) : null;
    let lamportsFallback: number | null = null;
    if (splRows === null || t22Rows === null) {
      const jup = await fetchJsonTimeout<unknown>(`https://lite-api.jup.ag/ultra/v1/holdings/${wallet.address}`, undefined, 8000);
      if (jup) {
        const conv = jupiterHoldingsToAccounts(jup);
        splRows = splRows ?? conv.spl;
        t22Rows = t22Rows ?? conv.t22;
        lamportsFallback = conv.lamports;
        tokenSource = 'Jupiter Ultra holdings (fallback)';
      }
    }

    if (!balRes.rpcUsed && splRows === null && lamportsFallback === null) {
      const why = [...new Set([...balRes.errors, ...splRes.errors])].slice(0, 4).join(' · ');
      return {
        balances: {},
        discoveredTokens: [],
        rpcSource: 'Solana RPC Fallback',
        syncedAt,
        error: `Solana sync zlyhal — ${why || 'žiadne RPC neodpovedalo'}. Tip: vlož vlastné Solana RPC (napr. Helius free) v Nastaveniach.`,
      };
    }

    const lamports = balRes.result?.value ?? lamportsFallback ?? 0;
    if (lamports > 0) balances.SOL = Number((lamports / 1e9).toFixed(6));

    const parsed = parseSolanaDualProgramAccounts(splRows ?? [], t22Rows ?? []);
    Object.assign(balances, parsed.knownBalances);
    const tokenError =
      splRows === null
        ? `SPL tokeny nenačítané — ${[...new Set(splRes.errors)].slice(0, 3).join(' · ')}. Vlož vlastné Solana RPC (napr. Helius) v Nastaveniach.`
        : null;

    const enrichedUnknown = await enrichSolanaUnknownMints(parsed.unknownMints);
    discoveredTokens.push(...enrichedUnknown);

    // Also include SOL / USDC / USDT as discoverable if >= $1.00
    const nativeSymbols: Array<{ sym: string; name: string; qty: number; mint: string }> = [];
    if ((balances.SOL ?? 0) > 0) nativeSymbols.push({ sym: 'SOL', name: 'Solana', qty: balances.SOL!, mint: 'So11111111111111111111111111111111111111112' });
    if ((balances.USDC ?? 0) > 0) nativeSymbols.push({ sym: 'USDC', name: 'USD Coin (Solana)', qty: balances.USDC!, mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' });
    if ((balances.USDT ?? 0) > 0) nativeSymbols.push({ sym: 'USDT', name: 'Tether USD (Solana)', qty: balances.USDT!, mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' });
    if (nativeSymbols.length > 0) {
      const quotes = await fetchSimpleTokenQuotes(nativeSymbols.map((n) => n.sym));
      for (const n of nativeSymbols) {
        const q = quotes[n.sym];
        const px = q?.priceUsd ?? (n.sym === 'USDC' || n.sym === 'USDT' ? 1 : 0);
        const val = Number((n.qty * px).toFixed(2));
        if (val >= 1.0) {
          discoveredTokens.push({
            key: `SOLANA:${n.mint}`,
            symbol: n.sym,
            name: n.name,
            network: 'SOLANA',
            walletType: 'SOLANA',
            mintOrAddress: n.mint,
            quantity: n.qty,
            priceUsd: px,
            valueUsd: val,
            change24hPct: q?.change24hPct ?? null,
            marketCapUsd: q?.marketCapUsd ?? null,
            logoUrl: null,
            program: n.sym === 'SOL' ? 'NATIVE' : 'SPL',
          });
        }
      }
    }

    return {
      balances,
      discoveredTokens,
      rpcSource: [balRes.rpcUsed ? rpcHost(balRes.rpcUsed) : null, tokenSource ? `tokeny: ${tokenSource}` : null].filter(Boolean).join(' · ') || 'Solana Mainnet RPC',
      syncedAt,
      error: tokenError,
    };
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
    discoveredTokens: [],
    rpcSource: 'Mempool.space API',
    syncedAt,
    error: mempool ? null : 'Mempool.space API dočasne nedostupné alebo neplatná BTC adresa.',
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
      for (const item of (
        data as { wallets: Array<{ id: string; last_synced_at: string; last_sync_snapshot: WalletSyncSnapshot }> }
      ).wallets) {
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
  return wallets.map((w, idx) => {
    const fresh = snapshots[idx];
    const prev = w.last_sync_snapshot;
    const isEmptyTransientFailure =
      Boolean(fresh.error) &&
      Object.keys(fresh.balances ?? {}).length === 0 &&
      (fresh.discoveredTokens?.length ?? 0) === 0;
    const mergedSnapshot: WalletSyncSnapshot =
      isEmptyTransientFailure && prev
        ? {
            ...(prev as WalletSyncSnapshot),
            rpcSource: fresh.rpcSource ?? (prev as WalletSyncSnapshot).rpcSource,
            error: fresh.error,
            syncedAt: fresh.syncedAt,
          }
        : fresh;
    return {
      ...w,
      last_synced_at: mergedSnapshot.syncedAt,
      last_sync_snapshot: mergedSnapshot,
    };
  });
}
