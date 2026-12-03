import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, resolveAuthContext } from '../_shared/cron-auth.ts';

type WalletType = 'ARBITRUM_EOA' | 'DEFI_SAVER_ARBITRUM' | 'SOLANA' | 'BTC_ADDRESS';

interface WalletInput {
  id: string;
  label: string;
  wallet_type: WalletType;
  address: string;
}

const ARBITRUM_AAVE_V3_POOL = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
const ARBITRUM_AAVE_A_WBTC = '0x078f358208685046a11C85e8ad32895DED33A249';
const ARBITRUM_AAVE_VAR_DEBT_USDC = '0xf611aEb5013fD2c0511c9CD55c7dc5C1140741A6';
const ARBITRUM_AAVE_VAR_DEBT_USDC_E = '0xFCCf3cAbbe80101232d343252614b6A3eE81C989';

const ARBITRUM_ERC20_CONTRACTS: ReadonlyArray<{ symbol: string; address: string; decimals: number }> = [
  { symbol: 'BTC', address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', decimals: 8 }, // WBTC
  { symbol: 'wstETH', address: '0x5979D7b546E38E414F7E9822514be443A4800529', decimals: 18 },
  { symbol: 'AAVE', address: '0xba5DdD1f9d7F570dc94a51479a000E3BCE967196', decimals: 18 },
  { symbol: 'LINK', address: '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4', decimals: 18 },
  { symbol: 'PENDLE', address: '0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8', decimals: 18 },
  { symbol: 'UNI', address: '0xFa7F8980b0f1E64A2062791cc3b0871572f1F7f0', decimals: 18 },
  { symbol: 'USDC', address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
  { symbol: 'sUSDS', address: '0xddb46999f8891663a8f2828d25298f70416d7610', decimals: 18 },
];

const SOLANA_SPL_MINTS: ReadonlyArray<{ symbol: string; mint: string }> = [
  { symbol: 'USDC', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
  { symbol: 'RENDER', mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof' },
  { symbol: 'MSTRx', mint: 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ' },
  { symbol: 'GLDx', mint: 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re' },
  { symbol: 'SPYx', mint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W' },
  { symbol: 'BRK.Bx', mint: 'Xs6B6zawENwAbWVi7w92rjazLuAr5Az59qgWKcNb45x' },
];

function isPublicAddressSafe(walletType: WalletType, addr: string): boolean {
  const s = String(addr ?? '').trim();
  if (!s) return false;
  if (s.split(/\s+/).length >= 3) return false; // seed phrase block
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(s)) return false; // 64-hex private key block
  if (/^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(s)) return false; // WIF private key block
  if (walletType === 'ARBITRUM_EOA' || walletType === 'DEFI_SAVER_ARBITRUM') {
    return /^0x[0-9a-fA-F]{40}$/.test(s);
  }
  if (walletType === 'SOLANA') {
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
  }
  if (walletType === 'BTC_ADDRESS') {
    return /^(bc1)[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{25,87}$/i.test(s) || /^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(s);
  }
  return false;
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

async function syncWallet(w: WalletInput) {
  const syncedAt = new Date().toISOString();
  const balances: Record<string, number> = {};

  if (!isPublicAddressSafe(w.wallet_type, w.address)) {
    return {
      id: w.id,
      last_synced_at: syncedAt,
      last_sync_snapshot: {
        balances: {},
        error: 'Neplatná verejná adresa — súkromné kľúče a seed frázy sú blokované.',
        syncedAt,
      },
    };
  }

  if (w.wallet_type === 'ARBITRUM_EOA') {
    const arg = encodeAddrArg(w.address);
    const [ethRes, ...erc20Res] = await Promise.all([
      fetchJsonTimeout<{ result?: string }>('https://arb1.arbitrum.io/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [w.address, 'latest'] }),
      }),
      ...ARBITRUM_ERC20_CONTRACTS.map((c) => arbEthCall(c.address, `0x70a08231${arg}`)),
    ]);
    const ethBal = parseUint256Hex(ethRes?.result, 18);
    if (ethBal > 0) balances.ETH = Number(ethBal.toFixed(6));
    ARBITRUM_ERC20_CONTRACTS.forEach((c, i) => {
      const val = parseUint256Hex(erc20Res[i] ?? undefined, c.decimals);
      if (val > 0) balances[c.symbol] = Number(val.toFixed(8));
    });
    return {
      id: w.id,
      last_synced_at: syncedAt,
      last_sync_snapshot: { balances, rpcSource: 'Arbitrum One RPC', syncedAt, error: null },
    };
  }

  if (w.wallet_type === 'DEFI_SAVER_ARBITRUM') {
    const arg = encodeAddrArg(w.address);
    const [acctHex, aWbtcHex, debtUsdcHex, debtUsdceHex] = await Promise.all([
      arbEthCall(ARBITRUM_AAVE_V3_POOL, `0xbf92857c${arg}`),
      arbEthCall(ARBITRUM_AAVE_A_WBTC, `0x70a08231${arg}`),
      arbEthCall(ARBITRUM_AAVE_VAR_DEBT_USDC, `0x70a08231${arg}`),
      arbEthCall(ARBITRUM_AAVE_VAR_DEBT_USDC_E, `0x70a08231${arg}`),
    ]);
    const decoded = acctHex ? decodeAaveAccountData(acctHex) : null;
    const collateralWbtc = Number(parseUint256Hex(aWbtcHex ?? undefined, 8).toFixed(8));
    const debtUsdc = Number(
      (
        parseUint256Hex(debtUsdcHex ?? undefined, 6) +
        parseUint256Hex(debtUsdceHex ?? undefined, 6)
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
        defiSaver,
        rpcSource: 'Arbitrum Aave V3 Pool',
        syncedAt,
        error: null,
      },
    };
  }

  if (w.wallet_type === 'SOLANA') {
    const rpc = 'https://api.mainnet-beta.solana.com';
    const [balRes, splRes] = await Promise.all([
      fetchJsonTimeout<{ result?: { value?: number } }>(rpc, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [w.address] }),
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
            w.address,
            { programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' },
            { encoding: 'jsonParsed' },
          ],
        }),
      }),
    ]);

    const sol = (balRes?.result?.value ?? 0) / 1e9;
    if (sol > 0) balances.SOL = Number(sol.toFixed(6));
    const mintMap = new Map(SOLANA_SPL_MINTS.map((m) => [m.mint, m.symbol]));
    for (const row of splRes?.result?.value ?? []) {
      const info = row.account?.data?.parsed?.info;
      const sym = info?.mint ? mintMap.get(info.mint) : undefined;
      const amt = Number(info?.tokenAmount?.uiAmount ?? 0);
      if (sym && amt > 0) balances[sym] = Number(((balances[sym] ?? 0) + amt).toFixed(8));
    }
    return {
      id: w.id,
      last_synced_at: syncedAt,
      last_sync_snapshot: { balances, rpcSource: 'Solana Mainnet RPC', syncedAt, error: null },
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
      rpcSource: 'Mempool.space API',
      syncedAt,
      error: mempool ? null : 'Mempool.space API dočasne nedostupné',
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
