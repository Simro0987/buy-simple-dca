import type {
  AdvisorLimitOrder,
  AdvisorTransaction,
  AiBriefingRow,
  MarketCache,
  ProtocolAlertRow,
  SystemState,
} from '@/lib/advisorAssets';
import type { CycleEvaluationResult } from '@/lib/cycleEngine';
import type { ScoringEngineResult } from '@/lib/scoringEngine';
import type { ExecutionPlanResult } from '@/lib/executionEngine';
import type { PortfolioAndRotationResult } from '@/lib/rotationEngine';
import type { CapitulationEngineResult } from '@/lib/capitulationEngine';
import type { VaultEngineResult } from '@/lib/vaultEngine';
import type { DefiSaverLeverageResult } from '@/lib/leverageEngine';
import { summarizeSentinelAlerts } from '@/lib/sentinelEngine';

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates UTF-8 with BOM CSV for complete transactions journal (Excel & Google Sheets safe).
 */
export function buildTransactionsCsv(transactions: AdvisorTransaction[]): string {
  const headers = [
    'Dátum',
    'Typ',
    'Aktívum',
    'Kusy',
    'Cena USD',
    'Suma USD',
    'Cena BTC v čase nákupu',
    'Cena v BTC',
    'Tieňové BTC pre benchmark',
    'Poznámka',
  ];

  const rows = [...transactions]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .map((tx) =>
      [
        tx.created_at,
        tx.tx_type,
        tx.asset_symbol,
        tx.quantity,
        tx.price_usd,
        tx.total_usd,
        tx.btc_price_at_tx,
        tx.price_in_btc,
        tx.benchmark_btc_qty,
        tx.note ?? '',
      ]
        .map(escapeCsvCell)
        .join(','),
    );

  // UTF-8 BOM (\uFEFF) ensures Slovak diacritics open properly in Excel & Google Sheets
  return `\uFEFF${headers.map(escapeCsvCell).join(',')}\r\n${rows.join('\r\n')}\r\n`;
}

export interface DeterministicReportSnapshot {
  exported_at: string;
  app: 'BTC Accumulation & Cycle Advisor';
  cycle: {
    cycle_phase: string;
    weeks_since_pivot: number;
    expected_phase_weeks: number;
    ewma_bear_weeks: number;
    ewma_bull_weeks: number;
    drawdown_from_ath_pct: number;
    s_btc: number;
    components: {
      p_valuation: number;
      p_momentum: number;
      p_time: number;
    };
    zone: string;
    no_sell_lock: boolean;
    above_50d_ema: boolean;
    above_200w_sma: boolean;
    btc_floor_active: boolean;
  };
  capitulation_and_stress_test: {
    anchor_label: string;
    anchor_price_usd: number;
    mvrv_source: string;
    mvrv_ratio: number;
    distance_pct: number;
    accelerator_active: boolean;
    override_drip_in_pct: number | null;
    aave_v3_stress_test: CapitulationEngineResult['aaveStressTest'];
  };
  leverage_defi_saver: {
    aave_usdc_borrow_apy: number | null;
    high_borrow_apy_warning: boolean;
    net_equity_core_btc: number;
    gross_collateral_wbtc: number;
    defi_debt_usdc: number;
    current_leverage: number;
    current_ratio_pct: number | null;
    current_ltv_pct: number;
    target_leverage: number;
    auto_repay: DefiSaverLeverageResult['autoRepay'];
    auto_boost: DefiSaverLeverageResult['autoBoost'];
    todays_action: DefiSaverLeverageResult['rebalance'];
  } | null;
  protocol_sentinel: {
    overall_status: 'OK' | 'WARNING' | 'CRITICAL';
    latest_checked_at: string | null;
    checks: ProtocolAlertRow[];
  };
  latest_ai_briefing: {
    created_at: string;
    provider_model: string;
    macro_shield_active: boolean;
    summary_bullets: string[];
  } | null;
  dca_scoring_and_weights: Array<{
    symbol: string;
    category: string;
    network: string;
    eligible: boolean;
    blocked_reason: string | null;
    current_share_pct: number;
    raw_score: number;
    dynamic_weight_pct: number;
    discount_score: number;
    inverse_vol_score: number;
    trend_score: number;
  }>;
  weekly_execution_plan: {
    weekly_input_usd: number;
    mode: string;
    effective_deploy_usd: number;
    saved_to_reserve_usd: number;
    boost_from_reserve_usd: number;
    arbitrum_total_usd: number;
    solana_total_usd: number;
    hyperevm_total_usd: number;
    near_total_usd: number;
    orders: Array<{
      symbol: string;
      execution_symbol: string;
      total_usd: number;
      market_usd: number;
      limit_usd: number;
      limit_price_usd: number | null;
    }>;
  };
  open_7d_limits: AdvisorLimitOrder[];
  active_rotation_triggers: PortfolioAndRotationResult['rotationTriggers'];
  vault_80_20: {
    total_vault_usd: number;
    bear_ammo_usd: number;
    bear_ammo_share_pct: number;
    permanent_usd: number;
    permanent_share_pct: number;
    pending_solana_bridge_usd: number;
    weekly_drip: VaultEngineResult['weeklyDrip'];
    solana_bridge: VaultEngineResult['solanaBridge'];
    holdings: VaultEngineResult['holdings'];
  };
  btc_100pct_benchmark: PortfolioAndRotationResult['benchmark'];
  market_sanity: {
    updated_at: string | null;
    sanity_status: string;
    sanity_warnings: string[];
    btc_price_usd: number | null;
    fear_greed_index: number | null;
    mstr_mnav: number | null;
    aave_usdc_borrow_apy: number | null;
    nasdaq_open: boolean;
  };
  system_state: {
    cash_reserve_usd: number;
    cold_storage_btc: number;
    defi_collateral_wbtc: number;
    defi_debt_usdc: number;
    pending_cold_storage_usd: number;
    pending_solana_bridge_usd: number;
  };
}

export function buildDeterministicJsonReport(params: {
  state: SystemState;
  market: MarketCache | null;
  cycle: CycleEvaluationResult;
  capitulation: CapitulationEngineResult;
  scoring: ScoringEngineResult;
  execution: ExecutionPlanResult;
  portfolio: PortfolioAndRotationResult;
  vault: VaultEngineResult;
  limitOrders: AdvisorLimitOrder[];
  leverage?: DefiSaverLeverageResult | null;
  protocolAlerts?: ProtocolAlertRow[];
  latestBriefing?: AiBriefingRow | null;
  now?: Date;
}): DeterministicReportSnapshot {
  const {
    state,
    market,
    cycle,
    capitulation,
    scoring,
    execution,
    portfolio,
    vault,
    limitOrders,
    leverage = null,
    protocolAlerts = [],
    latestBriefing = null,
    now = new Date(),
  } = params;

  const sentinelSummary = summarizeSentinelAlerts(protocolAlerts);

  return {
    exported_at: now.toISOString(),
    app: 'BTC Accumulation & Cycle Advisor',
    cycle: {
      cycle_phase: cycle.phase,
      weeks_since_pivot: cycle.weeksSincePivot,
      expected_phase_weeks: cycle.expectedPhaseWeeks,
      ewma_bear_weeks: cycle.ewmaBearWeeks,
      ewma_bull_weeks: cycle.ewmaBullWeeks,
      drawdown_from_ath_pct: cycle.drawdownFromAthPct,
      s_btc: cycle.sBtc,
      components: {
        p_valuation: cycle.pValuation,
        p_momentum: cycle.pMomentum,
        p_time: cycle.pTime,
      },
      zone: `${cycle.zone.id} (${cycle.zone.rangeLabel})`,
      no_sell_lock: cycle.noSellLock,
      above_50d_ema: cycle.above50dEma,
      above_200w_sma: cycle.above200wSma,
      btc_floor_active: cycle.btcFloorActive,
    },
    capitulation_and_stress_test: {
      anchor_label: capitulation.anchorLabel,
      anchor_price_usd: capitulation.anchorPriceUsd,
      mvrv_source: capitulation.mvrvSource,
      mvrv_ratio: capitulation.mvrvRatio,
      distance_pct: capitulation.distancePct,
      accelerator_active: capitulation.acceleratorActive,
      override_drip_in_pct: capitulation.overrideDripInPct,
      aave_v3_stress_test: capitulation.aaveStressTest,
    },
    leverage_defi_saver: leverage
      ? {
          aave_usdc_borrow_apy: leverage.aaveUsdcBorrowApy,
          high_borrow_apy_warning: leverage.highBorrowApyWarning,
          net_equity_core_btc: leverage.equity.netCoreBtc,
          gross_collateral_wbtc: leverage.equity.defiCollateralWbtc,
          defi_debt_usdc: leverage.equity.defiDebtUsdc,
          current_leverage: leverage.currentLeverage,
          current_ratio_pct: leverage.currentRatioPct,
          current_ltv_pct: leverage.currentLtvPct,
          target_leverage: leverage.targetLeverage,
          auto_repay: leverage.autoRepay,
          auto_boost: leverage.autoBoost,
          todays_action: leverage.rebalance,
        }
      : null,
    protocol_sentinel: {
      overall_status: sentinelSummary.overallSeverity,
      latest_checked_at: sentinelSummary.latestCheckedAt,
      checks: sentinelSummary.alerts,
    },
    latest_ai_briefing: latestBriefing
      ? {
          created_at: latestBriefing.created_at,
          provider_model: latestBriefing.provider_model,
          macro_shield_active: latestBriefing.macro_shield_active,
          summary_bullets: latestBriefing.summary_bullets,
        }
      : null,
    dca_scoring_and_weights: scoring.assets.map((a) => ({
      symbol: a.asset.symbol,
      category: a.asset.category,
      network: a.asset.network,
      eligible: a.eligible,
      blocked_reason: a.blockedReasonSk,
      current_share_pct: a.currentSharePct,
      raw_score: a.rawScore,
      dynamic_weight_pct: a.dynamicWeightPct,
      discount_score: a.discountScore,
      inverse_vol_score: a.inverseVolScore,
      trend_score: a.trendScore,
    })),
    weekly_execution_plan: {
      weekly_input_usd: execution.weeklyInputUsd,
      mode: execution.mode,
      effective_deploy_usd: execution.effectiveDeployUsd,
      saved_to_reserve_usd: execution.savedToReserveUsd,
      boost_from_reserve_usd: execution.boostFromReserveUsd,
      arbitrum_total_usd: execution.arbitrumTotalUsd,
      solana_total_usd: execution.solanaTotalUsd,
      hyperevm_total_usd: execution.hyperevmTotalUsd,
      near_total_usd: execution.nearTotalUsd,
      orders: execution.orders.map((o) => ({
        symbol: o.asset.symbol,
        execution_symbol: o.executionSymbol,
        total_usd: o.totalUsd,
        market_usd: o.marketUsd,
        limit_usd: o.limitUsd,
        limit_price_usd: o.limitPriceUsd,
      })),
    },
    open_7d_limits: limitOrders.filter((l) => l.status === 'OPEN'),
    active_rotation_triggers: portfolio.rotationTriggers,
    vault_80_20: {
      total_vault_usd: vault.totalVaultUsd,
      bear_ammo_usd: vault.bearAmmoUsd,
      bear_ammo_share_pct: vault.bearAmmoSharePct,
      permanent_usd: vault.permanentUsd,
      permanent_share_pct: vault.permanentSharePct,
      pending_solana_bridge_usd: state.pending_solana_bridge_usd,
      weekly_drip: vault.weeklyDrip,
      solana_bridge: vault.solanaBridge,
      holdings: vault.holdings,
    },
    btc_100pct_benchmark: portfolio.benchmark,
    market_sanity: {
      updated_at: market?.updated_at ?? null,
      sanity_status: market?.sanity_status ?? 'VERIFY_DATA',
      sanity_warnings: market?.sanity_warnings ?? [],
      btc_price_usd: market?.btc_price_usd ?? null,
      fear_greed_index: market?.fear_greed_index ?? null,
      mstr_mnav: market?.mstr_mnav ?? null,
      aave_usdc_borrow_apy: market?.aave_usdc_borrow_apy ?? null,
      nasdaq_open: market?.nasdaq_open ?? false,
    },
    system_state: {
      cash_reserve_usd: state.cash_reserve_usd,
      cold_storage_btc: state.cold_storage_btc,
      defi_collateral_wbtc: state.defi_collateral_wbtc,
      defi_debt_usdc: state.defi_debt_usdc,
      pending_cold_storage_usd: state.pending_cold_storage_usd ?? 0,
      pending_solana_bridge_usd: state.pending_solana_bridge_usd,
    },
  };
}

export function triggerFileDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
