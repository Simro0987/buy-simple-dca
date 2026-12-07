import type { ApyTag } from '@/lib/phase1/apy';
import { fmtPct } from '@/lib/phase1/format';

/** Live APY tag + 14D ATR → LMT discount % for an asset card. */
export function AssetLiveTags({ apy, lmtPct }: { apy?: ApyTag & { lastKnown?: boolean }; lmtPct: number | null }) {
  if (!apy && lmtPct === null) return null;
  return (
    <div className="flex flex-wrap gap-1.5 pt-0.5">
      {apy && (
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-500/12 text-teal-300 border border-teal-500/28">
          APY {fmtPct(apy.apyPct, 2)}
          {apy.lastKnown ? ' · posledná známa' : ''}
        </span>
      )}
      {lmtPct !== null && (
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/25">
          LMT zľava {fmtPct(lmtPct, 2)}
        </span>
      )}
    </div>
  );
}
