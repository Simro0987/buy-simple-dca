import type { MarketCache, SystemState } from '@/lib/advisorAssets';

export const AAVE_V3_WBTC_LT = 0.78;
export const DEFI_SAVER_LTV_WARNING_THRESHOLD_PCT = 55;

export interface CapitulationLevel {
  dropPct: number;
  labelSk: string;
  priceUsd: number;
  reached: boolean;
}

export interface AaveStressScenario {
  dropFromAnchorPct: number;
  labelSk: string;
  btcPriceUsd: number;
  simCollateralUsd: number;
  simLtvPct: number;
  simHealthFactor: number;
  isDanger: boolean;
}

export interface AaveStressTestResult {
  configured: boolean;
  missingHintSk: string | null;
  collateralWbtc: number;
  debtUsdc: number;
  collateralUsd: number;
  currentLtvPct: number;
  currentLeverage: number;
  currentHealthFactor: number;
  liquidationPriceUsd: number;
  scenarios: AaveStressScenario[];
  defiSaverWarningActive: boolean;
  defiSaverWarningSk: string | null;
}

export interface CapitulationEngineResult {
  hasData: boolean;
  btcPriceUsd: number;
  anchorPriceUsd: number;
  anchorLabel: 'Realized Price' | '200W SMA (fallback)';
  mvrvSource: 'ONCHAIN' | 'FALLBACK_200WSMA';
  mvrvRatio: number;
  distancePct: number;
  historicalLevels: CapitulationLevel[];
  acceleratorActive: boolean;
  overrideDripInPct: number | null;
  acceleratorBadgeSk: string | null;
  neverPausesRegularDcaNoteSk: string;
  aaveStressTest: AaveStressTestResult;
}

export function evaluateCapitulationAndStressTest(
  state: SystemState,
  market: MarketCache | null,
): CapitulationEngineResult {
  const btcPrice = market?.btc_price_usd ?? 0;
  const realizedPrice = market?.btc_realized_price ?? 0;
  const sma200w = market?.btc_200w_sma ?? 0;

  const useOnchain = market?.mvrv_source === 'ONCHAIN' && realizedPrice > 0;
  const anchorPriceUsd = useOnchain ? realizedPrice : sma200w;
  const anchorLabel: 'Realized Price' | '200W SMA (fallback)' = useOnchain
    ? 'Realized Price'
    : '200W SMA (fallback)';
  const mvrvSource: 'ONCHAIN' | 'FALLBACK_200WSMA' = useOnchain ? 'ONCHAIN' : 'FALLBACK_200WSMA';

  const hasData = btcPrice > 0 && anchorPriceUsd > 0;
  const mvrvRatio = hasData ? Number((btcPrice / anchorPriceUsd).toFixed(3)) : 0;
  const distancePct = hasData ? Number((((btcPrice - anchorPriceUsd) / anchorPriceUsd) * 100).toFixed(1)) : 0;

  const historicalLevels: CapitulationLevel[] = hasData
    ? [
        {
          dropPct: -13,
          labelSk: '-13 % (vzorec 2020)',
          priceUsd: Number((anchorPriceUsd * 0.87).toFixed(0)),
          reached: btcPrice <= anchorPriceUsd * 0.87,
        },
        {
          dropPct: -20,
          labelSk: '-20 % (vzorec 2022)',
          priceUsd: Number((anchorPriceUsd * 0.8).toFixed(0)),
          reached: btcPrice <= anchorPriceUsd * 0.8,
        },
        {
          dropPct: -28,
          labelSk: '-28 % (vzorec 2018–2019)',
          priceUsd: Number((anchorPriceUsd * 0.72).toFixed(0)),
          reached: btcPrice <= anchorPriceUsd * 0.72,
        },
      ]
    : [];

  // Capitulation Accelerator: ONLY accelerates Bear-ammo drawdown below anchor; never pauses regular DCA
  let acceleratorActive = false;
  let overrideDripInPct: number | null = null;
  let acceleratorBadgeSk: string | null = null;

  if (hasData && mvrvRatio < 0.85) {
    acceleratorActive = true;
    overrideDripInPct = 15.0;
    acceleratorBadgeSk = 'EXTRÉMNA KAPITULÁCIA +15 %';
  } else if (hasData && mvrvRatio < 1.0) {
    acceleratorActive = true;
    overrideDripInPct = 12.0;
    acceleratorBadgeSk = 'AKCELERÁTOR +12 %';
  }

  // Aave V3 1.4x Stress-Test (Arbitrum WBTC / USDC, LT = 0.78)
  const collateralWbtc = Number(state.defi_collateral_wbtc || 0);
  const debtUsdc = Number(state.defi_debt_usdc || 0);
  const configured = collateralWbtc > 0 && debtUsdc > 0 && btcPrice > 0;

  let aaveStressTest: AaveStressTestResult;

  if (!configured) {
    aaveStressTest = {
      configured: false,
      missingHintSk:
        'Pre výpočet Aave V3 stres-testu doplň kolaterál ARB WBTC a dlh USDC v Nastaveniach portfólia.',
      collateralWbtc,
      debtUsdc,
      collateralUsd: collateralWbtc * btcPrice,
      currentLtvPct: 0,
      currentLeverage: 1,
      currentHealthFactor: 0,
      liquidationPriceUsd: 0,
      scenarios: [],
      defiSaverWarningActive: false,
      defiSaverWarningSk: null,
    };
  } else {
    const collateralUsd = collateralWbtc * btcPrice;
    const currentLtvPct = (debtUsdc / collateralUsd) * 100;
    const currentLeverage = collateralUsd / Math.max(1, collateralUsd - debtUsdc);
    const currentHealthFactor = (collateralUsd * AAVE_V3_WBTC_LT) / debtUsdc;
    const liquidationPriceUsd = debtUsdc / (collateralWbtc * AAVE_V3_WBTC_LT);

    const scenarioDefs: Array<{ drop: number; label: string }> = [
      { drop: 0, label: `${anchorLabel} (0 %)` },
      { drop: -13, label: '-13 % pod kotvou (2020)' },
      { drop: -20, label: '-20 % pod kotvou (2022)' },
      { drop: -28, label: '-28 % pod kotvou (2018)' },
      { drop: -30, label: '-30 % stresový scenár' },
    ];

    const scenarios: AaveStressScenario[] = hasData
      ? scenarioDefs.map((s) => {
          const simBtc = anchorPriceUsd * (1 + s.drop / 100);
          const simCol = collateralWbtc * simBtc;
          const simLtv = simCol > 0 ? (debtUsdc / simCol) * 100 : 999;
          const simHf = debtUsdc > 0 ? (simCol * AAVE_V3_WBTC_LT) / debtUsdc : 99;
          return {
            dropFromAnchorPct: s.drop,
            labelSk: s.label,
            btcPriceUsd: Number(simBtc.toFixed(0)),
            simCollateralUsd: Number(simCol.toFixed(2)),
            simLtvPct: Number(simLtv.toFixed(1)),
            simHealthFactor: Number(simHf.toFixed(2)),
            isDanger: simLtv > DEFI_SAVER_LTV_WARNING_THRESHOLD_PCT || simHf < 1.3,
          };
        })
      : [];

    const stress30 = scenarios.find((s) => s.dropFromAnchorPct === -30);
    const defiSaverWarningActive = Boolean(stress30 && stress30.simLtvPct > DEFI_SAVER_LTV_WARNING_THRESHOLD_PCT);

    aaveStressTest = {
      configured: true,
      missingHintSk: null,
      collateralWbtc,
      debtUsdc,
      collateralUsd: Number(collateralUsd.toFixed(2)),
      currentLtvPct: Number(currentLtvPct.toFixed(1)),
      currentLeverage: Number(currentLeverage.toFixed(2)),
      currentHealthFactor: Number(currentHealthFactor.toFixed(2)),
      liquidationPriceUsd: Number(liquidationPriceUsd.toFixed(0)),
      scenarios,
      defiSaverWarningActive,
      defiSaverWarningSk: defiSaverWarningActive
        ? 'POZOR: Simulované LTV pri -30 % pod Realized Price presahuje 55 % — skontroluj prah Auto-Repay na DeFi Saveri (odporúčaný obranný prah 55–60 % LTV, aby nepredával na dne).'
        : null,
    };
  }

  return {
    hasData,
    btcPriceUsd: btcPrice,
    anchorPriceUsd: Number(anchorPriceUsd.toFixed(0)),
    anchorLabel,
    mvrvSource,
    mvrvRatio,
    distancePct,
    historicalLevels,
    acceleratorActive,
    overrideDripInPct,
    acceleratorBadgeSk,
    neverPausesRegularDcaNoteSk:
      'Kapitulačný akcelerátor nikdy nebrzdí bežné týždenné DCA nad kotvou — zrýchľuje iba nasadzovanie Bear-munície pod ňou.',
    aaveStressTest,
  };
}
