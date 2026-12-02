import { useEffect, useState } from 'react';
import { Bell, Clock, Lock, RefreshCw, Save, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import {
  ALL_DCA_ASSETS,
  VAULT_ASSETS,
  type AdvisorSymbol,
  type SystemState,
} from '@/lib/advisorAssets';
import type { SentinelSummary } from '@/lib/sentinelEngine';
import { formatDateSk } from '@/components/advisor/formatters';

interface Props {
  open: boolean;
  onClose: () => void;
  state: SystemState;
  activeDcaSymbols: AdvisorSymbol[];
  sentinelSummary: SentinelSummary;
  syncingSentinel: boolean;
  testingTelegram: boolean;
  telegramStatusMsg: string | null;
  onRunSentinelNow: () => Promise<unknown>;
  onTestTelegramNow: () => Promise<unknown>;
  onToggleDcaSymbol: (symbol: AdvisorSymbol) => Promise<void>;
  onSave: (patch: Partial<SystemState>) => Promise<void>;
}

export function PortfolioSettingsModal({
  open,
  onClose,
  state,
  activeDcaSymbols,
  sentinelSummary,
  syncingSentinel,
  testingTelegram,
  telegramStatusMsg,
  onRunSentinelNow,
  onTestTelegramNow,
  onToggleDcaSymbol,
  onSave,
}: Props) {
  const [coldBtc, setColdBtc] = useState('');
  const [defiWbtc, setDefiWbtc] = useState('');
  const [defiInitWbtc, setDefiInitWbtc] = useState('');
  const [defiDebt, setDefiDebt] = useState('');
  const [cashReserve, setCashReserve] = useState('');
  const [pendingCold, setPendingCold] = useState('');
  const [pendingBridge, setPendingBridge] = useState('');
  const [mstrBtc, setMstrBtc] = useState('');
  const [mstrShares, setMstrShares] = useState('');
  const [initBalances, setInitBalances] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setColdBtc(String(state.cold_storage_btc ?? 0));
    setDefiWbtc(String(state.defi_collateral_wbtc ?? 0));
    setDefiInitWbtc(String(state.defi_initial_collateral_wbtc ?? 0));
    setDefiDebt(String(state.defi_debt_usdc ?? 0));
    setCashReserve(String(state.cash_reserve_usd ?? 0));
    setPendingCold(String(state.pending_cold_storage_usd ?? 0));
    setPendingBridge(String(state.pending_solana_bridge_usd ?? 0));
    setMstrBtc(String(state.mstr_btc_holdings ?? 580955));
    setMstrShares(String(state.mstr_diluted_shares ?? 305000000));
    const map: Record<string, string> = {};
    for (const a of [...VAULT_ASSETS, ...ALL_DCA_ASSETS.filter((x) => x.symbol !== 'BTC')]) {
      map[a.symbol] = String(state.initial_balances?.[a.symbol] ?? 0);
    }
    setInitBalances(map);
  }, [open, state]);

  if (!open) return null;

  const parseNum = (v: string) => {
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const nextInit: Partial<Record<AdvisorSymbol, number>> = {};
      for (const [sym, val] of Object.entries(initBalances)) {
        const parsed = parseNum(val);
        if (parsed > 0) nextInit[sym as AdvisorSymbol] = parsed;
      }
      const nextDefiWbtc = parseNum(defiWbtc);
      const nextDefiInit = parseNum(defiInitWbtc) || nextDefiWbtc;
      await onSave({
        cold_storage_btc: parseNum(coldBtc),
        defi_collateral_wbtc: nextDefiWbtc,
        defi_initial_collateral_wbtc: nextDefiInit,
        defi_debt_usdc: parseNum(defiDebt),
        cash_reserve_usd: parseNum(cashReserve),
        pending_cold_storage_usd: parseNum(pendingCold),
        pending_solana_bridge_usd: parseNum(pendingBridge),
        mstr_btc_holdings: Math.max(1, parseNum(mstrBtc)),
        mstr_diluted_shares: Math.max(1, parseNum(mstrShares)),
        initial_balances: nextInit,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const activeSet = new Set(activeDcaSymbols);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-lg max-h-[92dvh] overflow-y-auto bg-[#0F131A]/95 backdrop-blur-xl border border-white/[0.08] rounded-t-2xl sm:rounded-2xl p-4 sm:p-5 text-white shadow-2xl">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
            <h2 className="text-base font-semibold truncate">Nastavenia portfólia, Sentinelu a Trezoru</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavrieť"
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-4 mt-4">
          {/* Phase 4.6: Daily Cron & Exploit Sentinel */}
          <section className="rounded-xl bg-white/[0.03] border border-white/10 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-emerald-400" />
                <h3 className="text-xs font-semibold text-white">Automatický denný Cron (07:00 CET)</h3>
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                {sentinelSummary.overallSeverity}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400">
              Posledná kontrola Sentinelu:{' '}
              <span className="text-zinc-200">
                {sentinelSummary.latestCheckedAt ? formatDateSk(sentinelSummary.latestCheckedAt) : 'Zatiaľ nespustené'}
              </span>
            </p>
            <button
              type="button"
              disabled={syncingSentinel}
              onClick={() => void onRunSentinelNow()}
              className="w-full py-2 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingSentinel ? 'animate-spin text-emerald-400' : ''}`} />
              {syncingSentinel ? 'Kontrolujem protokoly…' : 'Spustiť Sentinel teraz'}
            </button>
          </section>

          {/* Phase 4.7: Telegram Alerts */}
          <section className="rounded-xl bg-white/[0.03] border border-white/10 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Bell className="w-4 h-4 text-sky-400" />
                <h3 className="text-xs font-semibold text-white">Telegram upozornenia (denný Cron)</h3>
              </div>
              <span className="text-[10px] text-zinc-400">6 spúšťačov · 24h anti-spam</span>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Odosiela iba kritické udalosti (Exploit Sentinel CRITICAL, Aave APY &gt; 10 %, expirované limity, zmena zóny, SKIM &amp; LOCK, Solana bridge $500+). Tokeny sú uložené bezpečne v Supabase Secrets.
            </p>
            <button
              type="button"
              disabled={testingTelegram}
              onClick={() => void onTestTelegramNow()}
              className="w-full py-2 px-3 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-xs font-semibold text-sky-200 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              {testingTelegram ? 'Odosielam test…' : 'Otestovať Telegram'}
            </button>
            {telegramStatusMsg && (
              <p className="text-[11px] text-sky-200 bg-sky-500/10 border border-sky-500/25 rounded-lg p-2">
                {telegramStatusMsg}
              </p>
            )}
          </section>

          {/* Phase 4.7: Active DCA Assets Management */}
          <section className="rounded-xl bg-white/[0.03] border border-white/10 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-white">Správa DCA aktív</h3>
              <span className="text-[10px] text-zinc-400">Aktívne: {activeDcaSymbols.length} / {ALL_DCA_ASSETS.length}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {ALL_DCA_ASSETS.map((asset) => {
                const isBtc = asset.symbol === 'BTC';
                const isOn = activeSet.has(asset.symbol);
                return (
                  <button
                    key={asset.symbol}
                    type="button"
                    disabled={isBtc}
                    onClick={() => void onToggleDcaSymbol(asset.symbol)}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border text-left transition ${
                      isOn
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-white'
                        : 'bg-black/30 border-white/10 text-zinc-400'
                    } ${isBtc ? 'opacity-90 cursor-not-allowed' : ''}`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{asset.symbol}</p>
                      <p className="text-[9px] text-zinc-400 truncate">{asset.network}</p>
                    </div>
                    {isBtc ? (
                      <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                          isOn ? 'bg-emerald-500 text-black' : 'bg-white/10 text-zinc-400'
                        }`}
                      >
                        {isOn ? 'ZAP' : 'VYP'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 mt-5">
          {/* Core BTC & Aave V3 */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              Core BTC &amp; Aave V3 (Arbitrum WBTC / USDC)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">Cold Storage BTC (67 % cieľ)</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={coldBtc}
                  onChange={(e) => setColdBtc(e.target.value)}
                  className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-emerald-400"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">Aave V3 kolaterál ARB WBTC (33 % cieľ)</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={defiWbtc}
                  onChange={(e) => setDefiWbtc(e.target.value)}
                  className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-emerald-400"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">Pôvodný ARB WBTC (pre 20 % stopku odlivu)</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={defiInitWbtc}
                  onChange={(e) => setDefiInitWbtc(e.target.value)}
                  className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-emerald-400"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">Aave V3 dlh (USDC)</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={defiDebt}
                  onChange={(e) => setDefiDebt(e.target.value)}
                  className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-emerald-400"
                />
              </label>
            </div>
          </section>

          {/* Cash Reserve & Staging Batches */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-sky-400">
              Rezerva a čakajúce dávky
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">Cash rezerva DCA (USD)</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={cashReserve}
                  onChange={(e) => setCashReserve(e.target.value)}
                  className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-sky-400"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">Čaká na Cold Storage ($)</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={pendingCold}
                  onChange={(e) => setPendingCold(e.target.value)}
                  className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-sky-400"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">Čaká na Solana bridge ($)</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={pendingBridge}
                  onChange={(e) => setPendingBridge(e.target.value)}
                  className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-sky-400"
                />
              </label>
            </div>
          </section>

          {/* 4 Vault assets initial balances */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-400">
              Počiatočné zostatky 80/20 Trezoru (kusy)
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              {VAULT_ASSETS.map((asset) => (
                <label key={asset.symbol} className="block space-y-1">
                  <span className="text-xs text-zinc-300">
                    {asset.symbol}{' '}
                    <span className="text-[10px] text-zinc-500">
                      ({asset.category === 'VAULT_AMMO' ? '80 % Munícia' : '20 % Trvalý'})
                    </span>
                  </span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={initBalances[asset.symbol] ?? '0'}
                    onChange={(e) =>
                      setInitBalances((prev) => ({ ...prev, [asset.symbol]: e.target.value }))
                    }
                    className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-amber-400"
                  />
                </label>
              ))}
            </div>
          </section>

          {/* Optional initial balances for non-BTC DCA assets */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              Počiatočné zostatky DCA aktív (kusy)
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              {ALL_DCA_ASSETS.filter((a) => a.symbol !== 'BTC' && activeSet.has(a.symbol)).map((asset) => (
                <label key={asset.symbol} className="block space-y-1">
                  <span className="text-xs text-zinc-400">{asset.symbol}</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={initBalances[asset.symbol] ?? '0'}
                    onChange={(e) =>
                      setInitBalances((prev) => ({ ...prev, [asset.symbol]: e.target.value }))
                    }
                    className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-white/40"
                  />
                </label>
              ))}
            </div>
          </section>

          {/* MSTR mNAV live inputs */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-purple-400">
              Strategy (MSTR) parametre pre živý výpočet mNAV
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">MSTR držba BTC (ks)</span>
                <input
                  type="number"
                  step="any"
                  min="1"
                  value={mstrBtc}
                  onChange={(e) => setMstrBtc(e.target.value)}
                  className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-purple-400"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">MSTR zriedené akcie (ks)</span>
                <input
                  type="number"
                  step="any"
                  min="1"
                  value={mstrShares}
                  onChange={(e) => setMstrShares(e.target.value)}
                  className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-purple-400"
                />
              </label>
            </div>
          </section>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-sm text-zinc-300"
            >
              Zrušiť
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-sm disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Ukladám…' : 'Uložiť nastavenia'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
