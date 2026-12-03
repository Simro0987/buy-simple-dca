import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { AssetNetwork as NetworkId } from '@/lib/advisorAssets';

interface CopyPillProps {
  /** Plain dot-decimal string (or exact payload) written to clipboard */
  valueToCopy: string;
  label: string;
  copiedLabel?: string;
  ariaLabel?: string;
  className?: string;
  size?: 'xs' | 'sm';
}

export function CopyPill({
  valueToCopy,
  label,
  copiedLabel = '✓ Skopírované',
  ariaLabel,
  className = '',
  size = 'xs',
}: CopyPillProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(valueToCopy);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const sizeClass =
    size === 'sm'
      ? 'px-2.5 py-1.5 text-[11px] gap-1.5'
      : 'px-2 py-1 text-[10px] gap-1';

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={ariaLabel ?? `${label}: ${valueToCopy}`}
      data-copy-value={valueToCopy}
      className={`inline-flex items-center justify-center rounded-full border font-medium transition-all duration-150 select-none ${sizeClass} ${
        copied
          ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.22)]'
          : 'bg-white/[0.06] hover:bg-emerald-500/15 border-white/10 hover:border-emerald-400/35 text-zinc-200 hover:text-emerald-200'
      } ${className}`}
    >
      {copied ? (
        <Check className="w-3 h-3 text-emerald-400 shrink-0" />
      ) : (
        <Copy className="w-3 h-3 text-zinc-400 shrink-0" />
      )}
      <span className="truncate">{copied ? copiedLabel : label}</span>
    </button>
  );
}

const NETWORK_STYLE_MAP: Record<
  NetworkId,
  { label: string; shortLabel: string; dotClass: string; badgeClass: string }
> = {
  ARBITRUM: {
    label: 'Arbitrum One',
    shortLabel: 'Arbitrum One',
    dotClass: 'bg-sky-400',
    badgeClass: 'bg-sky-400/10 text-sky-300 border-sky-400/25',
  },
  SOLANA: {
    label: 'Solana',
    shortLabel: 'Solana',
    dotClass: 'bg-purple-400',
    badgeClass: 'bg-purple-500/12 text-purple-300 border-purple-400/25',
  },
  HYPEREVM: {
    label: 'HyperEVM',
    shortLabel: 'HyperEVM',
    dotClass: 'bg-emerald-400',
    badgeClass: 'bg-emerald-500/12 text-emerald-300 border-emerald-400/25',
  },
  NEAR: {
    label: 'NEAR',
    shortLabel: 'NEAR',
    dotClass: 'bg-amber-400',
    badgeClass: 'bg-amber-500/12 text-amber-300 border-amber-400/25',
  },
};

export function NetworkBadge({
  network,
  className = '',
}: {
  network: NetworkId;
  className?: string;
}) {
  const meta = NETWORK_STYLE_MAP[network] ?? NETWORK_STYLE_MAP.ARBITRUM;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium tracking-tight shrink-0 ${meta.badgeClass} ${className}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${meta.dotClass}`} />
      <span>{meta.shortLabel}</span>
    </span>
  );
}

/** Formats a numeric value using dot-decimal notation for 1-click exchange / DeFi pasting. */
export function formatDotDecimal(val: number, decimals = 2): string {
  if (!Number.isFinite(val)) return '0';
  return val.toFixed(decimals);
}
