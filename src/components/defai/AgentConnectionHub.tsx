import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  DEFAULT_VAULT_SECRETS_STATUS,
  GEMINI_AI_CONFIG,
  OPEN_SOURCE_AI_PRESETS,
  type AiProviderMode,
  type DeletableSecretKey,
  type OpenSourcePresetId,
  type UpsertSecretsPayload,
  type VaultSecretsStatus,
} from '@/lib/aiProviderConfig';
import {
  WALLET_TYPE_LABELS_SK,
  validatePublicWalletAddress,
  type UserWalletRow,
  type WalletType,
} from '@/lib/walletSync';
import type { DefaiVaultConfig } from '@/defai/thresholds';
import { validateWhitelistedColdAddress } from '@/defai/defaiService';
import { formatDateSk } from '@/components/advisor/formatters';

type HubTab = 'WALLETS' | 'EXCHANGES' | 'AI_LIMITS';

const HUB_WALLET_SLOTS: ReadonlyArray<{
  type: WalletType;
  titleSk: string;
  roleSk: string;
  placeholder: string;
}> = [
  {
    type: 'ARBITRUM_EOA',
    titleSk: 'Arbitrum EOA (0x…)',
    roleSk: 'Pre Pokladník & spot zostatky',
    placeholder: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
  },
  {
    type: 'DEFI_SAVER_ARBITRUM',
    titleSk: 'DeFi Saver Smart Wallet (0x…)',
    roleSk: 'Pre Aave V3 WBTC kolaterál & USDC dlh',
    placeholder: '0x… (DSProxy / Safe adresa na Arbitrum One)',
  },
  {
    type: 'SOLANA',
    titleSk: 'Solana peňaženka',
    roleSk: 'Pre Solana zostatky & Trezor RWA',
    placeholder: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
  },
  {
    type: 'ETHEREUM_EOA',
    titleSk: 'Ethereum EOA (0x…)',
    roleSk: 'Read-only sledovanie portfólia',
    placeholder: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
  },
  {
    type: 'BTC_ADDRESS',
    titleSk: 'Bitcoin adresa (BTC L1)',
    roleSk: 'Read-only sledovanie Cold Storage',
    placeholder: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh',
  },
];

interface Props {
  userWallets: UserWalletRow[];
  syncingWallets: boolean;
  onAddWallet: (input: {
    label: string;
    walletType: WalletType;
    address: string;
  }) => Promise<{ ok: boolean; errorSk: string | null; wallet?: UserWalletRow }>;
  onDeleteWallet: (walletId: string) => Promise<void>;
  onSyncWalletsNow: () => Promise<unknown>;
  vaultSecrets: VaultSecretsStatus;
  savingSecrets: boolean;
  secretsStatusMsg: string | null;
  onSaveVaultSecrets: (
    payload: UpsertSecretsPayload,
  ) => Promise<{ ok: boolean; status: VaultSecretsStatus; messageSk: string }>;
  onDeleteVaultSecret: (
    key: DeletableSecretKey,
  ) => Promise<{ ok: boolean; status: VaultSecretsStatus; messageSk: string }>;
  testingTelegram?: boolean;
  onTestTelegramNow?: () => Promise<unknown>;
  vaultConfig: DefaiVaultConfig;
  onSaveVaultConfig: (next: DefaiVaultConfig) => Promise<DefaiVaultConfig>;
  onNotify?: (tone: 'success' | 'warning' | 'error', message: string) => void;
}

function truncateAddr(addr: string): string {
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function AgentConnectionHub({
  userWallets,
  syncingWallets,
  onAddWallet,
  onDeleteWallet,
  onSyncWalletsNow,
  vaultSecrets,
  savingSecrets,
  secretsStatusMsg,
  onSaveVaultSecrets,
  onDeleteVaultSecret,
  testingTelegram = false,
  onTestTelegramNow,
  vaultConfig,
  onSaveVaultConfig,
  onNotify,
}: Props) {
  const status = vaultSecrets ?? DEFAULT_VAULT_SECRETS_STATUS;
  // Open by default when no wallet is connected so the user immediately sees the setup hub
  const [expanded, setExpanded] = useState<boolean>(() => userWallets.length === 0);
  const [activeTab, setActiveTab] = useState<HubTab>('WALLETS');

  // Tab 1: Read-Only Wallets form
  const [walletType, setWalletType] = useState<WalletType>('ARBITRUM_EOA');
  const [walletLabel, setWalletLabel] = useState('');
  const [walletAddress, setWalletAddress] = useState('');
  const [walletError, setWalletError] = useState<string | null>(null);
  const [savingWallet, setSavingWallet] = useState(false);

  // Tab 2: Hyperliquid optional Trade-Only encrypted inputs
  const [hlAgentAddress, setHlAgentAddress] = useState('');
  const [hlAgentKey, setHlAgentKey] = useState('');
  const [hlError, setHlError] = useState<string | null>(null);

  // Tab 3: AI & Telegram encrypted inputs + defai_vault_config limits
  const [aiEngine, setAiEngine] = useState<AiProviderMode>(status.activeProvider);
  const [openSourcePreset, setOpenSourcePreset] = useState<OpenSourcePresetId>(
    status.openSourcePreset,
  );
  const [aiApiKeyInput, setAiApiKeyInput] = useState('');
  const [tgTokenInput, setTgTokenInput] = useState('');
  const [tgChatIdInput, setTgChatIdInput] = useState('');

  const [dailyCapInput, setDailyCapInput] = useState(String(vaultConfig.daily_spend_cap_usdc));
  const [coldWhitelistInput, setColdWhitelistInput] = useState(
    vaultConfig.whitelisted_destinations[0] ?? '',
  );
  const [limitsError, setLimitsError] = useState<string | null>(null);
  const [savingLimits, setSavingLimits] = useState(false);

  useEffect(() => {
    setAiEngine(status.activeProvider);
    setOpenSourcePreset(status.openSourcePreset);
  }, [status.activeProvider, status.openSourcePreset]);

  useEffect(() => {
    setDailyCapInput(String(vaultConfig.daily_spend_cap_usdc));
    if (vaultConfig.whitelisted_destinations.length > 0 && !coldWhitelistInput) {
      setColdWhitelistInput(vaultConfig.whitelisted_destinations[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultConfig.daily_spend_cap_usdc]);

  const selectedSlot =
    HUB_WALLET_SLOTS.find((s) => s.type === walletType) ?? HUB_WALLET_SLOTS[0];

  const selectedPresetDef =
    OPEN_SOURCE_AI_PRESETS.find((p) => p.id === openSourcePreset) ?? OPEN_SOURCE_AI_PRESETS[0];

  const aiConfigured =
    aiEngine === 'GEMINI'
      ? status.hasGeminiKey
      : selectedPresetDef.keySecretName === 'AI_GROQ_API_KEY'
        ? status.hasGroqKey
        : status.hasOpenRouterKey;

  const aiKeyHint =
    aiEngine === 'GEMINI'
      ? status.geminiHint
      : selectedPresetDef.keySecretName === 'AI_GROQ_API_KEY'
        ? status.groqHint
        : status.openRouterHint;

  const tgConfigured = status.hasTelegramBotToken && status.hasTelegramChatId;
  const hlConfigured = status.hasHyperliquidAgentAddress && status.hasHyperliquidAgentKey;

  const handleSaveWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    setWalletError(null);
    const check = validatePublicWalletAddress(walletType, walletAddress);
    if (!check.valid) {
      setWalletError(check.errorSk ?? 'Neplatná verejná adresa peňaženky.');
      return;
    }
    setSavingWallet(true);
    try {
      const res = await onAddWallet({
        label: walletLabel.trim() || WALLET_TYPE_LABELS_SK[walletType],
        walletType,
        address: check.normalizedAddress,
      });
      if (!res.ok) {
        setWalletError(res.errorSk ?? 'Nepodarilo sa uložiť peňaženku.');
        return;
      }
      setWalletLabel('');
      setWalletAddress('');
      onNotify?.('success', `Peňaženka (${selectedSlot.titleSk}) uložená v read-only režime.`);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : 'Nepodarilo sa uložiť peňaženku.');
    } finally {
      setSavingWallet(false);
    }
  };

  const handleSyncNow = async () => {
    await onSyncWalletsNow();
    onNotify?.('success', 'Synchronizácia pripojených read-only peňaženiek dokončená.');
  };

  const handleSaveHyperliquid = async (e: React.FormEvent) => {
    e.preventDefault();
    setHlError(null);
    const trimmedAddr = hlAgentAddress.trim();
    const trimmedKey = hlAgentKey.trim();

    if (!trimmedAddr && !trimmedKey) {
      setHlError('Zadaj Hyperliquid Agent Wallet adresu (0x…) alebo Trade-Only API kľúč.');
      return;
    }

    if (trimmedAddr) {
      const addrCheck = validatePublicWalletAddress('ARBITRUM_EOA', trimmedAddr);
      if (!addrCheck.valid) {
        setHlError(
          addrCheck.rejectedReason === 'PRIVATE_KEY'
            ? 'Do poľa Agent Wallet adresy bol vložený privátny kľúč! Zadaj len verejnú 0x… adresu (42 znakov).'
            : addrCheck.errorSk ?? 'Neplatná 0x… EVM adresa pre Hyperliquid Agent Wallet.',
        );
        return;
      }
    }

    const payload: UpsertSecretsPayload = {};
    if (trimmedAddr) payload.hyperliquidAgentAddress = trimmedAddr;
    if (trimmedKey) payload.hyperliquidAgentKey = trimmedKey;

    const res = await onSaveVaultSecrets(payload);
    if (res.ok) {
      setHlAgentAddress('');
      setHlAgentKey('');
      onNotify?.('success', 'Hyperliquid Trade-Only API údaje boli zašifrované (AES-256-GCM).');
    } else {
      setHlError(res.messageSk);
    }
  };

  const handleSaveAiAndTelegram = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: UpsertSecretsPayload = {
      activeProvider: aiEngine,
      openSourcePreset,
    };
    const keyVal = aiApiKeyInput.trim();
    if (keyVal) {
      if (aiEngine === 'GEMINI') {
        payload.geminiApiKey = keyVal;
      } else if (selectedPresetDef.keySecretName === 'AI_GROQ_API_KEY') {
        payload.groqApiKey = keyVal;
      } else {
        payload.openRouterApiKey = keyVal;
      }
    }
    if (tgTokenInput.trim()) payload.telegramBotToken = tgTokenInput.trim();
    if (tgChatIdInput.trim()) payload.telegramChatId = tgChatIdInput.trim();

    const res = await onSaveVaultSecrets(payload);
    if (res.ok) {
      setAiApiKeyInput('');
      setTgTokenInput('');
      setTgChatIdInput('');
      onNotify?.('success', 'AI & Telegram kľúče boli bezpečne zašifrované v Supabase Vault.');
    } else {
      onNotify?.('error', res.messageSk);
    }
  };

  const handleSaveLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    setLimitsError(null);
    const parsedCap = Number(dailyCapInput.replace(',', '.'));
    if (!Number.isFinite(parsedCap) || parsedCap < 0) {
      setLimitsError('Denný limit agenta (USDC) musí byť nezáporné číslo.');
      return;
    }

    const coldCheck = validateWhitelistedColdAddress(coldWhitelistInput);
    if (!coldCheck.valid) {
      setLimitsError(coldCheck.errorSk ?? 'Neplatná Cold Storage adresa.');
      return;
    }

    setSavingLimits(true);
    try {
      const existingOthers = vaultConfig.whitelisted_destinations.filter(
        (addr) => addr !== vaultConfig.whitelisted_destinations[0] && addr !== coldCheck.normalized,
      );
      const nextWhitelist = coldCheck.normalized
        ? [coldCheck.normalized, ...existingOthers]
        : existingOthers;

      await onSaveVaultConfig({
        ...vaultConfig,
        daily_spend_cap_usdc: Number(parsedCap.toFixed(2)),
        whitelisted_destinations: nextWhitelist,
      });
      onNotify?.(
        'success',
        `Limity agenta uložené (Denný strop $${parsedCap.toFixed(0)} USDC).`,
      );
    } finally {
      setSavingLimits(false);
    }
  };

  return (
    <section
      data-testid="agent-connection-hub"
      className="obsidian-card overflow-hidden border border-white/[0.09]"
    >
      {/* Expandable Card Header */}
      <button
        type="button"
        data-testid="agent-hub-toggle"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full px-4 py-3.5 sm:px-5 flex items-center justify-between gap-2 text-left hover:bg-white/[0.02] transition"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-purple-500/15 border border-purple-400/30 flex items-center justify-center shrink-0">
            <Link2 className="w-4 h-4 text-purple-300" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-semibold text-white tracking-tight">
                Napojenie peňaženiek &amp; API
              </h3>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border data-value ${
                  userWallets.length > 0
                    ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                }`}
              >
                {userWallets.length > 0
                  ? `${userWallets.length} pripojené`
                  : 'Chýba peňaženka'}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 truncate mt-0.5">
              Read-only adresy, DEX API, šifrované kľúče (AES-256-GCM) a denné limity swarmu
            </p>
          </div>
        </div>

        <span className="p-1.5 rounded-lg bg-white/[0.04] border border-white/[0.07] text-zinc-300 shrink-0">
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </button>

      {expanded && (
        <div className="px-4 pb-4 sm:px-5 sm:pb-5 pt-2 border-t border-white/[0.06] space-y-4">
          {/* 3 Clean Segmented Tabs (390px-safe) */}
          <div
            role="tablist"
            aria-label="Napojenie peňaženiek a API"
            className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#080C17] border border-white/[0.07]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'WALLETS'}
              data-testid="hub-tab-wallets"
              onClick={() => setActiveTab('WALLETS')}
              className={`flex flex-col sm:flex-row items-center justify-center gap-1 py-2 px-1.5 rounded-lg text-[10px] sm:text-[11px] font-semibold transition border text-center leading-tight ${
                activeTab === 'WALLETS'
                  ? 'bg-sky-500/18 text-sky-200 border-sky-400/35'
                  : 'text-zinc-400 hover:text-zinc-200 border-transparent'
              }`}
            >
              <Wallet className="w-3.5 h-3.5 shrink-0" />
              <span>Peňaženky (Read-Only)</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'EXCHANGES'}
              data-testid="hub-tab-exchanges"
              onClick={() => setActiveTab('EXCHANGES')}
              className={`flex flex-col sm:flex-row items-center justify-center gap-1 py-2 px-1.5 rounded-lg text-[10px] sm:text-[11px] font-semibold transition border text-center leading-tight ${
                activeTab === 'EXCHANGES'
                  ? 'bg-emerald-500/18 text-emerald-200 border-emerald-400/35'
                  : 'text-zinc-400 hover:text-zinc-200 border-transparent'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              <span>Burzy &amp; DEX API</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'AI_LIMITS'}
              data-testid="hub-tab-ai-limits"
              onClick={() => setActiveTab('AI_LIMITS')}
              className={`flex flex-col sm:flex-row items-center justify-center gap-1 py-2 px-1.5 rounded-lg text-[10px] sm:text-[11px] font-semibold transition border text-center leading-tight ${
                activeTab === 'AI_LIMITS'
                  ? 'bg-purple-500/18 text-purple-200 border-purple-400/35'
                  : 'text-zinc-400 hover:text-zinc-200 border-transparent'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span>AI &amp; Telegram + Limity</span>
            </button>
          </div>

          {/* ================================================================ */}
          {/* TAB 1: PEŇAŽENKY (READ-ONLY)                                     */}
          {/* ================================================================ */}
          {activeTab === 'WALLETS' && (
            <div data-testid="hub-panel-wallets" className="space-y-4">
              {/* 5 Supported Read-Only Wallet Slots Status Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {HUB_WALLET_SLOTS.map((slot) => {
                  const matched = userWallets.filter((w) => w.wallet_type === slot.type);
                  const isConnected = matched.length > 0;
                  return (
                    <button
                      key={slot.type}
                      type="button"
                      onClick={() => {
                        setWalletType(slot.type);
                        setWalletError(null);
                      }}
                      className={`obsidian-tile p-2.5 text-left transition border ${
                        walletType === slot.type
                          ? 'border-sky-400/45 bg-sky-500/[0.08]'
                          : 'border-white/[0.06] hover:border-white/[0.14]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-white truncate">
                          {slot.titleSk}
                        </span>
                        <span
                          className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full border shrink-0 ${
                            isConnected
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                              : 'bg-zinc-800/80 text-zinc-400 border-white/[0.08]'
                          }`}
                        >
                          {isConnected ? 'Pripojené' : 'Chýba'}
                        </span>
                      </div>
                      <p className="text-[10px] text-zinc-400 mt-0.5 leading-snug">
                        {slot.roleSk}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Add Read-Only Public Wallet Form */}
              <form
                onSubmit={(e) => void handleSaveWallet(e)}
                className="rounded-xl bg-[#080C17] border border-white/[0.07] p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <p className="text-xs font-semibold text-white">
                    Pridať verejnú read-only peňaženku
                  </p>
                  <span className="text-[10px] text-emerald-300 inline-flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3 shrink-0" />
                    Len verejná adresa · bez privátnych kľúčov
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1 block">
                    <span className="text-[10px] text-zinc-400 font-medium">Typ peňaženky</span>
                    <select
                      value={walletType}
                      onChange={(e) => {
                        setWalletType(e.target.value as WalletType);
                        setWalletError(null);
                      }}
                      data-testid="hub-wallet-type-select"
                      className="w-full rounded-xl bg-[#111620] border border-white/[0.09] px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-400/50"
                    >
                      {HUB_WALLET_SLOTS.map((slot) => (
                        <option key={slot.type} value={slot.type}>
                          {slot.titleSk}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1 block">
                    <span className="text-[10px] text-zinc-400 font-medium">
                      Popis (voliteľné)
                    </span>
                    <input
                      type="text"
                      value={walletLabel}
                      onChange={(e) => setWalletLabel(e.target.value)}
                      placeholder={selectedSlot.titleSk}
                      className="w-full rounded-xl bg-[#111620] border border-white/[0.09] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-sky-400/50"
                    />
                  </label>
                </div>

                <label className="space-y-1 block">
                  <span className="text-[10px] text-zinc-400 font-medium">
                    Verejná adresa (Read-Only)
                  </span>
                  <input
                    type="text"
                    value={walletAddress}
                    onChange={(e) => {
                      setWalletAddress(e.target.value);
                      if (walletError) setWalletError(null);
                    }}
                    data-testid="hub-wallet-address-input"
                    placeholder={selectedSlot.placeholder}
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full rounded-xl bg-[#111620] border border-white/[0.09] px-3 py-2 text-xs font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-sky-400/50"
                  />
                </label>

                {walletError && (
                  <div
                    data-testid="hub-wallet-error"
                    className="rounded-xl bg-rose-500/14 border border-rose-500/35 p-2.5 text-[11px] text-rose-200 flex items-start gap-2"
                  >
                    <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{walletError}</span>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={savingWallet || !walletAddress.trim()}
                    data-testid="hub-save-wallet-btn"
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-[#050811] text-xs font-semibold transition disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>{savingWallet ? 'Ukladám…' : 'Uložiť peňaženku'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={syncingWallets || userWallets.length === 0}
                    onClick={() => void handleSyncNow()}
                    data-testid="hub-sync-wallets-btn"
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-zinc-200 text-xs font-semibold transition disabled:opacity-45"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 shrink-0 ${syncingWallets ? 'animate-spin' : ''}`}
                    />
                    <span>{syncingWallets ? 'Synchronizujem…' : 'Synchronizovať teraz'}</span>
                  </button>
                </div>
              </form>

              {/* Connected Wallets List */}
              {userWallets.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                    Pripojené read-only peňaženky ({userWallets.length})
                  </p>
                  {userWallets.map((w) => (
                    <div
                      key={w.id}
                      data-testid="hub-connected-wallet-row"
                      className="obsidian-tile px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-white truncate">{w.label}</span>
                          <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-semibold">
                            Pripojené
                          </span>
                        </div>
                        <p className="text-[10px] text-zinc-400 font-mono truncate mt-0.5">
                          {truncateAddr(w.address)}
                          {w.last_synced_at ? ` · Sync ${formatDateSk(w.last_synced_at)}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onDeleteWallet(w.id)}
                        aria-label={`Odstrániť ${w.label}`}
                        className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-rose-500/15 text-zinc-400 hover:text-rose-300 transition shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* TAB 2: BURZY & DEX API (EXEKÚTOR)                                */}
          {/* ================================================================ */}
          {activeTab === 'EXCHANGES' && (
            <div data-testid="hub-panel-exchanges" className="space-y-3.5">
              {/* Public DEX APIs (Always Ready in Shadow Mode) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="obsidian-tile p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">
                      CoW Swap (Arbitrum One)
                    </span>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  </div>
                  <span className="inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/14 border border-emerald-500/30 text-emerald-300">
                    Pripravené (Verejné API — bez kľúča)
                  </span>
                  <p className="text-[10px] text-zinc-400 leading-snug">
                    Automaticky aktívne v Shadow Mode pre živé WBTC / Arbitrum kotácie a 7D limity.
                  </p>
                </div>

                <div className="obsidian-tile p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">Jupiter (Solana)</span>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  </div>
                  <span className="inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/14 border border-emerald-500/30 text-emerald-300">
                    Pripravené (Verejné API — bez kľúča)
                  </span>
                  <p className="text-[10px] text-zinc-400 leading-snug">
                    Automaticky aktívne v Shadow Mode pre živé Solana &amp; xStocks / RWA kotácie.
                  </p>
                </div>
              </div>

              {/* Optional Hyperliquid Trade-Only API Encrypted Form */}
              <form
                onSubmit={(e) => void handleSaveHyperliquid(e)}
                className="rounded-xl bg-[#080C17] border border-white/[0.08] p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <Lock className="w-4 h-4 text-amber-300 shrink-0" />
                    <h4 className="text-xs font-semibold text-white">
                      Hyperliquid (Voliteľné — Trade-Only API)
                    </h4>
                  </div>
                  {hlConfigured ? (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                      Zašifrované ✓
                    </span>
                  ) : (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.08] text-zinc-400">
                      Voliteľné
                    </span>
                  )}
                </div>

                <div className="rounded-xl bg-amber-500/[0.09] border border-amber-500/30 p-2.5 text-[11px] text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <span>
                    Zadávaj výhradne Trade-Only Agent kľúč z Hyperliquid (bez práva na výber
                    prostriedkov).
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1 block">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] text-zinc-400 font-medium">
                        Hyperliquid Agent Wallet adresa (0x…)
                      </span>
                      {status.hasHyperliquidAgentAddress && (
                        <span className="text-[9px] text-emerald-300 font-mono">
                          {status.hyperliquidAgentAddressHint ?? 'Zašifrované ✓'}
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      value={hlAgentAddress}
                      onChange={(e) => {
                        setHlAgentAddress(e.target.value);
                        if (hlError) setHlError(null);
                      }}
                      data-testid="hub-hl-address-input"
                      placeholder="0x… (Agent Wallet adresa)"
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full rounded-xl bg-[#111620] border border-white/[0.09] px-3 py-2 text-xs font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400/50"
                    />
                  </label>

                  <label className="space-y-1 block">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] text-zinc-400 font-medium">
                        Hyperliquid Trade-Only API kľúč
                      </span>
                      {status.hasHyperliquidAgentKey && (
                        <span className="text-[9px] text-emerald-300 font-mono">
                          {status.hyperliquidAgentKeyHint ?? 'Zašifrované ✓'}
                        </span>
                      )}
                    </div>
                    <input
                      type="password"
                      value={hlAgentKey}
                      onChange={(e) => {
                        setHlAgentKey(e.target.value);
                        if (hlError) setHlError(null);
                      }}
                      data-testid="hub-hl-key-input"
                      placeholder="•••••••••••• (šifrované AES-256-GCM)"
                      autoComplete="new-password"
                      className="w-full rounded-xl bg-[#111620] border border-white/[0.09] px-3 py-2 text-xs font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400/50"
                    />
                  </label>
                </div>

                {hlError && (
                  <div
                    data-testid="hub-hl-error"
                    className="rounded-xl bg-rose-500/14 border border-rose-500/35 p-2.5 text-[11px] text-rose-200 flex items-start gap-2"
                  >
                    <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{hlError}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={savingSecrets || (!hlAgentAddress.trim() && !hlAgentKey.trim())}
                    data-testid="hub-save-hl-btn"
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#050811] text-xs font-semibold transition disabled:opacity-50"
                  >
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {savingSecrets ? 'Šifrujem…' : 'Zašifrovať a uložiť Hyperliquid'}
                    </span>
                  </button>

                  {(status.hasHyperliquidAgentAddress || status.hasHyperliquidAgentKey) && (
                    <button
                      type="button"
                      disabled={savingSecrets}
                      onClick={async () => {
                        if (status.hasHyperliquidAgentAddress) {
                          await onDeleteVaultSecret('HYPERLIQUID_AGENT_ADDRESS');
                        }
                        if (status.hasHyperliquidAgentKey) {
                          await onDeleteVaultSecret('HYPERLIQUID_AGENT_KEY');
                        }
                        onNotify?.('warning', 'Hyperliquid Trade-Only API údaje boli odstránené.');
                      }}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-medium transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Vymazať HL kľúč</span>
                    </button>
                  )}
                </div>
              </form>
            </div>
          )}

          {/* ================================================================ */}
          {/* TAB 3: AI & TELEGRAM + LIMITY                                    */}
          {/* ================================================================ */}
          {activeTab === 'AI_LIMITS' && (
            <div data-testid="hub-panel-ai-limits" className="space-y-4">
              {secretsStatusMsg && (
                <div className="rounded-xl bg-sky-500/12 border border-sky-400/30 p-2.5 text-[11px] text-sky-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0" />
                  <span>{secretsStatusMsg}</span>
                </div>
              )}

              {/* Encrypted AI + Telegram Secrets Form */}
              <form
                onSubmit={(e) => void handleSaveAiAndTelegram(e)}
                className="rounded-xl bg-[#080C17] border border-white/[0.08] p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-purple-300 shrink-0" />
                    <h4 className="text-xs font-semibold text-white">
                      AI API kľúč &amp; Telegram (AES-256-GCM)
                    </h4>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                        aiConfigured
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                          : 'bg-zinc-800/80 text-zinc-400 border-white/[0.08]'
                      }`}
                    >
                      AI: {aiConfigured ? 'Zašifrované ✓' : 'Chýba'}
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                        tgConfigured
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                          : 'bg-zinc-800/80 text-zinc-400 border-white/[0.08]'
                      }`}
                    >
                      Telegram: {tgConfigured ? 'Zašifrované ✓' : 'Chýba'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1 block">
                    <span className="text-[10px] text-zinc-400 font-medium">AI motor</span>
                    <select
                      value={aiEngine === 'GEMINI' ? 'GEMINI' : openSourcePreset}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v === 'GEMINI') {
                          setAiEngine('GEMINI');
                        } else {
                          setAiEngine('OPEN_SOURCE');
                          setOpenSourcePreset(v as OpenSourcePresetId);
                        }
                      }}
                      className="w-full rounded-xl bg-[#111620] border border-white/[0.09] px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-400/50"
                    >
                      {OPEN_SOURCE_AI_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.labelSk}
                        </option>
                      ))}
                      <option value="GEMINI">{GEMINI_AI_CONFIG.labelSk}</option>
                    </select>
                  </label>

                  <label className="space-y-1 block">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] text-zinc-400 font-medium">AI API kľúč</span>
                      {aiConfigured && aiKeyHint && (
                        <span className="text-[9px] text-emerald-300 font-mono">{aiKeyHint}</span>
                      )}
                    </div>
                    <input
                      type="password"
                      value={aiApiKeyInput}
                      onChange={(e) => setAiApiKeyInput(e.target.value)}
                      data-testid="hub-ai-key-input"
                      placeholder={
                        aiEngine === 'GEMINI' ? 'AIza…' : selectedPresetDef.keyPlaceholder
                      }
                      autoComplete="new-password"
                      className="w-full rounded-xl bg-[#111620] border border-white/[0.09] px-3 py-2 text-xs font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-purple-400/50"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1 block">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] text-zinc-400 font-medium">
                        Telegram Bot Token
                      </span>
                      {status.hasTelegramBotToken && (
                        <span className="text-[9px] text-emerald-300">Zašifrované ✓</span>
                      )}
                    </div>
                    <input
                      type="password"
                      value={tgTokenInput}
                      onChange={(e) => setTgTokenInput(e.target.value)}
                      data-testid="hub-tg-token-input"
                      placeholder="123456:ABC-DEF…"
                      autoComplete="new-password"
                      className="w-full rounded-xl bg-[#111620] border border-white/[0.09] px-3 py-2 text-xs font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-purple-400/50"
                    />
                  </label>

                  <label className="space-y-1 block">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] text-zinc-400 font-medium">
                        Telegram Chat ID
                      </span>
                      {status.hasTelegramChatId && (
                        <span className="text-[9px] text-emerald-300">Zašifrované ✓</span>
                      )}
                    </div>
                    <input
                      type="text"
                      value={tgChatIdInput}
                      onChange={(e) => setTgChatIdInput(e.target.value)}
                      data-testid="hub-tg-chat-input"
                      placeholder="-1001234567890"
                      autoComplete="off"
                      className="w-full rounded-xl bg-[#111620] border border-white/[0.09] px-3 py-2 text-xs font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-purple-400/50"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={savingSecrets}
                    data-testid="hub-save-secrets-btn"
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple-500 hover:bg-purple-400 text-[#050811] text-xs font-semibold transition disabled:opacity-50"
                  >
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <span>{savingSecrets ? 'Šifrujem…' : 'Uložiť šifrované kľúče'}</span>
                  </button>

                  {onTestTelegramNow && (
                    <button
                      type="button"
                      disabled={testingTelegram || !tgConfigured}
                      onClick={() => void onTestTelegramNow()}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-zinc-200 text-xs font-medium transition disabled:opacity-45"
                    >
                      <Bell className="w-3.5 h-3.5 shrink-0" />
                      <span>{testingTelegram ? 'Odosielam…' : 'Otestovať Telegram'}</span>
                    </button>
                  )}
                </div>
              </form>

              {/* Swarm Risk Limits & Cold Storage Whitelist (defai_vault_config) */}
              <form
                onSubmit={(e) => void handleSaveLimits(e)}
                className="rounded-xl bg-[#080C17] border border-white/[0.08] p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <Bot className="w-4 h-4 text-emerald-400 shrink-0" />
                    <h4 className="text-xs font-semibold text-white">
                      Limity agenta &amp; Whitelist (defai_vault_config)
                    </h4>
                  </div>
                  <span className="text-[10px] text-zinc-400 data-value">
                    Strop: ${vaultConfig.daily_spend_cap_usdc} USDC
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1 block">
                    <span className="text-[10px] text-zinc-400 font-medium">
                      Denný limit agenta (DAILY_SPEND_CAP_USDC)
                    </span>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-zinc-400">
                        $
                      </span>
                      <input
                        type="number"
                        min={0}
                        step="10"
                        value={dailyCapInput}
                        onChange={(e) => {
                          setDailyCapInput(e.target.value);
                          if (limitsError) setLimitsError(null);
                        }}
                        data-testid="hub-daily-cap-input"
                        placeholder="200"
                        className="w-full rounded-xl bg-[#111620] border border-white/[0.09] pl-7 pr-3 py-2 text-xs font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400/50"
                      />
                    </div>
                  </label>

                  <label className="space-y-1 block">
                    <span className="text-[10px] text-zinc-400 font-medium">
                      Cold Storage cieľová adresa (Whitelist)
                    </span>
                    <input
                      type="text"
                      value={coldWhitelistInput}
                      onChange={(e) => {
                        setColdWhitelistInput(e.target.value);
                        if (limitsError) setLimitsError(null);
                      }}
                      data-testid="hub-cold-whitelist-input"
                      placeholder="bc1q… alebo 0x… (iba verejná adresa)"
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full rounded-xl bg-[#111620] border border-white/[0.09] px-3 py-2 text-xs font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400/50"
                    />
                  </label>
                </div>

                {limitsError && (
                  <div
                    data-testid="hub-limits-error"
                    className="rounded-xl bg-rose-500/14 border border-rose-500/35 p-2.5 text-[11px] text-rose-200 flex items-start gap-2"
                  >
                    <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{limitsError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={savingLimits}
                  data-testid="hub-save-limits-btn"
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#050811] text-xs font-semibold transition disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5 shrink-0" />
                  <span>{savingLimits ? 'Ukladám…' : 'Uložiť limity a whitelist'}</span>
                </button>
              </form>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
