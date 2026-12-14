import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { listAdapters, getAdapter } from '@/lib/execution/registry';
import { DEFAULT_DEX, deeplinksForToken, resolveDeepLink } from '@/lib/execution/deeplinks';
import { holdingLabel, resolveOrderToken } from '@/lib/execution/tokens';
import { writeExecSettings } from '@/lib/execution/settings';
import { hasStoredKey } from '@/lib/execution/keyVault';
import { HL_AGENT_KEY_ID } from '@/lib/execution/adapters/hyperliquid.adapter';
import { LIGHTER_API_KEY_ID } from '@/lib/execution/adapters/lighter.adapter';
import { LIGHTER_SIGNING_AVAILABLE, LIGHTER_SIGNING_STATUS_SK } from '@/lib/execution/lighterSpot';
import type { ExecutionProvider, OrderKind } from '@/lib/execution/types';
import { useExecSettings } from './useExecSettings';
import { ApiConfirmModal, type ApiOrderDraft, type JournalTrade } from './ApiConfirmModal';

const KEY_ID: Record<string, string> = { hyperliquid: HL_AGENT_KEY_ID, lighter: LIGHTER_API_KEY_ID };

function apiSupportsToken(p: ExecutionProvider, tokenSymbol: string, token: ReturnType<typeof resolveOrderToken>): boolean {
  if (!token) return false;
  // API pairs are keyed by the exchange base; supportedSpotPairs lists the app tokens via holdToken/base
  const bases = p.supportedSpotPairs().map((s) => s.base);
  if (p.id === 'hyperliquid') return ['HYPE', 'BTC', 'WBTC', 'wstETH', 'SOL', 'JitoSOL', 'PAXG', 'GLDx'].includes(tokenSymbol) || bases.includes(token.symbol);
  if (p.id === 'lighter') return ['wstETH', 'UNI', 'PAXG', 'GLDx'].includes(tokenSymbol);
  return bases.includes(token.symbol);
}

export interface OrderExecProps {
  symbol: string;
  network: string;
  redirectedToSusds?: boolean;
  marketUsd: number;
  limitUsd: number;
  limitPriceUsd: number | null;
  onJournal?: (t: JournalTrade) => Promise<void> | void;
  compact?: boolean;
}

/** Phase 9 — per buy order: long-term holding target + compact venue switcher + deep link / API buy. */
export function OrderExecutionBlock({ symbol, network, redirectedToSusds = false, marketUsd, limitUsd, limitPriceUsd, onJournal, compact = false }: OrderExecProps) {
  const settings = useExecSettings();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ApiOrderDraft | null>(null);
  const token = resolveOrderToken(symbol, network, redirectedToSusds);
  if (!token) return null;
  const adapters = listAdapters();
  const dexes = deeplinksForToken(adapters, token);
  const apis = adapters.filter((p) => p.mode === 'api' && apiSupportsToken(p, redirectedToSusds ? 'sUSDS' : symbol, token));
  const options = [...dexes, ...apis];
  const def = settings.defaultDex[token.network] ?? DEFAULT_DEX[token.network];
  const chosenId = settings.tokenVenue[symbol] ?? def;
  const chosen = options.find((o) => o.id === chosenId) ?? options.find((o) => o.id === def) ?? dexes[0];
  if (!chosen) return null;

  const hasLimit = limitUsd > 0 && !!limitPriceUsd;
  const isApi = chosen.mode === 'api';
  const keyMissing = isApi && chosen.requiresKey && !hasStoredKey(KEY_ID[chosen.id] ?? chosen.id);
  const lighterBlocked = chosen.id === 'lighter' && !LIGHTER_SIGNING_AVAILABLE && !settings.dryRun;
  const apiUsable = isApi && !keyMissing && !lighterBlocked;

  const marketLink = resolveDeepLink(adapters, isApi ? def : chosen.id, { token, kind: 'MARKET', amountUsd: marketUsd });
  const limitLink = hasLimit ? resolveDeepLink(adapters, isApi ? def : chosen.id, { token, kind: 'LIMIT_7D', amountUsd: limitUsd, limitPriceUsd }) : null;

  const openApi = (kind: OrderKind) => setDraft({ providerId: chosen.id, token, orderSymbol: redirectedToSusds ? 'sUSDS' : symbol, kind, amountUsd: kind === 'MARKET' ? marketUsd : limitUsd, limitPriceUsd: kind === 'LIMIT_7D' ? limitPriceUsd : null });

  const linkBtn = (href: string | null | undefined, label: string, tag?: string) =>
    href ? (
      <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] text-zinc-200 max-w-full">
        <ExternalLink className="w-3 h-3 shrink-0" /> <span className="truncate">{label}</span>
        {tag && <span className="text-[9px] px-1 rounded bg-amber-400/15 text-amber-200 border border-amber-400/40">{tag}</span>}
      </a>
    ) : null;

  return (
    <div data-testid={`exec-block-${symbol}`} className={compact ? 'pt-1 space-y-1 min-w-0' : 'rounded-xl border border-white/[0.06] bg-black/20 px-2.5 py-2 space-y-1.5 min-w-0'}>
      <p className="text-[10px] text-zinc-400 break-words">{holdingLabel(token, redirectedToSusds ? 'sUSDS' : symbol)}</p>
      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
        <div className="relative min-w-0 max-w-full">
          <button
            type="button"
            data-testid={`venue-switcher-${symbol}`}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[10px] font-semibold text-emerald-200 max-w-full"
          >
            <span className="truncate">
              {isApi ? '⚡' : '↗'} {chosen.name}
            </span>
            <span aria-hidden>▾</span>
          </button>
          {open && (
            <div role="listbox" className="absolute z-20 mt-1 left-0 min-w-[170px] max-w-[260px] rounded-lg border border-white/10 bg-[#0F131A] p-1 shadow-xl">
              {options.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  role="option"
                  aria-selected={o.id === chosen.id}
                  onClick={() => {
                    writeExecSettings({ tokenVenue: { ...settings.tokenVenue, [symbol]: o.id } });
                    setOpen(false);
                  }}
                  className={`w-full text-left rounded-md px-2 py-1 text-[10px] flex items-center justify-between gap-2 ${o.id === chosen.id ? 'bg-white/[0.08] text-white' : 'text-zinc-300'}`}
                >
                  <span className="truncate">
                    {o.mode === 'api' ? '⚡' : '↗'} {o.name}
                  </span>
                  <span className="text-[9px] text-zinc-500 shrink-0">{o.mode === 'api' ? 'API' : o.supportsLimit ? 'M+L' : 'Market'}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {isApi && keyMissing && <span className="text-[9px] px-1.5 py-0.5 rounded border border-amber-400/40 bg-amber-400/10 text-amber-200">Chýba kľúč → Deep Link</span>}
        {chosen.id === 'lighter' && !LIGHTER_SIGNING_AVAILABLE && <span className="text-[9px] px-1.5 py-0.5 rounded border border-zinc-500/40 text-zinc-300">Lighter: len Read-Only</span>}
      </div>
      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
        {apiUsable && marketUsd > 0 && (
          <button type="button" data-testid={`api-buy-${symbol}`} onClick={() => openApi('MARKET')} className="rounded-md bg-emerald-500 px-2 py-1 text-[10px] font-semibold text-[#05080A]">
            ⚡ Kúpiť cez API · Market
          </button>
        )}
        {apiUsable && hasLimit && chosen.supportsLimit && (
          <button type="button" onClick={() => openApi('LIMIT_7D')} className="rounded-md border border-amber-400/40 bg-amber-400/10 px-2 py-1 text-[10px] font-semibold text-amber-200">
            ⚡ Kúpiť cez API · 7D Limit
          </button>
        )}
        {(!apiUsable || marketUsd <= 0) && marketUsd > 0 && linkBtn(marketLink?.link.url, `Market · ${marketLink?.provider.name ?? ''}`)}
        {marketUsd <= 0 && hasLimit && null}
        {hasLimit &&
          (!apiUsable || !chosen.supportsLimit) &&
          (limitLink?.limitFallback
            ? linkBtn(limitLink.limitFallback.link.url, `7D Limit · ${limitLink.limitFallback.provider.name}`, 'Len Market')
            : linkBtn(limitLink?.link.url, `7D Limit · ${limitLink?.provider.name ?? ''}`))}
        {apiUsable && hasLimit && limitLink && linkBtn(limitLink.limitFallback ? limitLink.limitFallback.link.url : limitLink.link.url, `7D Limit · ${(limitLink.limitFallback ?? limitLink).provider.name}`, limitLink.limitFallback ? 'Len Market' : undefined)}
      </div>
      {chosen.id === 'lighter' && <p className="text-[9px] text-zinc-500 leading-snug break-words">{LIGHTER_SIGNING_STATUS_SK}</p>}
      {isApi && keyMissing && (
        <p className="text-[9px] text-zinc-500 leading-snug break-words">Kľúč pridáš v Nastaveniach → Exekúcia &amp; Burzy (iba Trade-Only kľúč bez práva výberu).</p>
      )}
      <ApiConfirmModal draft={draft} settings={settings} onClose={() => setDraft(null)} onJournal={onJournal} />
    </div>
  );
}
