import { AnalysisTab } from '@/components/phase10/AnalysisTab';
import { ThesisPanel, AdvisorThesisStrip } from '@/components/phase10/ThesisPanel';
import { JournalPhase10, StressTestLine } from '@/components/phase10/JournalPhase10';
import { registerXstockMints } from '@/lib/execution/tokens';
import rwaUniverseBundled from '../../public/data/rwa-universe.json';

// Phase 9: xStocks whitelist for Solana deep links from the Backed-registry universe file (bundled copy)
registerXstockMints((rwaUniverseBundled as { tokens: Array<{ symbol: string; solanaMint: string | null }> }).tokens);
import { usePhase8 } from '@/components/phase8/usePhase8';
import { usePhase2 } from '@/components/phase2/usePhase2';
import { WatchlistPanel } from '@/components/phase2/WatchlistPanel';
import { RemovalPanel } from '@/components/phase2/RemovalPanel';
import { Suspense, lazy, useState } from 'react';
import {
  Activity,
  Bot,
  Briefcase,
  ScanSearch,
  ClipboardList,
  Loader2,
  LogOut,
  Menu,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { useAdvisorState } from '@/hooks/useAdvisorState';
import type { AdvisorSymbol, AdvisorTransaction } from '@/lib/advisorAssets';
import { getMarketCacheTimestamp } from '@/lib/advisorMarketSync';
import { BRIDGE_MIN_USD } from '@/defai/thresholds';
import { DefaiSwarmDashboard } from '@/components/defai/DefaiSwarmDashboard';
import { AdvisorSidebar, type WorkspaceTab } from '@/components/advisor/AdvisorSidebar';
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
import { usePhase1 } from '@/components/phase1/usePhase1';
import { TodayBox } from '@/components/phase1/TodayBox';
import { LeverageModule } from '@/components/phase1/LeverageModule';
import { UnifiedPortfolioExtras } from '@/components/phase1/UnifiedPortfolioExtras';
import { UnifiedPortfolioPanel } from '@/components/phase5/UnifiedPortfolioPanel';

const IsolatedAgentPage = lazy(() =>
  import('@/pages/AgentPage').then((m) => ({ default: m.AgentPage })),
);

export default function Index() {
  const { user, signOut } = useAuth();
  const advisor = useAdvisorState();
  const p1 = usePhase1(advisor);
  const p2 = usePhase2(advisor, p1);
  const p8 = usePhase8(advisor, p1, p2);
  const [activeTabRaw, setActiveTab] = useState<WorkspaceTab>('advisor');
  // Phase 1: Trezor is merged into the unified Portfolio tab
  const activeTab: WorkspaceTab = activeTabRaw === 'vault' ? 'portfolio' : activeTabRaw;
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false);
  const [sidebarDesktopCollapsed, setSidebarDesktopCollapsed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [manualEntryOpen, setManualEntryOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [buyDraft, setBuyDraft] = useState<MarketBuyDraft | null>(null);
  const [aaveDraft, setAaveDraft] = useState<AaveLeverageModalDraft | null>(null);
  const [stakingSymbol, setStakingSymbol] = useState<AdvisorSymbol | null>(null);
  const [editingTx, setEditingTx] = useState<AdvisorTransaction | null>(null);

  const openLimitsCount = advisor.limitOrders.filter((l) => l.status === 'OPEN').length;
  const expiredLimitsCount = advisor.expiredOpenLimitsCount;
  const bridgeReady = advisor.vault.solanaBridge.pendingUsd >= BRIDGE_MIN_USD;
  const marketTs = getMarketCacheTimestamp(advisor.marketCache);
  const marketAgeHours = marketTs !== null ? (Date.now() - marketTs) / 3600000 : Infinity;
  const dataFreshnessStatus: 'OK' | 'OLDER' | 'STALE' =
    !advisor.marketCache?.btc_price_usd || marketAgeHours > 24
      ? 'STALE'
      : marketAgeHours > 6
        ? 'OLDER'
        : 'OK';
  const dataIsFresh =
    Boolean(advisor.marketCache?.btc_price_usd) &&
    !advisor.isStale &&
    !advisor.syncError &&
    advisor.marketCache?.sanity_status !== 'VERIFY_DATA';

  const handleRefreshMarket = async () => {
    const [res, walletRes] = await Promise.all([
      advisor.syncMarket(),
      advisor.userWallets.length > 0 ? advisor.syncWalletsNow() : Promise.resolve([]),
    ]);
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
    } else if (walletRes.length > 0) {
      toast.success(`Trhové dáta, DeFi Saver aj peňaženky (${walletRes.length}) sú aktuálne.`);
    } else {
      toast.success('Živé trhové dáta a Exploit Sentinel sú aktuálne.');
    }
  };

  const activeScreenTitle: Record<WorkspaceTab, string> = {
    advisor: 'Advisor',
    portfolio: 'Portfólio',
    vault: 'Portfólio',
    journal: 'Limity & Denník',
    agents: 'AI Agenti',
    analysis: 'Analýza',
  };

  return (
    <div className="min-h-screen bg-transparent text-zinc-100 overflow-x-hidden pb-24 lg:pb-12">
      {/* Responsive Left Sidebar (Mobile Slide-Over Drawer + Desktop Fixed 248px Collapsible) */}
      <AdvisorSidebar
        activeTab={activeTab}
        onSelectTab={(tab) => setActiveTab(tab)}
        mobileOpen={sidebarMobileOpen}
        onCloseMobile={() => setSidebarMobileOpen(false)}
        desktopCollapsed={sidebarDesktopCollapsed}
        onToggleDesktopCollapse={() => setSidebarDesktopCollapsed((c) => !c)}
        dataFreshnessStatus={dataFreshnessStatus}
        syncingMarket={advisor.syncingMarket}
        rotationBadgeCount={advisor.portfolio.rotationTriggers.length}
        vaultBridgeReady={bridgeReady}
        openLimitsCount={openLimitsCount}
        expiredLimitsCount={expiredLimitsCount}
        onOpenSettings={() => setSettingsOpen(true)}
        onRefreshMarket={() => void handleRefreshMarket()}
        onSignOut={() => void signOut()}
      />

      {/* Main Content Shell shifted cleanly right of the desktop sidebar */}
      <div
        className={`transition-all duration-200 ${
          sidebarDesktopCollapsed ? 'lg:pl-[72px]' : 'lg:pl-[248px]'
        }`}
      >
        {/* Clean Sticky Glass Top Bar */}
        <header className="sticky top-0 z-30 bg-[#000000]/82 backdrop-blur-xl border-b border-white/[0.07]">
          <div className="max-w-xl lg:max-w-[1220px] mx-auto px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarMobileOpen(true)}
                aria-label="Otvoriť menu"
                className="lg:hidden p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-zinc-200 shrink-0 transition"
              >
                <Menu className="w-4 h-4" />
              </button>

              {/* Phase 6: hidden on mobile — the bottom nav already shows the active tab (no "● A.." truncation) */}
              <div data-testid="header-title-chip" className="hidden sm:block min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      advisor.sentinelSummary.overallSeverity === 'CRITICAL'
                        ? 'bg-rose-400 animate-pulse'
                        : advisor.sentinelSummary.overallSeverity === 'WARNING'
                          ? 'bg-amber-400'
                          : 'bg-emerald-400'
                    }`}
                  />
                  <h1 className="text-sm font-semibold tracking-tight text-white truncate">
                    {activeScreenTitle[activeTab]}
                  </h1>
                  <span className="hidden lg:inline-block text-[11px] text-zinc-500 font-normal">
                    · BTC Cycle Advisor
                  </span>
                </div>
                <p className="hidden sm:block text-[11px] text-zinc-500 mt-0.5 truncate data-value">
                  {advisor.marketCache?.fetched_at || advisor.marketCache?.updated_at
                    ? `Posledná synchronizácia: ${formatDateSk(
                        advisor.marketCache?.fetched_at ?? advisor.marketCache?.updated_at ?? '',
                      )}`
                    : 'Čakám na synchronizáciu živých dát'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* 1-Tap Quick-Switch Pill to AI Agenti Workspace */}
              <button
                type="button"
                data-testid="header-ai-agents-pill"
                onClick={() => setActiveTab(activeTab === 'agents' ? 'advisor' : 'agents')}
                aria-label="Otvoriť AI Agenti"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-[11px] font-semibold transition whitespace-nowrap ${
                  activeTab === 'agents'
                    ? 'bg-purple-500/22 border-purple-400/50 text-purple-100 shadow-[0_0_16px_-6px_rgba(168,85,247,0.75)]'
                    : 'bg-purple-500/10 border-purple-400/30 text-purple-200 hover:bg-purple-500/18'
                }`}
              >
                <Bot className="w-3.5 h-3.5 text-purple-300 shrink-0" />
                <span>AI Agenti</span>
              </button>

              {/* Compact Live Freshness Pill + Refresh Trigger */}
              <button
                type="button"
                onClick={handleRefreshMarket}
                disabled={advisor.syncingMarket || advisor.syncingWallets}
                aria-label="Obnoviť dáta"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-[11px] font-medium transition disabled:opacity-60 ${
                  advisor.syncingMarket || advisor.syncingWallets
                    ? 'bg-sky-500/10 border-sky-400/25 text-sky-300'
                    : dataIsFresh
                      ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300 hover:bg-emerald-500/15'
                      : 'bg-amber-500/10 border-amber-500/25 text-amber-300 hover:bg-amber-500/15'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    advisor.syncingMarket || advisor.syncingWallets
                      ? 'bg-sky-400 animate-pulse'
                      : dataIsFresh
                        ? 'bg-emerald-400'
                        : 'bg-amber-400'
                  }`}
                />
                <span>
                  {advisor.syncingMarket || advisor.syncingWallets
                    ? 'SYNC…'
                    : dataIsFresh
                      ? 'DÁTA OK'
                      : 'OVERIŤ'}
                </span>
                <RefreshCw
                  className={`w-3 h-3 shrink-0 ${
                    advisor.syncingMarket || advisor.syncingWallets ? 'animate-spin' : ''
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="Nastavenia portfólia"
                className="p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-zinc-300 hover:text-white transition"
              >
                <Settings2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void signOut()}
                aria-label="Odhlásiť sa"
                className="hidden sm:inline-flex p-2 rounded-xl bg-white/[0.04] hover:bg-rose-500/15 border border-white/[0.07] text-zinc-400 hover:text-rose-300 transition"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        {/* Main Content Container (390px-safe mobile + 12-col Desktop Bento Grid) */}
        <main
          className={`${
            activeTab === 'agents' ? 'max-w-5xl' : 'max-w-xl lg:max-w-[1220px]'
          } mx-auto px-4 pt-5`}
        >
        {advisor.loadingInitial && !advisor.marketCache ? (
          <div className="rounded-2xl bg-[#0B0D11] border border-white/10 p-8 flex flex-col items-center justify-center gap-3 text-center">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
            <p className="text-xs text-zinc-300">Načítavam živé trhové dáta a stav portfólia…</p>
          </div>
        ) : (
          <>
            {activeTab === 'advisor' && <TodayBox advisor={advisor} p1={p1} p8={p8} />}
            {activeTab === 'advisor' && <WatchlistPanel p2={p2} p8={p8} />}
            {activeTab === 'advisor' && (
              <AdvisorScreen
                systemState={advisor.systemState}
                market={advisor.marketCache}
                transactions={advisor.transactions}
                activeDcaSymbols={advisor.activeDcaSymbols}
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
                cryptoOrders={p8.engine.cryptoAlloc}
                cryptoBudgetUsd={p8.engine.cryptoUsd}
                onApiTradeJournal={async (t) => {
                  const sym = t.orderSymbol as Parameters<typeof advisor.recordMarketBuy>[0]['symbol'];
                  await advisor.recordMarketBuy({ symbol: sym, quantity: t.qty, priceUsd: t.priceUsd, totalUsd: t.totalUsd, note: t.note });
                  toast.success(`API obchod ${t.orderSymbol} zapísaný do Denníka.`);
                }}
                vault={advisor.vault}
                sentinelSummary={advisor.sentinelSummary}
                latestBriefing={advisor.latestBriefing}
                briefingQuota={advisor.briefingQuota}
                briefingUnconfigured={advisor.briefingUnconfigured}
                generatingBriefing={advisor.generatingBriefing}
                briefingError={advisor.briefingError}
                newsRadar={advisor.newsRadar}
                loadingNewsRadar={advisor.loadingNewsRadar}
                onRefreshNewsRadar={advisor.refreshNewsRadar}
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

            {activeTab === 'advisor' && <LeverageModule advisor={advisor} p1={p1} />}
            {activeTab === 'advisor' && <StressTestLine advisor={advisor} p1={p1} p8={p8} />}

            {activeTab === 'portfolio' && (
              <UnifiedPortfolioPanel advisor={advisor} p2={p2} p8={p8} onOpenStakingModal={(sym) => setStakingSymbol(sym)} />
            )}
            {activeTab === 'portfolio' && (
              <VaultScreen
                variant="reserveBlock"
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
            {activeTab === 'portfolio' && <RemovalPanel p2={p2} />}
            {activeTab === 'portfolio' && <UnifiedPortfolioExtras advisor={advisor} p1={p1} removedRealizedUsd={p2.realizedRemovedUsd} />}
            {activeTab === 'portfolio' && (
              <PortfolioScreen
                unified
                market={advisor.marketCache}
                cycle={advisor.cycle}
                portfolio={advisor.portfolio}
                vault={advisor.vault}
                capitulation={advisor.capitulation}
                leverage={advisor.leverage}
                transactions={advisor.transactions}
                activeDcaSymbols={advisor.activeDcaSymbols}
                benchmarkSeries={advisor.benchmarkTimeSeries}
                netWorthVsInvestedSeries={advisor.netWorthVsInvestedSeries}
                btcPriceUsd={advisor.marketCache?.btc_price_usd ?? 0}
                userWallets={advisor.userWallets}
                syncingWallets={advisor.syncingWallets}
                syncingMarket={advisor.syncingMarket}
                walletDrift={advisor.walletDrift}
                discoveredWalletTokens={advisor.discoveredWalletTokens}
                onUpdateDiscoveredAvgPrice={advisor.updateDiscoveredAvgPrice}
                onSyncAllNow={async () => {
                  await handleRefreshMarket();
                }}
                onApplyLiveDefiSaver={async () => {
                  await advisor.applyLiveDefiSaverData();
                  toast.success('Živé Aave V3 DeFi Saver dáta boli aplikované do portfólia.');
                }}
                onReconcileDriftItem={async (item) => {
                  await advisor.reconcileDriftItem(item);
                  toast.success(`Rozdiel pre ${item.symbol} bol dorovnaný v denníku.`);
                }}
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


            {activeTab === 'analysis' && <AnalysisTab advisor={advisor} p8={p8} />}
            {activeTab === 'portfolio' && <ThesisPanel advisor={advisor} p8={p8} />}
            {activeTab === 'advisor' && <AdvisorThesisStrip advisor={advisor} p8={p8} />}
            {activeTab === 'journal' && <JournalPhase10 advisor={advisor} p1={p1} p8={p8} />}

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
                  toast.success('Limit zrušený — suma vrátená do cash rezervy.');
                }}
                onUnfilledLimitOrder={async (id, dest) => {
                  await advisor.markLimitUnfilled(id, dest);
                  toast.success(dest === 'RESERVE' ? 'Nenaplnil: suma presunutá do rezervy.' : 'Nenaplnil: suma presunutá do ďalšieho týždňa.');
                }}
                onEditTransaction={(tx) => setEditingTx(tx)}
                onDeleteTransaction={async (id) => {
                  await advisor.deleteTransaction(id);
                  toast.success('Transakcia bola odstránená.');
                }}
              />
            )}

            {activeTab === 'agents' && (
              <div className="space-y-6">
                <DefaiSwarmDashboard
                  userId={user?.id ?? null}
                  isSupabaseAuthed={Boolean(user?.id && !user.id.startsWith('safe-'))}
                  systemState={advisor.systemState}
                  marketCache={advisor.marketCache}
                  cycle={advisor.cycle}
                  execution={advisor.execution}
                  sentinelSummary={advisor.sentinelSummary}
                  macroShieldActive={Boolean(
                    advisor.latestBriefing?.macro_shield_active ||
                      advisor.newsRadar?.macroShieldActive,
                  )}
                  weeklyBudgetUsd={advisor.weeklyBudgetUsd}
                  userWallets={advisor.userWallets}
                  syncingWallets={advisor.syncingWallets}
                  onAddWallet={advisor.addUserWallet}
                  onDeleteWallet={advisor.deleteUserWallet}
                  onSyncWalletsNow={advisor.syncWalletsNow}
                  vaultSecrets={advisor.vaultSecrets}
                  savingSecrets={advisor.savingSecrets}
                  secretsStatusMsg={advisor.secretsStatusMsg}
                  onSaveVaultSecrets={advisor.saveVaultSecretsNow}
                  onDeleteVaultSecret={advisor.deleteVaultSecretNow}
                  testingTelegram={advisor.testingTelegram}
                  onTestTelegramNow={advisor.testTelegramNow}
                  onNotify={(tone, msg) => {
                    if (tone === 'success') toast.success(msg);
                    else if (tone === 'warning') toast.warning(msg);
                    else toast.error(msg);
                  }}
                />

                <details className="obsidian-card overflow-hidden">
                  <summary className="px-4 py-3 text-xs font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer select-none">
                    Rozšírené Safe&#123;Wallet&#125; &amp; autonómne nástroje (izolovaná vrstva)
                  </summary>
                  <div className="p-4 border-t border-white/[0.06]">
                    <Suspense
                      fallback={
                        <div className="rounded-2xl bg-[#0B0D11] border border-white/10 p-8 flex flex-col items-center justify-center gap-3 text-center">
                          <Loader2 className="w-6 h-6 animate-spin text-purple-400" />
                          <p className="text-xs text-zinc-300">Načítavam izolovanú vrstvu AI Agenti…</p>
                        </div>
                      }
                    >
                      <IsolatedAgentPage lang="sk" />
                    </Suspense>
                  </div>
                </details>
              </div>
            )}
          </>
        )}
      </main>
      </div>

      {/* Floating Glass Mobile 3-Tab Bottom Navigation Bar (< 1024px) */}
      <nav
        aria-label="Hlavná navigácia"
        className="lg:hidden fixed bottom-2 inset-x-3 z-40 rounded-2xl bg-[#0C1220]/90 backdrop-blur-xl border border-white/[0.09] shadow-[0_8px_32px_rgba(0,0,0,0.55)] nav-safe-bottom"
      >
        <div className="max-w-xl mx-auto grid grid-cols-4 px-1.5 py-1.5">
          {(
            [
              { id: 'advisor', label: 'Advisor', icon: Activity, badge: null, badgeTone: 'purple' },
              {
                id: 'portfolio',
                label: 'Portfólio',
                icon: Briefcase,
                badge: advisor.portfolio.rotationTriggers.filter((t) => t.severity === 'ACTION').length || (bridgeReady ? '!' : null),
                badgeTone: 'purple',
              },
              { id: 'analysis', label: 'Analýza', icon: ScanSearch, badge: null, badgeTone: 'purple' },
              {
                id: 'journal',
                label: 'Denník',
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
                className={`relative flex flex-col items-center justify-center gap-1 pt-2 pb-1.5 px-1 rounded-xl transition ${
                  active ? 'text-emerald-400' : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                {active && (
                  <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.85)]" />
                )}
                <div className="relative">
                  <Icon className="w-[18px] h-[18px]" />
                  {item.badge !== null && (
                    <span
                      className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full text-white text-[9px] font-bold data-value flex items-center justify-center ${
                        item.badgeTone === 'red' ? 'bg-rose-500' : 'bg-purple-500'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-medium leading-tight text-center truncate max-w-full">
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
        vaultSecrets={advisor.vaultSecrets}
        savingSecrets={advisor.savingSecrets}
        secretsStatusMsg={advisor.secretsStatusMsg}
        userWallets={advisor.userWallets}
        syncingWallets={advisor.syncingWallets}
        onRunSentinelNow={async () => {
          await advisor.runSentinelNow();
          toast.success('Exploit Sentinel kontrola dokončená.');
        }}
        onTestTelegramNow={advisor.testTelegramNow}
        onSaveVaultSecrets={async (updates) => {
          const res = await advisor.saveVaultSecretsNow(updates);
          toast.success('Kľúče boli šifrovane uložené.');
          return res;
        }}
        onDeleteVaultSecret={async (key) => {
          const res = await advisor.deleteVaultSecretNow(key);
          toast.success('Kľúč bol odstránený.');
          return res;
        }}
        onAddWallet={async (input) => {
          const res = await advisor.addUserWallet(input);
          if (res.ok && res.wallet) {
            toast.success(`Read-Only peňaženka "${res.wallet.label}" bola pridaná.`);
          } else if (res.errorSk) {
            toast.error(res.errorSk);
          }
          return res;
        }}
        onDeleteWallet={async (id) => {
          await advisor.deleteUserWallet(id);
          toast.success('Peňaženka bola odstránená.');
        }}
        onSyncWalletsNow={async () => {
          const res = await advisor.syncWalletsNow();
          toast.success(`On-chain synchronizácia dokončená (${res.length} peňaženiek).`);
          return res;
        }}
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
