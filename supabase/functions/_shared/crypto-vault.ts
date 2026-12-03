import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const ALLOWED_SECRET_KEYS = new Set([
  'AI_ACTIVE_PROVIDER',
  'AI_OPENSOURCE_PRESET',
  'AI_OPENSOURCE_MODEL',
  'AI_OPENROUTER_API_KEY',
  'AI_GROQ_API_KEY',
  'AI_GEMINI_API_KEY',
  'AI_GEMINI_MODEL',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  'HYPERLIQUID_AGENT_ADDRESS',
  'HYPERLIQUID_AGENT_KEY',
]);

export function isAllowedSecretKey(key: string): boolean {
  return ALLOWED_SECRET_KEYS.has(key);
}

export function maskSecret(raw: string): string {
  const s = raw.trim();
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

async function deriveAesKey(): Promise<CryptoKey> {
  const master =
    Deno.env.get('VAULT_ENCRYPTION_KEY') ||
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
    'fallback-local-dev-vault-key';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(master));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export async function encryptSecretAesGcm(plaintext: string): Promise<string> {
  const key = await deriveAesKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const combined = new Uint8Array(iv.length + cipherBuf.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(cipherBuf), iv.length);
  return `v1:${bytesToBase64(combined)}`;
}

export async function decryptSecretAesGcm(payload: string): Promise<string | null> {
  try {
    const raw = payload.startsWith('v1:') ? payload.slice(3) : payload;
    const combined = base64ToBytes(raw);
    if (combined.length <= 12) return null;
    const iv = combined.slice(0, 12);
    const ciphertext = combined.slice(12);
    const key = await deriveAesKey();
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return new TextDecoder().decode(plainBuf);
  } catch {
    return null;
  }
}

export async function loadDecryptedUserSecrets(
  admin: SupabaseClient,
  userId: string,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const { data } = await admin
    .from('user_secrets')
    .select('secret_key, ciphertext')
    .eq('user_id', userId);
  if (!Array.isArray(data)) return out;

  for (const row of data as Array<{ secret_key: string; ciphertext: string }>) {
    const plain = await decryptSecretAesGcm(row.ciphertext);
    if (plain !== null) out[row.secret_key] = plain;
  }
  return out;
}
