// Phase 9 — trade-only API keys stored ONLY locally on this device, encrypted with Web Crypto:
// AES-GCM-256, key derived with PBKDF2-SHA256 (310 000 iterations, random salt) from the user's PIN / password.
// The PIN and decrypted keys live only in session memory (module variables) — never in localStorage, GitHub,
// Supabase or logs. Keys are never sent anywhere except signed requests to the exchange itself.

export const KEY_VAULT_STORAGE = 'phase9_exec_keys_v1';
export const PBKDF2_ITERATIONS = 310_000;

export interface EncryptedBlob {
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iter: number;
  salt: string;
  iv: string;
  ct: string;
}

type Stored = Record<string, EncryptedBlob>;

let sessionPin: string | null = null;
const sessionKeys = new Map<string, string>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export function subscribeKeyVault(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

const b64 = (b: ArrayBuffer | Uint8Array) => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = '';
  for (const x of u) s += String.fromCharCode(x);
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(pin: string, salt: Uint8Array, iter: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt as BufferSource, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(plain: string, pin: string): Promise<EncryptedBlob> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pin, salt, PBKDF2_ITERATIONS);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, new TextEncoder().encode(plain));
  return { v: 1, kdf: 'PBKDF2-SHA256', iter: PBKDF2_ITERATIONS, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

export async function decryptSecret(blob: EncryptedBlob, pin: string): Promise<string> {
  const key = await deriveKey(pin, unb64(blob.salt), blob.iter || PBKDF2_ITERATIONS);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) as BufferSource }, key, unb64(blob.ct) as BufferSource);
  return new TextDecoder().decode(pt);
}

function readStored(): Stored {
  try {
    const j = JSON.parse(localStorage.getItem(KEY_VAULT_STORAGE) ?? '{}');
    return j && typeof j === 'object' ? (j as Stored) : {};
  } catch {
    return {};
  }
}
function writeStored(s: Stored) {
  localStorage.setItem(KEY_VAULT_STORAGE, JSON.stringify(s));
  emit();
}

export function storedKeyIds(): string[] {
  return Object.keys(readStored());
}
export function hasStoredKey(id: string): boolean {
  return !!readStored()[id];
}
export function isUnlocked(): boolean {
  return sessionPin !== null;
}

/** Saves (encrypts) a secret. Uses the session PIN if unlocked, otherwise the provided PIN becomes the session PIN. */
export async function saveSecret(id: string, plain: string, pin?: string): Promise<void> {
  const p = pin ?? sessionPin ?? '';
  if (p.length < 4) throw new Error('PIN musí mať aspoň 4 znaky.');
  const existing = readStored();
  // all secrets share one PIN: verify by decrypting an existing blob
  const first = Object.entries(existing).find(([k]) => k !== id)?.[1];
  if (first) {
    try {
      await decryptSecret(first, p);
    } catch {
      throw new Error('Nesprávny PIN.');
    }
  }
  existing[id] = await encryptSecret(plain, p);
  sessionPin = p;
  sessionKeys.set(id, plain);
  writeStored(existing);
}

/** Unlocks all stored secrets into session memory. */
export async function unlockVault(pin: string): Promise<boolean> {
  const stored = readStored();
  const out = new Map<string, string>();
  try {
    for (const [id, blob] of Object.entries(stored)) out.set(id, await decryptSecret(blob, pin));
  } catch {
    return false;
  }
  sessionPin = pin;
  sessionKeys.clear();
  out.forEach((v, k) => sessionKeys.set(k, v));
  emit();
  return true;
}

export function lockVault(): void {
  sessionPin = null;
  sessionKeys.clear();
  emit();
}

/** Decrypted secret from session memory only (null when locked / missing). */
export function getSessionSecret(id: string): string | null {
  return sessionKeys.get(id) ?? null;
}

export function deleteSecret(id: string): void {
  const s = readStored();
  delete s[id];
  sessionKeys.delete(id);
  writeStored(s);
}
