import { useEffect, useState, useSyncExternalStore } from 'react';
import { EXEC_SETTINGS_EVENT, readExecSettings, type ExecSettings } from '@/lib/execution/settings';
import { isUnlocked, storedKeyIds, subscribeKeyVault } from '@/lib/execution/keyVault';

export function useExecSettings(): ExecSettings {
  const [s, setS] = useState<ExecSettings>(() => readExecSettings());
  useEffect(() => {
    const on = () => setS(readExecSettings());
    window.addEventListener(EXEC_SETTINGS_EVENT, on);
    window.addEventListener('storage', on);
    return () => {
      window.removeEventListener(EXEC_SETTINGS_EVENT, on);
      window.removeEventListener('storage', on);
    };
  }, []);
  return s;
}

let snap = '';
function vaultSnapshot(): string {
  const next = `${isUnlocked()}:${storedKeyIds().join(',')}`;
  if (next !== snap) snap = next;
  return snap;
}
export function useKeyVaultState() {
  useSyncExternalStore(subscribeKeyVault, vaultSnapshot, () => 'ssr');
  return { unlocked: isUnlocked(), stored: storedKeyIds() };
}
