/**
 * Read-only public DEX quote adapters (CoW Swap Arbitrum One & Jupiter Solana v6)
 * plus optional Hyperliquid Testnet MarketBrief reader (`defai:market_brief`).
 * Zero master private keys, zero mock prices, strict 5s network timeouts.
 */

export type QuoteVenue = 'COW_SWAP' | 'JUPITER';

export interface LiveExecutionQuote {
  venue: QuoteVenue;
  network: 'Arbitrum One' | 'Solana';
  symbol: string;
  orderKind: 'MARKET' | 'LIMIT_7D';
  sellUsd: number;
  estimatedBuyUnits: number | null;
  slippagePct: number | null;
  quoteStatus: 'OK' | 'UNAVAILABLE';
  noteSk: string;
}

export interface HyperliquidMarketBrief {
  source: string;
  regime?: string;
  bias?: 'LONG' | 'SHORT' | 'NEUTRAL';
  confidence?: number;
  updatedAt?: string;
  note?: string;
}

const QUOTE_TIMEOUT_MS = 5000;

export const ARBITRUM_COW_TOKENS: Record<string, { address: string; decimals: number }> = {
  USDC: { address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
  WBTC: { address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', decimals: 8 },
  BTC: { address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', decimals: 8 },
  wstETH: { address: '0x5979D7b546E38E414F7E9822514be443A4800529', decimals: 18 },
  AAVE: { address: '0xba5DdD1f9d7F570dc94a51479a000E3BCE967196', decimals: 18 },
  LINK: { address: '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4', decimals: 18 },
  PENDLE: { address: '0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8', decimals: 18 },
};

export const SOLANA_JUPITER_MINTS: Record<string, { mint: string; decimals: number }> = {
  USDC: { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 },
  SOL: { mint: 'So11111111111111111111111111111111111111112', decimals: 9 },
  RENDER: { mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof', decimals: 8 },
};

export async function fetchCowSwapArbitrumQuote(params: {
  symbol: string;
  sellUsd: number;
  oraclePriceUsd: number;
  orderKind: 'MARKET' | 'LIMIT_7D';
  fromAddress?: string;
}): Promise<LiveExecutionQuote> {
  const token = ARBITRUM_COW_TOKENS[params.symbol];
  if (!token || params.sellUsd <= 0 || params.oraclePriceUsd <= 0) {
    return {
      venue: 'COW_SWAP',
      network: 'Arbitrum One',
      symbol: params.symbol,
      orderKind: params.orderKind,
      sellUsd: params.sellUsd,
      estimatedBuyUnits: null,
      slippagePct: null,
      quoteStatus: 'UNAVAILABLE',
      noteSk: 'Token alebo živá oracle cena nie je dostupná pre CoW Swap quote.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUOTE_TIMEOUT_MS);
  try {
    const sellAmountBeforeFee = String(Math.round(params.sellUsd * 1e6));
    const from =
      params.fromAddress && /^0x[a-fA-F0-9]{40}$/.test(params.fromAddress)
        ? params.fromAddress
        : '0x000000000000000000000000000000000000dEaD';

    const res = await fetch('https://api.cow.fi/arbitrum_one/api/v1/quote', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sellToken: ARBITRUM_COW_TOKENS.USDC.address,
        buyToken: token.address,
        from,
        kind: 'sell',
        sellAmountBeforeFee,
      }),
    });

    if (!res.ok) {
      return {
        venue: 'COW_SWAP',
        network: 'Arbitrum One',
        symbol: params.symbol,
        orderKind: params.orderKind,
        sellUsd: params.sellUsd,
        estimatedBuyUnits: null,
        slippagePct: null,
        quoteStatus: 'UNAVAILABLE',
        noteSk: `CoW Swap API vrátilo HTTP ${res.status}.`,
      };
    }

    const data = (await res.json()) as { quote?: { buyAmount?: string } };
    const buyRaw = Number(data?.quote?.buyAmount ?? 0);
    if (!Number.isFinite(buyRaw) || buyRaw <= 0) {
      return {
        venue: 'COW_SWAP',
        network: 'Arbitrum One',
        symbol: params.symbol,
        orderKind: params.orderKind,
        sellUsd: params.sellUsd,
        estimatedBuyUnits: null,
        slippagePct: null,
        quoteStatus: 'UNAVAILABLE',
        noteSk: 'CoW Swap nevrátilo platné množstvo výstupu.',
      };
    }

    const buyUnits = buyRaw / 10 ** token.decimals;
    const expectedUnits = params.sellUsd / params.oraclePriceUsd;
    const rawSlippage =
      expectedUnits > 0 ? Math.max(0, ((expectedUnits - buyUnits) / expectedUnits) * 100) : 0;
    const slippagePct = Number(rawSlippage.toFixed(3));

    return {
      venue: 'COW_SWAP',
      network: 'Arbitrum One',
      symbol: params.symbol,
      orderKind: params.orderKind,
      sellUsd: params.sellUsd,
      estimatedBuyUnits: Number(buyUnits.toFixed(6)),
      slippagePct,
      quoteStatus: 'OK',
      noteSk: 'Živá bezplynová MEV-free CoW Swap kotácia (Arbitrum One).',
    };
  } catch {
    return {
      venue: 'COW_SWAP',
      network: 'Arbitrum One',
      symbol: params.symbol,
      orderKind: params.orderKind,
      sellUsd: params.sellUsd,
      estimatedBuyUnits: null,
      slippagePct: null,
      quoteStatus: 'UNAVAILABLE',
      noteSk: 'CoW Swap API nedostupné alebo prekročený 5s timeout.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJupiterSolanaQuote(params: {
  symbol: string;
  sellUsd: number;
  orderKind: 'MARKET' | 'LIMIT_7D';
}): Promise<LiveExecutionQuote> {
  const token = SOLANA_JUPITER_MINTS[params.symbol];
  if (!token || params.sellUsd <= 0) {
    return {
      venue: 'JUPITER',
      network: 'Solana',
      symbol: params.symbol,
      orderKind: params.orderKind,
      sellUsd: params.sellUsd,
      estimatedBuyUnits: null,
      slippagePct: null,
      quoteStatus: 'UNAVAILABLE',
      noteSk: 'Solana token vyžaduje ručný 1-click unsigned Jupiter príkaz.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUOTE_TIMEOUT_MS);
  try {
    const amountRaw = Math.round(params.sellUsd * 1e6);
    const url =
      `https://quote-api.jup.ag/v6/quote?inputMint=${SOLANA_JUPITER_MINTS.USDC.mint}` +
      `&outputMint=${token.mint}&amount=${amountRaw}&slippageBps=50`;

    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return {
        venue: 'JUPITER',
        network: 'Solana',
        symbol: params.symbol,
        orderKind: params.orderKind,
        sellUsd: params.sellUsd,
        estimatedBuyUnits: null,
        slippagePct: null,
        quoteStatus: 'UNAVAILABLE',
        noteSk: `Jupiter API vrátilo HTTP ${res.status}.`,
      };
    }

    const data = (await res.json()) as { outAmount?: string; priceImpactPct?: string };
    const outRaw = Number(data?.outAmount ?? 0);
    if (!Number.isFinite(outRaw) || outRaw <= 0) {
      return {
        venue: 'JUPITER',
        network: 'Solana',
        symbol: params.symbol,
        orderKind: params.orderKind,
        sellUsd: params.sellUsd,
        estimatedBuyUnits: null,
        slippagePct: null,
        quoteStatus: 'UNAVAILABLE',
        noteSk: 'Jupiter nevrátil platné množstvo výstupu.',
      };
    }

    const buyUnits = outRaw / 10 ** token.decimals;
    const slippagePct = Number((Math.abs(Number(data?.priceImpactPct ?? 0)) * 100).toFixed(3));

    return {
      venue: 'JUPITER',
      network: 'Solana',
      symbol: params.symbol,
      orderKind: params.orderKind,
      sellUsd: params.sellUsd,
      estimatedBuyUnits: Number(buyUnits.toFixed(6)),
      slippagePct,
      quoteStatus: 'OK',
      noteSk: 'Živá Jupiter v6 kotácia na Solane (limit slippage 0,5 %).',
    };
  } catch {
    return {
      venue: 'JUPITER',
      network: 'Solana',
      symbol: params.symbol,
      orderKind: params.orderKind,
      sellUsd: params.sellUsd,
      estimatedBuyUnits: null,
      slippagePct: null,
      quoteStatus: 'UNAVAILABLE',
      noteSk: 'Jupiter API nedostupné alebo prekročený 5s timeout.',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reads optional tactical MarketBrief (`defai:market_brief`) from isolated `/strategies-swarm` layer.
 * Strictly read-only & Shadow Mode (zero mainnet execution).
 */
export function readLocalHyperliquidMarketBrief(): HyperliquidMarketBrief | null {
  try {
    const raw = window.localStorage.getItem('defai:market_brief');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HyperliquidMarketBrief>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      source: String(parsed.source ?? 'strategies-swarm / Hyperliquid Testnet'),
      regime: typeof parsed.regime === 'string' ? parsed.regime : undefined,
      bias:
        parsed.bias === 'LONG' || parsed.bias === 'SHORT' || parsed.bias === 'NEUTRAL'
          ? parsed.bias
          : 'NEUTRAL',
      confidence: typeof parsed.confidence === 'number' ? parsed.confidence : undefined,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
      note: typeof parsed.note === 'string' ? parsed.note : undefined,
    };
  } catch {
    return null;
  }
}
