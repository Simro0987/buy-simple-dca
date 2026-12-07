import {
  ADVISOR_ASSETS,
  type AdvisorSymbol,
  type AdvisorTransaction,
  type AdvisorTxType,
} from '@/lib/advisorAssets';

export interface ParsedImportRow {
  rowNumber: number;
  symbol: AdvisorSymbol;
  quantity: number;
  price_usd: number;
  total_usd: number;
  tx_type: AdvisorTxType;
  executed_at: string;
  btc_price_at_tx: number;
  note: string | null;
  isDuplicate: boolean;
}

export interface PortfolioImportError {
  rowNumber: number;
  messageSk: string;
}

export interface PortfolioImportResult {
  format: 'CSV' | 'JSON';
  rows: ParsedImportRow[];
  validNonDuplicateRows: ParsedImportRow[];
  duplicateRows: ParsedImportRow[];
  errors: PortfolioImportError[];
}

export interface ParsePortfolioImportOptions {
  existingTransactions?: readonly AdvisorTransaction[];
  liveBtcPriceUsd?: number | null;
  nowIso?: string;
}

const VALID_TX_TYPES = new Set<AdvisorTxType>([
  'BUY_DCA',
  'BUY_LIMIT',
  'ROTATE_TO_BTC',
  'DRIP_OUT_VAULT',
  'DRIP_IN_BTC',
  'VAULT_BRIDGE',
  'COLD_STORAGE_MOVE',
  'AAVE_BOOST',
  'AAVE_REPAY',
  'STAKING_YIELD',
]);

const CANONICAL_SYMBOL_BY_LOWER = new Map<string, AdvisorSymbol>(
  ADVISOR_ASSETS.map((a) => [a.symbol.toLowerCase(), a.symbol]),
);

/**
 * Safely normalizes numeric strings including `$`, spaces, thousands separators,
 * and European decimal commas (`62500,50` -> `62500.5`, `$62,500.50` -> `62500.5`).
 */
export function parseFlexibleNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : NaN;
  }
  if (typeof raw !== 'string') return NaN;
  let cleaned = raw.trim().replace(/[\s$€£]/g, '');
  if (!cleaned) return NaN;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');
  if (hasComma && hasDot) {
    // Whichever appears last is the decimal separator
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    // Single comma -> decimal separator unless clearly 3-digit grouping like 1,000,000
    const commaCount = (cleaned.match(/,/g) || []).length;
    if (commaCount === 1) {
      cleaned = cleaned.replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  }

  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

export function resolveKnownSymbol(raw: unknown): AdvisorSymbol | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return CANONICAL_SYMBOL_BY_LOWER.get(trimmed.toLowerCase()) ?? null;
}

function normalizeDateIso(raw: unknown, fallbackIso: string): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallbackIso;
  const trimmed = raw.trim();
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return fallbackIso;
  return parsed.toISOString();
}

function isoDateDay(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso.slice(0, 10);
  return parsed.toISOString().slice(0, 10);
}

function makeDuplicateKey(symbol: string, quantity: number, priceUsd: number, dateIso: string): string {
  return [
    symbol.toUpperCase(),
    Number(quantity).toFixed(6),
    Number(priceUsd).toFixed(2),
    isoDateDay(dateIso),
  ].join('|');
}

function detectCsvDelimiter(headerLine: string): ',' | ';' {
  let commaCount = 0;
  let semiCount = 0;
  let inQuotes = false;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ',') commaCount++;
      else if (ch === ';') semiCount++;
    }
  }
  return semiCount > commaCount ? ';' : ',';
}

function splitCsvLines(text: string): string[] {
  const lines: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        current += '""';
        i++;
      } else {
        inQuotes = !inQuotes;
        current += ch;
      }
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (current.trim().length > 0) lines.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) lines.push(current);
  return lines;
}

function parseCsvRow(line: string, delimiter: ',' | ';'): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

interface RawImportRecord {
  rowNumber: number;
  symbol?: unknown;
  quantity?: unknown;
  price?: unknown;
  txType?: unknown;
  executedAt?: unknown;
  btcPriceAtTx?: unknown;
  note?: unknown;
}

function extractCsvRecords(rawText: string): { records: RawImportRecord[]; fatalError?: string } {
  const stripped = rawText.replace(/^\uFEFF/, '').trim();
  if (!stripped) return { records: [], fatalError: 'Riadok 1: Súbor CSV je prázdny.' };

  const lines = splitCsvLines(stripped);
  if (lines.length < 2) {
    return { records: [], fatalError: 'Riadok 1: CSV musí obsahovať hlavičku a aspoň jeden riadok dát.' };
  }

  const delimiter = detectCsvDelimiter(lines[0]);
  const headers = parseCsvRow(lines[0], delimiter).map(normalizeHeader);

  const findCol = (aliases: string[]): number => headers.findIndex((h) => aliases.includes(h));

  const symIdx = findCol(['symbol', 'asset', 'ticker', 'asset_symbol']);
  const qtyIdx = findCol(['quantity', 'amount', 'qty']);
  const priceIdx = findCol(['avg_buy_price_usd', 'price_usd', 'avg_price', 'price']);
  const typeIdx = findCol(['tx_type', 'type']);
  const dateIdx = findCol(['executed_at', 'date', 'created_at', 'timestamp']);
  const btcIdx = findCol(['btc_price_at_tx', 'btc_price']);
  const noteIdx = findCol(['notes', 'note', 'memo']);

  if (symIdx < 0 || qtyIdx < 0 || priceIdx < 0) {
    return {
      records: [],
      fatalError:
        'Riadok 1: Chýbajú povinné stĺpce CSV (symbol/asset/ticker, quantity/amount/qty, avg_buy_price_usd/price_usd/price).',
    };
  }

  const records: RawImportRecord[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvRow(lines[i], delimiter);
    records.push({
      rowNumber: i + 1,
      symbol: cols[symIdx],
      quantity: cols[qtyIdx],
      price: cols[priceIdx],
      txType: typeIdx >= 0 ? cols[typeIdx] : undefined,
      executedAt: dateIdx >= 0 ? cols[dateIdx] : undefined,
      btcPriceAtTx: btcIdx >= 0 ? cols[btcIdx] : undefined,
      note: noteIdx >= 0 ? cols[noteIdx] : undefined,
    });
  }
  return { records };
}

function mapJsonObjectToRecord(obj: Record<string, unknown>, rowNumber: number): RawImportRecord {
  return {
    rowNumber,
    symbol: obj.symbol ?? obj.asset ?? obj.ticker ?? obj.asset_symbol,
    quantity: obj.quantity ?? obj.amount ?? obj.qty,
    price: obj.avg_buy_price_usd ?? obj.price_usd ?? obj.avg_price ?? obj.price,
    txType: obj.tx_type ?? obj.type,
    executedAt: obj.executed_at ?? obj.date ?? obj.created_at ?? obj.timestamp,
    btcPriceAtTx: obj.btc_price_at_tx ?? obj.btc_price,
    note: obj.notes ?? obj.note ?? obj.memo,
  };
}

function extractJsonRecords(rawText: string): { records: RawImportRecord[]; fatalError?: string } {
  const stripped = rawText.replace(/^\uFEFF/, '').trim();
  if (!stripped) return { records: [], fatalError: 'Riadok 1: Súbor JSON je prázdny.' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    return { records: [], fatalError: 'Riadok 1: Neplatný formát JSON súboru.' };
  }

  let items: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const rec = parsed as Record<string, unknown>;
    if (Array.isArray(rec.transactions)) {
      items = rec.transactions;
    } else if (Array.isArray(rec.holdings)) {
      items = rec.holdings;
    } else {
      // Support re-importing the app's own exported JSON report format
      const reportItems: unknown[] = [];
      const portfolioObj = rec.portfolio as Record<string, unknown> | undefined;
      if (portfolioObj && Array.isArray(portfolioObj.dca_holdings)) {
        for (const h of portfolioObj.dca_holdings) {
          if (h && typeof h === 'object' && Number((h as Record<string, unknown>).quantity) > 0) {
            reportItems.push(h);
          }
        }
      }
      const vaultObj = rec.vault as Record<string, unknown> | undefined;
      if (vaultObj && Array.isArray(vaultObj.holdings)) {
        for (const h of vaultObj.holdings) {
          if (h && typeof h === 'object' && Number((h as Record<string, unknown>).quantity) > 0) {
            reportItems.push(h);
          }
        }
      }
      if (reportItems.length > 0) {
        items = reportItems;
      }
    }
  }

  if (!items || items.length === 0) {
    return {
      records: [],
      fatalError:
        'Riadok 1: JSON neobsahuje pole transakcií alebo pozícií ([], { "transactions": [...] }, { "holdings": [...] } alebo exportovaný report).',
    };
  }

  const records: RawImportRecord[] = items.map((item, idx) =>
    item && typeof item === 'object'
      ? mapJsonObjectToRecord(item as Record<string, unknown>, idx + 1)
      : { rowNumber: idx + 1 },
  );
  return { records };
}

export function parsePortfolioImport(
  rawText: string,
  formatOrFilename: 'CSV' | 'JSON' | string,
  options: ParsePortfolioImportOptions = {},
): PortfolioImportResult {
  const lowerFmt = formatOrFilename.trim().toLowerCase();
  const trimmed = rawText.replace(/^\uFEFF/, '').trim();
  const format: 'CSV' | 'JSON' =
    lowerFmt === 'json' || lowerFmt.endsWith('.json') || (!lowerFmt.endsWith('.csv') && (trimmed.startsWith('[') || trimmed.startsWith('{')))
      ? 'JSON'
      : 'CSV';

  const nowIso = options.nowIso ?? new Date().toISOString();
  const liveBtc = options.liveBtcPriceUsd && options.liveBtcPriceUsd > 0 ? options.liveBtcPriceUsd : 0;

  const existingKeys = new Set<string>(
    (options.existingTransactions ?? []).map((tx) =>
      makeDuplicateKey(tx.asset_symbol, tx.quantity, tx.price_usd, tx.created_at),
    ),
  );

  const extracted = format === 'JSON' ? extractJsonRecords(rawText) : extractCsvRecords(rawText);
  if (extracted.fatalError) {
    return {
      format,
      rows: [],
      validNonDuplicateRows: [],
      duplicateRows: [],
      errors: [{ rowNumber: 1, messageSk: extracted.fatalError }],
    };
  }

  const rows: ParsedImportRow[] = [];
  const errors: PortfolioImportError[] = [];

  for (const rec of extracted.records) {
    const rawSym = typeof rec.symbol === 'string' ? rec.symbol.trim() : String(rec.symbol ?? '').trim();
    const resolvedSymbol = resolveKnownSymbol(rawSym);
    if (!resolvedSymbol) {
      errors.push({
        rowNumber: rec.rowNumber,
        messageSk: `Riadok ${rec.rowNumber}: Neznámy symbol "${rawSym || '(prázdny)'}"`,
      });
      continue;
    }

    const quantity = parseFlexibleNumber(rec.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      errors.push({
        rowNumber: rec.rowNumber,
        messageSk: `Riadok ${rec.rowNumber}: Množstvo pre ${resolvedSymbol} musí byť väčšie než 0`,
      });
      continue;
    }

    const priceUsd = parseFlexibleNumber(rec.price);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
      errors.push({
        rowNumber: rec.rowNumber,
        messageSk: `Riadok ${rec.rowNumber}: Priemerná cena musí byť väčšia než 0`,
      });
      continue;
    }

    const rawTxType = typeof rec.txType === 'string' ? rec.txType.trim().toUpperCase() : '';
    const txType: AdvisorTxType = VALID_TX_TYPES.has(rawTxType as AdvisorTxType)
      ? (rawTxType as AdvisorTxType)
      : 'BUY_DCA';

    const executedAt = normalizeDateIso(rec.executedAt, nowIso);
    const parsedBtcAtTx = parseFlexibleNumber(rec.btcPriceAtTx);
    const btcPriceAtTx =
      Number.isFinite(parsedBtcAtTx) && parsedBtcAtTx > 0
        ? parsedBtcAtTx
        : resolvedSymbol === 'BTC'
          ? priceUsd
          : liveBtc > 0
            ? liveBtc
            : priceUsd;

    const totalUsd = Number((quantity * priceUsd).toFixed(2));
    const note = typeof rec.note === 'string' && rec.note.trim().length > 0 ? rec.note.trim() : null;
    const dupKey = makeDuplicateKey(resolvedSymbol, quantity, priceUsd, executedAt);
    const isDuplicate = existingKeys.has(dupKey);

    rows.push({
      rowNumber: rec.rowNumber,
      symbol: resolvedSymbol,
      quantity: Number(quantity.toFixed(8)),
      price_usd: Number(priceUsd.toFixed(6)),
      total_usd: totalUsd,
      tx_type: txType,
      executed_at: executedAt,
      btc_price_at_tx: Number(btcPriceAtTx.toFixed(2)),
      note,
      isDuplicate,
    });
  }

  return {
    format,
    rows,
    validNonDuplicateRows: rows.filter((r) => !r.isDuplicate),
    duplicateRows: rows.filter((r) => r.isDuplicate),
    errors,
  };
}

export function generateSampleCsv(): string {
  return [
    'symbol,quantity,avg_buy_price_usd,executed_at,btc_price_at_tx,notes',
    'BTC,0.15,62500.00,2026-01-15,62500.00,Existujúca BTC pozícia',
    'SOL,12.5,142.50,2026-02-01,68000.00,Nákup SOL na Jupiter',
  ].join('\n');
}

export function generateSampleJson(): string {
  return JSON.stringify(
    {
      holdings: [
        {
          symbol: 'BTC',
          quantity: 0.15,
          avg_buy_price_usd: 62500,
          executed_at: '2026-01-15',
          btc_price_at_tx: 62500,
          notes: 'Existujúca BTC pozícia',
        },
        {
          symbol: 'SOL',
          quantity: 12.5,
          avg_buy_price_usd: 142.5,
          executed_at: '2026-02-01',
          btc_price_at_tx: 68000,
          notes: 'Nákup SOL na Jupiter',
        },
      ],
    },
    null,
    2,
  );
}
