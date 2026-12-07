import { ammoPacePct } from '@/lib/phase1/curves';
import type { AdvisorSymbol, MarketCache, SystemState } from '@/lib/advisorAssets';
import type { CycleEvaluationResult } from '@/lib/cycleEngine';
import type { CapitulationEngineResult } from '@/lib/capitulationEngine';

export const VAULT_TARGET_PCT: Record<'sUSDS' | 'GLDx' | 'SPYx' | 'BRK.Bx', number> = {
  sUSDS: 65,
  GLDx: 15,
  SPYx: 13,
  'BRK.Bx': 7,
};

export const SOLANA_BRIDGE_THRESHOLD_USD = 500;
export const SOLANA_BRIDGE_SPLIT = {
  GLDx: 42.86,   // 15 / 35
  SPYx: 37.14,   // 13 / 35
  'BRK.Bx': 20.0, // 7 / 35
} as const;

export interface VaultHoldingRow {
  symbol: 'sUSDS' | 'GLDx' | 'SPYx' | 'BRK.Bx';
  nameSk: string;
  network: 'ARBITRUM' | 'SOLANA';
  bucket: 'BEAR_AMMO' | 'PERMANENT';
  targetPct: number;
  quantity: number;
  priceUsd: number;
  valueUsd: number;
  currentSharePct: number;
}

export type DripDirection = 'DRIP_OUT' | 'DRIP_IN' | 'NEUTRAL';

export interface WeeklyDripAction {
  direction: DripDirection;
  ratePct: number;
  amountUsd: number;
  blockedByNoSellLock: boolean;
  stoppedBy20PctFloor: boolean;
  stopBadgeSk: string | null;
  acceleratorApplied: boolean;
  acceleratorBadgeSk: string | null;
  deleverageCalloutSk: string | null;
  // Drip OUT split
  outStaySusdsUsd: number;
  outPendingSolanaBridgeUsd: number;
  // Drip IN source & target split
  inFromSusdsUsd: number;
  inFromGldxUsd: number;
  inToWbtcUsd: number;
  inToSatelliteDeepBoostUsd: number;
  headlineSk: string;
  detailSk: string;
}

export interface SolanaBatchBridgePlan {
  pendingUsd: number;
  thresholdUsd: number;
  progressPct: number;
  ready: boolean;
  nasdaqOpen: boolean;
  nyseBadgeSk: string;
  gldxUsd: number;
  spyxUsd: number;
  brkbxUsd: number;
}

export interface VaultEngineResult {
  totalVaultUsd: number;
  bearAmmoUsd: number;
  bearAmmoSharePct: number;
  permanentUsd: number;
  permanentSharePct: number;
  holdings: VaultHoldingRow[];
  bySymbol: Record<'sUSDS' | 'GLDx' | 'SPYx' | 'BRK.Bx', VaultHoldingRow>;
  weeklyDrip: WeeklyDripAction;
  solanaBridge: SolanaBatchBridgePlan;
}

export function evaluateVaultEngine(
  state: SystemState,
  market: MarketCache | null,
  cycle: CycleEvaluationResult,
  capitulation: CapitulationEngineResult,
  vaultQuantities: Partial<Record<AdvisorSymbol, number>>,
): VaultEngineResult {
  const assets = market?.payload?.assets;
  const btcPrice = market?.btc_price_usd ?? 0;

  const meta: Array<{
    symbol: 'sUSDS' | 'GLDx' | 'SPYx' | 'BRK.Bx';
    nameSk: string;
    network: 'ARBITRUM' | 'SOLANA';
    bucket: 'BEAR_AMMO' | 'PERMANENT';
  }> = [
    { symbol: 'sUSDS', nameSk: 'Sky Savings USDS (Arbitrum)', network: 'ARBITRUM', bucket: 'BEAR_AMMO' },
    { symbol: 'GLDx', nameSk: 'Tokenizované zlato GLDx', network: 'SOLANA', bucket: 'BEAR_AMMO' },
    { symbol: 'SPYx', nameSk: 'Tokenizovaný S&P 500 (SPYx)', network: 'SOLANA', bucket: 'PERMANENT' },
    { symbol: 'BRK.Bx', nameSk: 'Berkshire Hathaway B (BRK.Bx)', network: 'SOLANA', bucket: 'PERMANENT' },
  ];

  const rawRows = meta.map((m) => {
    const qty = Math.max(0, Number(vaultQuantities[m.symbol] ?? 0));
    const price = assets?.[m.symbol]?.price_usd ?? 0;
    const value = qty * price;
    return {
      ...m,
      targetPct: VAULT_TARGET_PCT[m.symbol],
      quantity: qty,
      priceUsd: price,
      valueUsd: Number(value.toFixed(2)),
      currentSharePct: 0,
    };
  });

  const totalVaultUsd = Number(rawRows.reduce((s, r) => s + r.valueUsd, 0).toFixed(2));
  const holdings: VaultHoldingRow[] = rawRows.map((r) => ({
    ...r,
    currentSharePct: totalVaultUsd > 0 ? Number(((r.valueUsd / totalVaultUsd) * 100).toFixed(1)) : 0,
  }));

  const bySymbol = Object.fromEntries(holdings.map((h) => [h.symbol, h])) as Record<
    'sUSDS' | 'GLDx' | 'SPYx' | 'BRK.Bx',
    VaultHoldingRow
  >;

  const bearAmmoUsd = Number((bySymbol.sUSDS.valueUsd + bySymbol.GLDx.valueUsd).toFixed(2));
  const permanentUsd = Number((bySymbol.SPYx.valueUsd + bySymbol['BRK.Bx'].valueUsd).toFixed(2));
  const bearAmmoSharePct = totalVaultUsd > 0 ? Number(((bearAmmoUsd / totalVaultUsd) * 100).toFixed(1)) : 0;
  const permanentSharePct = totalVaultUsd > 0 ? Number(((permanentUsd / totalVaultUsd) * 100).toFixed(1)) : 0;

  // Weekly BTC Cycle Drip (strictly on 33% ARB WBTC pool; 67% Cold Storage is NEVER touched)
  const arbWbtcQty = Math.max(0, Number(state.defi_collateral_wbtc || 0));
  const arbWbtcUsd = arbWbtcQty * btcPrice;
  const initialArbWbtc = Math.max(0, Number(state.defi_initial_collateral_wbtc || 0));

  const deleverageCalloutSk =
    cycle.sBtc >= 65 && cycle.sBtc < 78 ? 'Stiahnuť páku na DeFi Saveri z 1.4× na 1.0×' : null;

  let weeklyDrip: WeeklyDripAction;

  // 1. ODLIV VON (ONLY if !NO_SELL_LOCK and S_BTC >= 78)
  if (cycle.sBtc >= 78) {
    if (cycle.noSellLock) {
      weeklyDrip = {
        direction: 'NEUTRAL',
        ratePct: 0,
        amountUsd: 0,
        blockedByNoSellLock: true,
        stoppedBy20PctFloor: false,
        stopBadgeSk: 'NO_SELL_LOCK AKTÍVNY',
        acceleratorApplied: false,
        acceleratorBadgeSk: null,
        deleverageCalloutSk: null,
        outStaySusdsUsd: 0,
        outPendingSolanaBridgeUsd: 0,
        inFromSusdsUsd: 0,
        inFromGldxUsd: 0,
        inToWbtcUsd: 0,
        inToSatelliteDeepBoostUsd: 0,
        headlineSk: 'Odliv zablokovaný (NO_SELL_LOCK)',
        detailSk: cycle.noSellLockReasonSk ?? 'Predaj BTC je zablokovaný.',
      };
    } else {
      // Phase 1: smooth continuous drip-out pace over S_BTC (no zone jumps)
      const ratePct = Math.max(0, -ammoPacePct(cycle.sBtc));
      const below20PctFloor = initialArbWbtc > 0 && arbWbtcQty <= initialArbWbtc * 0.2;
      const belowMinUsd = arbWbtcUsd < 100;

      if (below20PctFloor || belowMinUsd) {
        weeklyDrip = {
          direction: 'DRIP_OUT',
          ratePct,
          amountUsd: 0,
          blockedByNoSellLock: false,
          stoppedBy20PctFloor: true,
          stopBadgeSk: 'STOPKA ODLIVU (20 % zostatok ARB WBTC)',
          acceleratorApplied: false,
          acceleratorBadgeSk: null,
          deleverageCalloutSk: null,
          outStaySusdsUsd: 0,
          outPendingSolanaBridgeUsd: 0,
          inFromSusdsUsd: 0,
          inFromGldxUsd: 0,
          inToWbtcUsd: 0,
          inToSatelliteDeepBoostUsd: 0,
          headlineSk: 'STOPKA ODLIVU (20 % zostatok ARB WBTC)',
          detailSk:
            'Podiel ARB WBTC dosiahol ochrannú hranicu 20 % pôvodného kolaterálu (alebo < $100). 67 % Cold Storage sa nikdy nepredáva.',
        };
      } else {
        const amountUsd = Number(((arbWbtcUsd * ratePct) / 100).toFixed(2));
        const outStaySusdsUsd = Number((amountUsd * 0.65).toFixed(2));
        const outPendingSolanaBridgeUsd = Number((amountUsd * 0.35).toFixed(2));
        weeklyDrip = {
          direction: 'DRIP_OUT',
          ratePct,
          amountUsd,
          blockedByNoSellLock: false,
          stoppedBy20PctFloor: false,
          stopBadgeSk: null,
          acceleratorApplied: false,
          acceleratorBadgeSk: null,
          deleverageCalloutSk: null,
          outStaySusdsUsd,
          outPendingSolanaBridgeUsd,
          inFromSusdsUsd: 0,
          inFromGldxUsd: 0,
          inToWbtcUsd: 0,
          inToSatelliteDeepBoostUsd: 0,
          headlineSk: `Odliať $${amountUsd.toFixed(0)} z ARB WBTC → sUSDS (-${ratePct.toFixed(1)} %)`,
          detailSk: `Jeden lacný swap na Arbitrume WBTC → sUSDS: $${outStaySusdsUsd.toFixed(0)} (65 %) ostáva v sUSDS a $${outPendingSolanaBridgeUsd.toFixed(0)} (35 %) sa pripočíta do dávkového bridge na Solanu.`,
        };
      }
    }
  }
  // 2. PRÍTOK DNU (Bear market: S_BTC < 40 OR mvrvRatio < 1.0)
  else if (cycle.sBtc < 40 || (capitulation.hasData && capitulation.mvrvRatio < 1.0)) {
    // Phase 1: smooth continuous drip-in pace over S_BTC (no zone jumps)
    const baseRatePct = Math.max(0, ammoPacePct(cycle.sBtc));

    const acceleratorApplied = capitulation.acceleratorActive && capitulation.overrideDripInPct !== null;
    const ratePct = acceleratorApplied
      ? Math.max(baseRatePct, capitulation.overrideDripInPct!)
      : baseRatePct;

    // Strictly from 80% Bear ammo (sUSDS + GLDx); NEVER touch SPYx or BRK.Bx
    const amountUsd = Number(((bearAmmoUsd * ratePct) / 100).toFixed(2));

    // Priority: drain local Arbitrum sUSDS first, only suggest GLDx on Solana when sUSDS is exhausted
    const inFromSusdsUsd = Number(Math.min(bySymbol.sUSDS.valueUsd, amountUsd).toFixed(2));
    const inFromGldxUsd = Number(Math.max(0, amountUsd - inFromSusdsUsd).toFixed(2));

    // At S_BTC 15-25 without extreme capitulation (<15 or accelerator): 80% WBTC + 20% Satellites Deep Boost
    const splitSatellites = !acceleratorApplied && cycle.sBtc >= 15 && cycle.sBtc < 25;
    const inToWbtcUsd = splitSatellites ? Number((amountUsd * 0.8).toFixed(2)) : amountUsd;
    const inToSatelliteDeepBoostUsd = splitSatellites ? Number((amountUsd * 0.2).toFixed(2)) : 0;

    const sourceNote =
      inFromGldxUsd > 0
        ? `Čerpaj $${inFromSusdsUsd.toFixed(0)} zo sUSDS (Arbitrum) a zvyšných $${inFromGldxUsd.toFixed(0)} z GLDx (Solana).`
        : `Čerpaj prioritne $${inFromSusdsUsd.toFixed(0)} z lokálneho sUSDS na Arbitrume (bez mosta).`;

    const targetNote = splitSatellites
      ? `Rozdelenie: $${inToWbtcUsd.toFixed(0)} (80 %) → ARB WBTC + $${inToSatelliteDeepBoostUsd.toFixed(0)} (20 %) Deep Boost do oprávnených Satelitov.`
      : `100 % ($${inToWbtcUsd.toFixed(0)}) smeruje do ARB WBTC${cycle.sBtc < 15 ? ' + zapni 1.4× páku na Aave V3' : ''}.`;

    weeklyDrip = {
      direction: 'DRIP_IN',
      ratePct,
      amountUsd,
      blockedByNoSellLock: false,
      stoppedBy20PctFloor: false,
      stopBadgeSk: null,
      acceleratorApplied,
      acceleratorBadgeSk: acceleratorApplied && capitulation.acceleratorBadgeSk
        ? capitulation.acceleratorBadgeSk.replace(/\+\d+(?:[.,]\d+)?\s?%/, formatAmmoPace(ratePct))
        : null,
      deleverageCalloutSk: null,
      outStaySusdsUsd: 0,
      outPendingSolanaBridgeUsd: 0,
      inFromSusdsUsd,
      inFromGldxUsd,
      inToWbtcUsd,
      inToSatelliteDeepBoostUsd,
      headlineSk:
        amountUsd > 0
          ? `Naliať $${amountUsd.toFixed(0)} z Bear-munície → ARB WBTC (+${ratePct.toFixed(1)} %)`
          : `Bear-munícia prázdna ($0) — prítok +${ratePct.toFixed(1)} % pripravený po doplnení Trezoru`,
      detailSk:
        amountUsd > 0
          ? `${sourceNote} ${targetNote} 20 % trvalý majetok (SPYx, BRK.Bx) ostáva nedotknutý.`
          : 'V 80 % Bear-munícii (sUSDS + GLDx) aktuálne nie sú prostriedky na nasadenie. 20 % trvalý majetok (SPYx, BRK.Bx) sa nikdy nevracia do BTC.',
    };
  }
  // 3. NEUTRÁLNA ZÓNA (40 - 78)
  else {
    weeklyDrip = {
      direction: 'NEUTRAL',
      ratePct: 0,
      amountUsd: 0,
      blockedByNoSellLock: false,
      stoppedBy20PctFloor: false,
      stopBadgeSk: null,
      acceleratorApplied: false,
      acceleratorBadgeSk: null,
      deleverageCalloutSk,
      outStaySusdsUsd: 0,
      outPendingSolanaBridgeUsd: 0,
      inFromSusdsUsd: 0,
      inFromGldxUsd: 0,
      inToWbtcUsd: 0,
      inToSatelliteDeepBoostUsd: 0,
      headlineSk: '0 % presun medzi WBTC a Trezorom (Neutrálna zóna)',
      detailSk:
        deleverageCalloutSk ??
        'S_BTC je v zóne 40 – 78. Pokračuj v týždennom DCA bez odlivu alebo prítoku z Trezoru.',
    };
  }

  // Batch Solana Bridge ($500+) & NYSE market hours guard
  const pendingUsd = Math.max(0, Number(state.pending_solana_bridge_usd || 0));
  const nasdaqOpen = market?.nasdaq_open ?? false;
  const solanaBridge: SolanaBatchBridgePlan = {
    pendingUsd: Number(pendingUsd.toFixed(2)),
    thresholdUsd: SOLANA_BRIDGE_THRESHOLD_USD,
    progressPct: Number(Math.min(100, (pendingUsd / SOLANA_BRIDGE_THRESHOLD_USD) * 100).toFixed(1)),
    ready: pendingUsd >= SOLANA_BRIDGE_THRESHOLD_USD,
    nasdaqOpen,
    nyseBadgeSk: nasdaqOpen
      ? 'NYSE OTVORENÁ (15:30 – 22:00 CET)'
      : 'ČAKÁ NA OTVORENIE NYSE (15:30 – 22:00 CET)',
    gldxUsd: Number(((pendingUsd * SOLANA_BRIDGE_SPLIT.GLDx) / 100).toFixed(2)),
    spyxUsd: Number(((pendingUsd * SOLANA_BRIDGE_SPLIT.SPYx) / 100).toFixed(2)),
    brkbxUsd: Number(((pendingUsd * SOLANA_BRIDGE_SPLIT['BRK.Bx']) / 100).toFixed(2)),
  };

  return {
    totalVaultUsd,
    bearAmmoUsd,
    bearAmmoSharePct,
    permanentUsd,
    permanentSharePct,
    holdings,
    bySymbol,
    weeklyDrip,
    solanaBridge,
  };
}

/** Phase 4 — the ONE bear-ammo pace string (thermometer text, 80/20 Trezor box, Radar dna all read weeklyDrip.ratePct). */
export function formatAmmoPace(ratePct: number): string {
  return `+${(Math.round(ratePct * 10) / 10).toFixed(1)} %`;
}

/** Rewrites the static "+N % … z Bear-munície" in the cycle-zone sentence to the live computed pace. */
export function syncAmmoPaceText(text: string, drip: { direction: string; ratePct: number } | null | undefined): string {
  if (!text || !drip || drip.direction !== 'DRIP_IN') return text;
  return text.replace(/\+\d+(?:[.,]\d+)?\s?%(?=(?:\s+týždenne)?\s+z Bear-munície)/, formatAmmoPace(drip.ratePct));
}
