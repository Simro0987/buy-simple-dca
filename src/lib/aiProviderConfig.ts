import { supabase } from '@/integrations/supabase/client';

export type AiProviderMode = 'OPEN_SOURCE' | 'GEMINI';
export type OpenSourcePresetId = 'openrouter_llama' | 'openrouter_deepseek' | 'groq_llama';

export interface OpenSourcePresetDef {
  id: OpenSourcePresetId;
  providerKey: 'OPENROUTER' | 'GROQ';
  labelSk: string;
  baseUrl: string;
  model: string;
  keySecretName: 'AI_OPENROUTER_API_KEY' | 'AI_GROQ_API_KEY';
  keyPlaceholder: string;
}

export const OPEN_SOURCE_AI_PRESETS: readonly OpenSourcePresetDef[] = [
  {
    id: 'openrouter_llama',
    providerKey: 'OPENROUTER',
    labelSk: 'OpenRouter Free · Llama 3.3 70B',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    keySecretName: 'AI_OPENROUTER_API_KEY',
    keyPlaceholder: 'sk-or-v1-...',
  },
  {
    id: 'openrouter_deepseek',
    providerKey: 'OPENROUTER',
    labelSk: 'OpenRouter Free · DeepSeek R1',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'deepseek/deepseek-r1:free',
    keySecretName: 'AI_OPENROUTER_API_KEY',
    keyPlaceholder: 'sk-or-v1-...',
  },
  {
    id: 'groq_llama',
    providerKey: 'GROQ',
    labelSk: 'Groq Free · Llama 3.3 70B',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    keySecretName: 'AI_GROQ_API_KEY',
    keyPlaceholder: 'gsk_...',
  },
] as const;

export const GEMINI_AI_CONFIG = {
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
  model: 'gemini-2.5-flash',
  keySecretName: 'AI_GEMINI_API_KEY' as const,
  labelSk: 'Google Gemini API · gemini-2.5-flash',
};

export type DeletableSecretKey =
  | 'AI_OPENROUTER_API_KEY'
  | 'AI_GROQ_API_KEY'
  | 'AI_GEMINI_API_KEY'
  | 'TELEGRAM_BOT_TOKEN'
  | 'TELEGRAM_CHAT_ID'
  | 'HYPERLIQUID_AGENT_ADDRESS'
  | 'HYPERLIQUID_AGENT_KEY';

export interface VaultSecretsStatus {
  activeProvider: AiProviderMode;
  openSourcePreset: OpenSourcePresetId;
  hasOpenRouterKey: boolean;
  openRouterHint: string | null;
  hasGroqKey: boolean;
  groqHint: string | null;
  hasGeminiKey: boolean;
  geminiHint: string | null;
  hasTelegramBotToken: boolean;
  telegramTokenHint: string | null;
  hasTelegramChatId: boolean;
  telegramChatHint: string | null;
  hasHyperliquidAgentAddress: boolean;
  hyperliquidAgentAddressHint: string | null;
  hasHyperliquidAgentKey: boolean;
  hyperliquidAgentKeyHint: string | null;
  vaultBackendAvailable: boolean;
}

export const DEFAULT_VAULT_SECRETS_STATUS: VaultSecretsStatus = {
  activeProvider: 'OPEN_SOURCE',
  openSourcePreset: 'openrouter_llama',
  hasOpenRouterKey: false,
  openRouterHint: null,
  hasGroqKey: false,
  groqHint: null,
  hasGeminiKey: false,
  geminiHint: null,
  hasTelegramBotToken: false,
  telegramTokenHint: null,
  hasTelegramChatId: false,
  telegramChatHint: null,
  hasHyperliquidAgentAddress: false,
  hyperliquidAgentAddressHint: null,
  hasHyperliquidAgentKey: false,
  hyperliquidAgentKeyHint: null,
  vaultBackendAvailable: false,
};

export interface ResolvedAiProvider {
  providerMode: AiProviderMode;
  presetId: OpenSourcePresetId | 'gemini';
  labelSk: string;
  baseUrl: string;
  model: string;
  requiredSecretKey: 'AI_OPENROUTER_API_KEY' | 'AI_GROQ_API_KEY' | 'AI_GEMINI_API_KEY';
  isConfigured: boolean;
}

/**
 * Pure deterministic resolver for the active AI engine (Dual AI: Free Open-Source vs. Google Gemini).
 * Supports saving both keys simultaneously and toggling the active engine without losing either key.
 */
export function resolveActiveAiProvider(status: VaultSecretsStatus): ResolvedAiProvider {
  if (status.activeProvider === 'GEMINI') {
    return {
      providerMode: 'GEMINI',
      presetId: 'gemini',
      labelSk: GEMINI_AI_CONFIG.labelSk,
      baseUrl: GEMINI_AI_CONFIG.baseUrl,
      model: GEMINI_AI_CONFIG.model,
      requiredSecretKey: 'AI_GEMINI_API_KEY',
      isConfigured: status.hasGeminiKey,
    };
  }

  const preset =
    OPEN_SOURCE_AI_PRESETS.find((p) => p.id === status.openSourcePreset) ?? OPEN_SOURCE_AI_PRESETS[0];
  const isConfigured =
    preset.keySecretName === 'AI_OPENROUTER_API_KEY' ? status.hasOpenRouterKey : status.hasGroqKey;

  return {
    providerMode: 'OPEN_SOURCE',
    presetId: preset.id,
    labelSk: preset.labelSk,
    baseUrl: preset.baseUrl,
    model: preset.model,
    requiredSecretKey: preset.keySecretName,
    isConfigured,
  };
}

export function maskSecretPreview(raw: string): string {
  const s = raw.trim();
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

export interface UpsertSecretsPayload {
  activeProvider?: AiProviderMode;
  openSourcePreset?: OpenSourcePresetId;
  openRouterApiKey?: string;
  groqApiKey?: string;
  geminiApiKey?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  hyperliquidAgentAddress?: string;
  hyperliquidAgentKey?: string;
}

export async function fetchVaultSecretsStatus(): Promise<VaultSecretsStatus> {
  try {
    const { data, error } = await supabase.functions.invoke('manage-user-secrets', {
      body: { action: 'STATUS' },
    });
    if (!error && data && typeof data === 'object' && 'activeProvider' in data) {
      return {
        ...DEFAULT_VAULT_SECRETS_STATUS,
        ...(data as Partial<VaultSecretsStatus>),
        vaultBackendAvailable: true,
      };
    }
  } catch {
    // Vault Edge Function unavailable in unauthenticated/offline preview
  }
  return DEFAULT_VAULT_SECRETS_STATUS;
}

export async function saveVaultSecrets(
  payload: UpsertSecretsPayload,
): Promise<{ ok: boolean; status: VaultSecretsStatus; messageSk: string }> {
  try {
    const { data, error } = await supabase.functions.invoke('manage-user-secrets', {
      body: { action: 'UPSERT', payload },
    });
    if (error || !data || (data as { error?: string }).error) {
      const errMsg = (data as { error?: string } | null)?.error ?? error?.message ?? 'Chyba ukladania do trezoru.';
      return { ok: false, status: DEFAULT_VAULT_SECRETS_STATUS, messageSk: errMsg };
    }
    return {
      ok: true,
      status: {
        ...DEFAULT_VAULT_SECRETS_STATUS,
        ...((data as { status?: Partial<VaultSecretsStatus> }).status ?? {}),
        vaultBackendAvailable: true,
      },
      messageSk: 'Šifrované kľúče (AES-256-GCM) boli bezpečne uložené v Supabase Vault.',
    };
  } catch {
    return {
      ok: false,
      status: DEFAULT_VAULT_SECRETS_STATUS,
      messageSk:
        'Edge Function `manage-user-secrets` nie je dostupná — prihlás sa cez Supabase účet a over nasadenie funkcie.',
    };
  }
}

export async function deleteVaultSecret(
  secretKey: DeletableSecretKey,
): Promise<{ ok: boolean; status: VaultSecretsStatus; messageSk: string }> {
  try {
    const { data, error } = await supabase.functions.invoke('manage-user-secrets', {
      body: { action: 'DELETE', secret_key: secretKey },
    });
    if (error || !data) {
      return {
        ok: false,
        status: DEFAULT_VAULT_SECRETS_STATUS,
        messageSk: 'Nepodarilo sa odstrániť kľúč z trezoru.',
      };
    }
    return {
      ok: true,
      status: {
        ...DEFAULT_VAULT_SECRETS_STATUS,
        ...((data as { status?: Partial<VaultSecretsStatus> }).status ?? {}),
        vaultBackendAvailable: true,
      },
      messageSk: 'Kľúč bol odstránený zo šifrovaného trezoru.',
    };
  } catch {
    return {
      ok: false,
      status: DEFAULT_VAULT_SECRETS_STATUS,
      messageSk: 'Chyba spojenia so šifrovaným trezorom.',
    };
  }
}
