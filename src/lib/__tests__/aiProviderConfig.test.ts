import { describe, expect, it } from 'vitest';
import {
  DEFAULT_VAULT_SECRETS_STATUS,
  maskSecretPreview,
  resolveActiveAiProvider,
  type VaultSecretsStatus,
} from '@/lib/aiProviderConfig';

describe('aiProviderConfig — Dual AI Provider Resolution (Open-Source + Gemini)', () => {
  it('resolves OpenRouter Free Llama 3.3 70B by default when OPEN_SOURCE is active', () => {
    const status: VaultSecretsStatus = {
      ...DEFAULT_VAULT_SECRETS_STATUS,
      activeProvider: 'OPEN_SOURCE',
      openSourcePreset: 'openrouter_llama',
      hasOpenRouterKey: true,
      hasGeminiKey: true,
    };

    const resolved = resolveActiveAiProvider(status);
    expect(resolved.providerMode).toBe('OPEN_SOURCE');
    expect(resolved.baseUrl).toBe('https://openrouter.ai/api/v1');
    expect(resolved.model).toBe('meta-llama/llama-3.3-70b-instruct:free');
    expect(resolved.requiredSecretKey).toBe('AI_OPENROUTER_API_KEY');
    expect(resolved.isConfigured).toBe(true);
  });

  it('resolves Groq Free Llama 3.3 70B preset and checks AI_GROQ_API_KEY specifically', () => {
    const status: VaultSecretsStatus = {
      ...DEFAULT_VAULT_SECRETS_STATUS,
      activeProvider: 'OPEN_SOURCE',
      openSourcePreset: 'groq_llama',
      hasOpenRouterKey: true,
      hasGroqKey: false,
    };

    const resolved = resolveActiveAiProvider(status);
    expect(resolved.baseUrl).toBe('https://api.groq.com/openai/v1');
    expect(resolved.model).toBe('llama-3.3-70b-versatile');
    expect(resolved.requiredSecretKey).toBe('AI_GROQ_API_KEY');
    expect(resolved.isConfigured).toBe(false);
  });

  it('switches cleanly to Google Gemini 2.5 Flash while preserving saved Open-Source keys', () => {
    const status: VaultSecretsStatus = {
      ...DEFAULT_VAULT_SECRETS_STATUS,
      activeProvider: 'GEMINI',
      openSourcePreset: 'openrouter_deepseek',
      hasOpenRouterKey: true,
      hasGeminiKey: true,
    };

    const resolved = resolveActiveAiProvider(status);
    expect(resolved.providerMode).toBe('GEMINI');
    expect(resolved.baseUrl).toBe('https://generativelanguage.googleapis.com/v1beta/openai');
    expect(resolved.model).toBe('gemini-2.5-flash');
    expect(resolved.requiredSecretKey).toBe('AI_GEMINI_API_KEY');
    expect(resolved.isConfigured).toBe(true);
  });

  it('masks secret keys safely without exposing inner characters', () => {
    expect(maskSecretPreview('sk-or-v1-1234567890abcdef')).toBe('sk-o…cdef');
    expect(maskSecretPreview('short')).toBe('••••••••');
  });

  it('tracks encrypted Hyperliquid Trade-Only Agent secret status fields cleanly', () => {
    expect(DEFAULT_VAULT_SECRETS_STATUS.hasHyperliquidAgentAddress).toBe(false);
    expect(DEFAULT_VAULT_SECRETS_STATUS.hasHyperliquidAgentKey).toBe(false);
    expect(DEFAULT_VAULT_SECRETS_STATUS.hyperliquidAgentAddressHint).toBeNull();
    expect(DEFAULT_VAULT_SECRETS_STATUS.hyperliquidAgentKeyHint).toBeNull();

    const configured: VaultSecretsStatus = {
      ...DEFAULT_VAULT_SECRETS_STATUS,
      hasHyperliquidAgentAddress: true,
      hyperliquidAgentAddressHint: '0x71…976F',
      hasHyperliquidAgentKey: true,
      hyperliquidAgentKeyHint: '0xab…ef99',
    };
    expect(configured.hasHyperliquidAgentAddress).toBe(true);
    expect(configured.hasHyperliquidAgentKey).toBe(true);
  });
});
