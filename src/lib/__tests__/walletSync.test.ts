import { describe, expect, it, vi } from 'vitest';
import {
  computeWalletLedgerDrift,
  deriveAutoDiscoveredPortfolioTokens,
  parseAaveUserAccountDataHex,
  parseErc20Uint256Hex,
  parseSolanaDualProgramAccounts,
  validatePublicWalletAddress,
  type UserWalletRow,
} from '@/lib/walletSync';
import { resolveTokenLogoUrls } from '@/components/TokenLogo';
import { translateHeadlineToSlovak, translateNewsItemsToSlovak, type NewsRadarItem } from '@/lib/newsRadar';

function encodeU256Word(value: bigint): string {
  return value.toString(16).padStart(64, '0');
}

describe('walletSync — Multi-Chain Public Address Validation & Private-Key Protection', () => {
  it('accepts valid public addresses for Arbitrum, DeFi Saver, Solana, Ethereum Mainnet, and Bitcoin L1', () => {
    expect(
      validatePublicWalletAddress('ARBITRUM_EOA', '0x1111111111111111111111111111111111111111').valid,
    ).toBe(true);
    expect(
      validatePublicWalletAddress('DEFI_SAVER_ARBITRUM', '0x794a61358D6845594F94dc1DB02A252b5b4814aD').valid,
    ).toBe(true);
    expect(
      validatePublicWalletAddress('ETHEREUM_EOA', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045').valid,
    ).toBe(true);
    expect(
      validatePublicWalletAddress('SOLANA', 'So11111111111111111111111111111111111111112').valid,
    ).toBe(true);
    expect(
      validatePublicWalletAddress('BTC_ADDRESS', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4').valid,
    ).toBe(true);
    expect(
      validatePublicWalletAddress('BTC_ADDRESS', 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr').valid,
    ).toBe(true);
    expect(
      validatePublicWalletAddress('BTC_ADDRESS', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa').valid,
    ).toBe(true);
    expect(
      validatePublicWalletAddress('BTC_ADDRESS', '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy').valid,
    ).toBe(true);
  });

  it('rejects 64-hex EVM private keys across Arbitrum, DeFi Saver, and Ethereum', () => {
    const withPrefix = '0x' + 'a'.repeat(64);
    const bare = 'b'.repeat(64);
    const r1 = validatePublicWalletAddress('ARBITRUM_EOA', withPrefix);
    const r2 = validatePublicWalletAddress('DEFI_SAVER_ARBITRUM', bare);
    const r3 = validatePublicWalletAddress('ETHEREUM_EOA', withPrefix);
    expect(r1.valid).toBe(false);
    expect(r1.rejectedReason).toBe('PRIVATE_KEY');
    expect(r2.valid).toBe(false);
    expect(r2.rejectedReason).toBe('PRIVATE_KEY');
    expect(r3.valid).toBe(false);
    expect(r3.rejectedReason).toBe('PRIVATE_KEY');
  });

  it('rejects BIP-39 seed phrases and Solana JSON secret key arrays', () => {
    const mnemonic =
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    const r1 = validatePublicWalletAddress('BTC_ADDRESS', mnemonic);
    expect(r1.valid).toBe(false);
    expect(r1.rejectedReason).toBe('SEED_PHRASE');

    const solSecretArray = '[12, 34, 56, 78, 90, 11, 22, 33]';
    const r2 = validatePublicWalletAddress('SOLANA', solSecretArray);
    expect(r2.valid).toBe(false);
    expect(r2.rejectedReason).toBe('SEED_PHRASE');
  });

  it('rejects BTC WIF private keys and malformed Ethereum/BTC addresses', () => {
    const wif = '5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ';
    const r1 = validatePublicWalletAddress('BTC_ADDRESS', wif);
    expect(r1.valid).toBe(false);
    expect(r1.rejectedReason).toBe('PRIVATE_KEY');

    expect(validatePublicWalletAddress('ETHEREUM_EOA', '0x12345').valid).toBe(false);
    expect(validatePublicWalletAddress('BTC_ADDRESS', 'not-a-btc-address').valid).toBe(false);
  });
});

describe('walletSync — Solana Dual-Program SPL + Token-2022 Parsing', () => {
  it('merges native SOL, standard SPL tokens, and Token-2022 xStocks/unknown mints cleanly', () => {
    const splAccounts = [
      {
        account: {
          data: {
            parsed: {
              info: {
                mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof', // RENDER
                tokenAmount: { uiAmount: 25.5, decimals: 8 },
              },
            },
          },
        },
      },
      {
        account: {
          data: {
            parsed: {
              info: {
                mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', // JUP (unknown to DCA)
                tokenAmount: { uiAmount: 420, decimals: 6 },
              },
            },
          },
        },
      },
      {
        account: {
          data: {
            parsed: {
              info: {
                mint: 'ZeroDustMint1111111111111111111111111111111',
                tokenAmount: { uiAmount: 0, decimals: 6 },
              },
            },
          },
        },
      },
    ];

    const token2022Accounts = [
      {
        account: {
          data: {
            parsed: {
              info: {
                mint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W', // SPYx on Token-2022
                tokenAmount: { uiAmount: 2.25, decimals: 8 },
              },
            },
          },
        },
      },
      {
        account: {
          data: {
            parsed: {
              info: {
                mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', // duplicate mint across accounts sums cleanly
                tokenAmount: { uiAmount: 80, decimals: 6 },
              },
            },
          },
        },
      },
    ];

    const parsed = parseSolanaDualProgramAccounts(splAccounts, token2022Accounts);

    expect(parsed.knownBalances.RENDER).toBeCloseTo(25.5, 6);
    expect(parsed.knownBalances.SPYx).toBeCloseTo(2.25, 6);
    const jup = parsed.unknownMints.find((m) => m.mint === 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN');
    expect(jup).toBeDefined();
    expect(jup!.quantity).toBeCloseTo(500, 6);
  });
});

describe('walletSync — Auto-Discovered Portfolio Tokens (>= $1.00 & Cost Basis)', () => {
  it('filters out tracked DCA symbols and dust (< $1.00), marks Odhad · upraviť when no tx history, and applies custom overrides', () => {
    const wallets: UserWalletRow[] = [
      {
        id: 'w-sol',
        label: 'Phantom',
        wallet_type: 'SOLANA',
        address: 'So11111111111111111111111111111111111111112',
        last_synced_at: '2026-12-03T01:00:00Z',
        last_sync_snapshot: {
          balances: { SOL: 5 },
          discoveredTokens: [
            {
              key: 'SOLANA:JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
              symbol: 'JUP',
              name: 'Jupiter',
              network: 'SOLANA',
              walletType: 'SOLANA',
              mintOrAddress: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
              quantity: 200,
              priceUsd: 1.25,
              valueUsd: 250,
              change24hPct: 4.2,
              marketCapUsd: 1_700_000_000,
              logoUrl: 'https://static.jup.ag/jup/icon.png',
              program: 'SPL',
            },
            {
              key: 'SOLANA:DustMint',
              symbol: 'DUST',
              name: 'Dust Coin',
              network: 'SOLANA',
              walletType: 'SOLANA',
              mintOrAddress: 'DustMint',
              quantity: 10,
              priceUsd: 0.05,
              valueUsd: 0.5, // < $1.00 — excluded
              change24hPct: 0,
              marketCapUsd: null,
              logoUrl: null,
              program: 'SPL',
            },
            {
              key: 'SOLANA:native',
              symbol: 'SOL',
              name: 'Solana',
              network: 'SOLANA',
              walletType: 'SOLANA',
              mintOrAddress: 'So11111111111111111111111111111111111111112',
              quantity: 5,
              priceUsd: 200,
              valueUsd: 1000, // tracked DCA symbol — excluded from Z peňaženky
              change24hPct: 2.1,
              marketCapUsd: null,
              logoUrl: null,
              program: 'NATIVE',
            },
          ],
          syncedAt: '2026-12-03T01:00:00Z',
        },
        created_at: '2026-12-01T00:00:00Z',
      },
    ];

    const trackedPortfolioSymbols = new Set(['BTC', 'SOL', 'WSTETH', 'LINK']);
    const initial = deriveAutoDiscoveredPortfolioTokens({
      wallets,
      trackedPortfolioSymbols,
      transactions: [],
    });

    expect(initial).toHaveLength(1);
    expect(initial[0].symbol).toBe('JUP');
    expect(initial[0].isEstimatedCostBasis).toBe(true);
    expect(initial[0].avgBuyPriceUsd).toBe(1.25);
    expect(initial[0].pnlUsd).toBe(0);

    // After user clicks 1-click "Odhad · upraviť" and sets avg buy price = $1.00
    const edited = deriveAutoDiscoveredPortfolioTokens({
      wallets,
      trackedPortfolioSymbols,
      transactions: [],
      customAvgPriceOverrides: {
        'SOLANA:JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN': 1.0,
      },
    });

    expect(edited[0].isEstimatedCostBasis).toBe(false);
    expect(edited[0].avgBuyPriceUsd).toBe(1.0);
    expect(edited[0].pnlUsd).toBe(50);
    expect(edited[0].pnlPct).toBe(25);
  });
});

describe('walletSync — DeFi Saver / Aave V3 ABI Decoding', () => {
  it('decodes getUserAccountData hex into accurate USD collateral, debt, LTV %, collateral ratio %, and Health Factor', () => {
    const hex =
      '0x' +
      encodeU256Word(20000_00000000n) +
      encodeU256Word(5000_00000000n) +
      encodeU256Word(10000_00000000n) +
      encodeU256Word(7800n) +
      encodeU256Word(7300n) +
      encodeU256Word(3_120000000000000000n);

    const decoded = parseAaveUserAccountDataHex(hex);
    expect(decoded).not.toBeNull();
    expect(decoded!.totalCollateralUsd).toBe(20000);
    expect(decoded!.totalDebtUsd).toBe(5000);
    expect(decoded!.currentLtvPct).toBe(25);
    expect(decoded!.collateralRatioPct).toBe(400);
    expect(decoded!.healthFactor).toBe(3.12);
    expect(decoded!.liquidationThresholdPct).toBe(78);
  });

  it('returns null healthFactor and collateralRatioPct when debt is zero (max uint256 HF)', () => {
    const maxUint = (1n << 256n) - 1n;
    const hex =
      '0x' +
      encodeU256Word(15000_00000000n) +
      encodeU256Word(0n) +
      encodeU256Word(10950_00000000n) +
      encodeU256Word(7800n) +
      encodeU256Word(7300n) +
      encodeU256Word(maxUint);

    const decoded = parseAaveUserAccountDataHex(hex);
    expect(decoded).not.toBeNull();
    expect(decoded!.currentLtvPct).toBe(0);
    expect(decoded!.healthFactor).toBeNull();
    expect(decoded!.collateralRatioPct).toBeNull();
  });

  it('decodes ERC-20 uint256 balances accurately for WBTC (8 decimals) and USDC (6 decimals)', () => {
    expect(parseErc20Uint256Hex('0x' + (25_000_000n).toString(16), 8)).toBeCloseTo(0.25, 8);
    expect(parseErc20Uint256Hex('0x' + (2_400_500_000n).toString(16), 6)).toBeCloseTo(2400.5, 6);
  });
});

describe('walletSync — On-Chain vs. Ledger Drift Detector', () => {
  it('aggregates across multiple wallets and surfaces drifts above $5 threshold', () => {
    const wallets: UserWalletRow[] = [
      {
        id: 'w1',
        label: 'BTC Cold',
        wallet_type: 'BTC_ADDRESS',
        address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
        last_synced_at: '2026-12-03T00:00:00Z',
        last_sync_snapshot: {
          balances: { BTC: 0.45 },
          syncedAt: '2026-12-03T00:00:00Z',
        },
        created_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'w2',
        label: 'DeFi Saver Aave V3',
        wallet_type: 'DEFI_SAVER_ARBITRUM',
        address: '0x1111111111111111111111111111111111111111',
        last_synced_at: '2026-12-03T00:00:00Z',
        last_sync_snapshot: {
          balances: { BTC: 0.2 },
          defiSaver: {
            walletAddress: '0x1111111111111111111111111111111111111111',
            collateralWbtc: 0.2,
            collateralUsd: 16000,
            debtUsdc: 3200,
            debtUsd: 3200,
            currentLtvPct: 20,
            collateralRatioPct: 500,
            healthFactor: 3.9,
            liquidationThresholdPct: 78,
            syncedAt: '2026-12-03T00:00:00Z',
          },
          syncedAt: '2026-12-03T00:00:00Z',
        },
        created_at: '2026-12-01T00:00:00Z',
      },
    ];

    const res = computeWalletLedgerDrift({
      wallets,
      ledgerQuantities: { BTC: 0.6 },
      pricesUsd: { BTC: 80000 },
    });

    expect(res.aggregatedOnChain.BTC).toBeCloseTo(0.65, 8);
    expect(res.latestDefiSaver?.currentLtvPct).toBe(20);
    expect(res.drifts).toHaveLength(1);
    expect(res.drifts[0].symbol).toBe('BTC');
    expect(res.drifts[0].diffQty).toBeCloseTo(0.05, 8);
    expect(res.drifts[0].diffUsd).toBe(4000);
  });
});

describe('Phase 4.13 — Official Token Logo Resolver & Slovak RSS Translation Cache', () => {
  it('resolves verified CoinGecko / TrustWallet logo URLs for core, satellite, and discovered tokens', () => {
    const btcUrls = resolveTokenLogoUrls('BTC');
    expect(btcUrls.length).toBeGreaterThan(0);
    expect(btcUrls[0]).toContain('coingecko.com');

    const jupUrls = resolveTokenLogoUrls('JUP', 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN');
    expect(jupUrls.length).toBeGreaterThan(0);

    const customUrls = resolveTokenLogoUrls('MYTOK', undefined, 'https://example.com/logo.png');
    expect(customUrls[0]).toBe('https://example.com/logo.png');
  });

  it('translates English RSS headlines into Slovak, caches by URL, and falls back cleanly on timeout', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([[['Bitcoin ETF zaznamenal rekordný prílev kapitálu', 'Bitcoin ETF records inflow']]]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const url = 'https://example.com/news/btc-etf-inflow-test-1';
    const first = await translateHeadlineToSlovak('Bitcoin ETF records inflow', url);
    expect(first.translatedSk).toBe(true);
    expect(first.title).toContain('Bitcoin ETF zaznamenal');

    // Second call for the same URL hits memory cache without calling fetch again
    const second = await translateHeadlineToSlovak('Bitcoin ETF records inflow', url);
    expect(second.title).toBe(first.title);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Timeout / failure falls back safely to English while preserving importance badge
    fetchMock.mockRejectedValueOnce(new Error('timeout'));
    const fallbackItem: NewsRadarItem = {
      id: 'n-fallback',
      title: 'Federal Reserve holds interest rates steady',
      url: 'https://example.com/news/fed-timeout-test-2',
      source: 'CoinDesk',
      publishedAt: '2026-12-03T01:00:00Z',
      categories: ['BTC_MACRO'],
      isMacro: true,
      importance: 'KĽÚČOVÉ',
      importanceRank: 3,
      injectionStripped: false,
    };
    const [resItem] = await translateNewsItemsToSlovak([fallbackItem]);
    expect(resItem.title).toBe('Federal Reserve holds interest rates steady');
    expect(resItem.importance).toBe('KĽÚČOVÉ');
    expect(resItem.source).toBe('CoinDesk');

    fetchMock.mockRestore();
  });
});
