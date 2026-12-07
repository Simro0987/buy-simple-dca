/**
 * DeFAI Step 1.4 — 3-Agent Non-Custodial Separation-of-Duties Swarm Orchestrator.
 * Pure deterministic decision engine with hard SHADOW_MODE default, Global Kill-Switch,
 * 0.5% slippage guard, Exploit Sentinel / 6h staleness / Macro Shield guards, and hard NO_SELL_LOCK.
 */

import {
  BRIDGE_MIN_USD,
  BTC_COLD_SWEEP_MIN_USD,
  HL_WITHDRAW_ALERT_USD,
  MACRO_SHIELD_LEVERAGE_MULTIPLIER,
  MARKET_STALENESS_MAX_HOURS,
  MAX_DRAWDOWN_KILLSWITCH_BPS,
  MAX_SLIPPAGE_PCT,
  NO_SELL_LOCK_S_BTC_THRESHOLD,
  SWAP_MIN_USD,
  type DefaiAgentLogEntry,
  type DefaiVaultConfig,
} from '@/defai/thresholds';
import type { HyperliquidMarketBrief, LiveExecutionQuote } from '@/defai/quoteAdapters';

export interface SwarmRoutedOrder {
  symbol: string;
  network: 'Arbitrum One' | 'Solana';
  marketUsd: number;
  limitUsd: number;
  oraclePriceUsd: number;
}

export interface SwarmCycleInput {
  runId?: string;
  nowIso?: string;
  config: DefaiVaultConfig;
  weeklyBudgetUsd: number;
  currentDrawdownBps?: number;
  sBtc: number;
  noSellLock?: boolean;
  sentinelCritical: boolean;
  macroShieldActive: boolean;
  marketUpdatedAtIso: string | null;
  pendingSolanaBridgeUsd: number;
  pendingColdBtcUsd: number;
  arbExcessProfitUsd?: number;
  solanaExcessProfitUsd?: number;
  hyperliquidProfitUsd?: number;
  requestedBtcOutflowUsd?: number;
  defiSaverDestination?: string | null;
  routedOrders: SwarmRoutedOrder[];
  liveQuotes: LiveExecutionQuote[];
  hyperliquidBrief?: HyperliquidMarketBrief | null;
}

export interface PokladnikDecision {
  status: 'SIMULATED' | 'BLOCKED' | 'HALTED';
  verdictCode: string;
  effectiveBudgetUsd: number;
  arbDexBucketUsd: number;
  solanaBridgeAdditionUsd: number;
  solanaBridgeQueueUsd: number;
  solanaBridgeReady: boolean;
  defiSaverWbtcBucketUsd: number;
  whitelistedOk: boolean;
  reasonSk: string;
}

export interface ExekutorDecision {
  status: 'SIMULATED' | 'BLOCKED' | 'HALTED';
  verdictCode: string;
  leverageMultiplier: number;
  acceptedQuotes: LiveExecutionQuote[];
  rejectedQuotes: Array<{ quote: LiveExecutionQuote; reasonSk: string }>;
  hyperliquidTacticalNoteSk: string | null;
  reasonSk: string;
}

export interface ZberacZiskovDecision {
  status: 'SIMULATED' | 'BLOCKED' | 'HALTED' | 'ALERT';
  verdictCode: string;
  noSellLockBlocked: boolean;
  arbProfitSweepUsd: number;
  solanaBridgeBackReady: boolean;
  telegramAlertsSk: string[];
  reasonSk: string;
}

export interface SwarmCycleResult {
  runId: string;
  executionMode: 'SHADOW_MODE';
  halted: boolean;
  pokladnik: PokladnikDecision;
  exekutor: ExekutorDecision;
  zberacZiskov: ZberacZiskovDecision;
  logs: DefaiAgentLogEntry[];
}

function isWhitelistedAddress(address: string | null | undefined, whitelist: readonly string[]): boolean {
  if (!address || whitelist.length === 0) return true;
  const target = address.trim().toLowerCase();
  return whitelist.some((w) => w.trim().toLowerCase() === target);
}

/**
 * Runs a complete deterministic 3-Agent Dry-Run (`SHADOW_MODE`) pass:
 *   Global Kill-Switch -> Agent 1 (Pokladník) -> Agent 2 (Exekútor) -> Agent 3 (Zberač ziskov)
 */
export function runDefaiShadowSwarm(input: SwarmCycleInput): SwarmCycleResult {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const runId = input.runId ?? `shadow-${Date.now()}`;
  const cfg = input.config;

  const swapMinUsd = cfg.swap_min_usd || SWAP_MIN_USD;
  const bridgeMinUsd = cfg.bridge_min_usd || BRIDGE_MIN_USD;
  const hlWithdrawAlertUsd = cfg.hl_withdraw_alert_usd || HL_WITHDRAW_ALERT_USD;
  const btcColdSweepMinUsd = cfg.btc_cold_sweep_min_usd || BTC_COLD_SWEEP_MIN_USD;
  const maxSlippagePct =
    cfg.max_slippage_bps > 0 ? cfg.max_slippage_bps / 100 : MAX_SLIPPAGE_PCT;
  const maxDrawdownBps = cfg.max_drawdown_killswitch_bps || MAX_DRAWDOWN_KILLSWITCH_BPS;

  const drawdownTriggered =
    typeof input.currentDrawdownBps === 'number' &&
    input.currentDrawdownBps >= maxDrawdownBps;

  // ── 0. GLOBAL KILL-SWITCH & MAX DRAWDOWN GATE (CHECKED FIRST!) ──────────
  if (cfg.kill_switch_active || drawdownTriggered) {
    const haltReason = cfg.kill_switch_active
      ? 'Globálny Kill-Switch je aktívny — všetky 3 agenty sú okamžite zastavené bez simulácie.'
      : `Max drawdown kill-switch prekročený (${input.currentDrawdownBps} bps ≥ ${maxDrawdownBps} bps) — všetky 3 agenty zastavené.`;

    const logs: DefaiAgentLogEntry[] = [
      {
        id: `${runId}-pokladnik`,
        run_id: runId,
        agent_key: 'pokladnik',
        agent_name_sk: 'Pokladník',
        execution_mode: 'SHADOW_MODE',
        status: 'HALTED',
        status_sk: 'ZASTAVENÉ',
        verdict_code: 'HALTED_BY_KILL_SWITCH',
        reason_sk: haltReason,
        payload: { killSwitchActive: cfg.kill_switch_active, drawdownTriggered },
        created_at: nowIso,
      },
      {
        id: `${runId}-exekutor`,
        run_id: runId,
        agent_key: 'exekutor',
        agent_name_sk: 'Exekútor',
        execution_mode: 'SHADOW_MODE',
        status: 'HALTED',
        status_sk: 'ZASTAVENÉ',
        verdict_code: 'HALTED_BY_KILL_SWITCH',
        reason_sk: haltReason,
        payload: { killSwitchActive: cfg.kill_switch_active, drawdownTriggered },
        created_at: nowIso,
      },
      {
        id: `${runId}-zberac`,
        run_id: runId,
        agent_key: 'zberac_ziskov',
        agent_name_sk: 'Zberač ziskov',
        execution_mode: 'SHADOW_MODE',
        status: 'HALTED',
        status_sk: 'ZASTAVENÉ',
        verdict_code: 'HALTED_BY_KILL_SWITCH',
        reason_sk: haltReason,
        payload: { killSwitchActive: cfg.kill_switch_active, drawdownTriggered },
        created_at: nowIso,
      },
    ];

    return {
      runId,
      executionMode: 'SHADOW_MODE',
      halted: true,
      pokladnik: {
        status: 'HALTED',
        verdictCode: 'HALTED_BY_KILL_SWITCH',
        effectiveBudgetUsd: 0,
        arbDexBucketUsd: 0,
        solanaBridgeAdditionUsd: 0,
        solanaBridgeQueueUsd: input.pendingSolanaBridgeUsd,
        solanaBridgeReady: false,
        defiSaverWbtcBucketUsd: 0,
        whitelistedOk: true,
        reasonSk: haltReason,
      },
      exekutor: {
        status: 'HALTED',
        verdictCode: 'HALTED_BY_KILL_SWITCH',
        leverageMultiplier: 0,
        acceptedQuotes: [],
        rejectedQuotes: [],
        hyperliquidTacticalNoteSk: null,
        reasonSk: haltReason,
      },
      zberacZiskov: {
        status: 'HALTED',
        verdictCode: 'HALTED_BY_KILL_SWITCH',
        noSellLockBlocked: false,
        arbProfitSweepUsd: 0,
        solanaBridgeBackReady: false,
        telegramAlertsSk: [],
        reasonSk: haltReason,
      },
      logs,
    };
  }

  // ── 1. AGENT 1: POKLADNÍK (CAPITAL ROUTER — ARBITRUM ONE HUB) ───────────
  const whitelistedOk = isWhitelistedAddress(
    input.defiSaverDestination,
    cfg.whitelisted_destinations,
  );
  const rawBudget = Math.max(0, input.weeklyBudgetUsd);
  const effectiveBudgetUsd = Number(Math.min(rawBudget, cfg.daily_spend_cap_usdc).toFixed(2));

  const arbOrdersTotal = input.routedOrders
    .filter((o) => o.network === 'Arbitrum One')
    .reduce((sum, o) => sum + o.marketUsd + o.limitUsd, 0);
  const solOrdersTotal = input.routedOrders
    .filter((o) => o.network === 'Solana')
    .reduce((sum, o) => sum + o.marketUsd + o.limitUsd, 0);
  const ordersSum = arbOrdersTotal + solOrdersTotal;

  const scale = ordersSum > 0 ? Math.min(1, effectiveBudgetUsd / ordersSum) : 1;
  const arbTotalScaled = ordersSum > 0 ? arbOrdersTotal * scale : effectiveBudgetUsd * 0.75;
  const solTotalScaled = ordersSum > 0 ? solOrdersTotal * scale : effectiveBudgetUsd * 0.25;

  // Hybrid model: 33% of Arbitrum Core BTC/capital routes to whitelisted DeFi Saver Aave V3 WBTC collateral
  const defiSaverWbtcBucketUsd = Number((arbTotalScaled * 0.33).toFixed(2));
  const arbDexBucketUsd = Number(Math.max(0, arbTotalScaled - defiSaverWbtcBucketUsd).toFixed(2));
  const solanaBridgeAdditionUsd = Number(solTotalScaled.toFixed(2));
  const solanaBridgeQueueUsd = Number(
    (Math.max(0, input.pendingSolanaBridgeUsd) + solanaBridgeAdditionUsd).toFixed(2),
  );
  const solanaBridgeReady = solanaBridgeQueueUsd >= bridgeMinUsd;

  let pokladnik: PokladnikDecision;
  if (!whitelistedOk) {
    pokladnik = {
      status: 'BLOCKED',
      verdictCode: 'BLOCKED_UNWHITELISTED_DESTINATION',
      effectiveBudgetUsd: 0,
      arbDexBucketUsd: 0,
      solanaBridgeAdditionUsd: 0,
      solanaBridgeQueueUsd: input.pendingSolanaBridgeUsd,
      solanaBridgeReady: false,
      defiSaverWbtcBucketUsd: 0,
      whitelistedOk: false,
      reasonSk:
        'Cieľová DeFi Saver adresa nie je na bielom zozname (whitelist) — Pokladník zablokoval presun kapitálu.',
    };
  } else if (effectiveBudgetUsd < swapMinUsd) {
    pokladnik = {
      status: 'BLOCKED',
      verdictCode: 'BELOW_SWAP_MIN_USD',
      effectiveBudgetUsd,
      arbDexBucketUsd,
      solanaBridgeAdditionUsd,
      solanaBridgeQueueUsd,
      solanaBridgeReady,
      defiSaverWbtcBucketUsd,
      whitelistedOk: true,
      reasonSk: `Rozpočet $${effectiveBudgetUsd.toFixed(2)} je pod minimom $${swapMinUsd} pre nízko-poplatkový intra-chain swap.`,
    };
  } else {
    const capNote =
      rawBudget > cfg.daily_spend_cap_usdc
        ? ` (obmedzené denným stropom $${cfg.daily_spend_cap_usdc})`
        : '';
    pokladnik = {
      status: 'SIMULATED',
      verdictCode: 'ROUTED_SHADOW_BUCKETS',
      effectiveBudgetUsd,
      arbDexBucketUsd,
      solanaBridgeAdditionUsd,
      solanaBridgeQueueUsd,
      solanaBridgeReady,
      defiSaverWbtcBucketUsd,
      whitelistedOk: true,
      reasonSk: `Rozdelených $${effectiveBudgetUsd.toFixed(2)}${capNote}: Arbitrum DEX $${arbDexBucketUsd.toFixed(2)}, DeFi Saver WBTC kolaterál $${defiSaverWbtcBucketUsd.toFixed(2)} (Auto-Repay 175%→210% / Auto-Boost 400%→350%), Solana fronta $${solanaBridgeQueueUsd.toFixed(2)} / $${bridgeMinUsd} (${solanaBridgeReady ? 'pripravený Jumper/deBridge/CCTP bridge' : 'akumuluje sa'}).`,
    };
  }

  // ── 2. AGENT 2: EXEKÚTOR (COW SWAP & JUPITER + HYPERLIQUID BRIEF) ──────
  const leverageMultiplier = input.macroShieldActive ? MACRO_SHIELD_LEVERAGE_MULTIPLIER : 1.0;
  const nowMs = new Date(nowIso).getTime();
  const marketMs = input.marketUpdatedAtIso ? new Date(input.marketUpdatedAtIso).getTime() : NaN;
  const stalenessHours = Number.isFinite(marketMs) ? (nowMs - marketMs) / 3600000 : 0;
  const isStale = Number.isFinite(marketMs) && stalenessHours > MARKET_STALENESS_MAX_HOURS;

  const hlBrief = input.hyperliquidBrief ?? null;
  const hyperliquidTacticalNoteSk = hlBrief
    ? `Hyperliquid Testnet Brief (${hlBrief.source}): režim ${hlBrief.regime ?? 'štandard'}, bias ${hlBrief.bias ?? 'NEUTRAL'}, pákový multiplikátor ${leverageMultiplier}× (len Shadow Mode).`
    : `Hyperliquid Testnet Trade-Only vrstva v pohotovosti (pákový multiplikátor ${leverageMultiplier}×, žiadne živé mainnet obchody).`;

  let exekutor: ExekutorDecision;
  if (input.sentinelCritical) {
    exekutor = {
      status: 'BLOCKED',
      verdictCode: 'BLOCKED_BY_EXPLOIT_SENTINEL',
      leverageMultiplier,
      acceptedQuotes: [],
      rejectedQuotes: [],
      hyperliquidTacticalNoteSk,
      reasonSk:
        'Exekúcia zastavená — Exploit Sentinel hlási KRITICKÝ protokolový alert (TVL/peg ochrana).',
    };
  } else if (isStale) {
    exekutor = {
      status: 'BLOCKED',
      verdictCode: 'BLOCKED_BY_STALE_MARKET_DATA',
      leverageMultiplier,
      acceptedQuotes: [],
      rejectedQuotes: [],
      hyperliquidTacticalNoteSk,
      reasonSk: `Exekúcia zastavená — trhové dáta sú staršie než ${MARKET_STALENESS_MAX_HOURS} hod (${stalenessHours.toFixed(1)} h).`,
    };
  } else {
    const acceptedQuotes: LiveExecutionQuote[] = [];
    const rejectedQuotes: Array<{ quote: LiveExecutionQuote; reasonSk: string }> = [];

    for (const q of input.liveQuotes) {
      if (q.sellUsd > 0 && q.sellUsd < swapMinUsd) {
        rejectedQuotes.push({
          quote: q,
          reasonSk: `${q.symbol} ($${q.sellUsd.toFixed(2)}) pod minimom $${swapMinUsd}.`,
        });
        continue;
      }
      if (q.slippagePct !== null && q.slippagePct > maxSlippagePct) {
        rejectedQuotes.push({
          quote: q,
          reasonSk: `${q.symbol}: živý slippage ${q.slippagePct.toFixed(2)} % > limit ${maxSlippagePct.toFixed(1)} %.`,
        });
        continue;
      }
      acceptedQuotes.push(q);
    }

    if (rejectedQuotes.length > 0 && rejectedQuotes.some((r) => r.reasonSk.includes('slippage'))) {
      exekutor = {
        status: 'BLOCKED',
        verdictCode: 'BLOCKED_BY_SLIPPAGE_GUARD',
        leverageMultiplier,
        acceptedQuotes,
        rejectedQuotes,
        hyperliquidTacticalNoteSk,
        reasonSk: `Slippage guard (> ${maxSlippagePct.toFixed(1)} %) zamietol ${rejectedQuotes.length} príkaz(ov): ${rejectedQuotes.map((r) => r.reasonSk).join(' ')}`,
      };
    } else {
      const okLiveCount = acceptedQuotes.filter((q) => q.quoteStatus === 'OK').length;
      const macroNote = input.macroShieldActive
        ? ` Macro Shield aktívny → pákový multiplikátor znížený na ${leverageMultiplier}×.`
        : '';
      exekutor = {
        status: 'SIMULATED',
        verdictCode: 'SIMULATED_SHADOW_EXECUTION',
        leverageMultiplier,
        acceptedQuotes,
        rejectedQuotes,
        hyperliquidTacticalNoteSk,
        reasonSk: `SHADOW MODE: simulovaných ${acceptedQuotes.length} príkazov (${okLiveCount} živých CoW Swap / Jupiter kotácií, slippage ≤ ${maxSlippagePct.toFixed(1)} %).${macroNote} Žiadna on-chain transakcia nebola podpísaná.`,
      };
    }
  }

  // ── 3. AGENT 3: ZBERAČ ZISKOV (VAULT & COLD STORAGE + HARD NO_SELL_LOCK) ─
  const hardNoSellLock = Boolean(input.noSellLock) || input.sBtc < NO_SELL_LOCK_S_BTC_THRESHOLD;
  const requestedBtcOutflowUsd = Math.max(0, input.requestedBtcOutflowUsd ?? 0);
  const arbProfitUsd = Math.max(0, input.arbExcessProfitUsd ?? 0);
  const solProfitUsd = Math.max(0, input.solanaExcessProfitUsd ?? 0);
  const hlProfitUsd = Math.max(0, input.hyperliquidProfitUsd ?? 0);
  const coldBtcUsd = Math.max(0, input.pendingColdBtcUsd ?? 0);

  const telegramAlertsSk: string[] = [];
  if (hlProfitUsd >= hlWithdrawAlertUsd) {
    telegramAlertsSk.push(
      `Hyperliquid zisk $${hlProfitUsd.toFixed(0)} ≥ $${hlWithdrawAlertUsd}: podpíš 1-click L1 výber USDC na Arbitrum (Trade-Only API kľúč nikdy nemá právo výberu).`,
    );
  }
  if (coldBtcUsd >= btcColdSweepMinUsd) {
    telegramAlertsSk.push(
      `BTC Cold Storage dávka $${coldBtcUsd.toFixed(0)} ≥ $${btcColdSweepMinUsd}: pripravený čistý UTXO sweep do hardware peňaženky.`,
    );
  }

  const arbProfitSweepUsd = arbProfitUsd >= swapMinUsd ? arbProfitUsd : 0;
  const solanaBridgeBackReady = solProfitUsd >= bridgeMinUsd;

  let zberacZiskov: ZberacZiskovDecision;
  if (hardNoSellLock) {
    const blockedDetail =
      requestedBtcOutflowUsd > 0
        ? `Požadovaný odliv/predaj BTC ($${requestedBtcOutflowUsd.toFixed(0)}) bol fyzicky zablokovaný`
        : 'Akýkoľvek predaj alebo odliv BTC je fyzicky zablokovaný';

    zberacZiskov = {
      status: 'BLOCKED',
      verdictCode: 'BLOCKED_BY_NO_SELL_LOCK',
      noSellLockBlocked: true,
      arbProfitSweepUsd,
      solanaBridgeBackReady,
      telegramAlertsSk,
      reasonSk: `NO_SELL_LOCK aktívny (S_BTC ${input.sBtc.toFixed(1)} < ${NO_SELL_LOCK_S_BTC_THRESHOLD}): ${blockedDetail}.${telegramAlertsSk.length > 0 ? ' ' + telegramAlertsSk.join(' ') : ''}`,
    };
  } else {
    const actions: string[] = [];
    if (arbProfitSweepUsd >= swapMinUsd) {
      actions.push(`Arbitrum zisk $${arbProfitSweepUsd.toFixed(0)} → WBTC / sUSDS (≥ $${swapMinUsd})`);
    }
    if (solanaBridgeBackReady) {
      actions.push(`Solana zisk $${solProfitUsd.toFixed(0)} → bridge USDC späť na Arbitrum (≥ $${bridgeMinUsd})`);
    } else if (solProfitUsd >= swapMinUsd) {
      actions.push(`Solana zisk $${solProfitUsd.toFixed(0)} → RWA (GLDx / SPYx / BRK.Bx)`);
    }
    if (telegramAlertsSk.length > 0) {
      actions.push(...telegramAlertsSk);
    }

    const hasAlert = telegramAlertsSk.length > 0;
    zberacZiskov = {
      status: hasAlert ? 'ALERT' : 'SIMULATED',
      verdictCode: hasAlert ? 'SWEEP_ALERT_READY' : 'VAULT_SWEEP_SIMULATED',
      noSellLockBlocked: false,
      arbProfitSweepUsd,
      solanaBridgeBackReady,
      telegramAlertsSk,
      reasonSk:
        actions.length > 0
          ? `SHADOW MODE zber ziskov: ${actions.join(' · ')}.`
          : `Zberač ziskov overil prahy (Swap $${swapMinUsd} · Bridge/HL $${bridgeMinUsd} · Cold BTC $${btcColdSweepMinUsd}) — zatiaľ bez nutného presunu.`,
    };
  }

  const statusToSk = (s: 'SIMULATED' | 'BLOCKED' | 'HALTED' | 'ALERT') => {
    if (s === 'SIMULATED') return 'SIMULOVANÉ' as const;
    if (s === 'BLOCKED') return 'BLOKOVANÉ' as const;
    if (s === 'HALTED') return 'ZASTAVENÉ' as const;
    return 'ALERT' as const;
  };

  const logs: DefaiAgentLogEntry[] = [
    {
      id: `${runId}-pokladnik`,
      run_id: runId,
      agent_key: 'pokladnik',
      agent_name_sk: 'Pokladník',
      execution_mode: 'SHADOW_MODE',
      status: pokladnik.status,
      status_sk: statusToSk(pokladnik.status),
      verdict_code: pokladnik.verdictCode,
      reason_sk: pokladnik.reasonSk,
      payload: {
        effectiveBudgetUsd: pokladnik.effectiveBudgetUsd,
        arbDexBucketUsd: pokladnik.arbDexBucketUsd,
        defiSaverWbtcBucketUsd: pokladnik.defiSaverWbtcBucketUsd,
        solanaBridgeQueueUsd: pokladnik.solanaBridgeQueueUsd,
        bridgeMinUsd,
      },
      created_at: nowIso,
    },
    {
      id: `${runId}-exekutor`,
      run_id: runId,
      agent_key: 'exekutor',
      agent_name_sk: 'Exekútor',
      execution_mode: 'SHADOW_MODE',
      status: exekutor.status,
      status_sk: statusToSk(exekutor.status),
      verdict_code: exekutor.verdictCode,
      reason_sk: exekutor.reasonSk,
      payload: {
        acceptedCount: exekutor.acceptedQuotes.length,
        rejectedCount: exekutor.rejectedQuotes.length,
        leverageMultiplier: exekutor.leverageMultiplier,
        maxSlippagePct,
      },
      created_at: nowIso,
    },
    {
      id: `${runId}-zberac`,
      run_id: runId,
      agent_key: 'zberac_ziskov',
      agent_name_sk: 'Zberač ziskov',
      execution_mode: 'SHADOW_MODE',
      status: zberacZiskov.status,
      status_sk: statusToSk(zberacZiskov.status),
      verdict_code: zberacZiskov.verdictCode,
      reason_sk: zberacZiskov.reasonSk,
      payload: {
        sBtc: input.sBtc,
        noSellLockBlocked: zberacZiskov.noSellLockBlocked,
        telegramAlertsCount: zberacZiskov.telegramAlertsSk.length,
        thresholds: { swapMinUsd, bridgeMinUsd, hlWithdrawAlertUsd, btcColdSweepMinUsd },
      },
      created_at: nowIso,
    },
  ];

  return {
    runId,
    executionMode: 'SHADOW_MODE',
    halted: false,
    pokladnik,
    exekutor,
    zberacZiskov,
    logs,
  };
}
