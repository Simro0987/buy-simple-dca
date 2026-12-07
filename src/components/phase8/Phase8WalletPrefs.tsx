import { useState } from 'react';
import { normalizeRpcUrl, writePhase8Prefs, type CustodyTag } from '@/lib/phase8/prefs';
import { usePhase8Prefs } from '@/hooks/usePhase8Data';

const SOL_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Phase 8 — Settings: custom Solana RPC + Kamino wallet (local only, read-only). */
export function Phase8WalletPrefs() {
  const prefs = usePhase8Prefs();
  const [rpc, setRpc] = useState(prefs.solanaRpcUrl);
  const [kamino, setKamino] = useState(prefs.kaminoWallet);
  const [msg, setMsg] = useState<string | null>(null);
  const save = () => {
    const r = rpc.trim();
    const k = kamino.trim();
    if (r && !normalizeRpcUrl(r)) return setMsg('RPC URL musí začínať https://');
    if (k && !SOL_RX.test(k)) return setMsg('Kamino peňaženka musí byť verejná Solana adresa (base58).');
    writePhase8Prefs({ solanaRpcUrl: r, kaminoWallet: k });
    setMsg('Uložené lokálne · ďalšia synchronizácia použije nové nastavenia.');
  };
  const input = 'w-full rounded-xl bg-white/[0.04] border border-white/[0.12] px-3 py-2 text-xs data-value text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400';
  return (
    <div data-testid="phase8-prefs" className="rounded-2xl bg-white/[0.025] border border-white/[0.07] p-4 space-y-2.5">
      <h3 className="text-xs font-semibold text-white">Solana RPC & Kamino (voliteľné)</h3>
      <label className="block space-y-1">
        <span className="text-[11px] text-zinc-400">Vlastné Solana RPC URL (napr. Helius)</span>
        <input data-testid="solana-rpc-input" type="url" placeholder="https://mainnet.helius-rpc.com/?api-key=…" value={rpc} onChange={(e) => setRpc(e.target.value)} className={input} />
      </label>
      <p className="text-[10px] text-zinc-500 leading-snug">Bez neho: PublicNode → Solana Mainnet → Jupiter Ultra (SPL & Token-2022) s automatickým fallbackom. Uložené iba v tomto prehliadači.</p>
      <label className="block space-y-1">
        <span className="text-[11px] text-zinc-400">Kamino Solana peňaženka (JitoSOL)</span>
        <input data-testid="kamino-wallet-input" type="text" placeholder="ak prázdne → hlavná Solana adresa" value={kamino} onChange={(e) => setKamino(e.target.value)} className={input} />
      </label>
      {msg && <p className="text-[10px] text-sky-200">{msg}</p>}
      <button type="button" data-testid="phase8-prefs-save" onClick={save} className="w-full py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-sky-200 text-xs font-semibold">
        Uložiť RPC & Kamino
      </button>
    </div>
  );
}

/** Per-wallet Cold/Hot tag (DeFi Saver Smart Wallet is always DeFi). */
export function CustodyTagSelect({ address, walletType }: { address: string; walletType: string }) {
  const prefs = usePhase8Prefs();
  if (walletType === 'DEFI_SAVER_ARBITRUM') {
    return <span className="text-[10px] px-2 py-0.5 rounded-full bg-orange-500/10 border border-orange-400/30 text-orange-200">DeFi</span>;
  }
  const key = address.toLowerCase();
  const v: CustodyTag = prefs.custody[key] ?? 'COLD';
  return (
    <select
      aria-label="Cold / Hot"
      data-testid="custody-tag-select"
      value={v}
      onChange={(e) => writePhase8Prefs({ custody: { ...prefs.custody, [key]: e.target.value as CustodyTag } })}
      className="text-[10px] rounded-full bg-[#080C17] border border-white/15 px-1.5 py-0.5 text-zinc-200"
    >
      <option value="COLD">Cold</option>
      <option value="HOT">Hot</option>
    </select>
  );
}
