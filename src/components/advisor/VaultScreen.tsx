import { useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  PlusCircle,
  Repeat,
  Settings2,
  Shield,
  ShieldCheck,
  Sparkles,
  Vault,
  ChevronDown,
} from 'lucide-react';
import type { AdvisorSymbol, SystemState } from '@/lib/advisorAssets';
import { formatAmmoPace, type VaultEngineResult } from '@/lib/vaultEngine';
import type { CycleEvaluationResult } from '@/lib/cycleEngine';
import { formatPriceUsd, formatUsd } from '@/components/advisor/formatters';
import { CopyPill, NetworkBadge, formatDotDecimal } from '@/components/advisor/TerminalPrimitives';
import { TokenLogo } from '@/components/TokenLogo';
import {
  BRIDGE_MIN_USD,
  BTC_COLD_SWEEP_MIN_USD,
  SWAP_MIN_USD,
} from '@/defai/thresholds';

interface Props {
  systemState: SystemState;
  cycle: CycleEvaluationResult;
  vault: VaultEngineResult;
  onOpenSettings: () => void;
  onOpenStakingModal: (symbol: AdvisorSymbol) => void;
  onRecordVaultDripOut: (amountUsd: number) => Promise<void>;
  onRecordVaultBridge: (bridgeUsd: number) => Promise<void>;
  onRecordVaultDripIn: (params: { fromSusdsUsd: number; fromGldxUsd: number }) => Promise<void>;
  /** Phase 5: 'reserveBlock' = one collapsible „Rezerva & Bridge (80/20 pravidlo)“ block (no duplicate asset cards) */
  variant?: 'full' | 'reserveBlock';
}

export function VaultScreen({
  systemState,
  cycle,
  vault,
  onOpenSettings,
  onOpenStakingModal,
  onRecordVaultDripOut,
  onRecordVaultBridge,
  onRecordVaultDripIn,
  variant = 'full',
}: Props) {
  const compact = variant === 'reserveBlock';
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [customOutUsd, setCustomOutUsd] = useState<string>('');
  const [customInUsd, setCustomInUsd] = useState<string>('');

  const { weeklyDrip, solanaBridge, bySymbol } = vault;
  const effectiveBridgeThresholdUsd = BRIDGE_MIN_USD;
  const effectiveBridgeReady = solanaBridge.pendingUsd >= effectiveBridgeThresholdUsd;
  const effectiveBridgeProgressPct = Math.min(
    100,
    (solanaBridge.pendingUsd / effectiveBridgeThresholdUsd) * 100,
  );

  const runBusy = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  };

  const effectiveOutUsd =
    Number(customOutUsd.replace(',', '.')) > 0
      ? Number(customOutUsd.replace(',', '.'))
      : weeklyDrip.direction === 'DRIP_OUT'
        ? weeklyDrip.amountUsd
        : 0;

  const effectiveInUsd =
    Number(customInUsd.replace(',', '.')) > 0
      ? Number(customInUsd.replace(',', '.'))
      : weeklyDrip.direction === 'DRIP_IN'
        ? weeklyDrip.amountUsd
        : 0;

  const inFromSusds = Math.min(bySymbol.sUSDS.valueUsd, effectiveInUsd);
  const inFromGldx = Math.min(bySymbol.GLDx.valueUsd, Math.max(0, effectiveInUsd - inFromSusds));

  const bearAmmoRows = [bySymbol.sUSDS, bySymbol.GLDx];
  const permanentRows = [bySymbol.SPYx, bySymbol['BRK.Bx']];

  const bearBarPct =
    vault.totalVaultUsd > 0 ? Math.max(0, Math.min(100, vault.bearAmmoSharePct)) : 80;
  const permBarPct =
    vault.totalVaultUsd > 0 ? Math.max(0, Math.min(100, vault.permanentSharePct)) : 20;

  const reserveRatio = (
    <div className="space-y-2.5">
      <div className="relative h-2.5 rounded-full bg-[#111620] overflow-hidden flex border border-white/[0.06]">
        <div className="h-full bg-emerald-500/85" style={{ width: `${bearBarPct}%` }} />
        <div className="h-full bg-amber-400/85" style={{ width: `${permBarPct}%` }} />
        <div aria-hidden="true" title="Cieľový pomer 80 / 20" style={{ left: '80%' }} className="absolute top-0 bottom-0 w-0.5 bg-white/80 pointer-events-none" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="obsidian-tile p-2.5 min-w-0">
          <p className="text-[10px] font-semibold text-emerald-300">MUNÍCIA · cieľ 80 %</p>
          <p className="text-sm font-semibold text-white data-value">{formatUsd(vault.bearAmmoUsd, 2)}</p>
          <p className="text-[10px] text-zinc-400 data-value">{vault.bearAmmoSharePct.toFixed(1)} % · sUSDS + GLDx</p>
        </div>
        <div className="obsidian-tile p-2.5 min-w-0">
          <p className="text-[10px] font-semibold text-amber-300">STABILITA · cieľ 20 %</p>
          <p className="text-sm font-semibold text-white data-value">{formatUsd(vault.permanentUsd, 2)}</p>
          <p className="text-[10px] text-zinc-400 data-value">{vault.permanentSharePct.toFixed(1)} % · SPYx + BRK.Bx</p>
        </div>
      </div>
      <p className="text-[11px] text-zinc-300 data-value">
        Tempo Munície: <strong className="text-white">{weeklyDrip.direction === 'DRIP_IN' ? `${formatAmmoPace(weeklyDrip.ratePct)} / týž.` : weeklyDrip.direction === 'DRIP_OUT' ? `-${weeklyDrip.ratePct.toFixed(1)} % / týž.` : '0 % / týž.'}</strong>
        {weeklyDrip.acceleratorBadgeSk ? ` · ${weeklyDrip.acceleratorBadgeSk}` : ''}
      </p>
      <p className="text-[10px] text-zinc-500 leading-snug">
        Munícia (sUSDS, GLDx) kupuje zľavy pri S_BTC &lt; 15 alebo TradFi prepade. Stabilita (SPYx, BRK.Bx) sa nikdy nepredáva do rizikových altcoinov.
      </p>
      <button type="button" onClick={onOpenSettings} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#111620] border border-white/[0.08] text-[11px] text-zinc-200">
        <Settings2 className="w-3.5 h-3.5 text-zinc-400" /> Zostatky Trezoru
      </button>
    </div>
  );

  // 4. BATCH BRIDGE ARBITRUM -> SOLANA ($150+) & NYSE GUARD
  const bridgeSection = (
      <section data-testid="vault-solana-bridge-card" className={compact ? 'space-y-4 pt-3 border-t border-white/[0.06]' : 'obsidian-card p-5 space-y-4'}>
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-sm font-medium text-zinc-200 flex items-center gap-2">
              <Repeat className="w-4 h-4 text-purple-400" />
              Dávkový bridge Arbitrum → Solana
            </h2>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              sUSDS (ARB) → USDC (Solana) cez Jumper / deBridge / CCTP pri dosiahnutí ${effectiveBridgeThresholdUsd}+.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1 text-[10px] font-medium px-2.5 py-1 rounded-full border ${
              solanaBridge.nasdaqOpen
                ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/28'
                : 'bg-amber-500/12 text-amber-300 border-amber-500/30'
            }`}
          >
            <Clock className="w-3 h-3" />
            {solanaBridge.nyseBadgeSk}
          </span>
        </div>

        {effectiveBridgeReady && (
          <div className="rounded-xl bg-purple-500/15 border border-purple-400/35 p-3 text-xs font-semibold text-purple-200">
            PRIPRAVENÝ DÁVKOVÝ BRIDGE NA SOLANU ({formatUsd(solanaBridge.pendingUsd, 0)})
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-400">Nahromadené na premostenie</span>
            <span
              data-testid="vault-bridge-progress-label"
              className="font-semibold text-white data-value"
            >
              {formatUsd(solanaBridge.pendingUsd, 2)} / ${effectiveBridgeThresholdUsd}
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-[#111620] overflow-hidden border border-white/[0.06]">
            <div
              className={`h-full rounded-full transition-all ${
                effectiveBridgeReady ? 'bg-purple-400' : 'bg-sky-400'
              }`}
              style={{ width: `${effectiveBridgeProgressPct}%` }}
            />
          </div>
          <p className="text-[10px] text-zinc-500 data-value">
            Optimalizované prahy: Swap ≥ ${SWAP_MIN_USD} · Bridge ARB↔SOL ≥ ${effectiveBridgeThresholdUsd} · Cold BTC UTXO ≥ ${BTC_COLD_SWEEP_MIN_USD}
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="obsidian-tile p-2.5 space-y-1.5">
            <p className="text-[10px] text-emerald-400 font-medium whitespace-nowrap leading-tight">GLDx<span className="block data-value">42.86&nbsp;%</span></p>
            <p className="text-xs font-semibold text-white data-value">
              {formatUsd(solanaBridge.gldxUsd, 0)}
            </p>
            <CopyPill
              valueToCopy={formatDotDecimal(solanaBridge.gldxUsd, 2)}
              label="Kopír."
              ariaLabel="Kopírovať sumu v USD"
              className="w-full whitespace-nowrap"
            />
          </div>
          <div className="obsidian-tile p-2.5 space-y-1.5">
            <p className="text-[10px] text-amber-300 font-medium whitespace-nowrap leading-tight">SPYx<span className="block data-value">37.14&nbsp;%</span></p>
            <p className="text-xs font-semibold text-white data-value">
              {formatUsd(solanaBridge.spyxUsd, 0)}
            </p>
            <CopyPill
              valueToCopy={formatDotDecimal(solanaBridge.spyxUsd, 2)}
              label="Kopír."
              ariaLabel="Kopírovať sumu v USD"
              className="w-full whitespace-nowrap"
            />
          </div>
          <div className="obsidian-tile p-2.5 space-y-1.5">
            <p className="text-[10px] text-amber-300 font-medium whitespace-nowrap leading-tight">BRK.Bx<span className="block data-value">20.00&nbsp;%</span></p>
            <p className="text-xs font-semibold text-white data-value">
              {formatUsd(solanaBridge.brkbxUsd, 0)}
            </p>
            <CopyPill
              valueToCopy={formatDotDecimal(solanaBridge.brkbxUsd, 2)}
              label="Kopír."
              ariaLabel="Kopírovať sumu v USD"
              className="w-full whitespace-nowrap"
            />
          </div>
        </div>

        {/* 1-CLICK VAULT ACTIONS */}
        <div className="space-y-2.5 pt-3 border-t border-white/[0.06]">
          {cycle.noSellLock && (
            <div
              data-testid="vault-accumulation-shield-banner"
              className="bg-emerald-500/[0.08] border border-emerald-500/25 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-emerald-100"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-0.5">
                <p className="font-semibold text-emerald-200">
                  Ochranný štít akumulácie (HODL režim)
                </p>
                <p className="text-[11px] text-emerald-200/80 leading-snug">
                  Trh je v zóne hlbokej hodnoty (S_BTC {cycle.sBtc.toFixed(1)} · -{cycle.drawdownFromAthPct.toFixed(1)} % od ATH). Predaj a odliv BTC sú automaticky uzamknuté na ochranu pozície.
                </p>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2">
            <input
              type="number"
              inputMode="decimal"
              min="0"
              placeholder={
                weeklyDrip.direction === 'DRIP_OUT' && weeklyDrip.amountUsd > 0
                  ? `${weeklyDrip.amountUsd.toFixed(0)} USD`
                  : 'Suma odlivu ($)'
              }
              value={customOutUsd}
              onChange={(e) => setCustomOutUsd(e.target.value)}
              disabled={cycle.noSellLock}
              className="w-28 shrink-0 rounded-xl bg-[#111620] border border-white/[0.08] px-3 py-2 text-xs data-value text-white focus:outline-none focus:border-amber-400 disabled:opacity-40"
            />
            <button
              type="button"
              title="Zapísať odliv (WBTC → sUSDS)"
              disabled={
                cycle.noSellLock ||
                busyAction === 'vault_out' ||
                effectiveOutUsd <= 0 ||
                systemState.defi_collateral_wbtc <= 0
              }
              onClick={() =>
                runBusy('vault_out', async () => {
                  await onRecordVaultDripOut(effectiveOutUsd);
                  setCustomOutUsd('');
                })
              }
              className="flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 font-semibold text-xs disabled:opacity-40 transition"
            >
              <ArrowUpRight className="w-4 h-4 shrink-0" />
              <span className="truncate">Zapísať odliv</span>
            </button>
          </div>

          <button
            type="button"
            disabled={busyAction === 'vault_bridge' || solanaBridge.pendingUsd <= 0}
            onClick={() => runBusy('vault_bridge', () => onRecordVaultBridge(solanaBridge.pendingUsd))}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-400/30 text-purple-200 font-semibold text-xs disabled:opacity-40 transition"
          >
            <Repeat className="w-4 h-4 shrink-0" />
            <span>
              {busyAction === 'vault_bridge'
                ? 'Zapisujem bridge…'
                : `Zapísať dávkový bridge na Solanu (${formatUsd(solanaBridge.pendingUsd, 0)})`}
            </span>
          </button>

          <div className="flex items-center gap-2">
            <input
              type="number"
              inputMode="decimal"
              min="0"
              placeholder={
                weeklyDrip.direction === 'DRIP_IN' && weeklyDrip.amountUsd > 0
                  ? `${weeklyDrip.amountUsd.toFixed(0)} USD`
                  : 'Suma prítoku ($)'
              }
              value={customInUsd}
              onChange={(e) => setCustomInUsd(e.target.value)}
              className="w-28 shrink-0 rounded-xl bg-[#111620] border border-white/[0.08] px-3 py-2 text-xs data-value text-white focus:outline-none focus:border-emerald-500/60"
            />
            <button
              type="button"
              title="Zapísať prítok do BTC (Munícia → WBTC)"
              disabled={busyAction === 'vault_in' || inFromSusds + inFromGldx <= 0}
              onClick={() =>
                runBusy('vault_in', async () => {
                  await onRecordVaultDripIn({ fromSusdsUsd: inFromSusds, fromGldxUsd: inFromGldx });
                  setCustomInUsd('');
                })
              }
              className="flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 font-semibold text-xs disabled:opacity-40 transition"
            >
              <ArrowDownRight className="w-4 h-4 shrink-0" />
              <span className="truncate">Zapísať prítok</span>
            </button>
          </div>
        </div>
      </section>
  );

  if (compact) {
    return (
      <details data-testid="reserve-bridge-block" className="obsidian-card overflow-hidden group">
        <summary className="list-none cursor-pointer select-none p-4 space-y-1">
          <span className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-zinc-100 flex items-center gap-1.5 min-w-0">
              <Vault className="w-4 h-4 text-amber-400 shrink-0" /> Rezerva &amp; Bridge (80/20 pravidlo)
            </span>
            <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0 transition-transform group-open:rotate-180" />
          </span>
          <span className="block text-[11px] text-zinc-400 data-value">
            Munícia {vault.bearAmmoSharePct.toFixed(1)} % · Stabilita {vault.permanentSharePct.toFixed(1)} % · Bridge {formatUsd(solanaBridge.pendingUsd, 0)} / ${effectiveBridgeThresholdUsd}
          </span>
        </summary>
        <div className="px-4 pb-4 space-y-4">
          {reserveRatio}
          {bridgeSection}
        </div>
      </details>
    );
  }

  return (
    <div className="space-y-5">
      {/* 1. HERO VAULT SUMMARY + 80/20 VISUAL SPLIT BAR */}
      <section className="obsidian-card p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="obsidian-kicker flex items-center gap-1.5">
              <Vault className="w-3.5 h-3.5 text-amber-400" />
              80 / 20 Trezor ziskov z BTC
            </p>
            <p className="text-3xl font-semibold tracking-tight text-white data-value">
              {formatUsd(vault.totalVaultUsd, 2)}
            </p>
            <p className="text-xs text-zinc-400">
              Prísne oddelené od DCA váh, 50 % BTC podlahy a 100 % BTC Benchmarku.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#111620] hover:bg-white/[0.06] border border-white/[0.08] text-xs font-medium text-zinc-200 shrink-0 transition"
          >
            <Settings2 className="w-3.5 h-3.5 text-zinc-400" />
            Zostatky
          </button>
        </div>

        {/* Clean 80/20 Visual Split Bar */}
        <div className="space-y-2">
          <div className="relative h-2.5 rounded-full bg-[#111620] overflow-hidden flex border border-white/[0.06]">
            <div
              className="h-full bg-emerald-500/85 transition-all duration-300"
              style={{ width: `${bearBarPct}%` }}
            />
            <div
              className="h-full bg-amber-400/85 transition-all duration-300"
              style={{ width: `${permBarPct}%` }}
            />
            <div
              aria-hidden="true"
              title="Cieľový pomer 80 / 20"
              style={{ left: '80%' }}
              className="absolute top-0 bottom-0 w-0.5 bg-white/80 pointer-events-none"
            />
          </div>
          <div className="flex items-center justify-between text-[11px] data-value">
            <span className="text-emerald-400 font-medium">
              Bear-munícia {vault.bearAmmoSharePct.toFixed(1)} % (cieľ 80 %)
            </span>
            <span className="text-amber-300 font-medium">
              Trvalý majetok {vault.permanentSharePct.toFixed(1)} % (cieľ 20 %)
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="obsidian-tile p-3.5">
            <p className="obsidian-kicker text-emerald-400/90">80 % Bear-munícia</p>
            <p className="text-lg font-semibold text-white data-value mt-1">
              {formatUsd(vault.bearAmmoUsd, 2)}
            </p>
            <p className="text-[11px] text-zinc-500 mt-0.5">sUSDS (ARB) + GLDx (SOL)</p>
          </div>
          <div className="obsidian-tile p-3.5">
            <p className="obsidian-kicker text-amber-400/90">20 % Trvalý majetok</p>
            <p className="text-lg font-semibold text-white data-value mt-1">
              {formatUsd(vault.permanentUsd, 2)}
            </p>
            <p className="text-[11px] text-zinc-500 mt-0.5">SPYx + BRK.Bx (SOL)</p>
          </div>
        </div>
      </section>

      {/* 2. 80 % BEAR MARKET AMMO (sUSDS ARB + GLDx SOL) */}
      <section className="obsidian-card p-5 space-y-3.5">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-sm font-medium text-emerald-300">
              80 % Munícia na Bear market (vracia sa do WBTC)
            </h2>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Priorita čerpania: najskôr lokálne sUSDS (Arbitrum One), až po vyčerpaní GLDx (Solana).
            </p>
          </div>
          <span className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-300 border border-emerald-500/28 data-value">
            Tempo:{' '}
            {weeklyDrip.direction === 'DRIP_IN'
              ? `${formatAmmoPace(weeklyDrip.ratePct)} / týž.`
              : weeklyDrip.direction === 'DRIP_OUT'
                ? `-${weeklyDrip.ratePct.toFixed(1)} % / týž.`
                : '0 % / týž.'}
          </span>
        </div>

        {weeklyDrip.acceleratorBadgeSk && (
          <div className="rounded-xl bg-emerald-500/12 border border-emerald-500/28 px-3.5 py-2.5 text-xs font-medium text-emerald-200 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Aktívny {weeklyDrip.acceleratorBadgeSk} (pod kotvou Realized Price / 200W SMA)</span>
          </div>
        )}

        <div className="space-y-2.5">
          {bearAmmoRows.map((row) => (
            <div key={row.symbol} className="obsidian-tile p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <TokenLogo symbol={row.symbol} size="md" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-white">{row.symbol}</span>
                      <NetworkBadge network={row.network} />
                    </div>
                    <p className="text-[11px] text-zinc-400 data-value mt-1">
                      {row.quantity.toLocaleString('sk-SK', { maximumFractionDigits: 4 })} ks ·{' '}
                      {formatPriceUsd(row.priceUsd)}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-semibold text-white data-value">
                    {formatUsd(row.valueUsd, 2)}
                  </p>
                  <p className="text-[11px] text-emerald-400 data-value mt-0.5">
                    {row.currentSharePct.toFixed(1)} % / cieľ {row.targetPct} %
                  </p>
                </div>
              </div>

              <div className="pt-2 border-t border-white/[0.05] flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  <CopyPill
                    valueToCopy={formatDotDecimal(row.valueUsd, 2)}
                    label="Kopírovať USD"
                  />
                  <CopyPill
                    valueToCopy={formatDotDecimal(row.quantity, 4)}
                    label="Kopírovať ks"
                  />
                </div>
                {row.symbol === 'sUSDS' && (
                  <button
                    type="button"
                    onClick={() => onOpenStakingModal('sUSDS')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/28 text-[11px] font-medium text-emerald-300 transition"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    Staking výnos (sUSDS)
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 3. 20 % PERMANENT WEALTH (SPYx + BRK.Bx ON SOLANA) */}
      <section className="obsidian-card border-amber-500/25 p-5 space-y-3.5">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-sm font-medium text-amber-300 flex items-center gap-1.5">
              <Shield className="w-4 h-4" />
              20 % Trvalý majetok mimo krypto
            </h2>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Držané trvalo na Solane (SPYx 13 % + BRK.Bx 7 %).
            </p>
          </div>
          <span className="text-[10px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full bg-amber-500/12 text-amber-300 border border-amber-500/30">
            NEDOTKNUTEĽNÉ — NEVRACIA SA DO BTC
          </span>
        </div>

        <div className="space-y-2.5">
          {permanentRows.map((row) => (
            <div key={row.symbol} className="obsidian-tile p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <TokenLogo symbol={row.symbol} size="md" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-white">{row.symbol}</span>
                      <NetworkBadge network="SOLANA" />
                    </div>
                    <p className="text-[11px] text-zinc-400 data-value mt-1">
                      {row.quantity.toLocaleString('sk-SK', { maximumFractionDigits: 4 })} ks ·{' '}
                      {formatPriceUsd(row.priceUsd)}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-semibold text-white data-value">
                    {formatUsd(row.valueUsd, 2)}
                  </p>
                  <p className="text-[11px] text-amber-300 data-value mt-0.5">
                    {row.currentSharePct.toFixed(1)} % / cieľ {row.targetPct} %
                  </p>
                </div>
              </div>
              <div className="pt-2 border-t border-white/[0.05] flex items-center gap-1.5">
                <CopyPill valueToCopy={formatDotDecimal(row.valueUsd, 2)} label="Kopírovať USD" />
                <CopyPill valueToCopy={formatDotDecimal(row.quantity, 4)} label="Kopírovať ks" />
              </div>
            </div>
          ))}
        </div>
      </section>

      {bridgeSection}
    </div>
  );
}
