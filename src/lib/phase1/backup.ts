// Phase 1 — 1-click JSON backup of the complete local state (WACB via transactions, realized profits,
// journal, limits, settings). Only app keys are exported; secrets are never stored in these keys.

export const BACKUP_VERSION = 1;
export const BACKUP_KEY_PREFIXES = ['btc_cycle_advisor_v1:', 'phase1_', 'phase2_'] as const;
/** Never export anything that looks like a credential. */
const DENY = /(secret|token|apikey|api_key|private|seed|mnemonic|password|session|auth)/i;

export interface BackupFile {
  app: 'buy-simple-dca';
  version: number;
  exported_at: string;
  entries: Record<string, unknown>;
}

export function isBackupKey(key: string): boolean {
  return BACKUP_KEY_PREFIXES.some((p) => key.startsWith(p)) && !DENY.test(key);
}

export function buildBackup(storage: Pick<Storage, 'length' | 'key' | 'getItem'>, now = new Date()): BackupFile {
  const entries: Record<string, unknown> = {};
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (!k || !isBackupKey(k)) continue;
    const raw = storage.getItem(k);
    if (raw === null) continue;
    try {
      entries[k] = JSON.parse(raw);
    } catch {
      entries[k] = raw;
    }
  }
  return { app: 'buy-simple-dca', version: BACKUP_VERSION, exported_at: now.toISOString(), entries };
}

export function parseBackup(text: string): { ok: true; file: BackupFile } | { ok: false; errorSk: string } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, errorSk: 'Súbor nie je platný JSON.' };
  }
  const f = data as Partial<BackupFile>;
  if (!f || f.app !== 'buy-simple-dca' || typeof f.entries !== 'object' || f.entries === null) {
    return { ok: false, errorSk: 'Nejde o zálohu tejto aplikácie.' };
  }
  if (typeof f.version !== 'number' || f.version > BACKUP_VERSION) {
    return { ok: false, errorSk: 'Nepodporovaná verzia zálohy.' };
  }
  return { ok: true, file: f as BackupFile };
}

export function restoreBackup(storage: Pick<Storage, 'setItem'>, file: BackupFile): number {
  let n = 0;
  for (const [k, v] of Object.entries(file.entries)) {
    if (!isBackupKey(k)) continue;
    storage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
    n++;
  }
  return n;
}
