import { useEffect } from 'react';
import {
  Activity,
  Bot,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  LogOut,
  RefreshCw,
  ScanSearch,
  Settings2,
  Vault,
  X,
} from 'lucide-react';

export type WorkspaceTab = 'advisor' | 'portfolio' | 'vault' | 'journal' | 'agents' | 'analysis';

interface Props {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  desktopCollapsed: boolean;
  onToggleDesktopCollapse: () => void;
  dataFreshnessStatus: 'OK' | 'OLDER' | 'STALE';
  syncingMarket: boolean;
  rotationBadgeCount: number;
  vaultBridgeReady: boolean;
  openLimitsCount: number;
  expiredLimitsCount: number;
  onOpenSettings: () => void;
  onRefreshMarket: () => void;
  onSignOut: () => void;
}

export function AdvisorSidebar({
  activeTab,
  onSelectTab,
  mobileOpen,
  onCloseMobile,
  desktopCollapsed,
  onToggleDesktopCollapse,
  dataFreshnessStatus,
  syncingMarket,
  rotationBadgeCount,
  vaultBridgeReady,
  openLimitsCount,
  expiredLimitsCount,
  onOpenSettings,
  onRefreshMarket,
  onSignOut,
}: Props) {
  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const isDataOk = dataFreshnessStatus === 'OK';

  const mainNavItems: Array<{
    id: WorkspaceTab;
    label: string;
    icon: typeof Activity;
    badge: string | number | null;
    badgeTone: 'rose' | 'emerald' | 'violet';
  }> = [
    { id: 'advisor', label: 'Advisor', icon: Activity, badge: null, badgeTone: 'emerald' },
    {
      id: 'portfolio',
      label: 'Jednotné Portfólio',
      icon: Briefcase,
      badge: rotationBadgeCount > 0 ? rotationBadgeCount : vaultBridgeReady ? '!' : null,
      badgeTone: 'violet',
    },
    { id: 'analysis', label: 'Analýza', icon: ScanSearch, badge: null, badgeTone: 'emerald' },
    {
      id: 'journal',
      label: 'Limity & Denník',
      icon: ClipboardList,
      badge: expiredLimitsCount > 0 ? expiredLimitsCount : openLimitsCount > 0 ? openLimitsCount : null,
      badgeTone: expiredLimitsCount > 0 ? 'rose' : 'violet',
    },
  ];

  const handleNavClick = (tab: WorkspaceTab) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  const renderContent = (collapsed: boolean, isMobileDrawer: boolean) => (
    <div className="flex flex-col h-full bg-[#080C17]/95 backdrop-blur-xl border-r border-white/[0.08] text-zinc-100 select-none">
      {/* 1. Header: App brand + live freshness status dot */}
      <div className="px-4 py-4 border-b border-white/[0.06] flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-emerald-500/12 border border-emerald-500/28 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4 text-emerald-400" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="text-sm font-semibold tracking-tight text-white truncate">BTC Advisor</p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    syncingMarket
                      ? 'bg-sky-400 animate-pulse'
                      : isDataOk
                        ? 'bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.7)]'
                        : 'bg-amber-400'
                  }`}
                />
                <span
                  className={`text-[10px] font-medium tracking-wider uppercase ${
                    syncingMarket
                      ? 'text-sky-300'
                      : isDataOk
                        ? 'text-emerald-400'
                        : 'text-amber-300'
                  }`}
                >
                  {syncingMarket ? 'SYNC…' : isDataOk ? 'DÁTA OK' : 'STALE'}
                </span>
              </div>
            </div>
          )}
        </div>

        {isMobileDrawer ? (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Zavrieť menu"
            className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-zinc-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onToggleDesktopCollapse}
            aria-label={collapsed ? 'Rozšíriť bočný panel' : 'Zúžiť bočný panel'}
            className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-zinc-400 hover:text-white shrink-0 transition"
          >
            {collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {/* Navigation Sections */}
      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        {/* 2. Hlavné moduly */}
        <div className="space-y-1">
          {!collapsed && (
            <p className="px-2.5 pb-1.5 text-[10px] font-medium uppercase tracking-[0.08em] text-zinc-500">
              Hlavné moduly
            </p>
          )}
          {mainNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                title={collapsed ? item.label : undefined}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-all duration-150 border ${
                  active
                    ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                    : 'bg-transparent text-zinc-400 border-transparent hover:bg-white/[0.04] hover:text-zinc-100'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-400' : 'text-zinc-500'}`} />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>
                {item.badge !== null && !collapsed && (
                  <span
                    className={`min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-semibold data-value flex items-center justify-center shrink-0 ${
                      item.badgeTone === 'rose'
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/35'
                        : 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* 3. Autonómna vrstva */}
        <div className="space-y-1 pt-4 border-t border-white/[0.06]">
          {!collapsed && (
            <p className="px-2.5 pb-1.5 text-[10px] font-medium uppercase tracking-[0.08em] text-zinc-500">
              Autonómna vrstva
            </p>
          )}
          <button
            type="button"
            data-testid="sidebar-ai-agents-btn"
            onClick={() => handleNavClick('agents')}
            title={collapsed ? 'AI Agenti' : undefined}
            className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-all duration-150 border ${
              activeTab === 'agents'
                ? 'bg-purple-500/18 text-purple-200 border-purple-400/35 shadow-[0_0_16px_-6px_rgba(168,85,247,0.5)]'
                : 'bg-purple-500/[0.06] text-purple-200/90 border-purple-400/20 hover:bg-purple-500/12 hover:text-white'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Bot className="w-4 h-4 text-purple-400 shrink-0" />
              {!collapsed && <span className="truncate">AI Agenti</span>}
            </span>
            {!collapsed && (
              <span className="text-[9px] font-medium uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-purple-500/12 text-purple-300 border border-purple-400/20">
                Izolované
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 4. Nástroje & Nastavenia (footer) */}
      <div className="px-3 py-3.5 border-t border-white/[0.06] space-y-1">
        {!collapsed && (
          <p className="px-2.5 pb-1.5 text-[10px] font-medium uppercase tracking-[0.08em] text-zinc-500">
            Nástroje &amp; Nastavenia
          </p>
        )}
        <button
          type="button"
          onClick={() => {
            onCloseMobile();
            onOpenSettings();
          }}
          title={collapsed ? 'Nastavenia & API kľúče' : undefined}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100 transition"
        >
          <Settings2 className="w-4 h-4 shrink-0 text-zinc-500" />
          {!collapsed && <span className="truncate">Nastavenia &amp; API kľúče</span>}
        </button>

        <button
          type="button"
          disabled={syncingMarket}
          onClick={() => {
            onRefreshMarket();
            if (isMobileDrawer) onCloseMobile();
          }}
          title={collapsed ? 'Obnoviť živé dáta' : undefined}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-emerald-400 hover:bg-emerald-500/10 transition disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 shrink-0 ${syncingMarket ? 'animate-spin' : ''}`} />
          {!collapsed && (
            <span className="truncate">
              {syncingMarket ? 'Synchronizujem…' : 'Obnoviť živé dáta'}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            onCloseMobile();
            onSignOut();
          }}
          title={collapsed ? 'Odhlásiť sa' : undefined}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-zinc-500 hover:bg-rose-500/10 hover:text-rose-300 transition"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          {!collapsed && <span className="truncate">Odhlásiť sa</span>}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop (>= 1024px) Fixed Collapsible Left Sidebar (248px / 72px) */}
      <aside
        data-testid="desktop-sidebar"
        aria-label="Bočná navigácia"
        className={`hidden lg:block fixed inset-y-0 left-0 z-40 transition-all duration-200 ${
          desktopCollapsed ? 'w-[72px]' : 'w-[248px]'
        }`}
      >
        {renderContent(desktopCollapsed, false)}
      </aside>

      {/* Mobile (< 1024px) Slide-Over Left Drawer + Backdrop */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            role="presentation"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
          />
          <aside
            data-testid="mobile-sidebar-drawer"
            aria-label="Mobilné menu"
            className="relative z-10 w-[272px] max-w-[82vw] h-full shadow-2xl"
          >
            {renderContent(false, true)}
          </aside>
        </div>
      )}
    </>
  );
}
