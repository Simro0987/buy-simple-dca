import { useMemo } from 'react';
import type { Advisor, usePhase1 } from '@/components/phase1/usePhase1';
import type { usePhase2 } from '@/components/phase2/usePhase2';
import { buildUnifiedPositions } from '@/lib/phase5/unifiedPortfolio';
import { useMarketBreadth } from '@/hooks/useMarketBreadth';
import { usePhase8Prefs, useRwaData } from '@/hooks/usePhase8Data';
import { dualEngineSplit } from '@/lib/phase8/dualEngine';
import { bestMos, planRwaBuys, rankRwa } from '@/lib/phase8/rwaEngine';
import { buildRwaWatchRows } from '@/lib/phase85/rwaWatch';
import { effectiveExposure, exposureLineSk, companyCapUsd, type StockPosition } from '@/lib/phase8/etfLookThrough';
import { custodyClass, perAssetSplit, planCustodyMoves, splitByClass, walletCustody, type CustodyHolding } from '@/lib/phase8/custody';
import type { WalletSyncSnapshot } from '@/lib/walletSync';
import { allocateWithMinBuy, splitDepositCents } from '@/lib/phase85/budget';
import { useMacroFeed } from '@/hooks/usePhase9Data';
import { planDryPowder, planTrezorInflow, trezorRatio } from '@/lib/phase9/trezor';

const RWA_CATEGORIES = new Set(['PROXY', 'VAULT_AMMO', 'VAULT_PERMANENT']);
const NET_OF: Record<string, string> = { ARBITRUM_EOA: 'ARBITRUM', DEFI_SAVER_ARBITRUM: 'ARBITRUM', SOLANA: 'SOLANA', ETHEREUM_EOA: 'ETHEREUM', BTC_ADDRESS: 'BTC' };

/** Phase 8 view models: dual engine, RWA buy lines, ETF look-through, Cold/Hot custody. Pure / memoized. */
export function usePhase8(a: Advisor, p1: ReturnType<typeof usePhase1>, p2: ReturnType<typeof usePhase2>) {
  const rwa = useRwaData();
  const breadth = useMarketBreadth();
  const prefs = usePhase8Prefs();
  const macroFeed = useMacroFeed();
  const m = a.marketCache;
  const btcPx = m?.btc_price_usd ?? 0;

  const positions = useMemo(
    () =>
      buildUnifiedPositions({
        dcaHoldings: a.portfolio.dcaHoldings,
        vaultHoldings: a.vault.holdings,
        dynamicPositions: p2.positions,
        walletTokens: a.discoveredWalletTokens,
        ctx: {
          btcPriceUsd: btcPx,
          coldStorageBtc: a.portfolio.custody.coldStorageBtc,
          arbWbtc: a.portfolio.custody.arbWbtc,
          defiDebtUsdc: a.systemState.defi_debt_usdc,
          leveragePositions: a.leveragePositions,
          aaveSupplyWstEth: a.walletDrift.latestDefiSaver?.collateralWstEth ?? 0,
        },
      }),
    [a.portfolio, a.vault.holdings, p2.positions, a.discoveredWalletTokens, btcPx, a.systemState.defi_debt_usdc, a.leveragePositions, a.walletDrift.latestDefiSaver],
  );

  const totals = useMemo(() => {
    const total = positions.reduce((s, p) => s + p.valueUsd, 0);
    const stockPositions: StockPosition[] = positions.filter((p) => p.assetClass === 'STOCKS_ETF').map((p) => ({ symbol: p.symbol, usd: p.valueUsd }));
    const stockPart = positions.filter((p) => p.assetClass === 'STOCKS_ETF' || p.assetClass === 'COMMODITY').reduce((s, p) => s + p.valueUsd, 0);
    return { total, stockPositions, stockPart };
  }, [positions]);

  const exposure = useMemo(() => {
    const exp = effectiveExposure(totals.stockPositions, rwa.etf);
    const cap = companyCapUsd(totals.stockPart, totals.total);
    return { list: exp.slice(0, 5), capUsd: cap, lineSk: exposureLineSk(exp, totals.stockPart), etfAsOf: rwa.etf?.generatedAt ?? null };
  }, [totals, rwa.etf]);

  const engine = useMemo(() => {
    const macro = rwa.macro;
    const ranked = rankRwa(rwa.universe?.tokens ?? [], rwa.livePx, macro);
    const mos = bestMos(ranked);
    const spxVs200Pct = macro ? ((macro.spxClose - macro.spxSma200) / macro.spxSma200) * 100 : null;
    const split = dualEngineSplit({ sBtc: a.cycle.sBtc, vix: macro?.vix ?? null, spxVs200Pct, bestMosPct: mos, btcOnly: a.btcOnly });
    const deposit = a.execution.effectiveDeployUsd;
    // Phase 9: Dry Powder — S_BTC < 20 and Trezor above the emergency reserve → add a weekly draw of free Trezor
    const vh = a.vault.holdings;
    const susdsUsd = vh.find((v) => v.symbol === 'sUSDS')?.valueUsd ?? 0;
    const goldUsd = vh.find((v) => v.symbol === 'GLDx')?.valueUsd ?? 0;
    const dryPowder = planDryPowder({ sBtc: a.cycle.sBtc, susdsUsd, goldUsd, emergencyReserveUsd: a.systemState.cash_reserve_usd ?? 0 });
    const budget = Math.round((deposit + dryPowder.drawUsd) * 100) / 100;
    // Phase 8.5: cent-exact budgets — crypto orders + RWA orders + Trezor = weekly deposit (+ Phase 9 Dry Powder)
    const eb = splitDepositCents(budget, split);
    const cryptoOrders = a.execution.orders
      .filter((o) => o.totalUsd > 0 && !RWA_CATEGORIES.has(o.asset.category))
      .map((o) => ({ symbol: o.asset.symbol, weightUsd: o.totalUsd, net: o.asset.network as string }))
      .sort((x, y) => y.weightUsd - x.weightUsd);
    const cryptoAlloc = allocateWithMinBuy(eb.cryptoUsd, cryptoOrders.length ? cryptoOrders : [{ symbol: 'BTC', weightUsd: 1 }]).map((al) => ({
      symbol: al.symbol,
      usd: al.usd,
      net: cryptoOrders.find((c) => c.symbol === al.symbol)?.net ?? 'ARBITRUM',
    }));
    const lines = planRwaBuys({
      tokens: rwa.universe?.tokens ?? [],
      livePx: rwa.livePx,
      macro,
      budgetUsd: eb.rwaUsd,
      nyseOpen: p1.smartTiming.nyseOpen,
      nyseMessageSk: p1.smartTiming.messageSk,
      positions: totals.stockPositions,
      etf: rwa.etf,
      stockPartUsd: totals.stockPart,
      totalUsd: totals.total,
    });
    const planned = lines.reduce((s, l) => s + l.usd, 0);
    const rwaRest = Math.max(0, Math.round((eb.rwaUsd - planned) * 100) / 100);
    const b = m?.payload?.assets?.BTC;
    const cryptoSignalsSk = [
      `S_BTC ${a.cycle.sBtc.toFixed(1)}`,
      p1.gate.evaluated ? (p1.gate.open ? 'nad 200W SMA' : 'pod 200W SMA') : '200W SMA —',
      `Altseason ${breadth.altseason.value === null ? '—' : breadth.altseason.value.toFixed(0)}`,
      `BTC.D ${breadth.btcDominance.value === null ? '—' : `${breadth.btcDominance.value.toFixed(1)} %`}`,
      `RSI ${b?.rsi_14d == null ? '—' : b.rsi_14d.toFixed(0)}`,
      `7D ${b?.change_7d_pct == null ? '—' : `${b.change_7d_pct.toFixed(1)} %`}`,
    ].join(' · ');
    const rwaSignalsSk = macro
      ? `S&P 500 ${spxVs200Pct! >= 0 ? '+' : ''}${spxVs200Pct!.toFixed(1)} % vs 200D · VIX ${macro.vix.toFixed(1)} · najlepšia MoS ${mos === null ? '—' : `${mos.toFixed(0)} %`} · ${p1.smartTiming.nyseOpen ? 'NYSE otvorená' : 'NYSE zatvorená'}`
      : 'S&P 500 / VIX — (dátový súbor nedostupný)';
    const ratio = trezorRatio(macroFeed);
    const trezorUsd = Math.round((eb.trezorUsd + rwaRest) * 100) / 100;
    const trezorPlan = planTrezorInflow(trezorUsd, { susdsUsd, goldUsd }, ratio);
    return {
      split,
      depositUsd: deposit,
      dryPowder,
      trezorRatio: ratio,
      trezorPlan,
      macroFeedAsOf: macroFeed?.us10y?.asOf ?? null,
      budget,
      cryptoUsd: eb.cryptoUsd,
      rwaUsd: eb.rwaUsd,
      rwaToBtcUsd: 0,
      cryptoAlloc,
      trezorUsd,
      redirectUsd: rwaRest,
      lines,
      cryptoSignalsSk,
      rwaSignalsSk,
      macroAsOf: macro?.asOf ?? null,
      universeCount: rwa.universe?.tokens.length ?? 0,
      rankedCount: ranked.length,
    };
  }, [rwa, a.cycle.sBtc, a.btcOnly, a.execution.effectiveDeployUsd, p1.smartTiming, p1.gate, totals, breadth, m, macroFeed, a.vault.holdings, a.systemState.cash_reserve_usd]);

  const custody = useMemo(() => {
    const px = new Map<string, number>();
    for (const p of positions) if (p.priceUsd > 0) px.set(p.symbol, p.priceUsd);
    if (btcPx > 0) px.set('BTC', btcPx);
    const holdings: CustodyHolding[] = [];
    for (const w of a.userWallets) {
      const snap = w.last_sync_snapshot as WalletSyncSnapshot | undefined;
      const c = walletCustody(w.wallet_type, prefs.custody[w.address.toLowerCase()]);
      const net = NET_OF[w.wallet_type] ?? w.wallet_type;
      const seen = new Set<string>();
      for (const t of snap?.discoveredTokens ?? []) {
        if (!(t.valueUsd > 0)) continue;
        seen.add(t.symbol);
        holdings.push({ symbol: t.symbol, qty: t.quantity, usd: t.valueUsd, custody: c, network: net, walletLabel: w.label });
      }
      for (const [sym, q] of Object.entries(snap?.balances ?? {})) {
        const qty = Number(q ?? 0);
        const p = px.get(sym);
        if (!(qty > 0) || !p || seen.has(sym) || custodyClass(sym) === 'OTHER') continue;
        holdings.push({ symbol: sym, qty, usd: qty * p, custody: c, network: net, walletLabel: w.label });
      }
    }
    // DeFi collateral (Aave V3 / Kamino) always counts as DeFi
    const kp = p1.kaminoLive?.position;
    if (kp && kp.jitoCollateralUsd > 0) holdings.push({ symbol: 'JitoSOL', qty: kp.jitoCollateralUsd / (px.get('JitoSOL') ?? px.get('SOL') ?? 1), usd: kp.jitoCollateralUsd, custody: 'DEFI', network: 'SOLANA', walletLabel: 'Kamino' });
    const cold = holdings.filter((h) => h.custody === 'COLD').reduce((s, h) => s + h.usd, 0);
    const hot = holdings.filter((h) => h.custody !== 'COLD').reduce((s, h) => s + h.usd, 0);
    const moves = planCustodyMoves(holdings, (sym) => (sym === 'BTC' || sym === 'WBTC' ? 'BTC' : sym.endsWith('x') ? 'SOLANA' : 'ARBITRUM'));
    return { holdings, coldUsd: cold, hotUsd: hot, classes: splitByClass(holdings), perAsset: perAssetSplit(holdings).slice(0, 8), ...moves };
  }, [positions, a.userWallets, prefs.custody, btcPx, p1.kaminoLive]);

  const rwaWatch = useMemo(() => buildRwaWatchRows(rwa.universe?.tokens ?? [], rwa.livePx, rwa.macro), [rwa.universe, rwa.livePx, rwa.macro]);

  return { rwaWatch, engine, exposure, custody, totals, dataAsOf: rwa.universe?.generatedAt ?? null };
}
