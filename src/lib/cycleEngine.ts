/**
 * Cycle-Trigger Profit Engine
 * Combines market cycle phase with profit-taking levels to dynamically adjust sell %
 * and generate re-entry signals during bear markets.
 */

import { MarketCycleResult } from '@/hooks/useMarketCycle';
import { AdvancedMarketData } from '@/hooks/useAdvancedMarket';
import { PROFIT_CONFIGS, TokenProfitConfig, ProfitLevel, computeProfitPct, isLevelExecuted } from '@/lib/profitTaking';

// ──── Market Cycle Phases ────
export type CyclePhase =
  | 'bear_capitulation'
  | 'early_accumulation'
  | 'mid_bull'
  | 'late_bull'
  | 'distribution';

export interface CyclePhaseInfo {
  phase: CyclePhase;
  label: string;
  color: string;
  emoji: string;
  confidence: number; // 0-100
  profitMultiplier: number; // 1.0 = normal, 1.5 = sell 50% more
  btcSellAllowed: boolean;
  stablePct: number; // % of proceeds to stablecoins (override)
}

export function detectCyclePhase(
  cycleScore: number,
  advancedData?: AdvancedMarketData | null,
): CyclePhaseInfo {
  const fundingRate = advancedData?.tradingMetrics?.fundingRate ?? 0;
  const whaleFlow = advancedData?.whaleActivity?.netFlow ?? 'neutral';
  const socialSentiment = advancedData?.socialSentiment ?? 'neutral';

  // Adjust score based on advanced metrics
  let adjustedScore = cycleScore;
  if (fundingRate > 0.03) adjustedScore += 8; // overheated funding
  if (fundingRate < -0.02) adjustedScore -= 8; // shorts paying
  if (whaleFlow === 'outflow') adjustedScore += 5;
  if (whaleFlow === 'inflow') adjustedScore -= 5;
  if (socialSentiment === 'bullish') adjustedScore += 3;
  if (socialSentiment === 'bearish') adjustedScore -= 3;
  adjustedScore = Math.max(0, Math.min(100, adjustedScore));

  // Confidence based on indicator agreement
  const confidence = Math.min(95, 50 + Math.abs(adjustedScore - 50));

  if (adjustedScore <= 15) {
    return {
      phase: 'bear_capitulation', label: 'Kapitulácia', color: '#10B981',
      emoji: '🟢', confidence, profitMultiplier: 0.5, btcSellAllowed: false, stablePct: 0,
    };
  }
  if (adjustedScore <= 35) {
    return {
      phase: 'early_accumulation', label: 'Akumulácia', color: '#3B82F6',
      emoji: '🔵', confidence, profitMultiplier: 0.7, btcSellAllowed: false, stablePct: 20,
    };
  }
  if (adjustedScore <= 60) {
    return {
      phase: 'mid_bull', label: 'Rastový trh', color: '#F59E0B',
      emoji: '🟡', confidence, profitMultiplier: 1.0, btcSellAllowed: false, stablePct: 30,
    };
  }
  if (adjustedScore <= 80) {
    return {
      phase: 'late_bull', label: 'Neskorý rast', color: '#F97316',
      emoji: '🟠', confidence, profitMultiplier: 1.5, btcSellAllowed: false, stablePct: 40,
    };
  }
  return {
    phase: 'distribution', label: 'Distribúcia / Top Risk', color: '#EF4444',
    emoji: '🔴', confidence, profitMultiplier: 2.0, btcSellAllowed: true, stablePct: 50,
  };
}

// ──── Smart Sell Calculation ────
export interface SmartSellAction {
  tokenId: string;
  symbol: string;
  profitPct: number;
  baseSellPct: number;
  adjustedSellPct: number;
  reason: string;
  urgency: 'low' | 'medium' | 'high' | 'critical';
  btcPct: number; // % to BTC
  stablePct: number; // % to stablecoins
}

export function computeSmartSells(
  configs: TokenProfitConfig[],
  currentPrices: Record<string, number>,
  avgCosts: Record<string, number>,
  holdings: Record<string, number>,
  cyclePhase: CyclePhaseInfo,
  advancedData?: AdvancedMarketData | null,
): SmartSellAction[] {
  const actions: SmartSellAction[] = [];
  const fundingRate = advancedData?.tradingMetrics?.fundingRate ?? 0;
  const whaleFlow = advancedData?.whaleActivity?.netFlow ?? 'neutral';

  for (const config of configs) {
    const avgCost = avgCosts[config.id] ?? 0;
    const currentPrice = currentPrices[config.id] ?? 0;
    if (avgCost <= 0 || currentPrice <= 0) continue;

    const pPct = computeProfitPct(currentPrice, avgCost);

    for (let i = 0; i < config.levels.length; i++) {
      const level = config.levels[i];
      if (isLevelExecuted(config.id, level.profitPct)) continue;

      // Check if previous level is executed (sequential rule)
      const prevExecuted = i === 0 || isLevelExecuted(config.id, config.levels[i - 1].profitPct);
      if (!prevExecuted) break;

      if (pPct < level.profitPct) break; // not reached

      // BTC special logic
      if (config.id === 'btc' || config.symbol === 'BTC') {
        if (!cyclePhase.btcSellAllowed) {
          // Only sell BTC in extreme euphoria
          if (cyclePhase.phase !== 'distribution') continue;
        }
      }

      // Calculate adjusted sell %
      let adjustedSell = level.sellPct * cyclePhase.profitMultiplier;

      // Extra adjustments for specific conditions
      const reasons: string[] = [];

      if (cyclePhase.phase === 'late_bull' || cyclePhase.phase === 'distribution') {
        reasons.push('trh v neskorej fáze');
      }

      if (fundingRate > 0.03) {
        adjustedSell *= 1.2;
        reasons.push('funding prehriaty');
      }

      if (whaleFlow === 'outflow') {
        adjustedSell *= 1.15;
        reasons.push('whale výpredaj');
      }

      // Cap at reasonable max
      adjustedSell = Math.min(adjustedSell, level.sellPct * 2.5);
      adjustedSell = Math.round(adjustedSell * 10) / 10;

      // Determine urgency
      let urgency: SmartSellAction['urgency'] = 'low';
      if (cyclePhase.phase === 'distribution') urgency = 'critical';
      else if (cyclePhase.phase === 'late_bull') urgency = 'high';
      else if (adjustedSell > level.sellPct) urgency = 'medium';

      // Profit distribution
      const btcPct = cyclePhase.phase === 'distribution'
        ? 100 - cyclePhase.stablePct
        : level.btcPct;
      const stablePct = 100 - btcPct;

      const reason = reasons.length > 0
        ? `${config.symbol} +${pPct.toFixed(0)}% a ${reasons.join(', ')} → predaj ${adjustedSell}%`
        : `${config.symbol} dosiahol +${level.profitPct}% → predaj ${adjustedSell}%`;

      actions.push({
        tokenId: config.id,
        symbol: config.symbol,
        profitPct: pPct,
        baseSellPct: level.sellPct,
        adjustedSellPct: adjustedSell,
        reason,
        urgency,
        btcPct,
        stablePct,
      });

      break; // only first unreached level per token
    }
  }

  // Sort by urgency
  const urgencyOrder = { critical: 0, high: 1, medium: 2, low: 3 };
  actions.sort((a, b) => urgencyOrder[a.urgency] - urgencyOrder[b.urgency]);

  return actions;
}

// ──── Re-Entry Engine ────
export interface ReEntrySignal {
  active: boolean;
  phase: number; // 1-4 (which deployment stage)
  deployPct: number; // % of stablecoin war chest to deploy
  reason: string;
  conditions: string[];
}

export function computeReEntry(
  cycleScore: number,
  fearGreedValue: number,
  btcDrawdownPct: number, // negative, e.g. -30
  advancedData?: AdvancedMarketData | null,
): ReEntrySignal {
  const conditions: string[] = [];
  let buyScore = 0;

  if (fearGreedValue < 25) {
    buyScore += 30;
    conditions.push(`Fear & Greed = ${fearGreedValue} (extrémny strach)`);
  } else if (fearGreedValue < 40) {
    buyScore += 15;
    conditions.push(`Fear & Greed = ${fearGreedValue} (strach)`);
  }

  if (btcDrawdownPct < -30) {
    buyScore += 30;
    conditions.push(`BTC -${Math.abs(btcDrawdownPct).toFixed(0)}% od ATH`);
  } else if (btcDrawdownPct < -20) {
    buyScore += 15;
    conditions.push(`BTC -${Math.abs(btcDrawdownPct).toFixed(0)}% od ATH`);
  }

  // RSI-like proxy from cycle score
  if (cycleScore < 20) {
    buyScore += 20;
    conditions.push('Cycle score oversold');
  }

  const fundingRate = advancedData?.tradingMetrics?.fundingRate ?? 0;
  if (fundingRate < -0.01) {
    buyScore += 10;
    conditions.push('Negatívny funding (shorty platia)');
  }

  if (buyScore < 40) {
    return { active: false, phase: 0, deployPct: 0, reason: '', conditions: [] };
  }

  // Staged re-entry: 4 phases
  let phase = 1;
  let deployPct = 25;
  if (buyScore >= 80) { phase = 4; deployPct = 25; } // deploy all 4 tranches
  else if (buyScore >= 65) { phase = 3; deployPct = 25; }
  else if (buyScore >= 50) { phase = 2; deployPct = 25; }

  return {
    active: true,
    phase,
    deployPct,
    reason: `Buy zóna detegovaná (skóre: ${buyScore}) → nasaď ${deployPct}% stablecoinov (fáza ${phase}/4)`,
    conditions,
  };
}

// ──── Stablecoin War Chest ────
export interface WarChestStatus {
  mode: 'accumulate' | 'deploy' | 'hold';
  label: string;
  stablePctTarget: number; // target % of profits to stables
  description: string;
  /** Recommended USD amount to move into stablecoins right now (0 if not applicable) */
  recommendedMoveUsd: number;
  /** Current stablecoin balance in USD */
  currentStableUsd: number;
  /** Target stablecoin balance in USD based on portfolio + phase */
  targetStableUsd: number;
  /** Human readable action line (Slovak) */
  actionLabel: string;
}

/**
 * Calculate concrete USD amount to shift into stablecoins on phase transition.
 * @param phase Current cycle phase
 * @param totalPortfolioUsd Total portfolio value (risk assets + stables) in USD
 * @param currentStableUsd Current stablecoin balance in USD
 */
export function getWarChestMode(
  phase: CyclePhase,
  totalPortfolioUsd: number = 0,
  currentStableUsd: number = 0,
): WarChestStatus {
  const computeMove = (targetPct: number): { target: number; move: number } => {
    const target = (totalPortfolioUsd * targetPct) / 100;
    const move = Math.max(0, target - currentStableUsd);
    return { target, move };
  };

  switch (phase) {
    case 'distribution': {
      const { target, move } = computeMove(50);
      return {
        mode: 'accumulate',
        label: '🛡️ War Chest: Akumuluj (Top Risk)',
        stablePctTarget: 50,
        description: 'Top Risk → 50% BTC / 50% Stablecoins. Buduj rezervu na re-entry.',
        recommendedMoveUsd: move,
        currentStableUsd,
        targetStableUsd: target,
        actionLabel: move > 0
          ? `Presuň ~${move.toFixed(0)} USD do stablecoinov (cieľ: ${target.toFixed(0)} USD = 50%)`
          : `Cieľ splnený: ${currentStableUsd.toFixed(0)} USD ≥ 50% portfólia`,
      };
    }
    case 'late_bull': {
      const { target, move } = computeMove(40);
      return {
        mode: 'accumulate',
        label: '🟠 War Chest: Zvyšuj (Profit zóna)',
        stablePctTarget: 40,
        description: 'Neskorý rast → zvýš podiel stablecoinov v profitoch.',
        recommendedMoveUsd: move,
        currentStableUsd,
        targetStableUsd: target,
        actionLabel: move > 0
          ? `Presuň ~${move.toFixed(0)} USD do stablecoinov (cieľ: ${target.toFixed(0)} USD = 40%)`
          : `Cieľ splnený: ${currentStableUsd.toFixed(0)} USD ≥ 40% portfólia`,
      };
    }
    case 'bear_capitulation':
    case 'early_accumulation': {
      const tranche = currentStableUsd * 0.25;
      return {
        mode: 'deploy',
        label: '🟢 War Chest: Nasadzuj',
        stablePctTarget: 0,
        description: 'Buy zóna → nasaď stablecoiny na nákup. Staged re-entry (25% kroky).',
        recommendedMoveUsd: 0,
        currentStableUsd,
        targetStableUsd: 0,
        actionLabel: currentStableUsd > 0
          ? `Nasaď ~${tranche.toFixed(0)} USD zo stablecoinov (1 tranža = 25% z ${currentStableUsd.toFixed(0)} USD)`
          : 'Žiadne stablecoiny na nasadenie',
      };
    }
    default: {
      const { target, move } = computeMove(30);
      return {
        mode: 'hold',
        label: '🟡 War Chest: Drž',
        stablePctTarget: 30,
        description: 'Neutrálny trh → drž existujúce stablecoiny, štandardné rozdelenie ziskov.',
        recommendedMoveUsd: move,
        currentStableUsd,
        targetStableUsd: target,
        actionLabel: move > 0
          ? `Voliteľné: presuň ~${move.toFixed(0)} USD do stablecoinov (cieľ: 30%)`
          : `Drž súčasných ${currentStableUsd.toFixed(0)} USD v stablecoinoch`,
      };
    }
  }
}

// ============================================================================
// BTC ACCUMULATION & CYCLE ADVISOR — DETERMINISTIC CYCLE ENGINE (PROMPT 2)
// ============================================================================

import { composeSBtc } from '@/lib/phase1/sBtc';
import { evaluateMacroGate } from '@/lib/phase1/macroGate';
import type {
  CycleMarketPhase,
  HysteresisFlags,
  MarketCache,
  SystemState,
} from '@/lib/advisorAssets';

export type SBtcZoneId =
  | 'EXTREME_BOTTOM'   // < 15
  | 'DEEP_VALUE'       // 15 - 25
  | 'ACCUMULATION'     // 25 - 40
  | 'NEUTRAL_HOLD'     // 40 - 65
  | 'DELEVERAGE_WARN'  // 65 - 78
  | 'DRIP_OUT_1'       // 78 - 86
  | 'DRIP_OUT_2'       // 86 - 94
  | 'EUPHORIA_PEAK';   // > 94

export interface SBtcZoneSpec {
  id: SBtcZoneId;
  min: number;
  max: number;
  rangeLabel: string;
  titleSk: string;
  instructionSk: string;
  aaveLeverageGuidanceSk: string;
  baseVaultDripPct: number;
  tone: 'emerald' | 'teal' | 'sky' | 'slate' | 'amber' | 'orange' | 'red';
}

export const S_BTC_ZONES: readonly SBtcZoneSpec[] = [
  {
    id: 'EXTREME_BOTTOM',
    min: 0,
    max: 15,
    rangeLabel: '< 15',
    titleSk: 'Extrémne dno',
    instructionSk: 'Agresívna akumulácia BTC: nasadzuj rezervu (Deep Boost), čerpaj +8 % z Bear-munície do WBTC a zapni 1.4× páku na Aave V3.',
    aaveLeverageGuidanceSk: 'Zapnúť 1.4× páku na Aave V3 (Arbitrum WBTC / USDC) s DeFi Saver ochranou.',
    baseVaultDripPct: 8.0,
    tone: 'emerald',
  },
  {
    id: 'DEEP_VALUE',
    min: 15,
    max: 25,
    rangeLabel: '15 – 25',
    titleSk: 'Hlboká hodnota',
    instructionSk: 'Silná nákupná zóna: aktivuj Deep Boost z rezervy a presúvaj +5 % z Bear-munície (80 % WBTC / 20 % Satelity).',
    aaveLeverageGuidanceSk: 'Držať miernu páku max. 1.4× alebo čakať na potvrdenie dna pod S_BTC 15.',
    baseVaultDripPct: 5.0,
    tone: 'emerald',
  },
  {
    id: 'ACCUMULATION',
    min: 25,
    max: 40,
    rangeLabel: '25 – 40',
    titleSk: 'Akumulácia',
    instructionSk: 'Štandardné 100 % týždenné DCA doplnené o postupný prítok +2.5 % týždenne z Bear-munície do WBTC.',
    aaveLeverageGuidanceSk: 'Bez zmeny páky — udržiavaj bezpečný Health Factor nad 2.0.',
    baseVaultDripPct: 2.5,
    tone: 'teal',
  },
  {
    id: 'NEUTRAL_HOLD',
    min: 40,
    max: 65,
    rangeLabel: '40 – 65',
    titleSk: 'Neutrálna zóna',
    instructionSk: 'Pokračuj v 100 % týždennom DCA bez zásahu do Trezoru; nechaj pozície pracovať v trende.',
    aaveLeverageGuidanceSk: 'Držať existujúcu pozíciu bez navyšovania dlhu.',
    baseVaultDripPct: 0,
    tone: 'sky',
  },
  {
    id: 'DELEVERAGE_WARN',
    min: 65,
    max: 78,
    rangeLabel: '65 – 78',
    titleSk: 'Prehriatie — príprava na výstup',
    instructionSk: 'Zapni Brzdu DCA (25–50 % do cash rezervy) a stiahni páku na DeFi Saveri z 1.4× na 1.0×.',
    aaveLeverageGuidanceSk: 'Stiahnuť páku na DeFi Saveri z 1.4× na 1.0×',
    baseVaultDripPct: 0,
    tone: 'amber',
  },
  {
    id: 'DRIP_OUT_1',
    min: 78,
    max: 86,
    rangeLabel: '78 – 86',
    titleSk: 'Distribúcia I',
    instructionSk: 'Začni systematický odliv -2.0 % týždenne z ARB WBTC do sUSDS (65 %) a čakajúceho Solana bridge (35 %).',
    aaveLeverageGuidanceSk: 'Páka musí byť 1.0× (žiadny nový dlh).',
    baseVaultDripPct: -2.0,
    tone: 'orange',
  },
  {
    id: 'DRIP_OUT_2',
    min: 86,
    max: 94,
    rangeLabel: '86 – 94',
    titleSk: 'Distribúcia II',
    instructionSk: 'Zrýchlený odliv -4.0 % týždenne z ARB WBTC do 80/20 Trezoru ziskov; nové DCA ide cez Brzdu do sUSDS.',
    aaveLeverageGuidanceSk: 'Páka 1.0× — chráň zisky v sUSDS a 20 % trvalom majetku.',
    baseVaultDripPct: -4.0,
    tone: 'orange',
  },
  {
    id: 'EUPHORIA_PEAK',
    min: 94,
    max: 100.01,
    rangeLabel: '> 94',
    titleSk: 'Eufória / Vrchol cyklu',
    instructionSk: 'Maximálny odliv -6.0 % týždenne z ARB WBTC do Trezoru (67 % Cold Storage sa nikdy nepredáva).',
    aaveLeverageGuidanceSk: 'Nulový dlh — maximálna obrana kapitálu.',
    baseVaultDripPct: -6.0,
    tone: 'red',
  },
] as const;

export const EWMA_ALPHA = 0.45;
export const HYSTERESIS_MA_BAND = 0.02;
export const HYSTERESIS_S_BTC_POINTS = 3;

export interface CycleEvaluationResult {
  phase: CycleMarketPhase;
  phaseLabelSk: string;
  weeksSincePivot: number;
  expectedPhaseWeeks: number;
  ewmaBearWeeks: number;
  ewmaBullWeeks: number;
  drawdownFromAthPct: number;
  sBtc: number;
  pValuation: number;
  pMomentum: number;
  pTime: number;
  zone: SBtcZoneSpec;
  noSellLock: boolean;
  noSellLockReasonSk: string | null;
  above50dEma: boolean;
  above200wSma: boolean;
  btcFloorActive: boolean;
  nextHysteresisFlags: HysteresisFlags;
  statePatch: Partial<SystemState> | null;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function computePercentileRank(series: number[], current: number): number {
  if (!series || series.length === 0) return 50;
  let count = 0;
  for (const v of series) {
    if (v <= current) count++;
  }
  return clamp((count / series.length) * 100, 0, 100);
}

export function updateEwmaDuration(previousEwma: number, observedWeeks: number, alpha = EWMA_ALPHA): number {
  const safeObserved = Math.max(4, observedWeeks);
  return Number((alpha * safeObserved + (1 - alpha) * previousEwma).toFixed(2));
}

export function applyMaHysteresis(
  price: number,
  ma: number,
  previousAbove?: boolean,
  band = HYSTERESIS_MA_BAND,
): boolean {
  if (!Number.isFinite(price) || !Number.isFinite(ma) || ma <= 0) {
    return previousAbove ?? false;
  }
  if (previousAbove === true) {
    return price >= ma * (1 - band);
  }
  if (previousAbove === false) {
    return price > ma * (1 + band);
  }
  return price >= ma;
}

export function applyBtcFloorHysteresis(coreBtcSharePct: number, previousActive?: boolean): boolean {
  if (previousActive === true) {
    return coreBtcSharePct < 52;
  }
  return coreBtcSharePct < 50;
}

function findRawZone(sBtc: number): SBtcZoneSpec {
  for (const z of S_BTC_ZONES) {
    if (sBtc >= z.min && sBtc < z.max) return z;
  }
  return S_BTC_ZONES[S_BTC_ZONES.length - 1];
}

export function resolveZoneWithHysteresis(
  sBtc: number,
  previousZoneId?: string,
  overshoot = HYSTERESIS_S_BTC_POINTS,
): SBtcZoneSpec {
  const raw = findRawZone(sBtc);
  if (!previousZoneId) return raw;
  const prev = S_BTC_ZONES.find((z) => z.id === previousZoneId);
  if (!prev || prev.id === raw.id) return raw;

  if (sBtc >= prev.max) {
    if (sBtc >= prev.max + overshoot) return raw;
    return prev;
  }
  if (sBtc < prev.min) {
    if (sBtc <= prev.min - overshoot) return raw;
    return prev;
  }
  return prev;
}

export function weeksBetween(startDateIso: string | null | undefined, now: Date): number {
  if (!startDateIso) return 0;
  const start = new Date(startDateIso);
  if (Number.isNaN(start.getTime())) return 0;
  const diffMs = Math.max(0, now.getTime() - start.getTime());
  return Number((diffMs / (7 * 86400 * 1000)).toFixed(1));
}

export function isUsEquityMarketOpen(now = new Date()): boolean {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    if (weekday === 'Sat' || weekday === 'Sun') return false;
    const totalMinutes = hour * 60 + minute;
    return totalMinutes >= 9 * 60 + 30 && totalMinutes < 16 * 60;
  } catch {
    return false;
  }
}

export function evaluateBtcCycle(
  state: SystemState,
  market: MarketCache | null,
  coreBtcSharePct: number,
  now = new Date(),
): CycleEvaluationResult {
  const btcPrice = market?.btc_price_usd ?? 0;
  const sma200w = market?.btc_200w_sma ?? 0;
  const sma50w = market?.btc_50w_sma ?? 0;
  const sma200d = market?.btc_200d_sma ?? 0;
  const ema50d = market?.btc_50d_ema ?? 0;
  const weeklyRsi = market?.btc_weekly_rsi ?? 50;

  let phase: CycleMarketPhase = state.cycle_phase;
  let ewmaBearWeeks = state.ewma_bear_weeks || 54.7;
  let ewmaBullWeeks = state.ewma_bull_weeks || 151.4;
  let lastAthPrice = state.last_ath_price || 126198;
  let lastAthDate = state.last_ath_date || '2025-10-06';
  let lastLowPrice = state.last_low_price;
  let lastLowDate = state.last_low_date;
  const statePatch: Partial<SystemState> = {};
  const todayIso = now.toISOString().slice(0, 10);

  const drawdownFromAthPct =
    lastAthPrice > 0 && btcPrice > 0
      ? Math.max(0, ((lastAthPrice - btcPrice) / lastAthPrice) * 100)
      : 0;

  if (btcPrice > 0) {
    if (phase === 'BULL_MARKET') {
      if (btcPrice > lastAthPrice) {
        lastAthPrice = btcPrice;
        lastAthDate = todayIso;
        statePatch.last_ath_price = lastAthPrice;
        statePatch.last_ath_date = lastAthDate;
      }
      const deepDrop = drawdownFromAthPct >= 35;
      const belowTrend = sma50w > 0 && sma200d > 0 && btcPrice < sma50w && btcPrice < sma200d;
      if (deepDrop || belowTrend) {
        if (lastLowDate) {
          ewmaBullWeeks = updateEwmaDuration(ewmaBullWeeks, weeksBetween(lastLowDate, now));
          statePatch.ewma_bull_weeks = ewmaBullWeeks;
        }
        phase = 'BEAR_MARKET';
        statePatch.cycle_phase = phase;
        lastLowPrice = btcPrice;
        lastLowDate = todayIso;
        statePatch.last_low_price = lastLowPrice;
        statePatch.last_low_date = lastLowDate;
      }
    } else {
      if (lastLowPrice === null || btcPrice < lastLowPrice) {
        lastLowPrice = btcPrice;
        lastLowDate = todayIso;
        statePatch.last_low_price = lastLowPrice;
        statePatch.last_low_date = lastLowDate;
      }
      const newAth = btcPrice > lastAthPrice;
      const rebound60 =
        lastLowPrice !== null &&
        lastLowPrice > 0 &&
        btcPrice >= lastLowPrice * 1.6 &&
        sma200d > 0 &&
        sma50w > 0 &&
        btcPrice > sma200d &&
        btcPrice > sma50w;

      if (newAth || rebound60) {
        ewmaBearWeeks = updateEwmaDuration(ewmaBearWeeks, weeksBetween(lastAthDate, now));
        statePatch.ewma_bear_weeks = ewmaBearWeeks;
        phase = 'BULL_MARKET';
        statePatch.cycle_phase = phase;
        if (newAth) {
          lastAthPrice = btcPrice;
          lastAthDate = todayIso;
          statePatch.last_ath_price = lastAthPrice;
          statePatch.last_ath_date = lastAthDate;
        }
      }
    }
  }

  const pivotDate = phase === 'BEAR_MARKET' ? lastAthDate : (lastLowDate ?? lastAthDate);
  const weeksSincePivot = weeksBetween(pivotDate, now);
  const expectedPhaseWeeks = phase === 'BEAR_MARKET' ? ewmaBearWeeks : ewmaBullWeeks;

  const currentRatio200w = sma200w > 0 && btcPrice > 0 ? btcPrice / sma200w : 1.5;
  const ratioSeries = market?.payload?.btc_ratio_200w_series ?? [];
  const pValuation =
    ratioSeries.length >= 20
      ? computePercentileRank(ratioSeries, currentRatio200w)
      : clamp(((currentRatio200w - 0.8) / (3.8 - 0.8)) * 100, 0, 100);

  const rsiSeries = market?.payload?.btc_rsi_4y_series ?? [];
  const pMomentum =
    rsiSeries.length >= 20
      ? computePercentileRank(rsiSeries, weeklyRsi)
      : clamp(((weeklyRsi - 25) / (85 - 25)) * 100, 0, 100);

  const progress = expectedPhaseWeeks > 0 ? weeksSincePivot / expectedPhaseWeeks : 0;
  const pTime =
    phase === 'BEAR_MARKET'
      ? clamp(50 * (1 - progress), 0, 50)
      : clamp(20 + 80 * progress, 20, 100);

  // Phase 1: Fear & Greed is only a supplementary sentiment input (max 10 % weight)
  const sBtc = composeSBtc({ pValuation, pMomentum, pTime, fearGreed: market?.fear_greed_index ?? null });

  const prevFlags = state.hysteresis_flags ?? {};
  const above50dEma = applyMaHysteresis(btcPrice, ema50d, prevFlags.above_50d_ema);
  // Phase 1 KROK 0: below 200W SMA closes the gate; re-entry needs +2 % above the SMA
  const above200wSma = evaluateMacroGate(btcPrice, sma200w, prevFlags.above_200w_sma).open;
  const btcFloorActive = applyBtcFloorHysteresis(coreBtcSharePct, prevFlags.btc_floor_active);
  const zone = resolveZoneWithHysteresis(sBtc, prevFlags.last_s_btc_zone_id);

  const nextHysteresisFlags: HysteresisFlags = {
    above_50d_ema: above50dEma,
    above_200w_sma: above200wSma,
    btc_floor_active: btcFloorActive,
    last_s_btc_zone_id: zone.id,
  };

  if (
    prevFlags.above_50d_ema !== nextHysteresisFlags.above_50d_ema ||
    prevFlags.above_200w_sma !== nextHysteresisFlags.above_200w_sma ||
    prevFlags.btc_floor_active !== nextHysteresisFlags.btc_floor_active ||
    prevFlags.last_s_btc_zone_id !== nextHysteresisFlags.last_s_btc_zone_id
  ) {
    statePatch.hysteresis_flags = nextHysteresisFlags;
  }

  const noSellLock = phase === 'BEAR_MARKET' && sBtc < 45 && drawdownFromAthPct > 35;
  const noSellLockReasonSk = noSellLock
    ? `NO_SELL_LOCK aktívny (Bear market · S_BTC ${sBtc.toFixed(1)} < 45 · pokles -${drawdownFromAthPct.toFixed(1)} % z ATH) — akýkoľvek predaj alebo odliv BTC je zablokovaný.`
    : null;

  return {
    phase,
    phaseLabelSk: phase === 'BEAR_MARKET' ? 'Bear Market' : 'Bull Market',
    weeksSincePivot,
    expectedPhaseWeeks: Number(expectedPhaseWeeks.toFixed(1)),
    ewmaBearWeeks: Number(ewmaBearWeeks.toFixed(1)),
    ewmaBullWeeks: Number(ewmaBullWeeks.toFixed(1)),
    drawdownFromAthPct: Number(drawdownFromAthPct.toFixed(1)),
    sBtc,
    pValuation: Number(pValuation.toFixed(1)),
    pMomentum: Number(pMomentum.toFixed(1)),
    pTime: Number(pTime.toFixed(1)),
    zone,
    noSellLock,
    noSellLockReasonSk,
    above50dEma,
    above200wSma,
    btcFloorActive,
    nextHysteresisFlags,
    statePatch: Object.keys(statePatch).length > 0 ? statePatch : null,
  };
}

