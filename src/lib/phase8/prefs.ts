// Phase 8 — local-only user preferences (no Supabase schema change): custom Solana RPC, Kamino wallet, Cold/Hot tags.
export type CustodyTag = 'COLD' | 'HOT';
export interface Phase8Prefs {
  solanaRpcUrl: string;
  kaminoWallet: string;
  /** lower-cased address → Cold/Hot override (default from wallet type) */
  custody: Record<string, CustodyTag>;
}
export const PHASE8_PREFS_KEY = 'phase8_prefs_v1';
export const PHASE8_PREFS_EVENT = 'phase8-prefs-changed';
const EMPTY: Phase8Prefs = { solanaRpcUrl: '', kaminoWallet: '', custody: {} };

export function readPhase8Prefs(): Phase8Prefs {
  try {
    if (typeof localStorage === 'undefined') return { ...EMPTY };
    const j = JSON.parse(localStorage.getItem(PHASE8_PREFS_KEY) ?? 'null');
    return {
      solanaRpcUrl: typeof j?.solanaRpcUrl === 'string' ? j.solanaRpcUrl : '',
      kaminoWallet: typeof j?.kaminoWallet === 'string' ? j.kaminoWallet : '',
      custody: j?.custody && typeof j.custody === 'object' ? j.custody : {},
    };
  } catch {
    return { ...EMPTY };
  }
}

export function writePhase8Prefs(patch: Partial<Phase8Prefs>): Phase8Prefs {
  const next = { ...readPhase8Prefs(), ...patch };
  try {
    localStorage.setItem(PHASE8_PREFS_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(PHASE8_PREFS_EVENT));
  } catch {
    /* storage unavailable */
  }
  return next;
}

/** https only, no whitespace; returns the normalized URL or null. */
export function normalizeRpcUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}
