import { describe, expect, it } from 'vitest';
import {
  computeWalletLedgerDrift,
  parseAaveUserAccountDataHex,
  parseErc20Uint256Hex,
  validatePublicWalletAddress,
  type UserWalletRow,
} from '@/lib/walletSync';

function encodeU256Word(value: bigint): string {
  return value.toString(16).padStart(64, '0');
}

describe('walletSync — Public Address Validation & Private-Key Protection', () => {
  it('accepts valid public addresses for Arbitrum EOA, DeFi Saver, Solana, and BTC', () => {
    expect(
      validatePublicWalletAddress('ARBITRUM_EOA', '0x1111111111111111111111111111111111111111').valid,
    ).toBe(true);
    expect(
      validatePublicWalletAddress('DEFI_SAVER_ARBITRUM', '0x794a61358D6845594F94dc1DB02A252b5b4814aD').valid,
    ).toBe(true);
    expect(
      validatePublicWalletAddress('SOLANA', 'So11111111111111111111111111111111111111112').valid,
    ).toBe(true);
    expect(
      validatePublicWalletAddress('BTC_ADDRESS', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4').valid,
    ).toBe(true);
    expect(
      validatePublicWalletAddress('BTC_ADDRESS', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa').valid,
    ).toBe(true);
  });

  it('rejects 64-hex EVM private keys (with or without 0x prefix)', () => {
    const withPrefix = '0x' + 'a'.repeat(64);
    const bare = 'b'.repeat(64);
    const r1 = validatePublicWalletAddress('ARBITRUM_EOA', withPrefix);
    const r2 = validatePublicWalletAddress('DEFI_SAVER_ARBITRUM', bare);
    expect(r1.valid).toBe(false);
    expect(r1.rejectedReason).toBe('PRIVATE_KEY');
    expect(r2.valid).toBe(false);
    expect(r2.rejectedReason).toBe('PRIVATE_KEY');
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

  it('rejects BTC WIF private keys and malformed addresses', () => {
    const wif = '5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ';
    const r1 = validatePublicWalletAddress('BTC_ADDRESS', wif);
    expect(r1.valid).toBe(false);
    expect(r1.rejectedReason).toBe('PRIVATE_KEY');

    const r2 = validatePublicWalletAddress('ARBITRUM_EOA', '0x12345');
    expect(r2.valid).toBe(false);
    expect(r2.rejectedReason).toBe('INVALID_FORMAT');
  });
});

describe('walletSync — DeFi Saver / Aave V3 ABI Decoding', () => {
  it('decodes getUserAccountData hex into accurate USD collateral, debt, LTV %, collateral ratio %, and Health Factor', () => {
    // Collateral = $20,000 (20000 * 1e8), Debt = $5,000 (5000 * 1e8),
    // Available = $10,000, LiqThreshold = 78.00% (7800), MaxLtv = 73.00% (7300), HF = 3.12 (3.12e18)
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
    // 0.25 WBTC = 25_000_000 sats
    expect(parseErc20Uint256Hex('0x' + (25_000_000n).toString(16), 8)).toBeCloseTo(0.25, 8);
    // 2,400.50 USDC = 2_400_500_000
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
      ledgerQuantities: { BTC: 0.6 }, // 0.05 BTC drift = $4,000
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
