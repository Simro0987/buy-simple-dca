import { AutopilotNotifySettings } from '@/components/phase10/AutopilotNotifySettings';
import { ExecutionSettingsSection } from '@/components/phase9/ExecutionSettingsSection';
import { CustodyTagSelect, Phase8WalletPrefs } from '@/components/phase8/Phase8WalletPrefs';
import { JsonBackupSection } from '@/components/phase1/JsonBackupSection';
import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Bot,
  CheckCircle2,
  Clock,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  ALL_DCA_ASSETS,
  VAULT_ASSETS,
  type AdvisorSymbol,
  type SystemState,
} from '@/lib/advisorAssets';
import type { SentinelSummary } from '@/lib/sentinelEngine';
import {
  DEFAULT_VAULT_SECRETS_STATUS,
  GEMINI_AI_CONFIG,
  OPEN_SOURCE_AI_PRESETS,
  type AiProviderMode,
  type OpenSourcePresetId,
  type UpsertSecretsPayload,
  type VaultSecretsStatus,
} from '@/lib/aiProviderConfig';
import {
  WALLET_TYPE_LABELS_SK,
  validatePublicWalletAddress,
  type UserWalletRow,
  type WalletSyncSnapshot,
  type WalletType,
} from '@/lib/walletSync';
import { formatDateSk, formatUsd } from '@/components/advisor/formatters';
import { formatStrictAdvisorNetwork } from '@/components/advisor/TerminalPrimitives';

type SettingsTab = 'SECURITY_VAULT' | 'WALLETS' | 'PORTFOLIO';
type DeletableSecretKey =
  | 'AI_OPENROUTER_API_KEY'
  | 'AI_GROQ_API_KEY'
  | 'AI_GEMINI_API_KEY'
  | 'TELEGRAM_BOT_TOKEN'
  | 'TELEGRAM_CHAT_ID';

interface Props {
  open: boolean;
  onClose: () => void;
  state: SystemState;
  activeDcaSymbols: AdvisorSymbol[];
  sentinelSummary: SentinelSummary;
  syncingSentinel: boolean;
  testingTelegram: boolean;
  telegramStatusMsg: string | null;
  vaultSecrets: VaultSecretsStatus | null;
  savingSecrets: boolean;
  secretsStatusMsg: string | null;
  userWallets: UserWalletRow[];
  syncingWallets: boolean;
  onRunSentinelNow: () => Promise<unknown>;
  onTestTelegramNow: () => Promise<unknown>;
  onSaveVaultSecrets: (payload: UpsertSecretsPayload) => Promise<unknown>;
  onDeleteVaultSecret: (key: DeletableSecretKey) => Promise<unknown>;
  onAddWallet: (input: {
    label: string;
    walletType: WalletType;
    address: string;
  }) => Promise<{ ok: boolean; errorSk: string | null; wallet?: UserWalletRow }>;
  onDeleteWallet: (walletId: string) => Promise<void>;
  onSyncWalletsNow: () => Promise<unknown>;
  onToggleDcaSymbol: (symbol: AdvisorSymbol) => Promise<void>;
  onSave: (patch: Partial<SystemState>) => Promise<void>;
}

const WALLET_TYPE_OPTIONS: { value: WalletType; label: string; placeholder: string }[] = [
  {
    value: 'ARBITRUM_EOA',
    label: 'Arbitrum peňaženka (Arbitrum One · 0x...)',
    placeholder: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
  },
  {
    value: 'DEFI_SAVER_ARBITRUM',
    label: 'DeFi Saver Smart Wallet (Arbitrum) · voliteľné',
    placeholder: '0x... (DSProxy / Safe adresa na Arbitrum One)',
  },
  {
    value: 'SOLANA',
    label: 'Solana peňaženka (Solana · SPL + Token-2022)',
    placeholder: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
  },
  {
    value: 'ETHEREUM_EOA',
    label: 'Ethereum Mainnet peňaženka (ETH + ERC-20 · 0x...)',
    placeholder: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
  },
  {
    value: 'BTC_ADDRESS',
    label: 'Bitcoin L1 adresa (bc1... / 1... / 3...)',
    placeholder: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh',
  },
];

export function PortfolioSettingsModal({
  open,
  onClose,
  state,
  activeDcaSymbols,
  sentinelSummary,
  syncingSentinel,
  testingTelegram,
  telegramStatusMsg,
  vaultSecrets,
  savingSecrets,
  secretsStatusMsg,
  userWallets,
  syncingWallets,
  onRunSentinelNow,
  onTestTelegramNow,
  onSaveVaultSecrets,
  onDeleteVaultSecret,
  onAddWallet,
  onDeleteWallet,
  onSyncWalletsNow,
  onToggleDcaSymbol,
  onSave,
}: Props) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('SECURITY_VAULT');

  // Dual AI Provider + Telegram Vault inputs
  const [activeAiEngine, setActiveAiEngine] = useState<AiProviderMode>('OPEN_SOURCE');
  const [openSourcePreset, setOpenSourcePreset] = useState<OpenSourcePresetId>('openrouter_llama');
  const [openRouterKeyInput, setOpenRouterKeyInput] = useState('');
  const [groqKeyInput, setGroqKeyInput] = useState('');
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [tgTokenInput, setTgTokenInput] = useState('');
  const [tgChatIdInput, setTgChatIdInput] = useState('');

  // Read-Only Wallet Manager form
  const [walletLabel, setWalletLabel] = useState('');
  const [walletType, setWalletType] = useState<WalletType>('ARBITRUM_EOA');
  const [walletAddress, setWalletAddress] = useState('');
  const [walletError, setWalletError] = useState<string | null>(null);
  const [addingWallet, setAddingWallet] = useState(false);

  // Portfolio & Sentinel form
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

  useEffect(() => {
    if (!open || !vaultSecrets) return;
    setActiveAiEngine(vaultSecrets.activeProvider);
    setOpenSourcePreset(vaultSecrets.openSourcePreset);
  }, [open, vaultSecrets]);

  if (!open) return null;

  const parseNum = (v: string) => {
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };

  const selectedOpenSourcePreset =
    OPEN_SOURCE_AI_PRESETS.find((p) => p.id === openSourcePreset) ?? OPEN_SOURCE_AI_PRESETS[0];
  const isGroqPreset = selectedOpenSourcePreset.keySecretName === 'AI_GROQ_API_KEY';

  const handleSaveDualAiVault = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: UpsertSecretsPayload = {
      activeProvider: activeAiEngine,
      openSourcePreset,
    };
    if (openRouterKeyInput.trim()) payload.openRouterApiKey = openRouterKeyInput.trim();
    if (groqKeyInput.trim()) payload.groqApiKey = groqKeyInput.trim();
    if (geminiKeyInput.trim()) payload.geminiApiKey = geminiKeyInput.trim();

    await onSaveVaultSecrets(payload);
    setOpenRouterKeyInput('');
    setGroqKeyInput('');
    setGeminiKeyInput('');
  };

  const handleSaveTelegramVault = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: UpsertSecretsPayload = {};
    if (tgTokenInput.trim()) payload.telegramBotToken = tgTokenInput.trim();
    if (tgChatIdInput.trim()) payload.telegramChatId = tgChatIdInput.trim();
    if (Object.keys(payload).length === 0) return;
    await onSaveVaultSecrets(payload);
    setTgTokenInput('');
    setTgChatIdInput('');
  };

  const handleAddWalletSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setWalletError(null);
    const check = validatePublicWalletAddress(walletType, walletAddress);
    if (!check.valid) {
      setWalletError(check.errorSk ?? 'Neplatná verejná adresa.');
      return;
    }
    const cleanLabel = walletLabel.trim() || WALLET_TYPE_LABELS_SK[walletType];
    setAddingWallet(true);
    try {
      const res = await onAddWallet({
        label: cleanLabel,
        walletType,
        address: check.normalizedAddress,
      });
      if (!res.ok) {
        setWalletError(res.errorSk ?? 'Nepodarilo sa uložiť peňaženku.');
        return;
      }
      setWalletLabel('');
      setWalletAddress('');
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : 'Nepodarilo sa uložiť peňaženku.');
    } finally {
      setAddingWallet(false);
    }
  };

  const handlePortfolioSubmit = async (e: React.FormEvent) => {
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
  const status = vaultSecrets ?? DEFAULT_VAULT_SECRETS_STATUS;
  const openRouterSlot = { configured: status.hasOpenRouterKey, keyHint: status.openRouterHint ?? '••••' };
  const groqSlot = { configured: status.hasGroqKey, keyHint: status.groqHint ?? '••••' };
  const geminiSlot = { configured: status.hasGeminiKey, keyHint: status.geminiHint ?? '••••' };
  const tgTokenSlot = { configured: status.hasTelegramBotToken, keyHint: status.telegramTokenHint ?? '••••' };
  const tgChatSlot = { configured: status.hasTelegramChatId, keyHint: status.telegramChatHint ?? '••••' };

  return (
    <div
      data-testid="portfolio-settings-modal"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full max-w-2xl max-h-[92dvh] overflow-y-auto bg-[#0C1220]/96 backdrop-blur-xl border border-white/[0.09] rounded-t-2xl sm:rounded-2xl p-4 sm:p-6 text-white shadow-[0_16px_48px_rgba(0,0,0,0.65)]">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
            <h2 className="text-base font-semibold truncate">Nastavenia portfólia · Bezpečnosť &amp; Vault</h2>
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

        {/* 3 Segmented Settings Tabs */}
        <div className="mt-4 grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-white/[0.03] border border-white/[0.07]">
          <button
            type="button"
            onClick={() => setActiveTab('SECURITY_VAULT')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-[11px] font-semibold transition ${
              activeTab === 'SECURITY_VAULT'
                ? 'bg-emerald-500/18 text-emerald-200 border border-emerald-500/35'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Bezpečnosť &amp; API</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('WALLETS')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-[11px] font-semibold transition ${
              activeTab === 'WALLETS'
                ? 'bg-sky-500/18 text-sky-200 border border-sky-500/35'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <Wallet className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Peňaženky ({userWallets.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('PORTFOLIO')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-[11px] font-semibold transition ${
              activeTab === 'PORTFOLIO'
                ? 'bg-indigo-500/18 text-indigo-200 border border-indigo-500/35'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Portfólio &amp; Cron</span>
          </button>
        </div>

        {/* Phase 1: 1-click JSON backup (always visible) */}
        <JsonBackupSection />

        {/* Phase 9: Execution router settings (local encrypted trade-only keys, dry-run, caps, venues) */}
        <div className="mt-4">
          <ExecutionSettingsSection />
        </div>
        <div className="mt-4">
          <AutopilotNotifySettings />
        </div>

        {/* ================================================================ */}
        {/* TAB 1: BEZPEČNOSŤ & API KĽÚČE (DUAL AI PROVIDERS + TELEGRAM)      */}
        {/* ================================================================ */}
        {activeTab === 'SECURITY_VAULT' && (
          <div className="space-y-4 mt-4">
            <div className="rounded-xl bg-emerald-500/[0.07] border border-emerald-500/25 p-3 text-[11px] text-emerald-200 flex items-start gap-2">
              <Lock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>
                Všetky kľúče sú šifrované pomocou <strong>AES-256-GCM</strong> na serveri (Edge Function{' '}
                <code>manage-user-secrets</code>). Prehliadač nikdy nečíta dešifrované tokeny.
              </span>
            </div>

            {secretsStatusMsg && (
              <div className="rounded-xl bg-sky-500/10 border border-sky-500/30 p-2.5 text-xs text-sky-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0" />
                <span>{secretsStatusMsg}</span>
              </div>
            )}

            {/* DUAL AI PROVIDERS FORM */}
            <form onSubmit={handleSaveDualAiVault} className="space-y-4">
              {/* Active Engine Selector */}
              <div className="rounded-2xl bg-white/[0.025] border border-white/[0.07] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-400" />
                    <h3 className="text-xs font-semibold text-white">
                      Aktívny AI motor (ulož oba kľúče naraz)
                    </h3>
                  </div>
                  <span className="text-[10px] text-zinc-400">
                    Aktívny:{' '}
                    <strong className="text-emerald-300">
                      {activeAiEngine === 'GEMINI' ? 'Google Gemini' : 'Free Open-Source'}
                    </strong>
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    data-testid="ai-engine-opensource"
                    onClick={() => setActiveAiEngine('OPEN_SOURCE')}
                    className={`p-3 rounded-xl border text-left transition space-y-0.5 ${
                      activeAiEngine === 'OPEN_SOURCE'
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-white'
                        : 'bg-white/[0.02] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <p className="text-xs font-semibold flex items-center gap-1.5">
                      <Bot className="w-3.5 h-3.5 text-emerald-400" />
                      Variant A — Free Open-Source
                    </p>
                    <p className="text-[10px] opacity-80">OpenRouter Free / Groq Free</p>
                  </button>

                  <button
                    type="button"
                    data-testid="ai-engine-gemini"
                    onClick={() => setActiveAiEngine('GEMINI')}
                    className={`p-3 rounded-xl border text-left transition space-y-0.5 ${
                      activeAiEngine === 'GEMINI'
                        ? 'bg-indigo-500/18 border-indigo-400/45 text-white'
                        : 'bg-white/[0.02] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <p className="text-xs font-semibold flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-300" />
                      Variant B — Google Gemini API
                    </p>
                    <p className="text-[10px] opacity-80">{GEMINI_AI_CONFIG.model}</p>
                  </button>
                </div>

                {/* VARIANT A: FREE OPEN-SOURCE PRESETS + KEY */}
                <div className="rounded-xl bg-[#080C17]/80 border border-white/[0.07] p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-semibold text-emerald-300">
                      Variant A · Free Open-Source AI Presety
                    </span>
                    <span className="text-[10px] text-zinc-400 data-value">
                      {selectedOpenSourcePreset.model}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                    {OPEN_SOURCE_AI_PRESETS.map((p) => {
                      const active = openSourcePreset === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setOpenSourcePreset(p.id)}
                          className={`px-2.5 py-2 rounded-lg border text-left transition ${
                            active
                              ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                              : 'bg-white/[0.03] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          <p className="text-[11px] font-semibold truncate">{p.labelSk}</p>
                          <p className="text-[9px] opacity-75 truncate">{p.providerKey}</p>
                        </button>
                      );
                    })}
                  </div>

                  <p className="text-[10px] text-zinc-400">
                    Endpoint: <code className="text-zinc-300">{selectedOpenSourcePreset.baseUrl}</code>
                  </p>

                  {/* OpenRouter Key Input */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] text-zinc-300 font-medium">
                        OpenRouter API kľúč {isGroqPreset ? '(voliteľný)' : '(aktívny preset)'}
                      </label>
                      {openRouterSlot?.configured && (
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-emerald-300 data-value">
                            Uložený ({openRouterSlot.keyHint})
                          </span>
                          <button
                            type="button"
                            onClick={() => void onDeleteVaultSecret('AI_OPENROUTER_API_KEY')}
                            className="text-rose-400 hover:text-rose-300 p-0.5"
                            title="Odstrániť OpenRouter kľúč"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                    <input
                      type="password"
                      autoComplete="off"
                      placeholder="sk-or-v1-..."
                      value={openRouterKeyInput}
                      onChange={(e) => setOpenRouterKeyInput(e.target.value)}
                      className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-xs data-value text-white placeholder:text-zinc-600 focus:outline-none focus:border-emerald-400"
                    />
                  </div>

                  {/* Groq Key Input */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] text-zinc-300 font-medium">
                        Groq Free API kľúč {isGroqPreset ? '(aktívny preset)' : '(voliteľný)'}
                      </label>
                      {groqSlot?.configured && (
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-emerald-300 data-value">
                            Uložený ({groqSlot.keyHint})
                          </span>
                          <button
                            type="button"
                            onClick={() => void onDeleteVaultSecret('AI_GROQ_API_KEY')}
                            className="text-rose-400 hover:text-rose-300 p-0.5"
                            title="Odstrániť Groq kľúč"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                    <input
                      type="password"
                      autoComplete="off"
                      placeholder="gsk_..."
                      value={groqKeyInput}
                      onChange={(e) => setGroqKeyInput(e.target.value)}
                      className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-xs data-value text-white placeholder:text-zinc-600 focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </div>

                {/* VARIANT B: GOOGLE GEMINI API KEY */}
                <div className="rounded-xl bg-[#080C17]/80 border border-white/[0.07] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-semibold text-indigo-300">
                      Variant B · Google Gemini API ({GEMINI_AI_CONFIG.model})
                    </span>
                    {geminiSlot?.configured && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-indigo-300 data-value">
                          Uložený ({geminiSlot.keyHint})
                        </span>
                        <button
                          type="button"
                          onClick={() => void onDeleteVaultSecret('AI_GEMINI_API_KEY')}
                          className="text-rose-400 hover:text-rose-300 p-0.5"
                          title="Odstrániť Gemini kľúč"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="text-[10px] text-zinc-400">
                    Endpoint: <code className="text-zinc-300">{GEMINI_AI_CONFIG.baseUrl}</code>
                  </p>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="AIzaSy..."
                    value={geminiKeyInput}
                    onChange={(e) => setGeminiKeyInput(e.target.value)}
                    className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-xs data-value text-white placeholder:text-zinc-600 focus:outline-none focus:border-indigo-400"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingSecrets}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#050811] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingSecrets ? 'Šifrujem a ukladám…' : 'Uložiť AI konfiguráciu & kľúče (AES-256)'}
                </button>
              </div>
            </form>

            {/* TELEGRAM IN-APP VAULT */}
            <form
              onSubmit={handleSaveTelegramVault}
              className="rounded-2xl bg-white/[0.025] border border-white/[0.07] p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Bell className="w-4 h-4 text-sky-400" />
                  <h3 className="text-xs font-semibold text-white">Telegram Alerts Vault</h3>
                </div>
                <span className="text-[10px] text-zinc-400">6 kritických spúšťačov · 24h anti-spam</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <label className="text-[11px] text-zinc-300">TELEGRAM_BOT_TOKEN</label>
                    {tgTokenSlot?.configured && (
                      <span className="text-[10px] text-emerald-300 data-value">{tgTokenSlot.keyHint}</span>
                    )}
                  </div>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="123456789:AAH..."
                    value={tgTokenInput}
                    onChange={(e) => setTgTokenInput(e.target.value)}
                    className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-xs data-value text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <label className="text-[11px] text-zinc-300">TELEGRAM_CHAT_ID</label>
                    {tgChatSlot?.configured && (
                      <span className="text-[10px] text-emerald-300 data-value">{tgChatSlot.keyHint}</span>
                    )}
                  </div>
                  <input
                    type="text"
                    autoComplete="off"
                    placeholder="-1001234567890"
                    value={tgChatIdInput}
                    onChange={(e) => setTgChatIdInput(e.target.value)}
                    className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-xs data-value text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="submit"
                  disabled={savingSecrets || (!tgTokenInput.trim() && !tgChatIdInput.trim())}
                  className="py-2 px-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.12] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 transition disabled:opacity-45"
                >
                  <Save className="w-3.5 h-3.5" />
                  Uložiť Telegram kľúče
                </button>
                <button
                  type="button"
                  disabled={testingTelegram}
                  onClick={() => void onTestTelegramNow()}
                  className="py-2 px-3 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-xs font-semibold text-sky-200 inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  {testingTelegram ? 'Odosielam test…' : 'Otestovať Telegram'}
                </button>
              </div>

              {telegramStatusMsg && (
                <p className="text-[11px] text-sky-200 bg-sky-500/10 border border-sky-500/25 rounded-lg p-2">
                  {telegramStatusMsg}
                </p>
              )}
            </form>
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 2: MOJE PEŇAŽENKY — READ-ONLY (ZERO PRIVATE KEYS)            */}
        {/* ================================================================ */}
        {activeTab === 'WALLETS' && (
          <div className="space-y-4 mt-4">
            <div className="rounded-xl bg-sky-500/[0.08] border border-sky-500/25 p-3 text-[11px] text-sky-200 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
              <span>
                <strong>100 % Read-Only (nulové privátne kľúče):</strong> Zadávaj výhradne verejné adresy.
                Systém automaticky zablokuje akýkoľvek 64-hex privátny kľúč, WIF alebo seed frázu a číta verejné dáta zo sietí Arbitrum One (vrátane Aave V3), Ethereum Mainnet, Solana (SPL + Token-2022) a Bitcoin L1.
              </span>
            </div>

            {/* Add Wallet Form */}
            <form
              onSubmit={handleAddWalletSubmit}
              className="rounded-2xl bg-white/[0.025] border border-white/[0.07] p-4 space-y-3"
            >
              <h3 className="text-xs font-semibold text-white">Pridať verejnú peňaženku</h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-400">Typ peňaženky</span>
                  <select
                    data-testid="wallet-type-select"
                    value={walletType}
                    onChange={(e) => {
                      setWalletType(e.target.value as WalletType);
                      setWalletError(null);
                    }}
                    className="w-full rounded-xl bg-[#080C17] border border-white/[0.12] px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-400"
                  >
                    {WALLET_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-400">Názov / štítok</span>
                  <input
                    type="text"
                    data-testid="wallet-label-input"
                    placeholder="napr. Arbitrum Hlavná"
                    value={walletLabel}
                    onChange={(e) => setWalletLabel(e.target.value)}
                    className="w-full rounded-xl bg-white/[0.04] border border-white/[0.12] px-3 py-2 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Verejná adresa (nikdy privátny kľúč!)</span>
                <input
                  type="text"
                  data-testid="wallet-address-input"
                  placeholder={WALLET_TYPE_OPTIONS.find((o) => o.value === walletType)?.placeholder}
                  value={walletAddress}
                  onChange={(e) => {
                    setWalletAddress(e.target.value);
                    setWalletError(null);
                  }}
                  className="w-full rounded-xl bg-white/[0.04] border border-white/[0.12] px-3 py-2 text-xs data-value text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
                />
              </label>
              {walletType === 'DEFI_SAVER_ARBITRUM' && (
                <p data-testid="defisaver-optional-hint" className="text-[10px] text-zinc-500 leading-snug break-words">
                  Voliteľné: ak je vyplnená, Aave V3 (getUserAccountData + aArbWBTC / aArbWstETH) sa číta z tejto Smart Wallet. Ak nie, z hlavnej Arbitrum adresy.
                </p>
              )}

              {walletError && (
                <div
                  data-testid="wallet-validation-error"
                  className="rounded-xl bg-rose-500/12 border border-rose-500/35 p-2.5 text-[11px] text-rose-200 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{walletError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="submit"
                  disabled={addingWallet || !walletAddress.trim()}
                  data-testid="wallet-add-btn"
                  className="py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#050811] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-45"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {addingWallet ? 'Pridávam…' : 'Pridať Read-Only peňaženku'}
                </button>
                <button
                  type="button"
                  disabled={syncingWallets || userWallets.length === 0}
                  onClick={() => void onSyncWalletsNow()}
                  data-testid="wallet-sync-now-btn"
                  className="py-2.5 px-3 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-sky-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-45"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingWallets ? 'animate-spin' : ''}`} />
                  {syncingWallets ? 'Synchronizujem on-chain…' : 'Synchronizovať peňaženky teraz'}
                </button>
              </div>
            </form>

            <Phase8WalletPrefs />

            {/* Saved Wallets List */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-zinc-300">
                Uložené verejné peňaženky ({userWallets.length})
              </h3>
              {userWallets.length === 0 ? (
                <p className="text-xs text-zinc-500 rounded-xl bg-white/[0.02] border border-white/[0.06] p-4 text-center">
                  Zatiaľ nemáš uložené žiadne Read-Only peňaženky.
                </p>
              ) : (
                <div className="space-y-2">
                  {userWallets.map((w) => {
                    const snap = w.last_sync_snapshot as WalletSyncSnapshot | undefined;
                    const balances = snap?.balances ?? {};
                    const nonZeroKeys = Object.entries(balances).filter(([, v]) => Number(v ?? 0) > 0);
                    return (
                      <div
                        key={w.id}
                        className="rounded-xl bg-[#080C17]/80 border border-white/[0.08] p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-semibold text-white">{w.label}</span>
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/10 text-zinc-300">
                                {WALLET_TYPE_LABELS_SK[w.wallet_type]}
                              </span>
                              <CustodyTagSelect address={w.address} walletType={w.wallet_type} />
                            </div>
                            <p className="text-[11px] text-zinc-400 data-value truncate mt-0.5">
                              {w.address}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void onDeleteWallet(w.id)}
                            aria-label={`Odstrániť ${w.label}`}
                            className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 transition shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {snap?.defiSaver && (
                          <div className="text-[10px] text-sky-200 bg-sky-500/10 border border-sky-400/25 rounded-lg px-2.5 py-1.5 data-value">
                            Aave V3: Kolaterál {snap.defiSaver.collateralWbtc.toFixed(5)} WBTC (
                            {formatUsd(snap.defiSaver.collateralUsd, 0)}) · Dlh{' '}
                            {formatUsd(snap.defiSaver.debtUsdc, 0)} · LTV{' '}
                            {snap.defiSaver.currentLtvPct.toFixed(1)} % · HF{' '}
                            {snap.defiSaver.healthFactor?.toFixed(2) ?? '∞'}
                          </div>
                        )}

                        {nonZeroKeys.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {nonZeroKeys.map(([sym, qty]) => (
                              <span
                                key={sym}
                                className="text-[10px] data-value px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-300"
                              >
                                {sym}: {Number(qty).toLocaleString('sk-SK', { maximumFractionDigits: 6 })}
                              </span>
                            ))}
                          </div>
                        )}

                        {Array.isArray(snap?.discoveredTokens) && snap.discoveredTokens.length > 0 && (
                          <p className="text-[10px] text-sky-300">
                            Nájdené tokeny v peňaženke: {snap.discoveredTokens.length} (≥ $1 sa automaticky pridajú do Portfólia so štítkom Z peňaženky)
                          </p>
                        )}

                        {typeof snap?.error === 'string' && snap.error && (
                          <p className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-400/25 rounded-lg px-2 py-1">
                            Diagnostika RPC: {snap.error}
                          </p>
                        )}

                        <p className="text-[10px] text-zinc-500">
                          Posledná synchronizácia:{' '}
                          {w.last_synced_at ? formatDateSk(w.last_synced_at) : 'Zatiaľ nezosynchronizované'}
                          {snap?.rpcSource ? ` · ${snap.rpcSource}` : ''}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 3: PORTFÓLIO, SENTINEL & SPRÁVA DCA AKTÍV                     */}
        {/* ================================================================ */}
        {activeTab === 'PORTFOLIO' && (
          <div className="space-y-4 mt-4">
            {/* Daily Cron & Exploit Sentinel */}
            <section className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-2">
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

            {/* Active DCA Assets Management */}
            <section className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-white">Správa DCA aktív</h3>
                <span className="text-[10px] text-zinc-400">
                  Aktívne: {activeDcaSymbols.length} / {ALL_DCA_ASSETS.filter((a) => a.symbol !== 'NEAR').length}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {ALL_DCA_ASSETS.filter((a) => a.symbol !== 'NEAR' || activeSet.has(a.symbol)).map((asset) => {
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
                        <p className="text-[9px] text-zinc-400 truncate">
                          {formatStrictAdvisorNetwork(asset.network)}
                        </p>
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

            <form onSubmit={handlePortfolioSubmit} className="space-y-5">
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
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#050811] font-semibold text-sm disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  {saving ? 'Ukladám…' : 'Uložiť portfólio'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
