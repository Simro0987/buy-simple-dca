import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, resolveAuthContext } from '../_shared/cron-auth.ts';
import {
  decryptSecretAesGcm,
  encryptSecretAesGcm,
  isAllowedSecretKey,
  maskSecret,
} from '../_shared/crypto-vault.ts';

async function buildStatus(admin: ReturnType<typeof createClient>, userId: string) {
  const { data } = await admin
    .from('user_secrets')
    .select('secret_key, ciphertext, key_hint')
    .eq('user_id', userId);

  const map = new Map<string, { ciphertext: string; key_hint: string | null }>();
  for (const row of (data ?? []) as Array<{
    secret_key: string;
    ciphertext: string;
    key_hint: string | null;
  }>) {
    map.set(row.secret_key, { ciphertext: row.ciphertext, key_hint: row.key_hint });
  }

  const activeRaw = map.has('AI_ACTIVE_PROVIDER')
    ? await decryptSecretAesGcm(map.get('AI_ACTIVE_PROVIDER')!.ciphertext)
    : null;
  const presetRaw = map.has('AI_OPENSOURCE_PRESET')
    ? await decryptSecretAesGcm(map.get('AI_OPENSOURCE_PRESET')!.ciphertext)
    : null;

  return {
    activeProvider: activeRaw === 'GEMINI' ? 'GEMINI' : 'OPEN_SOURCE',
    openSourcePreset:
      presetRaw === 'openrouter_deepseek' || presetRaw === 'groq_llama'
        ? presetRaw
        : 'openrouter_llama',
    hasOpenRouterKey: map.has('AI_OPENROUTER_API_KEY'),
    openRouterHint: map.get('AI_OPENROUTER_API_KEY')?.key_hint ?? null,
    hasGroqKey: map.has('AI_GROQ_API_KEY'),
    groqHint: map.get('AI_GROQ_API_KEY')?.key_hint ?? null,
    hasGeminiKey: map.has('AI_GEMINI_API_KEY'),
    geminiHint: map.get('AI_GEMINI_API_KEY')?.key_hint ?? null,
    hasTelegramBotToken: map.has('TELEGRAM_BOT_TOKEN'),
    telegramTokenHint: map.get('TELEGRAM_BOT_TOKEN')?.key_hint ?? null,
    hasTelegramChatId: map.has('TELEGRAM_CHAT_ID'),
    telegramChatHint: map.get('TELEGRAM_CHAT_ID')?.key_hint ?? null,
    hasHyperliquidAgentAddress: map.has('HYPERLIQUID_AGENT_ADDRESS'),
    hyperliquidAgentAddressHint: map.get('HYPERLIQUID_AGENT_ADDRESS')?.key_hint ?? null,
    hasHyperliquidAgentKey: map.has('HYPERLIQUID_AGENT_KEY'),
    hyperliquidAgentKeyHint: map.get('HYPERLIQUID_AGENT_KEY')?.key_hint ?? null,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const auth = await resolveAuthContext(req);
    if (!auth.isAuthorized || !auth.userId) {
      return new Response(
        JSON.stringify({ error: 'Vyžaduje sa prihlásenie používateľa pre prístup k šifrovanému trezoru.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!supabaseUrl || !serviceKey) {
      return new Response(
        JSON.stringify({ error: 'Chýba konfigurácia Supabase Vault na serveri.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const admin = createClient(supabaseUrl, serviceKey);
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : { action: 'STATUS' };
    const action = String(body?.action ?? 'STATUS').toUpperCase();

    if (action === 'STATUS') {
      const status = await buildStatus(admin, auth.userId);
      return new Response(JSON.stringify(status), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'DELETE') {
      const secretKey = String(body?.secret_key ?? '');
      if (!isAllowedSecretKey(secretKey)) {
        return new Response(
          JSON.stringify({ error: 'Nepovolený názov kľúča.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }
      await admin
        .from('user_secrets')
        .delete()
        .eq('user_id', auth.userId)
        .eq('secret_key', secretKey);
      const status = await buildStatus(admin, auth.userId);
      return new Response(JSON.stringify({ ok: true, status }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'UPSERT') {
      const payload = (body?.payload ?? {}) as Record<string, unknown>;
      const entries: Array<{ key: string; value: string; mask: boolean }> = [];

      if (payload.activeProvider === 'OPEN_SOURCE' || payload.activeProvider === 'GEMINI') {
        entries.push({ key: 'AI_ACTIVE_PROVIDER', value: payload.activeProvider, mask: false });
      }
      if (
        payload.openSourcePreset === 'openrouter_llama' ||
        payload.openSourcePreset === 'openrouter_deepseek' ||
        payload.openSourcePreset === 'groq_llama'
      ) {
        entries.push({ key: 'AI_OPENSOURCE_PRESET', value: payload.openSourcePreset, mask: false });
      }

      const secretMappings: Array<[string, string]> = [
        ['openRouterApiKey', 'AI_OPENROUTER_API_KEY'],
        ['groqApiKey', 'AI_GROQ_API_KEY'],
        ['geminiApiKey', 'AI_GEMINI_API_KEY'],
        ['telegramBotToken', 'TELEGRAM_BOT_TOKEN'],
        ['telegramChatId', 'TELEGRAM_CHAT_ID'],
        ['hyperliquidAgentAddress', 'HYPERLIQUID_AGENT_ADDRESS'],
        ['hyperliquidAgentKey', 'HYPERLIQUID_AGENT_KEY'],
      ];

      // Guardrail: reject 64-hex private keys or seed phrases in the public Hyperliquid Agent Wallet address field
      if (typeof payload.hyperliquidAgentAddress === 'string') {
        const hlAddr = payload.hyperliquidAgentAddress.trim();
        if (hlAddr.length > 0 && !/^0x[a-fA-F0-9]{40}$/.test(hlAddr)) {
          return new Response(
            JSON.stringify({
              error:
                'Hyperliquid Agent Wallet adresa musí byť verejná 0x EVM adresa (42 znakov). Nikdy nezadávaj privátny kľúč do poľa adresy.',
            }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
          );
        }
      }

      for (const [field, keyName] of secretMappings) {
        const val = typeof payload[field] === 'string' ? (payload[field] as string).trim() : '';
        if (val.length > 0) {
          entries.push({ key: keyName, value: val, mask: true });
        }
      }

      const nowIso = new Date().toISOString();
      for (const item of entries) {
        if (!isAllowedSecretKey(item.key)) continue;
        const ciphertext = await encryptSecretAesGcm(item.value);
        const keyHint = item.mask ? maskSecret(item.value) : item.value;
        await admin.from('user_secrets').upsert(
          {
            user_id: auth.userId,
            secret_key: item.key,
            ciphertext,
            key_hint: keyHint,
            updated_at: nowIso,
          },
          { onConflict: 'user_id,secret_key' },
        );
      }

      const status = await buildStatus(admin, auth.userId);
      return new Response(JSON.stringify({ ok: true, status }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'Neznáma akcia.' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Chyba šifrovaného trezoru',
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
