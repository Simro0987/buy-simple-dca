// Phase 9 — execution networks, token whitelist and long-term holding targets.
// Addresses verified 2026-12-14: Arbitrum tokens via symbol()/decimals() eth_call on arb1.arbitrum.io (+ LI.FI /
// CoinGecko token lists for PAXG / XAUt0); Solana mints via Jupiter token API v2 (verified tag); xStocks mints via
// the official Backed registry https://api.backed.fi/api/v1/token (svm: prefixed) and the RWA universe file.

export type ExecNetwork = 'ARBITRUM' | 'SOLANA';

export const NETWORK_LABEL: Record<ExecNetwork, string> = { ARBITRUM: 'Arbitrum One', SOLANA: 'Solana' };
export const ARBITRUM_CHAIN_ID = 42161;

export interface ExecToken {
  symbol: string;
  network: ExecNetwork;
  address: string;
  decimals: number;
  /** RWA xStock (Solana) — excluded from Raydium (Solana crypto pairs only) */
  rwa?: boolean;
  /** long-term holding target */
  holdToken: string;
  holdNetwork: string;
}

const ARB = (symbol: string, address: string, decimals: number, holdToken: string, holdNetwork: string): ExecToken => ({ symbol, network: 'ARBITRUM', address, decimals, holdToken, holdNetwork });
const SOL = (symbol: string, address: string, decimals: number, holdToken: string, holdNetwork: string, rwa = false): ExecToken => ({ symbol, network: 'SOLANA', address, decimals, rwa, holdToken, holdNetwork });

export const ARBITRUM_TOKENS: Record<string, ExecToken> = {
  USDC: ARB('USDC', '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 6, 'USDC', 'Arbitrum One'),
  WBTC: ARB('WBTC', '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', 8, 'WBTC', 'Arbitrum Aave V3 / Cold'),
  wstETH: ARB('wstETH', '0x5979D7b546E38E414F7E9822514be443A4800529', 18, 'wstETH', 'Arbitrum Aave V3'),
  AAVE: ARB('AAVE', '0xba5DdD1f9d7F570dc94a51479a000E3BCE967196', 18, 'AAVE', 'Arbitrum Self-Custody'),
  LINK: ARB('LINK', '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4', 18, 'LINK', 'Arbitrum Self-Custody'),
  UNI: ARB('UNI', '0xFa7F8980b0f1E64A2062791cc3b0871572f1F7f0', 18, 'UNI', 'Arbitrum Self-Custody'),
  sUSDS: ARB('sUSDS', '0xDDb46999F8891663a8F2828d25298f70416d7610', 18, 'sUSDS', 'Arbitrum Trezor'),
  PAXG: ARB('PAXG', '0xfEb4DfC8C4Cf7Ed305bb08065D08eC6ee6728429', 18, 'PAXG', 'Arbitrum Trezor (zlato)'),
};

/** xStocks Solana mints from the Backed registry (bundled copy of public/data/rwa-universe.json at build time). */
export const XSTOCK_SOLANA_MINTS: Record<string, string> = {
  NVDAx: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
  QQQx: 'Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ',
  CRCLx: 'XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1',
  TSLAx: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB',
  GOOGLx: 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN',
  METAx: 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu',
  HOODx: 'XsvNBAYkrDRNhA7wPHQfX3ZUXZyZLdnCQDfHZ56bzpg',
  COINx: 'Xs7ZdzSHLU9ftNJsii5fCeJhoRWSC32SQGzGQtePxNu',
  MSTRx: 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ',
  AMZNx: 'Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg',
  MCDx: 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2',
  MSFTx: 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX',
  AVGOx: 'XsgSaSvNSqLTtFuyWPBhK9196Xb9Bbdyjj4fH3cPJGo',
  SPYx: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W',
  AAPLx: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp',
  GMEx: 'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc',
  STRCx: 'Xs78JED6PFZxWc2wCEPspZW9kL3Se5J7L5TChKgsidH',
  SPCXx: 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8',
  GLDx: 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re',
  INTCx: 'XshPgPdXFRWB8tP1j82rebb2Q9rPgGX37RuqzohmArM',
  PLTRx: 'XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4',
  KOx: 'XsaBXg8dU5cPM6ehmVctMkVqoiRG2ZjMo1cyBJ3AykQ',
  'BRK.Bx': 'Xs6B6zawENwAbWVi7w92rjazLuAr5Az59qgWKcNb45x',
};

export const SOLANA_TOKENS: Record<string, ExecToken> = {
  USDC: SOL('USDC', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 6, 'USDC', 'Solana'),
  SOL: SOL('SOL', 'So11111111111111111111111111111111111111112', 9, 'SOL', 'Solana Self-Custody'),
  JitoSOL: SOL('JitoSOL', 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', 9, 'JitoSOL', 'Solana Kamino / Self-Custody'),
  ...Object.fromEntries(
    Object.entries(XSTOCK_SOLANA_MINTS).map(([sym, mint]) => [sym, SOL(sym, mint, 8, sym === 'GLDx' ? 'GLDx' : `${sym}`, sym === 'GLDx' ? 'Solana Trezor (zlato)' : 'xStocks · Solana Self-Custody', true)]),
  ),
};

/** Runtime extension: new xStocks discovered by the RWA universe file (Solana mint from the Backed registry). */
const extraXstocks = new Map<string, ExecToken>();
export function registerXstockMints(list: ReadonlyArray<{ symbol: string; solanaMint: string | null }>): void {
  for (const t of list) {
    if (!t.solanaMint || SOLANA_TOKENS[t.symbol]) continue;
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t.solanaMint)) continue;
    extraXstocks.set(t.symbol, SOL(t.symbol, t.solanaMint, 8, t.symbol, 'xStocks · Solana Self-Custody', true));
  }
}

export function tokensOn(network: ExecNetwork): Record<string, ExecToken> {
  if (network === 'ARBITRUM') return ARBITRUM_TOKENS;
  return { ...SOLANA_TOKENS, ...Object.fromEntries(extraXstocks) };
}

export function findToken(network: ExecNetwork, symbol: string): ExecToken | null {
  return tokensOn(network)[symbol] ?? null;
}

const eq = (network: ExecNetwork, a: string, b: string) => (network === 'ARBITRUM' ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Address whitelist: the address must be a whitelisted token on exactly this network. */
export function isWhitelistedAddress(network: ExecNetwork, address: string): boolean {
  return Object.values(tokensOn(network)).some((t) => eq(network, t.address, address));
}

export function isWhitelistedToken(t: ExecToken): boolean {
  const known = findToken(t.network, t.symbol);
  return !!known && eq(t.network, known.address, t.address);
}

/**
 * Maps an app order (symbol + execution network) to the token actually bought on-chain.
 * BTC is bought as WBTC on Arbitrum (long-term target: BTC · Bitcoin Cold Wallet).
 */
export function resolveOrderToken(symbol: string, network: string, redirectedToSusds = false): ExecToken | null {
  if (redirectedToSusds) return ARBITRUM_TOKENS.sUSDS;
  const net = network === 'SOLANA' ? 'SOLANA' : network === 'ARBITRUM' ? 'ARBITRUM' : null;
  if (symbol === 'BTC' && net !== 'SOLANA') return { ...ARBITRUM_TOKENS.WBTC, holdToken: 'BTC', holdNetwork: 'Bitcoin Cold Wallet' };
  if (!net) {
    // other networks (HyperEVM / NEAR): route by the token's home chain when whitelisted
    return ARBITRUM_TOKENS[symbol] ?? SOLANA_TOKENS[symbol] ?? extraXstocks.get(symbol) ?? null;
  }
  const t = findToken(net, symbol);
  if (t) return t;
  if (symbol.endsWith('x')) return extraXstocks.get(symbol) ?? null;
  return null;
}

export function holdingLabel(t: ExecToken, orderSymbol?: string): string {
  if (orderSymbol === 'BTC' && !t.rwa) return 'Dlhodobé držanie: BTC · Bitcoin Cold Wallet';
  return `Dlhodobé držanie: ${t.holdToken} · ${t.holdNetwork}`;
}
