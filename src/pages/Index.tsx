import { useState } from 'react';
import {
  Activity,
  Briefcase,
  ClipboardList,
  LogOut,
  RefreshCw,
  Settings2,
  Vault,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { useAdvisorState } from '@/hooks/useAdvisorState';
import { AdvisorScreen } from '@/components/advisor/AdvisorScreen';
import { PortfolioScreen } from '@/components/advisor/PortfolioScreen';
import { VaultScreen } from '@/components/advisor/VaultScreen';
import { LimitsJournalScreen } from '@/components/advisor/LimitsJournalScreen';
import { PortfolioSettingsModal } from '@/components/advisor/PortfolioSettingsModal';
import { RecordMarketBuyModal, type MarketBuyDraft } from '@/components/advisor/RecordMarketBuyModal';
import { formatDateSk } from '@/components/advisor/formatters';

type AdvisorTab = 'advisor' | 'portfolio' | 'vault' | 'journal';

export default function Index() {
  const { signOut } = useAuth();
  const advisor = useAdvisorState();
  const [activeTab, setActiveTab] = useState<AdvisorTab>('advisor');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [buyDraft, setBuyDraft] = useState<MarketBuyDraft | null>(null);

  const openLimitsCount = advisor.limitOrders.filter((l) => l.status === 'OPEN').length;
  const bridgeReady = advisor.vault.solanaBridge.ready;

  const handleRefreshMarket = async () => {
    const res = await advisor.syncMarket();
    if (res) toast.success('Živé trhové dáta boli aktualizované.');
    else toast.error('Nepodarilo sa obnoviť trhové dáta.');
  };

  return (
    <div className="min-h-screen bg-[#050505] text-white overflow-x-hidden pb-24">
      {/* Compact Sticky Top Header */}
      <header className="sticky top-0 z-30 bg-[#050505]/90 backdrop-blur-md border-b border-white/10">
        <div className="max-w-lg mx-auto px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
              <h1 className="text-sm font-extrabold tracking-tight text-white truncate">
                BTC Cycle Advisor
              </h1>
            </div>
            <p className="text-[10px] text-zinc-400 truncate">
              {advisor.marketCache?.updated_at
                ? `Dáta: ${formatDateSk(advisor.marketCache.updated_at)}`
                : advisor.syncingMarket
                  ? 'Načítavam živé trhové dáta…'
                  : 'Čakám na synchronizáciu'}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleRefreshMarket}
              disabled={advisor.syncingMarket}
              aria-label="Obnoviť trhové dáta"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-semibold text-zinc-200 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${advisor.syncingMarket ? 'animate-spin text-emerald-400' : ''}`} />
              <span className="hidden xs:inline">Obnoviť</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Nastavenia portfólia"
              className="p-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200"
            >
              <Settings2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              aria-label="Odhlásiť sa"
              className="p-1.5 rounded-xl bg-white/5 hover:bg-red-500/20 border border-white/10 text-zinc-300 hover:text-red-300"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container (390px-safe, zero horizontal overflow) */}
      <main className="max-w-lg mx-auto px-3.5 pt-3.5">
        {advisor.loadingInitial && !advisor.marketCache ? (
          <div className="rounded-2xl bg-[#0B0D11] border border-white/10 p-8 flex flex-col items-center justify-center gap-3 text-center">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
            <p className="text-xs text-zinc-300">Načítavam živé trhové dáta a stav portfólia…</p>
          </div>
        ) : (
          <>
            {activeTab === 'advisor' && (
              <AdvisorScreen
                systemState={advisor.systemState}
                market={advisor.marketCache}
                isStale={advisor.isStale}
                syncError={advisor.syncError}
                weeklyBudgetUsd={advisor.weeklyBudgetUsd}
                onChangeWeeklyBudget={advisor.updateWeeklyBudgetUsd}
                cycle={advisor.cycle}
                capitulation={advisor.capitulation}
                scoring={advisor.scoring}
                execution={advisor.execution}
                vault={advisor.vault}
                onOpenMarketBuy={(draft) => setBuyDraft(draft)}
                onCreateLimitOrder={async (params) => {
                  await advisor.createLimitOrder(params);
                  toast.success(`7D Limit pre ${params.symbol} bol založený.`);
                }}
                onSaveBrakeToReserve={async (usd) => {
                  await advisor.saveBrakeToReserve(usd);
                  toast.success(`Do cash rezervy bolo uložených $${usd.toFixed(2)}.`);
                }}
                onRecordVaultDripOut={async (usd) => {
                  await advisor.recordVaultDripOut(usd);
                  toast.success(`Odliv $${usd.toFixed(0)} z ARB WBTC → sUSDS zapísaný.`);
                }}
                onRecordVaultDripIn={async (params) => {
                  await advisor.recordVaultDripIn(params);
                  toast.success('Prítok z Bear-munície do ARB WBTC zapísaný.');
                }}
              />
            )}

            {activeTab === 'portfolio' && (
              <PortfolioScreen
                portfolio={advisor.portfolio}
                capitulation={advisor.capitulation}
                onOpenSettings={() => setSettingsOpen(true)}
                onConfirmColdStorageMove={async (btc) => {
                  await advisor.confirmColdStorageMove(btc);
                  toast.success(`Presun ${btc.toFixed(6)} BTC do Cold Storage potvrdený.`);
                }}
                onRecordRotation={async (params) => {
                  await advisor.recordRotation(params);
                  toast.success(`Rotácia ${params.fromSymbol} → ${params.targetSymbol} zapísaná.`);
                }}
              />
            )}

            {activeTab === 'vault' && (
              <VaultScreen
                systemState={advisor.systemState}
                cycle={advisor.cycle}
                vault={advisor.vault}
                onOpenSettings={() => setSettingsOpen(true)}
                onRecordVaultDripOut={async (usd) => {
                  await advisor.recordVaultDripOut(usd);
                  toast.success(`Odliv $${usd.toFixed(0)} (WBTC → sUSDS) zapísaný.`);
                }}
                onRecordVaultBridge={async (usd) => {
                  await advisor.recordVaultBridge(usd);
                  toast.success(`Dávkový bridge $${usd.toFixed(0)} na Solanu zapísaný.`);
                }}
                onRecordVaultDripIn={async (params) => {
                  await advisor.recordVaultDripIn(params);
                  toast.success('Prítok z Bear-munície do ARB WBTC zapísaný.');
                }}
              />
            )}

            {activeTab === 'journal' && (
              <LimitsJournalScreen
                systemState={advisor.systemState}
                market={advisor.marketCache}
                cycle={advisor.cycle}
                capitulation={advisor.capitulation}
                scoring={advisor.scoring}
                execution={advisor.execution}
                portfolio={advisor.portfolio}
                vault={advisor.vault}
                limitOrders={advisor.limitOrders}
                transactions={advisor.transactions}
                onFillLimitOrder={async (id) => {
                  await advisor.fillLimitOrder(id);
                  toast.success('7D Limit označený ako vyplnený a zapísaný do denníka.');
                }}
                onExpireLimitOrder={async (id) => {
                  await advisor.expireLimitOrderAndRefund(id);
                  toast.success('Expirovaný limit vrátený do cash rezervy.');
                }}
                onDeleteTransaction={async (id) => {
                  await advisor.deleteTransaction(id);
                  toast.success('Transakcia bola odstránená.');
                }}
              />
            )}
          </>
        )}
      </main>

      {/* Mobile-First 4-Tab Bottom Navigation Bar */}
      <nav
        aria-label="Hlavná navigácia"
        className="fixed bottom-0 inset-x-0 z-40 bg-[#080A0E]/95 backdrop-blur-md border-t border-white/10 nav-safe-bottom"
      >
        <div className="max-w-lg mx-auto grid grid-cols-4 px-1.5 py-1.5">
          {(
            [
              { id: 'advisor', label: 'Advisor', icon: Activity, badge: null },
              { id: 'portfolio', label: 'Portfólio', icon: Briefcase, badge: advisor.portfolio.rotationTriggers.length || null },
              { id: 'vault', label: 'Trezor', icon: Vault, badge: bridgeReady ? '!' : null },
              { id: 'journal', label: 'Limity & Denník', icon: ClipboardList, badge: openLimitsCount || null },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-xl transition ${
                  active ? 'text-emerald-400 bg-emerald-500/10' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {item.badge !== null && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-purple-500 text-white text-[9px] font-extrabold flex items-center justify-center">
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-semibold leading-tight text-center truncate max-w-full">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Portfolio & Vault Settings Modal */}
      <PortfolioSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        state={advisor.systemState}
        onSave={async (patch) => {
          await advisor.updateSystemState(patch);
          if (
            patch.mstr_btc_holdings !== advisor.systemState.mstr_btc_holdings ||
            patch.mstr_diluted_shares !== advisor.systemState.mstr_diluted_shares
          ) {
            await advisor.syncMarket({
              mstrBtcHoldings: patch.mstr_btc_holdings,
              mstrDilutedShares: patch.mstr_diluted_shares,
            });
          }
          toast.success('Nastavenia portfólia boli uložené.');
        }}
      />

      {/* Record Market Buy Modal */}
      <RecordMarketBuyModal
        draft={buyDraft}
        onClose={() => setBuyDraft(null)}
        onConfirm={async (params) => {
          await advisor.recordMarketBuy(params);
          toast.success(`Market nákup ${params.symbol} bol zapísaný do denníka.`);
        }}
      />
    </div>
  );
}
