import { useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { buildBackup, parseBackup, restoreBackup } from '@/lib/phase1/backup';

/** 1-click export / import of the full local state as JSON (no secrets). */
export function JsonBackupSection() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const doExport = () => {
    const file = buildBackup(localStorage);
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `buy-simple-dca-zaloha-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setMsg(`Exportovaných ${Object.keys(file.entries).length} položiek.`);
  };

  const doImport = async (f: File) => {
    const parsed = parseBackup(await f.text());
    if ('errorSk' in parsed) {
      setMsg(parsed.errorSk);
      return;
    }
    if (!window.confirm('Import prepíše aktuálny lokálny stav (WACB, Denník, Limity, nastavenia). Pokračovať?')) return;
    const n = restoreBackup(localStorage, parsed.file);
    setMsg(`Obnovených ${n} položiek — načítavam…`);
    window.setTimeout(() => window.location.reload(), 600);
  };

  return (
    <section data-testid="json-backup" className="mt-4 rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-2">
      <h3 className="text-xs font-semibold text-white">JSON záloha</h3>
      <p className="text-[11px] text-zinc-400">
        Kompletný stav: WACB (transakcie), Vybrané zisky, Denník, Limity a nastavenia. Bez API kľúčov.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={doExport}
          className="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-xs font-medium"
        >
          <Download className="w-3.5 h-3.5" /> Exportovať
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-white/[0.05] border border-white/[0.12] text-zinc-200 text-xs font-medium"
        >
          <Upload className="w-3.5 h-3.5" /> Importovať
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void doImport(f);
          e.target.value = '';
        }}
      />
      {msg && <p className="text-[11px] text-zinc-300">{msg}</p>}
    </section>
  );
}
