import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, resolveAuthContext } from '../_shared/cron-auth.ts';

type WalletType =
  | 'ARBITRUM_EOA'
  | 'DEFI_SAVER_ARBITRUM'
  | 'SOLANA'
  | 'ETHEREUM_EOA'
  | 'BTC_ADDRESS';

interface WalletInput {
  id: string;
  label: string;
  wallet_type: WalletType;
  address: string;
}

interface DiscoveredToken {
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
  program: 'SPL' | 'TOKEN_2022' | 'ERC20' | 'NATIVE';
}

const ARBITRUM_RPCS = [
  'https://arb1.arbitrum.io/rpc',
  'https://arbitrum-one-rpc.publicnode.com',
];

const ETHEREUM_RPCS = [
  'https://ethereum-rpc.publicnode.com',
  'https://eth.llamarpc.com',
];

const SOLANA_RPCS = [
  'https://solana-rpc.publicnode.com',
  'https://rpc.ankr.com/solana',
  'https://api.mainnet-beta.solana.com',
];

const SOLANA_SPL_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const SOLANA_TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

const ARBITRUM_AAVE_V3_POOL = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
const ARBITRUM_AAVE_A_WBTC = '0x078f358208685046a11C85e8ad32895DED33A249';
const ARBITRUM_AAVE_VAR_DEBT_USDC = '0xf611aEb5013fD2c0511c9CD55c7dc5C1140741A6';
const ARBITRUM_AAVE_VAR_DEBT_USDC_E = '0xFCCf3cAbbe80101232d343252614b6A3eE81C989';

const ARBITRUM_ERC20_CONTRACTS: ReadonlyArray<{ symbol: string; name: string; address: string; decimals: number }> = [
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

const ETHEREUM_ERC20_CONTRACTS: ReadonlyArray<{ symbol: string; name: string; address: string; decimals: number }> = [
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

const SOLANA_SPL_MINTS: ReadonlyArray<{ symbol: string; mint: string }> = [
  { symbol: 'USDC', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
  { symbol: 'USDT', mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' },
  { symbol: 'RENDER', mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof' },
  { symbol: 'MSTRx', mint: 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ' },
  { symbol: 'GLDx', mint: 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re' },
  { symbol: 'SPYx', mint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W' },
  { symbol: 'BRK.Bx', mint: 'Xs6B6zawENwAbWVi7w92rjazLuAr5Az59qgWKcNb45x' },
];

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

function validatePublicAddress(walletType: WalletType, addr: string): { ok: boolean; errorSk: string | null } {
  const s = String(addr ?? '').trim();
  if (!s) return { ok: false, errorSk: 'Prázdna adresa peňaženky.' };
  if (s.split(/\s+/).length >= 3 || (s.startsWith('[') && s.endsWith(']') && s.includes(','))) {
    return { ok: false, errorSk: 'BEZPEČNOSTNÝ BLOK: Seed frázy sú blokované.' };
  }
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(s) || /^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(s) || /^[1-9A-HJ-NP-Za-km-z]{85,90}$/.test(s)) {
    return { ok: false, errorSk: 'BEZPEČNOSTNÝ BLOK: Súkromné kľúče sú blokované.' };
  }
  if (walletType === 'ARBITRUM_EOA' || walletType === 'DEFI_SAVER_ARBITRUM' || walletType === 'ETHEREUM_EOA') {
    return /^0x[0-9a-fA-F]{40}$/.test(s)
      ? { ok: true, errorSk: null }
      : { ok: false, errorSk: 'Neplatná EVM adresa (očakáva sa 0x + 40 hex znakov).' };
  }
  if (walletType === 'SOLANA') {
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)
      ? { ok: true, errorSk: null }
      : { ok: false, errorSk: 'Neplatná verejná Solana adresa (očakáva sa 32–44 znakov Base58).' };
  }
  if (walletType === 'BTC_ADDRESS') {
    return /^(bc1)[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{25,87}$/i.test(s) || /^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(s)
      ? { ok: true, errorSk: null }
      : { ok: false, errorSk: 'Neplatná verejná BTC adresa (bc1q..., bc1p..., 1..., 3...).' };
  }
  return { ok: false, errorSk: 'Nepodporovaný typ peňaženky.' };
}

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

function encodeAddrArg(addr: string): string {
  return addr.toLowerCase().replace(/^0x/, '').padStart(64, '0');
}

function parseUint256Hex(hex: string | undefined, decimals: number): number {
  if (!hex || !hex.startsWith('0x') || hex.length < 3) return 0;
  try {
    const raw = BigInt(hex);
    if (raw <= 0n) return 0;
    return Number(raw) / 10 ** decimals;
  } catch {
    return 0;
  }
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

async function solanaRpcCall<T>(
  method: string,
  params: unknown[],
): Promise<{ result: T | null; rpcUsed: string | null }> {
  for (const rpc of SOLANA_RPCS) {
    const res = await fetchJsonTimeout<{ result?: T; error?: unknown }>(
      rpc,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      },
      6000,
    );
    if (res && !res.error && res.result !== undefined) {
      return { result: res.result, rpcUsed: rpc };
    }
  }
  return { result: null, rpcUsed: null };
}

function decodeAaveAccountData(hex: string) {
  if (!hex.startsWith('0x') || hex.length < 2 + 64 * 6) return null;
  const clean = hex.slice(2);
  const word = (i: number) => BigInt('0x' + clean.slice(i * 64, (i + 1) * 64));
  const collateralUsd = Number(word(0)) / 1e8;
  const debtUsd = Number(word(1)) / 1e8;
  const liqThresholdPct = Number(word(3)) / 100;
  const rawHf = word(5);
  const hf =
    debtUsd <= 0.01 || rawHf > BigInt('1000000000000000000000000')
      ? null
      : Number((Number(rawHf) / 1e18).toFixed(2));
  const ltvPct = collateralUsd > 0 ? Number(((debtUsd / collateralUsd) * 100).toFixed(2)) : 0;
  const collateralRatioPct = debtUsd > 0.01 ? Number(((collateralUsd / debtUsd) * 100).toFixed(1)) : null;

  return {
    collateralUsd: Number(collateralUsd.toFixed(2)),
    debtUsd: Number(debtUsd.toFixed(2)),
    currentLtvPct: ltvPct,
    collateralRatioPct,
    healthFactor: hf,
    liquidationThresholdPct: Number(liqThresholdPct.toFixed(2)),
  };
}

async function fetchSimpleQuotes(symbols: string[]) {
  const ids = Array.from(new Set(symbols.map((s) => COINGECKO_ID_BY_SYMBOL[s.toUpperCase()]).filter(Boolean)));
  if (ids.length === 0) return {} as Record<string, { priceUsd: number; change24hPct: number | null; marketCapUsd: number | null }>;
  const json = await fetchJsonTimeout<Record<string, { usd?: number; usd_24h_change?: number; usd_market_cap?: number }>>(
    `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids.join(','))}&vs_currencies=usd&include_24hr_change=true&include_market_cap=true`,
    undefined,
    5000,
  );
  const out: Record<string, { priceUsd: number; change24hPct: number | null; marketCapUsd: number | null }> = {};
  if (!json) return out;
  for (const sym of symbols) {
    const id = COINGECKO_ID_BY_SYMBOL[sym.toUpperCase()];
    const row = id ? json[id] : undefined;
    if (row && typeof row.usd === 'number' && row.usd > 0) {
      out[sym.toUpperCase()] = {
        priceUsd: row.usd,
        change24hPct: typeof row.usd_24h_change === 'number' ? Number(row.usd_24h_change.toFixed(2)) : null,
        marketCapUsd: typeof row.usd_market_cap === 'number' ? row.usd_market_cap : null,
      };
    }
  }
  return out;
}

async function enrichSolanaMints(
  unknownMints: Array<{ mint: string; quantity: number; program: 'SPL' | 'TOKEN_2022' }>,
): Promise<DiscoveredToken[]> {
  if (unknownMints.length === 0) return [];
  const slice = unknownMints.slice(0, 25);
  const mintList = slice.map((m) => m.mint).join(',');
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
    fetchJsonTimeout<{ data?: Record<string, { price?: string }> }>(
      `https://api.jup.ag/price/v2?ids=${encodeURIComponent(mintList)}`,
      undefined,
      4500,
    ),
  ]);

  const bestByMint = new Map<
    string,
    { symbol: string; name: string; priceUsd: number; change24hPct: number | null; marketCapUsd: number | null; logoUrl: string | null; liq: number }
  >();
  for (const pair of dexRes?.pairs ?? []) {
    const addr = pair.baseToken?.address;
    if (!addr) continue;
    const price = Number(pair.priceUsd ?? 0);
    const liq = Number(pair.liquidity?.usd ?? 0);
    const prev = bestByMint.get(addr);
    if (!prev || liq > prev.liq) {
      bestByMint.set(addr, {
        symbol: pair.baseToken?.symbol?.trim() || addr.slice(0, 5),
        name: pair.baseToken?.name?.trim() || pair.baseToken?.symbol?.trim() || addr.slice(0, 8),
        priceUsd: Number.isFinite(price) ? price : 0,
        change24hPct: typeof pair.priceChange?.h24 === 'number' ? Number(pair.priceChange.h24.toFixed(2)) : null,
        marketCapUsd: pair.marketCap && pair.marketCap > 0 ? pair.marketCap : pair.fdv && pair.fdv > 0 ? pair.fdv : null,
        logoUrl: pair.info?.imageUrl ?? null,
        liq,
      });
    }
  }

  const out: DiscoveredToken[] = [];
  for (const item of slice) {
    const meta = bestByMint.get(item.mint);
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

async function syncWallet(w: WalletInput) {
  const syncedAt = new Date().toISOString();
  const balances: Record<string, number> = {};
  const discoveredTokens: DiscoveredToken[] = [];

  const check = validatePublicAddress(w.wallet_type, w.address);
  if (!check.ok) {
    console.warn(`[sync-wallets-readonly] Invalid address for ${w.wallet_type}: ${check.errorSk}`);
    return {
      id: w.id,
      last_synced_at: syncedAt,
      last_sync_snapshot: {
        balances: {},
        discoveredTokens: [],
        error: check.errorSk ?? 'Neplatná verejná adresa peňaženky.',
        syncedAt,
      },
    };
  }

  if (w.wallet_type === 'ARBITRUM_EOA' || w.wallet_type === 'ETHEREUM_EOA') {
    const isEth = w.wallet_type === 'ETHEREUM_EOA';
    const rpcs = isEth ? ETHEREUM_RPCS : ARBITRUM_RPCS;
    const contracts = isEth ? ETHEREUM_ERC20_CONTRACTS : ARBITRUM_ERC20_CONTRACTS;
    const network: 'ETHEREUM' | 'ARBITRUM' = isEth ? 'ETHEREUM' : 'ARBITRUM';
    const arg = encodeAddrArg(w.address);

    const [ethRes, ...erc20Res] = await Promise.all([
      evmRpcCall(rpcs, 'eth_getBalance', [w.address, 'latest']),
      ...contracts.map((c) => evmRpcCall(rpcs, 'eth_call', [{ to: c.address, data: `0x70a08231${arg}` }, 'latest'])),
    ]);

    if (!ethRes.rpcUsed && erc20Res.every((r) => !r.rpcUsed)) {
      return {
        id: w.id,
        last_synced_at: syncedAt,
        last_sync_snapshot: {
          balances: {},
          discoveredTokens: [],
          rpcSource: isEth ? 'Ethereum Mainnet RPC' : 'Arbitrum One RPC',
          syncedAt,
          error: isEth
            ? 'Ethereum Mainnet RPC dočasne nedostupné (publicnode / llamarpc).'
            : 'Arbitrum One RPC dočasne nedostupné.',
        },
      };
    }

    const found: Array<{ symbol: string; name: string; address: string; quantity: number; program: 'NATIVE' | 'ERC20' }> = [];
    const ethBal = parseUint256Hex(ethRes.result ?? undefined, 18);
    if (ethBal > 0) {
      balances.ETH = Number(ethBal.toFixed(6));
      found.push({ symbol: 'ETH', name: 'Ethereum', address: 'native', quantity: balances.ETH, program: 'NATIVE' });
    }
    contracts.forEach((c, i) => {
      const val = parseUint256Hex(erc20Res[i]?.result ?? undefined, c.decimals);
      if (val > 0) {
        const rounded = Number(val.toFixed(8));
        balances[c.symbol] = rounded;
        found.push({ symbol: c.symbol, name: c.name, address: c.address, quantity: rounded, program: 'ERC20' });
      }
    });

    if (found.length > 0) {
      const quotes = await fetchSimpleQuotes(found.map((f) => f.symbol));
      for (const item of found) {
        const q = quotes[item.symbol.toUpperCase()];
        const priceUsd = q?.priceUsd ?? (item.symbol === 'USDC' || item.symbol === 'USDT' ? 1 : 0);
        const valueUsd = Number((item.quantity * priceUsd).toFixed(2));
        if (valueUsd >= 1.0) {
          discoveredTokens.push({
            key: `${network}:${item.address === 'native' ? item.symbol : item.address.toLowerCase()}`,
            symbol: item.symbol,
            name: item.name,
            network,
            walletType: w.wallet_type,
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

    return {
      id: w.id,
      last_synced_at: syncedAt,
      last_sync_snapshot: {
        balances,
        discoveredTokens,
        rpcSource: isEth ? 'Ethereum Mainnet RPC' : 'Arbitrum One RPC',
        syncedAt,
        error: null,
      },
    };
  }

  if (w.wallet_type === 'DEFI_SAVER_ARBITRUM') {
    const arg = encodeAddrArg(w.address);
    const [acctRes, aWbtcRes, debtUsdcRes, debtUsdceRes] = await Promise.all([
      evmRpcCall(ARBITRUM_RPCS, 'eth_call', [{ to: ARBITRUM_AAVE_V3_POOL, data: `0xbf92857c${arg}` }, 'latest']),
      evmRpcCall(ARBITRUM_RPCS, 'eth_call', [{ to: ARBITRUM_AAVE_A_WBTC, data: `0x70a08231${arg}` }, 'latest']),
      evmRpcCall(ARBITRUM_RPCS, 'eth_call', [{ to: ARBITRUM_AAVE_VAR_DEBT_USDC, data: `0x70a08231${arg}` }, 'latest']),
      evmRpcCall(ARBITRUM_RPCS, 'eth_call', [{ to: ARBITRUM_AAVE_VAR_DEBT_USDC_E, data: `0x70a08231${arg}` }, 'latest']),
    ]);
    if (!acctRes.rpcUsed && !aWbtcRes.rpcUsed) {
      return {
        id: w.id,
        last_synced_at: syncedAt,
        last_sync_snapshot: {
          balances: {},
          discoveredTokens: [],
          rpcSource: 'Arbitrum Aave V3 Pool',
          syncedAt,
          error: 'Arbitrum Aave V3 RPC dočasne nedostupné.',
        },
      };
    }

    const decoded = acctRes.result ? decodeAaveAccountData(acctRes.result) : null;
    const collateralWbtc = Number(parseUint256Hex(aWbtcRes.result ?? undefined, 8).toFixed(8));
    const debtUsdc = Number(
      (
        parseUint256Hex(debtUsdcRes.result ?? undefined, 6) +
        parseUint256Hex(debtUsdceRes.result ?? undefined, 6)
      ).toFixed(2),
    );
    if (collateralWbtc > 0) balances.BTC = collateralWbtc;

    const defiSaver = {
      walletAddress: w.address,
      collateralWbtc,
      collateralUsd: decoded?.collateralUsd ?? 0,
      debtUsdc: debtUsdc > 0 ? debtUsdc : (decoded?.debtUsd ?? 0),
      debtUsd: decoded?.debtUsd ?? debtUsdc,
      currentLtvPct: decoded?.currentLtvPct ?? 0,
      collateralRatioPct: decoded?.collateralRatioPct ?? null,
      healthFactor: decoded?.healthFactor ?? null,
      liquidationThresholdPct: decoded?.liquidationThresholdPct ?? 78,
      syncedAt,
    };

    return {
      id: w.id,
      last_synced_at: syncedAt,
      last_sync_snapshot: {
        balances,
        discoveredTokens: [],
        defiSaver,
        rpcSource: 'Arbitrum Aave V3 Pool',
        syncedAt,
        error: null,
      },
    };
  }

  if (w.wallet_type === 'SOLANA') {
    type TokenAcct = {
      account?: {
        data?: {
          parsed?: {
            info?: {
              mint?: string;
              tokenAmount?: { uiAmount?: number | null; uiAmountString?: string; amount?: string; decimals?: number };
            };
          };
        };
      };
    };

    const [balRes, splRes, token2022Res] = await Promise.all([
      solanaRpcCall<{ value?: number }>('getBalance', [w.address]),
      solanaRpcCall<{ value?: TokenAcct[] }>('getTokenAccountsByOwner', [
        w.address,
        { programId: SOLANA_SPL_TOKEN_PROGRAM_ID },
        { encoding: 'jsonParsed' },
      ]),
      solanaRpcCall<{ value?: TokenAcct[] }>('getTokenAccountsByOwner', [
        w.address,
        { programId: SOLANA_TOKEN_2022_PROGRAM_ID },
        { encoding: 'jsonParsed' },
      ]),
    ]);

    if (!balRes.rpcUsed && !splRes.rpcUsed && !token2022Res.rpcUsed) {
      console.error(`[sync-wallets-readonly] All Solana RPC endpoints failed for ${w.address}`);
      return {
        id: w.id,
        last_synced_at: syncedAt,
        last_sync_snapshot: {
          balances: {},
          discoveredTokens: [],
          rpcSource: 'Solana RPC Fallback',
          syncedAt,
          error:
            'Solana RPC uzly (PublicNode, Ankr, Mainnet-Beta) sú dočasne preťažené alebo nedostupné — skús o chvíľu.',
        },
      };
    }

    const sol = (balRes.result?.value ?? 0) / 1e9;
    if (sol > 0) balances.SOL = Number(sol.toFixed(6));

    const mintMap = new Map(SOLANA_SPL_MINTS.map((m) => [m.mint, m.symbol]));
    const unknownMap = new Map<string, { mint: string; quantity: number; program: 'SPL' | 'TOKEN_2022' }>();

    const ingest = (rows: TokenAcct[], program: 'SPL' | 'TOKEN_2022') => {
      for (const row of rows) {
        const info = row.account?.data?.parsed?.info;
        const mint = info?.mint?.trim();
        if (!mint) continue;
        const ta = info?.tokenAmount;
        let amt = Number(ta?.uiAmount ?? 0);
        if ((!Number.isFinite(amt) || amt <= 0) && ta?.uiAmountString) amt = Number(ta.uiAmountString);
        if ((!Number.isFinite(amt) || amt <= 0) && ta?.amount && typeof ta.decimals === 'number') {
          amt = Number(ta.amount) / 10 ** ta.decimals;
        }
        if (!Number.isFinite(amt) || amt <= 0) continue;

        const sym = mintMap.get(mint);
        if (sym) {
          balances[sym] = Number(((balances[sym] ?? 0) + amt).toFixed(8));
        } else {
          const prev = unknownMap.get(mint);
          unknownMap.set(mint, {
            mint,
            quantity: Number(((prev?.quantity ?? 0) + amt).toFixed(8)),
            program: prev?.program ?? program,
          });
        }
      }
    };

    ingest(splRes.result?.value ?? [], 'SPL');
    ingest(token2022Res.result?.value ?? [], 'TOKEN_2022');

    const enriched = await enrichSolanaMints(Array.from(unknownMap.values()));
    discoveredTokens.push(...enriched);

    return {
      id: w.id,
      last_synced_at: syncedAt,
      last_sync_snapshot: {
        balances,
        discoveredTokens,
        rpcSource: balRes.rpcUsed ?? splRes.rpcUsed ?? 'Solana Mainnet RPC',
        syncedAt,
        error: null,
      },
    };
  }

  // BTC_ADDRESS via Mempool.space
  const mempool = await fetchJsonTimeout<{
    chain_stats?: { funded_txo_sum?: number; spent_txo_sum?: number };
  }>(`https://mempool.space/api/address/${encodeURIComponent(w.address)}`);
  const confirmedBtc =
    Math.max(0, (mempool?.chain_stats?.funded_txo_sum ?? 0) - (mempool?.chain_stats?.spent_txo_sum ?? 0)) / 1e8;
  if (confirmedBtc > 0) balances.BTC = Number(confirmedBtc.toFixed(8));

  return {
    id: w.id,
    last_synced_at: syncedAt,
    last_sync_snapshot: {
      balances,
      discoveredTokens: [],
      rpcSource: 'Mempool.space API',
      syncedAt,
      error: mempool ? null : 'Mempool.space API dočasne nedostupné alebo neplatná BTC adresa.',
    },
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const auth = await resolveAuthContext(req);
    if (!auth.isAuthorized || !auth.userId) {
      return new Response(
        JSON.stringify({ error: 'Vyžaduje sa prihlásenie používateľa pre synchronizáciu peňaženiek.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const admin = supabaseUrl && serviceKey ? createClient(supabaseUrl, serviceKey) : null;

    let wallets: WalletInput[] = [];
    if (admin) {
      const { data } = await admin
        .from('user_wallets')
        .select('id, label, wallet_type, address')
        .eq('user_id', auth.userId);
      if (Array.isArray(data) && data.length > 0) {
        wallets = data as WalletInput[];
      }
    }

    if (wallets.length === 0 && req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      if (Array.isArray(body?.wallets)) {
        wallets = body.wallets as WalletInput[];
      }
    }

    const synced = await Promise.all(wallets.map((w) => syncWallet(w)));

    if (admin) {
      await Promise.all(
        synced.map((row) =>
          admin
            .from('user_wallets')
            .update({
              last_synced_at: row.last_synced_at,
              last_sync_snapshot: row.last_sync_snapshot,
            })
            .eq('id', row.id)
            .eq('user_id', auth.userId),
        ),
      );
    }

    return new Response(JSON.stringify({ ok: true, wallets: synced }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Chyba pri synchronizácii read-only peňaženiek',
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
