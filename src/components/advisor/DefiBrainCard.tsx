import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  HardDrive,
  Layers,
  Lock,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  Wallet,
} from 'lucide-react';
import type { DefiSaverLeverageResult } from '@/lib/leverageEngine';
import type { DefiBrainResult } from '@/lib/defiBrain';
import type { LatestDefiSaverSnapshot } from '@/lib/walletSync';
import type { AaveLeverageModalDraft } from '@/components/advisor/AaveLeverageModal';
import { formatBtc, formatPriceUsd, formatUsd } from '@/components/advisor/formatters';
import { CopyPill, NetworkBadge, formatDotDecimal } from '@/components/advisor/TerminalPrimitives';

interface Props {
  brain: DefiBrainResult;
  leverage: DefiSaverLeverageResult;
  btcPriceUsd: number;
  liveDefiSaver: LatestDefiSaverSnapshot | null;
  defiSaverWarningSk: string | null;
  busyKey: string | null;
  onApplyLiveDefiSaver: () => Promise<void>;
  onOpenAaveModal: (draft: AaveLeverageModalDraft) => void;
}

type BrainMode = 'BUILD' | 'DELEVERAGE';

export function DefiBrainCard({
  brain,
  leverage,
  btcPriceUsd,
  liveDefiSaver,
  defiSaverWarningSk,
  busyKey,
  onApplyLiveDefiSaver,
  onOpenAaveModal,
}: Props) {
  const [mode, setMode] = useState<BrainMode>(brain.ltvWarningActive ? 'DELEVERAGE' : 'BUILD');

  const displayLtvPct = Math.max(0, Math.min(80, brain.currentLtvPct));
  const ltvMarkerLeftPct = Math.min(100, (displayLtvPct / 80) * 100);
  const ltvTone =
    brain.currentLtvPct < 30
      ? { label: 'Bezpečné pásmo', badge: 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300' }
      : brain.currentLtvPct < 55
        ? { label: 'Blízko 33 % stropu', badge: 'bg-amber-500/15 border-amber-500/35 text-amber-300' }
        : { label: 'Vysoké riziko LTV', badge: 'bg-rose-500/15 border-rose-500/35 text-rose-300' };

  const guardianBadgeClass =
    brain.liveGuardianTone === 'emerald'
      ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
      : brain.liveGuardianTone === 'amber'
        ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
        : 'bg-rose-500/18 text-rose-300 border-rose-500/38';

  return (
    <section
      data-testid="defi-brain-card"
      className="obsidian-card p-4 sm:p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-400 shrink-0" />
              DeFi Mozog · DeFi Saver &amp; Páka
            </h2>
            <NetworkBadge network="ARBITRUM" />
          </div>
          <p className="text-[11px] text-zinc-400">
            4-vrstvový systém pre Aave V3 Arbitrum One (WBTC / USDC) s tvrdou ochranou pod 200D SMA.
          </p>
        </div>
        <span
          data-testid="defi-brain-guardian-pill"
          className={`text-[10px] font-semibold px-2.5 py-1 rounded-full border shrink-0 ${guardianBadgeClass}`}
        >
          {brain.liveGuardianLabelSk}
        </span>
      </div>

      {/* Top Mode Switcher: Budovanie pozície vs Znižovanie rizika */}
      <div
        data-testid="defi-brain-mode-switcher"
        className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#111620] border border-white/[0.06]"
      >
        <button
          type="button"
          onClick={() => setMode('BUILD')}
          className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition border ${
            mode === 'BUILD'
              ? 'bg-emerald-500/14 text-emerald-300 border-emerald-500/30'
              : 'text-zinc-400 border-transparent hover:text-zinc-200'
          }`}
        >
          <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
          <span>Budovanie pozície (Deposit / Borrow)</span>
        </button>
        <button
          type="button"
          onClick={() => setMode('DELEVERAGE')}
          className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition border ${
            mode === 'DELEVERAGE'
              ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
              : 'text-zinc-400 border-transparent hover:text-zinc-200'
          }`}
        >
          <ArrowDownLeft className="w-3.5 h-3.5 shrink-0" />
          <span>Znižovanie rizika (Withdraw / Repay)</span>
        </button>
      </div>

      {/* LTV >= 30% Amber Warning Card with 1-Click Switch */}
      {brain.ltvWarningActive && (
        <div
          data-testid="defi-brain-ltv-warning"
          className="rounded-xl bg-amber-500/12 border border-amber-500/35 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
        >
          <div className="flex items-start gap-2 text-xs text-amber-100">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              <strong>LTV {brain.currentLtvPct.toFixed(1)} % (≥ 30 %):</strong> Blížiš sa k tvrdému 33 % stropu. Zváž splatenie časti dlhu alebo doloženie WBTC kolaterálu.
            </span>
          </div>
          {mode !== 'DELEVERAGE' && (
            <button
              type="button"
              onClick={() => setMode('DELEVERAGE')}
              className="shrink-0 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#050811] text-xs font-semibold transition"
            >
              Prepnúť na Znižovanie rizika
            </button>
          )}
        </div>
      )}

      {/* Visual LTV / Health Factor Gauge + Live DeFi Saver Snapshot */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        <div data-testid="ltv-health-gauge" className="lg:col-span-6 obsidian-tile p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="obsidian-kicker">LTV / Health Factor Gauge</p>
              <div className="flex items-baseline gap-2 mt-0.5">
                <span className="text-2xl font-semibold text-white data-value">
                  {brain.currentLtvPct.toFixed(1)} %
                </span>
                <span className="text-xs font-medium text-emerald-400 data-value">
                  HF {leverage.currentHealthFactor?.toFixed(2) ?? '∞'}
                </span>
              </div>
            </div>
            <span className={`text-[10px] font-semibold px-2.5 py-1 rounded-full border ${ltvTone.badge}`}>
              {ltvTone.label}
            </span>
          </div>

          <div className="relative pt-1">
            <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-white/[0.06] border border-white/[0.08]">
              <div className="h-full bg-emerald-500/65" style={{ width: '41.25%' }} />
              <div className="h-full bg-amber-500/65" style={{ width: '27.5%' }} />
              <div className="h-full bg-rose-500/70" style={{ width: '31.25%' }} />
            </div>
            <div
              aria-hidden="true"
              className="absolute top-0 w-3 h-4 -ml-1.5 rounded-full bg-white shadow-[0_0_12px_rgba(255,255,255,0.9)] border-2 border-[#050811] transition-all duration-300"
              style={{ left: `${ltvMarkerLeftPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-zinc-500 data-value">
            <span>0 %</span>
            <span>33 % strop</span>
            <span>55 % pozor</span>
            <span>78 % liq</span>
          </div>
        </div>

        {/* Live DeFi Saver Arbitrum Snapshot */}
        <div className="lg:col-span-6">
          {liveDefiSaver ? (
            <div
              data-testid="live-defi-saver-sync"
              className="rounded-xl bg-sky-500/10 border border-sky-400/30 p-3.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-semibold text-sky-200 flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 text-sky-400" />
                  Živé Aave V3 dáta (Arbitrum One)
                </span>
                <span className="text-[10px] text-sky-300 data-value">
                  HF {liveDefiSaver.healthFactor?.toFixed(2) ?? '∞'} · LTV {liveDefiSaver.currentLtvPct.toFixed(1)} %
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] data-value">
                <div className="rounded-lg bg-[#050811]/60 px-2.5 py-1.5">
                  <span className="text-zinc-400 block text-[10px]">Kolaterál WBTC</span>
                  <strong className="text-white">{liveDefiSaver.collateralWbtc.toFixed(6)} WBTC</strong>
                </div>
                <div className="rounded-lg bg-[#050811]/60 px-2.5 py-1.5">
                  <span className="text-zinc-400 block text-[10px]">Dlh USDC</span>
                  <strong className="text-amber-300">{formatUsd(liveDefiSaver.debtUsdc, 2)}</strong>
                </div>
              </div>
              <button
                type="button"
                disabled={busyKey === 'apply_live_defisaver'}
                onClick={() => void onApplyLiveDefiSaver()}
                className="w-full py-2 px-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-[#050811] text-xs font-semibold transition disabled:opacity-50"
              >
                {busyKey === 'apply_live_defisaver'
                  ? 'Aplikujem živé dáta…'
                  : 'Použiť živé DeFi Saver dáta'}
              </button>
            </div>
          ) : (
            <div className="obsidian-tile p-3.5 text-xs text-zinc-400 space-y-1">
              <p className="font-medium text-zinc-200">Pripojenie DEFI_SAVER_ARBITRUM (Read-Only)</p>
              <p className="text-[11px] leading-relaxed">
                Pridaj svoju verejnú Arbitrum DeFi Saver Smart Wallet adresu v Nastaveniach a živý kolaterál WBTC + dlh USDC sa načítajú priamo z Aave V3.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* 4-LAYER DEFI BRAIN GRID (2x2 on Desktop, 1-col on 390px Mobile) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {/* VRSTVA 1: REZERVA (COLD STORAGE 67%) */}
        <div data-testid="defi-brain-layer-1" className="obsidian-tile p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 shrink-0" />
              Vrstva 1 — Rezerva (Cold Storage 67 %)
            </span>
            <CopyPill
              valueToCopy={formatDotDecimal(brain.coldTargetBtc, 6)}
              label="Kopírovať BTC"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs data-value">
            <div className="rounded-lg bg-[#080C17] border border-white/[0.06] p-2.5">
              <span className="text-[10px] text-zinc-400 block">Cieľ Cold Storage (67 %)</span>
              <strong className="text-white text-sm">{formatBtc(brain.coldTargetBtc, 6)}</strong>
            </div>
            <div className="rounded-lg bg-[#080C17] border border-white/[0.06] p-2.5">
              <span className="text-[10px] text-zinc-400 block">Aktuálne v Cold</span>
              <strong className="text-amber-300 text-sm">{formatBtc(brain.coldCurrentBtc, 6)}</strong>
            </div>
          </div>
          <p className="text-[11px] text-zinc-400">
            {brain.coldReserveDeltaBtc > 0
              ? `Na dorovnanie 67 % rezervy presuň ${brain.coldReserveDeltaBtc.toFixed(6)} BTC do hardware peňaženky.`
              : '67 % Cold Storage rezerva je splnená.'}
          </p>
        </div>

        {/* VRSTVA 2: ARBITRUM ONE COLLATERAL & REFINANCING ALERT */}
        <div data-testid="defi-brain-layer-2" className="obsidian-tile p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-semibold text-sky-300">
              Vrstva 2 — Arbitrum One Kolaterál &amp; APY
            </span>
            <span className="text-[10px] text-zinc-400 data-value">Aave V3 vs Compound V3</span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs data-value">
            <div className="rounded-lg bg-[#080C17] border border-white/[0.06] p-2.5">
              <span className="text-[10px] text-zinc-400 block">Aave V3 Arbitrum USDC</span>
              <strong className={leverage.highBorrowApyWarning ? 'text-rose-300 text-sm' : 'text-emerald-300 text-sm'}>
                {brain.aaveBorrowApyPct !== null ? `${brain.aaveBorrowApyPct.toFixed(2)} %` : '—'}
              </strong>
            </div>
            <div className="rounded-lg bg-[#080C17] border border-white/[0.06] p-2.5">
              <span className="text-[10px] text-zinc-400 block">Compound V3 Arbitrum</span>
              <strong className="text-zinc-200 text-sm">
                {brain.compoundBorrowApyPct !== null ? `${brain.compoundBorrowApyPct.toFixed(2)} %` : '—'}
              </strong>
            </div>
          </div>

          {brain.refinancingAlertActive ? (
            <div
              data-testid="defi-brain-refinancing-alert"
              className="rounded-xl bg-amber-500/12 border border-amber-500/35 px-3 py-2 text-[11px] text-amber-200 flex items-center gap-2"
            >
              <TrendingDown className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                <strong>Refinancing Alert:</strong> Compound V3 Arbitrum je lacnejší o{' '}
                {brain.apySpreadPct?.toFixed(2)} % (&gt; 1,5 %).
              </span>
            </div>
          ) : (
            <p className="text-[11px] text-zinc-400">
              Aave V3 Arbitrum WBTC / USDC zostáva optimálnym hlavným kolaterálom (rozdiel APY ≤ 1,5 %).
            </p>
          )}
        </div>

        {/* VRSTVA 3: TURBO CALCULATOR (HARD 200D SMA BOOST LOCK + 78% LTV LIQUIDATION PRICE) */}
        <div data-testid="defi-brain-layer-3" className="obsidian-tile p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-semibold text-white">
              Vrstva 3 — Turbo Kalkulačka (Max {brain.maxAllowedLeverage.toFixed(2)}×)
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.08] text-zinc-300">
              {mode === 'BUILD' ? 'Režim: Deposit / Borrow' : 'Režim: Withdraw / Repay'}
            </span>
          </div>

          {brain.boostLockedBelow200dSma && brain.boostLockBannerSk && (
            <div
              data-testid="defi-brain-200d-boost-lock"
              className="rounded-xl bg-emerald-500/[0.09] border border-emerald-500/28 px-3 py-2.5 text-[11px] text-emerald-100 flex items-start gap-2"
            >
              <Lock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{brain.boostLockBannerSk}</span>
            </div>
          )}

          {/* Merged Position Summary + Crimson 78% LTV Liquidation Price */}
          <div className="grid grid-cols-2 gap-2 text-xs data-value">
            <div className="rounded-lg bg-[#080C17] border border-white/[0.06] p-2.5">
              <span className="text-[10px] text-zinc-400 block">Zlúčená pozícia WBTC</span>
              <strong className="text-white">{brain.mergedCollateralWbtc.toFixed(6)} WBTC</strong>
              <span className="block text-[10px] text-zinc-500">
                Dlh: {formatUsd(brain.mergedDebtUsdc, 2)}
              </span>
            </div>
            <div className="rounded-lg bg-rose-500/[0.08] border border-rose-500/30 p-2.5">
              <span className="text-[10px] text-rose-300/90 block">Likvidačná cena (78 % LTV)</span>
              <strong
                data-testid="defi-brain-liq-price"
                className="text-base font-bold text-rose-400 data-value"
              >
                {brain.liquidationPrice78Usd ? formatPriceUsd(brain.liquidationPrice78Usd) : 'Bez dlhu'}
              </strong>
            </div>
          </div>

          {/* Copyable WBTC Supply & USDC Borrow/Repay */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="rounded-lg bg-[#080C17] border border-white/[0.06] p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[10px] text-sky-300 font-medium">WBTC Supply</span>
                <CopyPill
                  valueToCopy={formatDotDecimal(brain.suggestedSupplyWbtc, 6)}
                  label="Kopírovať"
                />
              </div>
              <p className="text-xs font-semibold text-white data-value">
                {brain.suggestedSupplyWbtc.toFixed(6)} WBTC
              </p>
            </div>
            <div className="rounded-lg bg-[#080C17] border border-white/[0.06] p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[10px] text-amber-300 font-medium">
                  {mode === 'BUILD' ? 'USDC Borrow' : 'USDC Repay'}
                </span>
                <CopyPill
                  valueToCopy={formatDotDecimal(
                    mode === 'BUILD' ? brain.suggestedBorrowUsdc : brain.suggestedRepayUsdc,
                    2,
                  )}
                  label="Kopírovať"
                />
              </div>
              <p className="text-xs font-semibold text-white data-value">
                {formatUsd(mode === 'BUILD' ? brain.suggestedBorrowUsdc : brain.suggestedRepayUsdc, 2)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={brain.boostLockedBelow200dSma}
              onClick={() =>
                onOpenAaveModal({
                  mode: 'BOOST',
                  suggestedUsdc: brain.suggestedBorrowUsdc,
                  btcPriceUsd,
                })
              }
              className="py-2 px-3 rounded-xl bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-xs font-semibold disabled:opacity-40 transition"
            >
              Zapísať Boost
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenAaveModal({
                  mode: 'REPAY',
                  suggestedUsdc: brain.suggestedRepayUsdc,
                  btcPriceUsd,
                })
              }
              className="py-2 px-3 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-xs font-semibold transition"
            >
              Zapísať Repay
            </button>
          </div>
        </div>

        {/* VRSTVA 4: STATICKÝ UNWIND REBRÍK & LIVE STRÁŽCA */}
        <div data-testid="defi-brain-layer-4" className="obsidian-tile p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-semibold text-purple-300 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              Vrstva 4 — Unwind Rebrík &amp; Live Strážca
            </span>
          </div>

          {/* Blok A: Ochrana nadol (DeFi Saver Auto-Repay Checklist) */}
          <div className="rounded-lg bg-[#080C17] border border-white/[0.06] p-2.5 space-y-1.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
              Blok A · Ochrana nadol (Auto-Repay 175 % → 210 %)
            </p>
            <ul className="space-y-1 text-[11px] text-zinc-300">
              {brain.autoRepayChecklistSk.map((item, idx) => (
                <li key={idx} className="flex items-start gap-1.5 leading-snug">
                  <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Blok B: Statický Unwind Rebrík dlhu (3 steps) */}
          <div className="space-y-1.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
              Blok B · Statický Unwind Rebrík dlhu
            </p>
            {brain.unwindLadder.map((step) => (
              <div
                key={step.stepNumber}
                className="rounded-lg bg-[#080C17] border border-white/[0.06] px-2.5 py-2 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-zinc-100 leading-snug">
                    {step.titleSk}
                  </p>
                  <p className="text-[10px] text-zinc-400 data-value">
                    {step.triggerPriceUsd ? `BTC ~ ${formatPriceUsd(step.triggerPriceUsd)} · ` : ''}
                    Splatiť {formatUsd(step.repayUsdc, 2)} USDC
                  </p>
                </div>
                <CopyPill valueToCopy={formatDotDecimal(step.repayUsdc, 2)} label="USDC" />
              </div>
            ))}
          </div>

          {/* Blok C: Live Strážca */}
          <div className="rounded-lg bg-[#080C17] border border-white/[0.06] px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-zinc-400">Blok C · Live Strážca (F&amp;G + S_BTC)</span>
            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${guardianBadgeClass}`}>
              {brain.liveGuardianLabelSk}
            </span>
          </div>
        </div>
      </div>

      {defiSaverWarningSk && (
        <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 p-3 text-[11px] font-medium text-rose-200 flex items-start gap-2 leading-relaxed">
          <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{defiSaverWarningSk}</span>
        </div>
      )}
    </section>
  );
}
