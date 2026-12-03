import { useEffect, useState } from 'react';

export interface TokenLogoProps {
  symbol: string;
  mintOrAddress?: string | null;
  logoUrl?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<TokenLogoProps['size']>, string> = {
  xs: 'w-5 h-5 text-[8px]',
  sm: 'w-7 h-7 text-[9px]',
  md: 'w-9 h-9 text-[11px]',
  lg: 'w-11 h-11 text-xs',
};

/**
 * Verified official token icon URLs (CoinGecko / TrustWallet CDN).
 * Cached in module scope so icons load instantaneously across all screens.
 */
const OFFICIAL_LOGO_BY_SYMBOL: Record<string, readonly string[]> = {
  BTC: [
    'https://assets.coingecko.com/coins/images/1/small/bitcoin.png',
    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/bitcoin/info/logo.png',
  ],
  WBTC: [
    'https://assets.coingecko.com/coins/images/7598/small/wrapped_bitcoin_wbtc.png',
    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599/logo.png',
  ],
  CBBTC: [
    'https://assets.coingecko.com/coins/images/40143/small/cbbtc.webp',
  ],
  ETH: [
    'https://assets.coingecko.com/coins/images/279/small/ethereum.png',
    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/info/logo.png',
  ],
  WETH: [
    'https://assets.coingecko.com/coins/images/2518/small/weth.png',
  ],
  WSTETH: [
    'https://assets.coingecko.com/coins/images/18834/small/wstETH.png',
    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0/logo.png',
  ],
  STETH: [
    'https://assets.coingecko.com/coins/images/13442/small/steth_logo.png',
  ],
  SOL: [
    'https://assets.coingecko.com/coins/images/4128/small/solana.png',
    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/info/logo.png',
  ],
  MSOL: [
    'https://assets.coingecko.com/coins/images/17752/small/mSOL.png',
  ],
  JITOSOL: [
    'https://assets.coingecko.com/coins/images/28046/small/JitoSOL-200.png',
  ],
  USDC: [
    'https://assets.coingecko.com/coins/images/6319/small/usdc.png',
    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48/logo.png',
  ],
  USDT: [
    'https://assets.coingecko.com/coins/images/325/small/Tether.png',
  ],
  SUSDS: [
    'https://coin-images.coingecko.com/coins/images/52721/large/sUSDS_Coin.png',
    'https://assets.coingecko.com/coins/images/39926/small/usds.webp',
  ],
  USDS: [
    'https://assets.coingecko.com/coins/images/39926/small/usds.webp',
  ],
  AAVE: [
    'https://assets.coingecko.com/coins/images/12645/small/aave-token-round.png',
    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9/logo.png',
  ],
  LINK: [
    'https://assets.coingecko.com/coins/images/877/small/chainlink-new-logo.png',
    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x514910771AF9Ca656af840dff83E8264EcF986CA/logo.png',
  ],
  PENDLE: [
    'https://assets.coingecko.com/coins/images/15069/small/Pendle_Logo_Normal-03.png',
  ],
  UNI: [
    'https://assets.coingecko.com/coins/images/12504/small/uniswap-logo.png',
  ],
  RENDER: [
    'https://assets.coingecko.com/coins/images/11636/small/rndr.png',
  ],
  ARB: [
    'https://assets.coingecko.com/coins/images/16547/small/arb.jpg',
  ],
  NEAR: [
    'https://assets.coingecko.com/coins/images/10365/small/near.jpg',
  ],
  HYPE: [
    'https://assets.coingecko.com/coins/images/50882/small/hyperliquid.jpg',
  ],
  JUP: [
    'https://assets.coingecko.com/coins/images/34188/small/jup.png',
  ],
  JTO: [
    'https://assets.coingecko.com/coins/images/33228/small/jto.png',
  ],
  PYTH: [
    'https://assets.coingecko.com/coins/images/31924/small/pyth.png',
  ],
  BONK: [
    'https://assets.coingecko.com/coins/images/28600/small/bonk.jpg',
  ],
  RAY: [
    'https://assets.coingecko.com/coins/images/13928/small/PSigc4ie_400x400.jpg',
  ],
  WIF: [
    'https://assets.coingecko.com/coins/images/33566/small/dogwifhat.jpg',
  ],
  MSTRX: [
    'https://coin-images.coingecko.com/coins/images/55631/large/Ticker_MSTR__Company_Name_MicroStrategy__size_200x200_2x.png',
    'https://www.google.com/s2/favicons?domain=strategy.com&sz=128',
  ],
  GLDX: [
    'https://coin-images.coingecko.com/coins/images/66699/large/Ticker_GLD__Company_Name_Gold__size_200x200_2x.png',
    'https://coin-images.coingecko.com/coins/images/9519/large/asset-paxg.png',
  ],
  SPYX: [
    'https://coin-images.coingecko.com/coins/images/66695/large/Ticker_SPX__Company_Name_SP500__size_200x200_2x.png',
    'https://www.google.com/s2/favicons?domain=spglobal.com&sz=128',
  ],
  QQQX: [
    'https://coin-images.coingecko.com/coins/images/66696/large/QQQx.png',
    'https://www.google.com/s2/favicons?domain=nasdaq.com&sz=128',
  ],
  'BRK.BX': [
    'https://coin-images.coingecko.com/coins/images/55599/large/Ticker_BRK.B__Company_Name_berkshire-hathaway__size_200x200_2x.png',
  ],
  CRCLX: [
    'https://www.google.com/s2/favicons?domain=circle.com&sz=128',
  ],
  HOODX: [
    'https://www.google.com/s2/favicons?domain=robinhood.com&sz=128',
  ],
  BMNR: [
    'https://www.google.com/s2/favicons?domain=bitminetech.io&sz=128',
  ],
};

const SYMBOL_ACCENT: Record<string, string> = {
  BTC: 'from-amber-500/25 to-orange-600/20 border-amber-400/35 text-amber-200',
  WBTC: 'from-amber-500/25 to-orange-600/20 border-amber-400/35 text-amber-200',
  ETH: 'from-indigo-500/25 to-sky-500/20 border-indigo-400/35 text-indigo-200',
  WSTETH: 'from-sky-500/25 to-indigo-500/20 border-sky-400/35 text-sky-200',
  SOL: 'from-purple-500/25 to-teal-400/20 border-purple-400/35 text-purple-200',
  USDC: 'from-blue-500/25 to-cyan-500/20 border-blue-400/35 text-blue-200',
  SUSDS: 'from-emerald-500/25 to-teal-500/20 border-emerald-400/35 text-emerald-200',
  AAVE: 'from-fuchsia-500/25 to-cyan-500/20 border-fuchsia-400/35 text-fuchsia-200',
  LINK: 'from-blue-600/25 to-indigo-500/20 border-blue-400/35 text-blue-200',
  PENDLE: 'from-cyan-500/25 to-emerald-500/20 border-cyan-400/35 text-cyan-200',
};

const urlListCache = new Map<string, string[]>();

/**
 * Resolves ordered official logo URL candidates for any token symbol / mint / EVM address.
 */
export function resolveTokenLogoUrls(
  symbol: string,
  mintOrAddress?: string | null,
  explicitLogoUrl?: string | null,
): string[] {
  const normSym = String(symbol ?? '').trim().toUpperCase();
  const normMint = String(mintOrAddress ?? '').trim();
  const normExplicit = String(explicitLogoUrl ?? '').trim();
  const cacheKey = `${normSym}|${normMint}|${normExplicit}`;

  const cached = urlListCache.get(cacheKey);
  if (cached) return cached;

  const candidates: string[] = [];
  if (normExplicit && /^https?:\/\//i.test(normExplicit)) {
    candidates.push(normExplicit);
  }

  const known = OFFICIAL_LOGO_BY_SYMBOL[normSym];
  if (known) candidates.push(...known);

  if (normMint) {
    if (/^0x[0-9a-fA-F]{40}$/.test(normMint)) {
      candidates.push(
        `https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/${normMint}/logo.png`,
        `https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/arbitrum/assets/${normMint}/logo.png`,
      );
    } else if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(normMint)) {
      candidates.push(
        `https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/${normMint}/logo.png`,
        `https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/${normMint}/logo.png`,
      );
    }
  }

  const deduped = Array.from(new Set(candidates));
  urlListCache.set(cacheKey, deduped);
  return deduped;
}

export function TokenLogo({
  symbol,
  mintOrAddress,
  logoUrl,
  size = 'md',
  className = '',
}: TokenLogoProps) {
  const urls = resolveTokenLogoUrls(symbol, mintOrAddress, logoUrl);
  const [urlIndex, setUrlIndex] = useState(0);

  useEffect(() => {
    setUrlIndex(0);
  }, [symbol, mintOrAddress, logoUrl]);

  const activeUrl = urls[urlIndex] ?? null;
  const normSym = String(symbol ?? '?').trim().toUpperCase();
  const accent =
    SYMBOL_ACCENT[normSym] ?? 'from-zinc-700/40 to-slate-800/60 border-white/[0.12] text-zinc-200';
  const sizeCls = SIZE_CLASSES[size];

  if (activeUrl) {
    return (
      <span
        data-testid={`token-logo-${normSym}`}
        className={`relative inline-flex items-center justify-center rounded-full bg-[#080C17] border border-white/[0.1] overflow-hidden shrink-0 ${sizeCls} ${className}`}
      >
        <img
          src={activeUrl}
          alt={`${normSym} logo`}
          loading="eager"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setUrlIndex((prev) => prev + 1)}
          className="w-full h-full object-cover"
        />
      </span>
    );
  }

  return (
    <span
      data-testid={`token-logo-fallback-${normSym}`}
      aria-label={`${normSym} token`}
      className={`inline-flex items-center justify-center rounded-full bg-gradient-to-br border font-bold tracking-tight data-value shrink-0 ${accent} ${sizeCls} ${className}`}
    >
      {normSym.slice(0, 4)}
    </span>
  );
}
