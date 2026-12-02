import { useState } from 'react';
import {
  Activity,
  Briefcase,
  ClipboardList,
  Loader2,
  LogOut,
  RefreshCw,
  Settings2,
  Vault,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { useAdvisorState } from '@/hooks/useAdvisorState';
import type { AdvisorSymbol, AdvisorTransaction } from '@/lib/advisorAssets';
import { AdvisorScreen } from '@/components/advisor/AdvisorScreen';
import { PortfolioScreen } from '@/components/advisor/PortfolioScreen';
import { VaultScreen } from '@/components/advisor/VaultScreen';
import { LimitsJournalScreen } from '@/components/advisor/LimitsJournalScreen';
import { PortfolioSettingsModal } from '@/components/advisor/PortfolioSettingsModal';
import { RecordMarketBuyModal, type MarketBuyDraft } from '@/components/advisor/RecordMarketBuyModal';
import { AaveLeverageModal, type AaveLeverageModalDraft } from '@/components/advisor/AaveLeverageModal';
import { StakingYieldModal } from '@/components/advisor/StakingYieldModal';
import { EditTransactionModal } from '@/components/advisor/EditTransactionModal';
import { ManualTokenEntryModal } from '@/components/advisor/ManualTokenEntryModal';
import { PortfolioImportModal } from '@/components/advisor/PortfolioImportModal';
import { formatDateSk } from '@/components/advisor/formatters';

type AdvisorTab = 'advisor' | 'portfolio' | 'vault' | 'journal';

export default function Index() {
  const { signOut } = useAuth();
  const advisor = useAdvisorState();
  const [activeTab, setActiveTab] = useState<AdvisorTab>('advisor');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [manualEntryOpen, setManualEntryOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [buyDraft, setBuyDraft] = useState<MarketBuyDraft | null>(null);
  const [aaveDraft, setAaveDraft] = useState<AaveLeverageModalDraft | null>(null);
  const [stakingSymbol, setStakingSymbol] = useState<AdvisorSymbol | null>(null);
  const [editingTx, setEditingTx] = useState<AdvisorTransaction | null>(null);

  const openLimitsCount = advisor.limitOrders.filter((l) => l.status === 'OPEN').length;
  const expiredLimitsCount = advisor.expiredOpenLimitsCount;
  const bridgeReady = advisor.vault.solanaBridge.ready;
  const dataIsFresh =
    Boolean(advisor.marketCache?.btc_price_usd) &&
    !advisor.isStale &&
    !advisor.syncError &&
    advisor.marketCache?.sanity_status !== 'VERIFY_DATA';

  const handleRefreshMarket = async () => {
    const res = await advisor.syncMarket();
    if (!res) {
      toast.error(
        advisor.syncError
          ? `Chyba synchronizácie: ${advisor.syncError}`
          : 'Nepodarilo sa obnoviť živé trhové dáta — skontroluj pripojenie.',
      );
      return;
    }
    if (res.sanity_warnings && res.sanity_warnings.length > 0) {
      toast.warning(`Dáta obnovené s upozornením: ${res.sanity_warnings[0]}`);
    } else {
      toast.success('Živé trhové dáta a Exploit Sentinel sú aktuálne.');
    }
  };

  return (
    <div className="min-h-screen bg-[#050505] text-white overflow-x-hidden pb-24">
      {/* Compact Sticky Top Header */}
      <header className="sticky top-0 z-30 bg-[#050505]/90 backdrop-blur-md border-b border-white/10">
        <div className="max-w-lg mx-auto px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  advisor.sentinelSummary.overallSeverity === 'CRITICAL'
                    ? 'bg-red-400 animate-pulse'
                    : advisor.sentinelSummary.overallSeverity === 'WARNING'
                      ? 'bg-amber-400'
                      : 'bg-emerald-400'
                }`}
              />
              <h1 className="text-sm font-extrabold tracking-tight text-white truncate">
                BTC Cycle Advisor
              </h1>
            </div>
            <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
              {advisor.syncingMarket ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-300 truncate">
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  Synchronizujem živé dáta…
                </span>
              ) : dataIsFresh ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300 truncate">
                  <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[9px] font-bold">
                    Dáta aktuálne
                  </span>
                  <span className="text-zinc-400 truncate">
                    {formatDateSk(advisor.marketCache?.fetched_at ?? advisor.marketCache?.updated_at ?? '')}
                  </span>
                </span>
              ) : (
                <span className="text-[10px] text-amber-300 truncate">
                  {advisor.marketCache?.updated_at
                    ? `Overiť dáta · ${formatDateSk(advisor.marketCache.updated_at)}`
                    : 'Čakám na synchronizáciu'}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleRefreshMarket}
              disabled={advisor.syncingMarket}
              aria-label="Obnoviť dáta"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-semibold text-zinc-200 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${advisor.syncingMarket ? 'animate-spin text-emerald-400' : ''}`} />
              <span>Obnoviť dáta</span>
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
                leverage={advisor.leverage}
                portfolio={advisor.portfolio}
                scoring={advisor.scoring}
                execution={advisor.execution}
                vault={advisor.vault}
                sentinelSummary={advisor.sentinelSummary}
                latestBriefing={advisor.latestBriefing}
                briefingQuota={advisor.briefingQuota}
                briefingUnconfigured={advisor.briefingUnconfigured}
                generatingBriefing={advisor.generatingBriefing}
                briefingError={advisor.briefingError}
                onGenerateBriefing={advisor.generateBriefingNow}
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
                leverage={advisor.leverage}
                benchmarkSeries={advisor.benchmarkTimeSeries}
                btcPriceUsd={advisor.marketCache?.btc_price_usd ?? 0}
                onOpenSettings={() => setSettingsOpen(true)}
                onOpenManualEntry={() => setManualEntryOpen(true)}
                onOpenImportModal={() => setImportModalOpen(true)}
                onOpenAaveModal={(draft) => setAaveDraft(draft)}
                onOpenStakingModal={(sym) => setStakingSymbol(sym)}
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
                onOpenStakingModal={(sym) => setStakingSymbol(sym)}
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
                leverage={advisor.leverage}
                scoring={advisor.scoring}
                execution={advisor.execution}
                portfolio={advisor.portfolio}
                vault={advisor.vault}
                protocolAlerts={advisor.protocolAlerts}
                latestBriefing={advisor.latestBriefing}
                limitOrders={advisor.limitOrders}
                transactions={advisor.transactions}
                onOpenImportModal={() => setImportModalOpen(true)}
                onFillLimitOrder={async (id, actualPriceUsd) => {
                  await advisor.fillLimitOrder(id, actualPriceUsd);
                  toast.success('7D Limit označený ako vyplnený a zapísaný do denníka.');
                }}
                onExpireLimitOrder={async (id) => {
                  await advisor.expireLimitOrderAndRefund(id);
                  toast.success('Expirovaný limit vrátený do cash rezervy.');
                }}
                onEditTransaction={(tx) => setEditingTx(tx)}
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
              { id: 'advisor', label: 'Advisor', icon: Activity, badge: null, badgeTone: 'purple' },
              {
                id: 'portfolio',
                label: 'Portfólio',
                icon: Briefcase,
                badge: advisor.portfolio.rotationTriggers.length || null,
                badgeTone: 'purple',
              },
              { id: 'vault', label: 'Trezor', icon: Vault, badge: bridgeReady ? '!' : null, badgeTone: 'purple' },
              {
                id: 'journal',
                label: 'Limity & Denník',
                icon: ClipboardList,
                badge: expiredLimitsCount > 0 ? expiredLimitsCount : openLimitsCount || null,
                badgeTone: expiredLimitsCount > 0 ? 'red' : 'purple',
              },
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
                    <span
                      className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full text-white text-[9px] font-extrabold flex items-center justify-center ${
                        item.badgeTone === 'red' ? 'bg-red-500' : 'bg-purple-500'
                      }`}
                    >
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

      {/* Modals */}
      <PortfolioSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        state={advisor.systemState}
        activeDcaSymbols={advisor.activeDcaSymbols}
        sentinelSummary={advisor.sentinelSummary}
        syncingSentinel={advisor.syncingSentinel}
        testingTelegram={advisor.testingTelegram}
        telegramStatusMsg={advisor.telegramStatusMsg}
        onRunSentinelNow={async () => {
          await advisor.runSentinelNow();
          toast.success('Exploit Sentinel kontrola dokončená.');
        }}
        onTestTelegramNow={advisor.testTelegramNow}
        onToggleDcaSymbol={async (sym) => {
          await advisor.toggleActiveDcaSymbol(sym);
          toast.success(`Stav aktíva ${sym} bol upravený.`);
        }}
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

      <RecordMarketBuyModal
        draft={buyDraft}
        onClose={() => setBuyDraft(null)}
        onConfirm={async (params) => {
          await advisor.recordMarketBuy(params);
          toast.success(`Market nákup ${params.symbol} bol zapísaný do denníka.`);
        }}
      />

      <AaveLeverageModal
        draft={aaveDraft}
        onClose={() => setAaveDraft(null)}
        onConfirmBoost={async (params) => {
          await advisor.recordAaveBoost(params);
          toast.success(`Aave V3 Boost +$${params.borrowUsdc.toFixed(0)} zapísaný.`);
        }}
        onConfirmRepay={async (params) => {
          await advisor.recordAaveRepay(params);
          toast.success(`Aave V3 Repay $${params.repayUsdc.toFixed(0)} zapísaný.`);
        }}
      />

      <StakingYieldModal
        symbol={stakingSymbol}
        onClose={() => setStakingSymbol(null)}
        onConfirm={async (params) => {
          await advisor.recordStakingYield(params);
          toast.success(`Staking výnos +${params.quantity} ${params.symbol} zapísaný.`);
        }}
      />

      <EditTransactionModal
        transaction={editingTx}
        onClose={() => setEditingTx(null)}
        onSave={async (txId, patch) => {
          await advisor.updateTransaction(txId, patch);
          toast.success('Transakcia bola aktualizovaná a benchmark prepočítaný.');
        }}
      />

      <ManualTokenEntryModal
        open={manualEntryOpen}
        onClose={() => setManualEntryOpen(false)}
        activeDcaSymbols={advisor.activeDcaSymbols}
        market={advisor.marketCache}
        onConfirm={async (params) => {
          await advisor.recordManualHoldingEntry(params);
          toast.success(`Pozícia ${params.symbol} (${params.quantity} ks) bola zapísaná do portfólia.`);
        }}
      />

      <PortfolioImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        existingTransactions={advisor.transactions}
        liveBtcPriceUsd={advisor.marketCache?.btc_price_usd ?? 0}
        onConfirmImport={async (params) => {
          const count = await advisor.importPortfolioTransactions(params);
          toast.success(`Úspešne importovaných ${count} záznamov do portfólia.`);
        }}
      />
    </div>
  );
}
