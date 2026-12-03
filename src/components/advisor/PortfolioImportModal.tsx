import { useState } from 'react';
import { AlertTriangle, Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import type { AdvisorTransaction } from '@/lib/advisorAssets';
import {
  generateSampleCsv,
  generateSampleJson,
  parsePortfolioImport,
  type ParsedImportRow,
  type PortfolioImportResult,
} from '@/lib/portfolioImport';
import { triggerFileDownload } from '@/lib/exportUtils';
import { formatPriceUsd, formatUsd } from '@/components/advisor/formatters';

interface Props {
  open: boolean;
  onClose: () => void;
  existingTransactions: readonly AdvisorTransaction[];
  liveBtcPriceUsd: number;
  onConfirmImport: (params: {
    rows: ParsedImportRow[];
    includeInBenchmark: boolean;
  }) => Promise<void>;
}

export function PortfolioImportModal({
  open,
  onClose,
  existingTransactions,
  liveBtcPriceUsd,
  onConfirmImport,
}: Props) {
  const [fileName, setFileName] = useState<string>('');
  const [parsed, setParsed] = useState<PortfolioImportResult | null>(null);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [includeInBenchmark, setIncludeInBenchmark] = useState(true);
  const [importing, setImporting] = useState(false);

  if (!open) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const text = await file.text();
    const res = parsePortfolioImport(text, file.name, {
      existingTransactions,
      liveBtcPriceUsd,
    });
    setParsed(res);
  };

  const rowsToImport = parsed
    ? skipDuplicates
      ? parsed.validNonDuplicateRows
      : parsed.rows
    : [];

  const handleConfirm = async () => {
    if (rowsToImport.length === 0) return;
    setImporting(true);
    try {
      await onConfirmImport({ rows: rowsToImport, includeInBenchmark });
      setParsed(null);
      setFileName('');
      onClose();
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[#0F131A]/95 backdrop-blur-xl border border-white/[0.08] p-4 sm:p-5 space-y-3.5 shadow-2xl">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <FileSpreadsheet className="w-4 h-4 text-sky-400 shrink-0" />
            <h2 className="text-sm font-bold text-white truncate">Import portfólia (CSV / JSON)</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavrieť"
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* File Picker + Sample Templates */}
        <div className="space-y-2.5">
          <label className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-sky-500/40 bg-sky-500/5 hover:bg-sky-500/10 p-4 cursor-pointer text-center">
            <Upload className="w-5 h-5 text-sky-400" />
            <span className="text-xs font-semibold text-white">
              {fileName ? `Vybraný súbor: ${fileName}` : 'Vybrať .csv alebo .json súbor'}
            </span>
            <span className="text-[10px] text-zinc-400">
              Podporuje čiarku aj bodkočiarku, desatinné čiarky aj exportovaný JSON report.
            </span>
            <input
              type="file"
              accept=".csv,.json,text/csv,application/json"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  generateSampleCsv(),
                  'vzor-portfolio-import.csv',
                  'text/csv;charset=utf-8;',
                )
              }
              className="inline-flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-semibold text-zinc-200"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              Stiahnuť vzor CSV
            </button>
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  generateSampleJson(),
                  'vzor-portfolio-import.json',
                  'application/json;charset=utf-8;',
                )
              }
              className="inline-flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-semibold text-zinc-200"
            >
              <Download className="w-3.5 h-3.5 text-sky-400" />
              Stiahnuť vzor JSON
            </button>
          </div>
        </div>

        {/* Pre-Import Validation & Safety Preview */}
        {parsed && (
          <div className="space-y-3 pt-1 border-t border-white/10">
            <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
              <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/35 py-1.5 px-2 text-emerald-200 font-bold">
                Platné riadky: {parsed.rows.length}
              </div>
              <div className="rounded-lg bg-red-500/15 border border-red-500/35 py-1.5 px-2 text-red-200 font-bold">
                Chyby: {parsed.errors.length}
              </div>
              <div className="rounded-lg bg-amber-500/15 border border-amber-500/35 py-1.5 px-2 text-amber-200 font-bold">
                Duplicity: {parsed.duplicateRows.length}
              </div>
            </div>

            {parsed.errors.length > 0 && (
              <div className="rounded-xl bg-red-500/10 border border-red-500/35 p-2.5 max-h-32 overflow-y-auto space-y-1 text-[11px] text-red-200">
                <div className="flex items-center gap-1.5 font-bold text-red-300">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Neplatné riadky (budú preskočené):</span>
                </div>
                {parsed.errors.map((err, i) => (
                  <p key={i}>• {err.messageSk}</p>
                ))}
              </div>
            )}

            {parsed.rows.length > 0 && (
              <div className="rounded-xl bg-black/50 border border-white/10 max-h-44 overflow-y-auto divide-y divide-white/5">
                {parsed.rows.map((r) => (
                  <div
                    key={`${r.rowNumber}-${r.symbol}`}
                    className={`px-3 py-2 flex items-center justify-between gap-2 text-[11px] ${
                      r.isDuplicate ? 'opacity-60' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-white">{r.symbol}</span>
                      <span className="text-zinc-400 data-value">
                        {' '}· {r.quantity.toLocaleString('sk-SK', { maximumFractionDigits: 6 })} ks
                      </span>
                      {r.isDuplicate && (
                        <span className="ml-1.5 text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 font-bold">
                          DUPLICITA
                        </span>
                      )}
                      <p className="text-[10px] text-zinc-400 data-value">
                        Priem. cena: {formatPriceUsd(r.price_usd)}
                      </p>
                    </div>
                    <span className="font-bold text-emerald-300 data-value shrink-0">
                      {formatUsd(r.total_usd, 2)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>Preskočiť duplicitné záznamy</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeInBenchmark}
                  onChange={(e) => setIncludeInBenchmark(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>Započítať do 100 % BTC Benchmarku</span>
              </label>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/10">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-300"
          >
            Zrušiť
          </button>
          <button
            type="button"
            disabled={importing || rowsToImport.length === 0}
            onClick={handleConfirm}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-xs disabled:opacity-40"
          >
            {importing ? 'Importujem…' : `Importovať ${rowsToImport.length} záznamov`}
          </button>
        </div>
      </div>
    </div>
  );
}
