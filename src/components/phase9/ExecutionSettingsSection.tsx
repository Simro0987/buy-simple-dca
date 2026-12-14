import { useState } from 'react';
import { listAdapters } from '@/lib/execution/registry';
import { writeExecSettings } from '@/lib/execution/settings';
import { deleteSecret, hasStoredKey, lockVault, saveSecret, unlockVault } from '@/lib/execution/keyVault';
import { HL_AGENT_KEY_ID } from '@/lib/execution/adapters/hyperliquid.adapter';
import { LIGHTER_API_KEY_ID } from '@/lib/execution/adapters/lighter.adapter';
import { LIGHTER_SIGNING_AVAILABLE, LIGHTER_SIGNING_STATUS_SK } from '@/lib/execution/lighterSpot';
import { ARBITRUM_TOKENS, SOLANA_TOKENS } from '@/lib/execution/tokens';
import { deeplinksForToken } from '@/lib/execution/deeplinks';
import { useExecSettings, useKeyVaultState } from './useExecSettings';

const KEY_FOR: Record<string, string> = { hyperliquid: HL_AGENT_KEY_ID, lighter: LIGHTER_API_KEY_ID };

function KeyField({ id, label, hint }: { id: string; label: string; hint: string }) {
  const [val, setVal] = useState('');
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const { unlocked } = useKeyVaultState();
  const stored = hasStoredKey(id);
  return (
    <div className="rounded-lg border border-white/[0.06] bg-black/20 p-2 space-y-1.5 min-w-0">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="text-zinc-200 font-medium break-words">{label}</span>
        <span className={`text-[9px] px-1.5 py-0.5 rounded border shrink-0 ${stored ? 'border-emerald-500/40 text-emerald-300' : 'border-zinc-500/40 text-zinc-400'}`}>{stored ? (unlocked ? 'Uložené · odomknuté' : 'Uložené · zamknuté') : 'Chýba kľúč'}</span>
      </div>
      <p className="text-[9px] text-zinc-500 break-words">{hint}</p>
      <input type="password" autoComplete="off" value={val} onChange={(e) => setVal(e.target.value)} placeholder="Trade-Only kľúč / Agent private key" className="w-full min-w-0 rounded-md bg-[#0F131A] border border-white/10 px-2 py-1 text-[11px] text-zinc-100" />
      {!unlocked && <input type="password" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="PIN / heslo (len v pamäti session)" className="w-full min-w-0 rounded-md bg-[#0F131A] border border-white/10 px-2 py-1 text-[11px] text-zinc-100" />}
      <div className="flex gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={async () => {
            try {
              await saveSecret(id, val.trim(), pin);
              setVal('');
              setPin('');
              setMsg('Zašifrované a uložené lokálne (AES-GCM).');
            } catch (e) {
              setMsg(e instanceof Error ? e.message : 'Chyba');
            }
          }}
          disabled={!val.trim()}
          className="rounded-md bg-emerald-500 px-2 py-1 text-[10px] font-semibold text-[#05080A] disabled:opacity-40"
        >
          Zašifrovať a uložiť
        </button>
        {stored && (
          <button type="button" onClick={() => { deleteSecret(id); setMsg('Kľúč odstránený.'); }} className="rounded-md border border-rose-500/40 px-2 py-1 text-[10px] text-rose-300">
            Odstrániť
          </button>
        )}
      </div>
      {msg && <p className="text-[9px] text-zinc-400 break-words">{msg}</p>}
    </div>
  );
}

/** Phase 9 — Nastavenia → „Exekúcia & Burzy“. */
export function ExecutionSettingsSection() {
  const s = useExecSettings();
  const { unlocked, stored } = useKeyVaultState();
  const [pin, setPin] = useState('');
  const [unlockMsg, setUnlockMsg] = useState('');
  const adapters = listAdapters();
  const [maxStr, setMaxStr] = useState(String(s.maxOrderUsd));

  const statusOf = (id: string, mode: string, requiresKey?: boolean) => {
    if (mode === 'deeplink') return 'Len Deep Link';
    if (id === 'lighter' && !LIGHTER_SIGNING_AVAILABLE) return hasStoredKey(KEY_FOR[id] ?? id) ? 'Read-Only (podpis cez WASM nedostupný)' : 'Chýba kľúč · Read-Only';
    if (requiresKey && !hasStoredKey(KEY_FOR[id] ?? id)) return 'Chýba kľúč';
    return 'Pripravené';
  };

  const tokenRows: Array<{ symbol: string; net: 'ARBITRUM' | 'SOLANA' }> = [
    ...['BTC', 'wstETH', 'AAVE', 'LINK', 'UNI', 'sUSDS', 'PAXG'].map((symbol) => ({ symbol, net: 'ARBITRUM' as const })),
    ...['SOL', 'JitoSOL', 'GLDx', 'SPYx', 'MSTRx'].map((symbol) => ({ symbol, net: 'SOLANA' as const })),
  ];

  const sel = 'rounded-md bg-[#0F131A] border border-white/10 px-1.5 py-1 text-[10px] text-zinc-100 min-w-0 max-w-full';

  return (
    <section data-testid="execution-settings" className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-3 min-w-0">
      <h3 className="text-xs font-semibold text-white">Exekúcia &amp; Burzy</h3>
      <p className="text-[10px] text-amber-200 rounded-md border border-amber-400/40 bg-amber-400/10 px-2 py-1 leading-snug">Zadávaj výhradne Trade-Only kľúč bez práva výberu</p>
      <p className="text-[9px] text-zinc-500 leading-snug">Kľúče ostávajú len v tomto zariadení, zašifrované AES-GCM (PBKDF2 z PIN-u). PIN je len v pamäti session. Žiadne podpisovanie hlavnou peňaženkou, len SPOT.</p>

      {stored.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap">
          {!unlocked ? (
            <>
              <input type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="PIN na odomknutie" className="flex-1 min-w-0 rounded-md bg-[#0F131A] border border-white/10 px-2 py-1 text-[11px] text-zinc-100" />
              <button type="button" onClick={async () => setUnlockMsg((await unlockVault(pin)) ? 'Odomknuté.' : 'Nesprávny PIN.')} className="rounded-md border border-white/10 px-2 py-1 text-[10px] text-zinc-200">
                Odomknúť
              </button>
            </>
          ) : (
            <button type="button" onClick={() => lockVault()} className="rounded-md border border-white/10 px-2 py-1 text-[10px] text-zinc-200">
              Zamknúť kľúče
            </button>
          )}
          {unlockMsg && <span className="text-[9px] text-zinc-400">{unlockMsg}</span>}
        </div>
      )}

      <KeyField id={HL_AGENT_KEY_ID} label="Hyperliquid Agent Wallet (private key)" hint="Agent / API wallet môže obchodovať, ale nemôže vyberať. Spot: HYPE, UBTC, UETH, USOL, XAUT0 / USDC." />
      <KeyField id={LIGHTER_API_KEY_ID} label="Lighter Trade-Only API kľúč" hint={LIGHTER_SIGNING_STATUS_SK} />

      <div className="grid grid-cols-1 gap-1.5">
        <label className="text-[10px] text-zinc-300 break-words">
          Hyperliquid verejná adresa (Read-Only, pre Sweep)
          <input value={s.hyperliquidAddress} onChange={(e) => writeExecSettings({ hyperliquidAddress: e.target.value.trim() })} placeholder="0x…" className="mt-0.5 w-full min-w-0 rounded-md bg-[#0F131A] border border-white/10 px-2 py-1 text-[11px] text-zinc-100" />
        </label>
        <label className="text-[10px] text-zinc-300 break-words">
          Lighter account index (Read-Only, pre Sweep)
          <input value={s.lighterAccountIndex} onChange={(e) => writeExecSettings({ lighterAccountIndex: e.target.value.replace(/\D/g, '') })} placeholder="napr. 12345" className="mt-0.5 w-full min-w-0 rounded-md bg-[#0F131A] border border-white/10 px-2 py-1 text-[11px] text-zinc-100" />
        </label>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-zinc-200">Dry-Run / Simulácia</span>
        <button
          type="button"
          role="switch"
          aria-checked={s.dryRun}
          data-testid="dry-run-toggle"
          onClick={() => writeExecSettings({ dryRun: !s.dryRun })}
          className={`rounded-full px-2.5 py-1 text-[10px] font-semibold border ${s.dryRun ? 'bg-amber-400/15 border-amber-400/50 text-amber-200' : 'bg-rose-500/15 border-rose-500/50 text-rose-200'}`}
        >
          {s.dryRun ? 'ZAP · simulácia' : 'VYP · reálne API príkazy'}
        </button>
      </div>

      <label className="flex items-center justify-between gap-2 text-[11px] text-zinc-200">
        <span>Max. limit na 1 API príkaz</span>
        <span className="flex items-center gap-1">
          $
          <input
            inputMode="decimal"
            value={maxStr}
            onChange={(e) => setMaxStr(e.target.value)}
            onBlur={() => {
              const v = Number(maxStr.replace(',', '.'));
              writeExecSettings({ maxOrderUsd: Number.isFinite(v) && v > 0 ? v : 500 });
              setMaxStr(String(Number.isFinite(v) && v > 0 ? v : 500));
            }}
            className="w-20 rounded-md bg-[#0F131A] border border-white/10 px-2 py-1 text-[11px] text-zinc-100 text-right"
          />
        </span>
      </label>

      <div className="grid grid-cols-1 gap-1.5">
        {(['ARBITRUM', 'SOLANA'] as const).map((net) => (
          <label key={net} className="flex items-center justify-between gap-2 text-[11px] text-zinc-200">
            <span>{net === 'ARBITRUM' ? 'Predvolený DEX · Arbitrum One' : 'Predvolený DEX · Solana'}</span>
            <select className={sel} value={s.defaultDex[net]} onChange={(e) => writeExecSettings({ defaultDex: { ...s.defaultDex, [net]: e.target.value } })}>
              {adapters.filter((a) => a.mode === 'deeplink' && a.network === net).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.supportsLimit ? '' : ' (Len Market)'}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>

      <div className="space-y-1">
        <p className="text-[10px] text-zinc-400">Prepísanie miesta nákupu pre konkrétny token</p>
        {tokenRows.map(({ symbol, net }) => {
          const token = net === 'ARBITRUM' ? (symbol === 'BTC' ? ARBITRUM_TOKENS.WBTC : ARBITRUM_TOKENS[symbol]) : SOLANA_TOKENS[symbol];
          if (!token) return null;
          const dexes = deeplinksForToken(adapters, token);
          const apis = adapters.filter((a) => a.mode === 'api' && (a.id === 'hyperliquid' ? ['BTC', 'wstETH', 'SOL', 'JitoSOL', 'PAXG', 'GLDx'].includes(symbol) : ['wstETH', 'UNI', 'PAXG', 'GLDx'].includes(symbol)));
          return (
            <label key={symbol} className="flex items-center justify-between gap-2 text-[10px] text-zinc-300">
              <span className="truncate">
                {symbol} · {net === 'ARBITRUM' ? 'Arbitrum' : 'Solana'}
              </span>
              <select
                className={sel}
                value={s.tokenVenue[symbol] ?? ''}
                onChange={(e) => {
                  const tv = { ...s.tokenVenue };
                  if (e.target.value) tv[symbol] = e.target.value;
                  else delete tv[symbol];
                  writeExecSettings({ tokenVenue: tv });
                }}
              >
                <option value="">Predvolené ({net === 'ARBITRUM' ? 'Arbitrum' : 'Solana'} DEX)</option>
                {[...dexes, ...apis].map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.mode === 'api' ? '⚡' : '↗'} {a.name}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      </div>

      <div className="space-y-1" data-testid="adapter-list">
        <p className="text-[10px] text-zinc-400">Registrované adaptéry</p>
        {adapters.map((a) => (
          <div key={a.id} className="flex items-center justify-between gap-2 text-[10px]">
            <span className="text-zinc-200 truncate">
              {a.mode === 'api' ? '⚡' : '↗'} {a.name} <span className="text-zinc-500">· {a.network === 'MULTI' ? 'obe siete' : a.network === 'ARBITRUM' ? 'Arbitrum' : 'Solana'}</span>
            </span>
            <span className="text-zinc-400 shrink-0">{statusOf(a.id, a.mode, a.requiresKey)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
