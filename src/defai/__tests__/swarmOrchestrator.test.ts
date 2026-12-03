import { describe, expect, it } from 'vitest';
import { validateWhitelistedColdAddress } from '@/defai/defaiService';
import {
  BRIDGE_MIN_USD,
  BTC_COLD_SWEEP_MIN_USD,
  buildDefaultDefaiVaultConfig,
  HL_WITHDRAW_ALERT_USD,
  MACRO_SHIELD_LEVERAGE_MULTIPLIER,
  MAX_DRAWDOWN_KILLSWITCH_BPS,
  MAX_SLIPPAGE_PCT,
  SWAP_MIN_USD,
} from '@/defai/thresholds';
import { runDefaiShadowSwarm, type SwarmCycleInput } from '@/defai/swarmOrchestrator';
import type { LiveExecutionQuote } from '@/defai/quoteAdapters';

function buildBaseInput(overrides: Partial<SwarmCycleInput> = {}): SwarmCycleInput {
  const nowIso = new Date('2026-12-03T01:00:00.000Z').toISOString();
  return {
    config: buildDefaultDefaiVaultConfig([
      '0x1111111111111111111111111111111111111111',
      '0x2222222222222222222222222222222222222222',
    ]),
    weeklyBudgetUsd: 400,
    sBtc: 62,
    noSellLock: false,
    sentinelCritical: false,
    macroShieldActive: false,
    marketUpdatedAtIso: nowIso,
    nowIso,
    currentDrawdownBps: 0,
    pendingSolanaBridgeUsd: 80,
    pendingColdBtcUsd: 120,
    arbExcessProfitUsd: 0,
    solanaExcessProfitUsd: 0,
    hyperliquidProfitUsd: 0,
    defiSaverDestination: '0x1111111111111111111111111111111111111111',
    routedOrders: [
      {
        symbol: 'WBTC',
        network: 'Arbitrum One',
        marketUsd: 100,
        limitUsd: 60,
        oraclePriceUsd: 90000,
      },
      {
        symbol: 'SOL',
        network: 'Solana',
        marketUsd: 50,
        limitUsd: 30,
        oraclePriceUsd: 180,
      },
    ],
    liveQuotes: [
      {
        venue: 'COW_SWAP',
        network: 'Arbitrum One',
        symbol: 'WBTC',
        orderKind: 'MARKET',
        sellUsd: 100,
        estimatedBuyAmount: 0.00111,
        quotedUnitPriceUsd: 90120,
        oracleUnitPriceUsd: 90000,
        slippagePct: 0.13,
        quoteStatus: 'OK',
        sourceUrl: 'https://api.cow.fi/arbitrum_one/api/v1/quote',
      },
      {
        venue: 'JUPITER',
        network: 'Solana',
        symbol: 'SOL',
        orderKind: 'MARKET',
        sellUsd: 50,
        estimatedBuyAmount: 0.2775,
        quotedUnitPriceUsd: 180.18,
        oracleUnitPriceUsd: 180,
        slippagePct: 0.1,
        quoteStatus: 'OK',
        sourceUrl: 'https://quote-api.jup.ag/v6/quote',
      },
    ],
    hyperliquidBrief: null,
    ...overrides,
  };
}

describe('DeFAI Step 1.4 — 3-Agent Shadow-Mode Execution Swarm', () => {
  it('exposes the exact optimized low-fee batching thresholds and SHADOW_MODE default', () => {
    expect(SWAP_MIN_USD).toBe(25);
    expect(BRIDGE_MIN_USD).toBe(150);
    expect(HL_WITHDRAW_ALERT_USD).toBe(150);
    expect(BTC_COLD_SWEEP_MIN_USD).toBe(500);
    expect(MAX_SLIPPAGE_PCT).toBe(0.5);
    expect(MAX_DRAWDOWN_KILLSWITCH_BPS).toBe(1000);

    const defaults = buildDefaultDefaiVaultConfig();
    expect(defaults.execution_mode).toBe('SHADOW_MODE');
    expect(defaults.kill_switch_active).toBe(false);
    expect(defaults.swap_min_usd).toBe(25);
    expect(defaults.bridge_min_usd).toBe(150);
    expect(defaults.hl_withdraw_alert_usd).toBe(150);
    expect(defaults.btc_cold_sweep_min_usd).toBe(500);
  });

  it('hard-blocks Agent 3 (Zberač ziskov) with BLOCKED_BY_NO_SELL_LOCK whenever S_BTC < 45', () => {
    const result = runDefaiShadowSwarm(
      buildBaseInput({
        sBtc: 27.4,
        noSellLock: false, // Even if caller flag is false, S_BTC < 45 must still hard-lock
        requestedBtcOutflowUsd: 250,
        arbExcessProfitUsd: 300,
        solanaExcessProfitUsd: 250,
      }),
    );

    expect(result.halted).toBe(false);
    expect(result.zberacZiskov.noSellLockBlocked).toBe(true);
    expect(result.zberacZiskov.status).toBe('BLOCKED');
    expect(result.zberacZiskov.verdictCode).toBe('BLOCKED_BY_NO_SELL_LOCK');

    const zberacLog = result.logs.find((l) => l.agent_key === 'zberac_ziskov');
    expect(zberacLog).toBeDefined();
    expect(zberacLog?.status).toBe('BLOCKED');
    expect(zberacLog?.verdict_code).toBe('BLOCKED_BY_NO_SELL_LOCK');
  });

  it('aborts all 3 agents immediately with HALTED_BY_KILL_SWITCH when Global Kill-Switch is active', () => {
    const config = buildDefaultDefaiVaultConfig();
    config.kill_switch_active = true;

    const result = runDefaiShadowSwarm(buildBaseInput({ config }));

    expect(result.halted).toBe(true);
    expect(result.pokladnik.status).toBe('HALTED');
    expect(result.pokladnik.verdictCode).toBe('HALTED_BY_KILL_SWITCH');
    expect(result.exekutor.status).toBe('HALTED');
    expect(result.exekutor.verdictCode).toBe('HALTED_BY_KILL_SWITCH');
    expect(result.zberacZiskov.status).toBe('HALTED');
    expect(result.zberacZiskov.verdictCode).toBe('HALTED_BY_KILL_SWITCH');
    expect(result.exekutor.acceptedQuotes).toHaveLength(0);
    expect(result.logs).toHaveLength(3);
    expect(
      result.logs.every((l) => l.status === 'HALTED' && l.verdict_code === 'HALTED_BY_KILL_SWITCH'),
    ).toBe(true);
  });

  it('also halts all 3 agents when drawdown reaches MAX_DRAWDOWN_KILLSWITCH_BPS (1000 bps)', () => {
    const result = runDefaiShadowSwarm(buildBaseInput({ currentDrawdownBps: 1050 }));

    expect(result.halted).toBe(true);
    expect(result.logs).toHaveLength(3);
    expect(result.logs.every((l) => l.verdict_code === 'HALTED_BY_KILL_SWITCH')).toBe(true);
  });

  it('rejects any live quote whose slippage exceeds 0.5% (BLOCKED_BY_SLIPPAGE_GUARD)', () => {
    const badQuote: LiveExecutionQuote = {
      venue: 'COW_SWAP',
      network: 'Arbitrum One',
      symbol: 'WBTC',
      orderKind: 'MARKET',
      sellUsd: 100,
      estimatedBuyAmount: 0.00109,
      quotedUnitPriceUsd: 90750,
      oracleUnitPriceUsd: 90000,
      slippagePct: 0.83,
      quoteStatus: 'OK',
      sourceUrl: 'https://api.cow.fi/arbitrum_one/api/v1/quote',
    };
    const goodQuote: LiveExecutionQuote = {
      venue: 'JUPITER',
      network: 'Solana',
      symbol: 'SOL',
      orderKind: 'MARKET',
      sellUsd: 50,
      estimatedBuyAmount: 0.2775,
      quotedUnitPriceUsd: 180.2,
      oracleUnitPriceUsd: 180,
      slippagePct: 0.11,
      quoteStatus: 'OK',
      sourceUrl: 'https://quote-api.jup.ag/v6/quote',
    };

    const result = runDefaiShadowSwarm(buildBaseInput({ liveQuotes: [badQuote, goodQuote] }));

    expect(result.exekutor.status).toBe('BLOCKED');
    expect(result.exekutor.verdictCode).toBe('BLOCKED_BY_SLIPPAGE_GUARD');
    expect(result.exekutor.rejectedQuotes).toHaveLength(1);
    expect(result.exekutor.rejectedQuotes[0].quote.symbol).toBe('WBTC');
    expect(result.exekutor.acceptedQuotes).toHaveLength(1);
    expect(result.exekutor.acceptedQuotes[0].symbol).toBe('SOL');
  });

  it('blocks Agent 2 on Exploit Sentinel CRITICAL or stale market data (>6h), and halves leverage on Macro Shield', () => {
    const sentinelRes = runDefaiShadowSwarm(buildBaseInput({ sentinelCritical: true }));
    expect(sentinelRes.exekutor.status).toBe('BLOCKED');
    expect(sentinelRes.exekutor.verdictCode).toBe('BLOCKED_BY_EXPLOIT_SENTINEL');
    expect(sentinelRes.exekutor.acceptedQuotes).toHaveLength(0);

    const staleRes = runDefaiShadowSwarm(
      buildBaseInput({
        marketUpdatedAtIso: new Date('2026-12-02T17:00:00.000Z').toISOString(),
        nowIso: new Date('2026-12-03T01:00:00.000Z').toISOString(), // 8h old
      }),
    );
    expect(staleRes.exekutor.status).toBe('BLOCKED');
    expect(staleRes.exekutor.verdictCode).toBe('BLOCKED_BY_STALE_MARKET_DATA');
    expect(staleRes.exekutor.acceptedQuotes).toHaveLength(0);

    const macroRes = runDefaiShadowSwarm(buildBaseInput({ macroShieldActive: true }));
    expect(macroRes.exekutor.leverageMultiplier).toBe(MACRO_SHIELD_LEVERAGE_MULTIPLIER);
  });

  it('enforces all optimized batch thresholds ($25 swap, $150 ARB<->SOL bridge, $150 HL alert, $500 BTC Cold Storage)', () => {
    // Case A: Just below thresholds -> queued / not ready
    const below = runDefaiShadowSwarm(
      buildBaseInput({
        weeklyBudgetUsd: 80,
        pendingSolanaBridgeUsd: 100, // + 20 (25% of 80) = 120 < $150
        routedOrders: [
          { symbol: 'WBTC', network: 'Arbitrum One', marketUsd: 60, limitUsd: 0, oraclePriceUsd: 90000 },
          { symbol: 'SOL', network: 'Solana', marketUsd: 20, limitUsd: 0, oraclePriceUsd: 180 },
        ],
        arbExcessProfitUsd: 24.5, // < $25
        solanaExcessProfitUsd: 149, // < $150
        hyperliquidProfitUsd: 149, // < $150
        pendingColdBtcUsd: 499, // < $500
      }),
    );

    expect(below.pokladnik.solanaBridgeReady).toBe(false);
    expect(below.pokladnik.solanaBridgeQueueUsd).toBeLessThan(BRIDGE_MIN_USD);
    expect(below.zberacZiskov.arbProfitSweepUsd).toBe(0);
    expect(below.zberacZiskov.solanaBridgeBackReady).toBe(false);
    expect(below.zberacZiskov.telegramAlertsSk).toHaveLength(0);

    // Case B: At/above thresholds -> ready + exact Slovak Telegram alerts emitted
    const atThreshold = runDefaiShadowSwarm(
      buildBaseInput({
        weeklyBudgetUsd: 200,
        pendingSolanaBridgeUsd: 100, // + 50 Solana routed = $150 -> READY
        routedOrders: [
          { symbol: 'WBTC', network: 'Arbitrum One', marketUsd: 150, limitUsd: 0, oraclePriceUsd: 90000 },
          { symbol: 'SOL', network: 'Solana', marketUsd: 50, limitUsd: 0, oraclePriceUsd: 180 },
        ],
        arbExcessProfitUsd: 25, // >= $25 -> READY
        solanaExcessProfitUsd: 150, // >= $150 -> READY
        hyperliquidProfitUsd: 150, // >= $150 -> Telegram alert
        pendingColdBtcUsd: 500, // >= $500 -> Telegram alert
      }),
    );

    expect(atThreshold.pokladnik.solanaBridgeReady).toBe(true);
    expect(atThreshold.pokladnik.solanaBridgeQueueUsd).toBeGreaterThanOrEqual(BRIDGE_MIN_USD);
    expect(atThreshold.zberacZiskov.arbProfitSweepUsd).toBe(25);
    expect(atThreshold.zberacZiskov.solanaBridgeBackReady).toBe(true);
    expect(atThreshold.zberacZiskov.status).toBe('ALERT');
    expect(atThreshold.zberacZiskov.telegramAlertsSk).toHaveLength(2);
    expect(atThreshold.zberacZiskov.telegramAlertsSk[0]).toContain('Hyperliquid');
    expect(atThreshold.zberacZiskov.telegramAlertsSk[1]).toContain('BTC Cold Storage');
  });

  it('rejects intra-chain swap orders smaller than $25 (SWAP_MIN_USD)', () => {
    const microQuote: LiveExecutionQuote = {
      venue: 'COW_SWAP',
      network: 'Arbitrum One',
      symbol: 'LINK',
      orderKind: 'MARKET',
      sellUsd: 18,
      estimatedBuyAmount: 1,
      quotedUnitPriceUsd: 18,
      oracleUnitPriceUsd: 18,
      slippagePct: 0.05,
      quoteStatus: 'OK',
      sourceUrl: 'https://api.cow.fi/arbitrum_one/api/v1/quote',
    };

    const res = runDefaiShadowSwarm(buildBaseInput({ liveQuotes: [microQuote] }));

    expect(res.exekutor.acceptedQuotes).toHaveLength(0);
    expect(res.exekutor.rejectedQuotes).toHaveLength(1);
    expect(res.exekutor.rejectedQuotes[0].quote.symbol).toBe('LINK');
    expect(res.exekutor.rejectedQuotes[0].reasonSk).toContain('$25');
  });

  it('validates whitelisted Cold Storage destinations and strictly rejects 64-hex private keys and seed phrases', () => {
    expect(
      validateWhitelistedColdAddress('bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh').valid,
    ).toBe(true);
    expect(
      validateWhitelistedColdAddress('0x71C7656EC7ab88b098defB751B7401B5f6d8976F').valid,
    ).toBe(true);
    expect(
      validateWhitelistedColdAddress('9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin').valid,
    ).toBe(true);

    // 64-hex private key MUST be rejected
    const pkCheck = validateWhitelistedColdAddress(
      '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    );
    expect(pkCheck.valid).toBe(false);

    // 12-word seed phrase MUST be rejected
    const seedCheck = validateWhitelistedColdAddress(
      'abandon ability able about above absent absorb abstract absurd abuse access accident',
    );
    expect(seedCheck.valid).toBe(false);
  });
});
