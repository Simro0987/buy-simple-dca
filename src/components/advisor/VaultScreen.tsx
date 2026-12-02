import { useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  Lock,
  PlusCircle,
  Repeat,
  Settings2,
  Shield,
  Sparkles,
  Vault,
} from 'lucide-react';
import type { AdvisorSymbol, SystemState } from '@/lib/advisorAssets';
import type { VaultEngineResult } from '@/lib/vaultEngine';
import type { CycleEvaluationResult } from '@/lib/cycleEngine';
import { formatPriceUsd, formatUsd } from '@/components/advisor/formatters';

interface Props {
  systemState: SystemState;
  cycle: CycleEvaluationResult;
  vault: VaultEngineResult;
  onOpenSettings: () => void;
  onOpenStakingModal: (symbol: AdvisorSymbol) => void;
  onRecordVaultDripOut: (amountUsd: number) => Promise<void>;
  onRecordVaultBridge: (bridgeUsd: number) => Promise<void>;
  onRecordVaultDripIn: (params: { fromSusdsUsd: number; fromGldxUsd: number }) => Promise<void>;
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
}: Props) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [customOutUsd, setCustomOutUsd] = useState<string>('');
  const [customInUsd, setCustomInUsd] = useState<string>('');

  const { weeklyDrip, solanaBridge, bySymbol } = vault;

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

  return (
    <div className="space-y-4">
      {/* TOP SUMMARY: TOTAL VAULT VALUE */}
      <section className="rounded-2xl bg-[#0B0D11] border border-white/10 p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold flex items-center gap-1.5">
              <Vault className="w-3.5 h-3.5 text-amber-400" />
              80 / 20 Trezor ziskov z BTC
            </p>
            <p className="text-3xl font-extrabold text-white data-value mt-0.5">
              {formatUsd(vault.totalVaultUsd, 2)}
            </p>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Prísne oddelené od DCA váh, 50 % BTC podlahy a 100 % BTC Benchmarku.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 shrink-0"
          >
            <Settings2 className="w-3.5 h-3.5" />
            Zostatky
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold">
              80 % Bear-munícia
            </p>
            <p className="text-base font-bold text-white data-value mt-0.5">
              {formatUsd(vault.bearAmmoUsd, 2)}
            </p>
            <p className="text-[10px] text-zinc-300 data-value">
              Aktuálne {vault.bearAmmoSharePct.toFixed(1)} % (cieľ 80 %)
            </p>
          </div>
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-amber-300 font-semibold">
              20 % Trvalý majetok
            </p>
            <p className="text-base font-bold text-white data-value mt-0.5">
              {formatUsd(vault.permanentUsd, 2)}
            </p>
            <p className="text-[10px] text-zinc-300 data-value">
              Aktuálne {vault.permanentSharePct.toFixed(1)} % (cieľ 20 %)
            </p>
          </div>
        </div>
      </section>

      {/* SECTION 1: 80% BEAR MARKET AMMO (sUSDS ARB + GLDx SOL) */}
      <section className="rounded-2xl bg-[#0B0D11] border border-emerald-500/30 p-4 space-y-3">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-sm font-bold text-emerald-300">
              80 % Munícia na Bear market (vracia sa do WBTC)
            </h2>
            <p className="text-[11px] text-zinc-400">
              Priorita čerpania: najskôr lokálne sUSDS (Arbitrum), až po vyčerpaní GLDx (Solana).
            </p>
          </div>
          <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-200 border border-emerald-500/35 data-value">
            Tempo:{' '}
            {weeklyDrip.direction === 'DRIP_IN'
              ? `+${weeklyDrip.ratePct.toFixed(1)} % / týž.`
              : weeklyDrip.direction === 'DRIP_OUT'
                ? `-${weeklyDrip.ratePct.toFixed(1)} % / týž.`
                : '0 % / týž.'}
          </span>
        </div>

        {weeklyDrip.acceleratorBadgeSk && (
          <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/40 px-3 py-2 text-xs font-semibold text-emerald-200 flex items-center gap-2">
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>Aktívny {weeklyDrip.acceleratorBadgeSk} (pod kotvou Realized Price / 200W SMA)</span>
          </div>
        )}

        <div className="space-y-2">
          {bearAmmoRows.map((row) => (
            <div
              key={row.symbol}
              className="rounded-xl bg-white/[0.03] border border-white/10 p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold text-white">{row.symbol}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-300">
                      {row.network}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400 data-value mt-0.5">
                    {row.quantity.toLocaleString('sk-SK', { maximumFractionDigits: 4 })} ks · {formatPriceUsd(row.priceUsd)}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-bold text-white data-value">{formatUsd(row.valueUsd, 2)}</p>
                  <p className="text-[11px] text-emerald-300 data-value">
                    {row.currentSharePct.toFixed(1)} % / cieľ {row.targetPct} %
                  </p>
                </div>
              </div>
              {row.symbol === 'sUSDS' && (
                <div className="pt-1.5 border-t border-white/5 flex justify-end">
                  <button
                    type="button"
                    onClick={() => onOpenStakingModal('sUSDS')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[11px] font-semibold text-emerald-300"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    Staking výnos (sUSDS)
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* SECTION 2: 20% PERMANENT WEALTH (SPYx + BRK.Bx ON SOLANA) */}
      <section className="rounded-2xl bg-[#0B0D11] border border-amber-500/35 p-4 space-y-3">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-sm font-bold text-amber-300 flex items-center gap-1.5">
              <Shield className="w-4 h-4" />
              20 % Trvalý majetok mimo krypto
            </h2>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Držané trvalo na Solane (SPYx 13 % + BRK.Bx 7 %).
            </p>
          </div>
          <span className="text-[10px] font-extrabold uppercase tracking-wide px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-200 border border-amber-400/50">
            NEDOTKNUTEĽNÉ — NEVRACIA SA DO BTC
          </span>
        </div>

        <div className="space-y-2">
          {permanentRows.map((row) => (
            <div
              key={row.symbol}
              className="rounded-xl bg-amber-500/[0.05] border border-amber-500/20 p-3 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-bold text-white">{row.symbol}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-200">
                    SOLANA
                  </span>
                </div>
                <p className="text-[11px] text-zinc-400 data-value mt-0.5">
                  {row.quantity.toLocaleString('sk-SK', { maximumFractionDigits: 4 })} ks · {formatPriceUsd(row.priceUsd)}
                </p>
              </div>
              <div className="text-right shrink-0">
                <p className="text-sm font-bold text-white data-value">{formatUsd(row.valueUsd, 2)}</p>
                <p className="text-[11px] text-amber-300 data-value">
                  {row.currentSharePct.toFixed(1)} % / cieľ {row.targetPct} %
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* CARD 3: BATCH BRIDGE ARBITRUM -> SOLANA ($500+) & NYSE GUARD */}
      <section className="rounded-2xl bg-[#0B0D11] border border-white/10 p-4 space-y-3">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Repeat className="w-4 h-4 text-purple-400" />
              Dávkový bridge Arbitrum → Solana
            </h2>
            <p className="text-[11px] text-zinc-400">
              sUSDS (ARB) → USDC (Solana) cez Jumper / deBridge pri dosiahnutí $500+.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-full border ${
              solanaBridge.nasdaqOpen
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                : 'bg-orange-500/15 text-orange-300 border-orange-500/40'
            }`}
          >
            <Clock className="w-3 h-3" />
            {solanaBridge.nyseBadgeSk}
          </span>
        </div>

        {solanaBridge.ready && (
          <div className="rounded-xl bg-purple-500/20 border border-purple-400/50 p-2.5 text-xs font-bold text-purple-100">
            PRIPRAVENÝ DÁVKOVÝ BRIDGE NA SOLANU ({formatUsd(solanaBridge.pendingUsd, 0)})
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-400">Nahromadené na premostenie</span>
            <span className="font-bold text-white data-value">
              {formatUsd(solanaBridge.pendingUsd, 2)} / $500
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${
                solanaBridge.ready ? 'bg-purple-400' : 'bg-sky-400'
              }`}
              style={{ width: `${solanaBridge.progressPct}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-white/[0.03] border border-white/10 p-2">
            <p className="text-[10px] text-emerald-300 font-semibold">GLDx · 42.86 %</p>
            <p className="text-xs font-bold text-white data-value mt-0.5">
              {formatUsd(solanaBridge.gldxUsd, 0)}
            </p>
            <p className="text-[9px] text-zinc-500">15 % Trezoru</p>
          </div>
          <div className="rounded-xl bg-white/[0.03] border border-white/10 p-2">
            <p className="text-[10px] text-amber-300 font-semibold">SPYx · 37.14 %</p>
            <p className="text-xs font-bold text-white data-value mt-0.5">
              {formatUsd(solanaBridge.spyxUsd, 0)}
            </p>
            <p className="text-[9px] text-zinc-500">13 % Trezoru</p>
          </div>
          <div className="rounded-xl bg-white/[0.03] border border-white/10 p-2">
            <p className="text-[10px] text-amber-300 font-semibold">BRK.Bx · 20.00 %</p>
            <p className="text-xs font-bold text-white data-value mt-0.5">
              {formatUsd(solanaBridge.brkbxUsd, 0)}
            </p>
            <p className="text-[9px] text-zinc-500">7 % Trezoru</p>
          </div>
        </div>

        {/* 1-CLICK VAULT ACTIONS */}
        <div className="space-y-2.5 pt-2 border-t border-white/10">
          {cycle.noSellLock && (
            <div className="rounded-xl bg-red-500/15 border border-red-500/40 p-2.5 flex items-center gap-2 text-xs text-red-200">
              <Lock className="w-4 h-4 text-red-400 shrink-0" />
              <span>NO_SELL_LOCK aktívny — odliv z ARB WBTC je tvrdo zablokovaný.</span>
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
              className="w-28 shrink-0 rounded-xl bg-white/5 border border-white/15 px-2.5 py-2 text-xs data-value text-white focus:outline-none focus:border-orange-400 disabled:opacity-40"
            />
            <button
              type="button"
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
              className="flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-orange-500/20 hover:bg-orange-500/30 border border-orange-500/40 text-orange-200 font-semibold text-xs disabled:opacity-40"
            >
              <ArrowUpRight className="w-4 h-4 shrink-0" />
              <span className="truncate">Zapísať odliv (WBTC → sUSDS)</span>
            </button>
          </div>

          <button
            type="button"
            disabled={busyAction === 'vault_bridge' || solanaBridge.pendingUsd <= 0}
            onClick={() => runBusy('vault_bridge', () => onRecordVaultBridge(solanaBridge.pendingUsd))}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/45 text-purple-100 font-semibold text-xs disabled:opacity-40"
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
              className="w-28 shrink-0 rounded-xl bg-white/5 border border-white/15 px-2.5 py-2 text-xs data-value text-white focus:outline-none focus:border-emerald-400"
            />
            <button
              type="button"
              disabled={busyAction === 'vault_in' || inFromSusds + inFromGldx <= 0}
              onClick={() =>
                runBusy('vault_in', async () => {
                  await onRecordVaultDripIn({ fromSusdsUsd: inFromSusds, fromGldxUsd: inFromGldx });
                  setCustomInUsd('');
                })
              }
              className="flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 font-semibold text-xs disabled:opacity-40"
            >
              <ArrowDownRight className="w-4 h-4 shrink-0" />
              <span className="truncate">Zapísať prítok do BTC (Munícia → WBTC)</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
