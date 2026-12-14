import { useMemo } from 'react';
import type { Advisor, usePhase1 } from '@/components/phase1/usePhase1';
import type { usePhase8 } from '@/components/phase8/usePhase8';
import { auditLeverage, buildExportBundle, exportBundleToCsv, stressTest, type StressBox } from '@/lib/phase10/journalAudit';
import { fmtUsd } from '@/lib/phase1/format';

const LEV_TYPES = new Set(['DEFI_LEVERAGE', 'AAVE_BOOST', 'AAVE_REPAY']);

function download(name: string, text: string, type: string) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type P1 = ReturnType<typeof usePhase1>;
const KEYS = ['WBTC', 'wstETH', 'JitoSOL'] as const;

/** Collateral quantity from telemetry: collateral USD / liquidation-price relationship is not available, so derive from on-chain position inputs. */
function priceQty(k: (typeof KEYS)[number], p1: P1): number {
  return p1.levBoxInputs[k]?.collateralQty ?? 0;
}
function livePrice(k: (typeof KEYS)[number], p1: P1): number | null {
  return p1.levBoxInputs[k]?.priceUsd ?? null;
}

export function computeStress(advisor: Advisor, p1: P1, p8: ReturnType<typeof usePhase8>) {
  const boxes: StressBox[] = KEYS.map((k) => {
    const d = p1.leverageDca?.[k];
    const box = p1.leverageBoxes[k];
    return {
      key: k,
      collateralQty: 0,
      collateralUsd: box.telemetry?.collateralUsd ?? d?.collateralUsd ?? 0,
      debtUsd: box.telemetry?.debtUsd ?? 0,
      ltPct: d?.ltPct ?? box.spec.liqThresholdPct,
      repayTriggerPct: d?.automation?.repayTriggerPct ?? box.spec.repayTriggerLtvPct,
      repayTargetPct: d?.automation?.repayTargetPct ?? 250,
      automationAvailable: d?.automation?.available ?? false,
    };
  });
  const holdings: Array<{ asset: 'BTC' | 'ETH' | 'SOL'; usd: number }> = [];
  for (const h of advisor.portfolio.dcaHoldings) {
    const s = h.asset.symbol;
    if (s === 'BTC') holdings.push({ asset: 'BTC', usd: h.valueUsd });
    else if (s === 'wstETH') holdings.push({ asset: 'ETH', usd: h.valueUsd });
    else if (s === 'SOL') holdings.push({ asset: 'SOL', usd: h.valueUsd });
  }
  const debt = boxes.reduce((s, b) => s + b.debtUsd, 0);
  return stressTest({ netWorthUsd: p8.totals.total - debt, holdings, boxes });
}

/** Phase 10 — one-line crisis stress test on the DeFi card. */
export function StressTestLine({ advisor, p1, p8 }: { advisor: Advisor; p1: P1; p8: ReturnType<typeof usePhase8> }) {
  const stress = useMemo(() => computeStress(advisor, p1, p8), [advisor, p1, p8]);
  return (
    <p data-testid="defi-stress-line" className="text-[10px] text-zinc-300 break-words tabular mt-1.5">
      <span className="font-bold tracking-wider text-zinc-500">STRES </span>
      {stress.lineSk}
    </p>
  );
}

/** Phase 10 — Denník: leverage audit, stress test line, JSON + CSV backup export. */
export function JournalPhase10({ advisor, p1, p8 }: { advisor: Advisor; p1: ReturnType<typeof usePhase1>; p8: ReturnType<typeof usePhase8> }) {
  const txs = advisor.transactions;
  const audits = useMemo(() => {
    const levTx = txs.filter((t) => LEV_TYPES.has(t.tx_type));
    const first = levTx.map((t) => Date.parse(t.created_at)).filter((x) => Number.isFinite(x)).sort((a, b) => a - b)[0];
    const daysOpen = first ? (Date.now() - first) / 86400000 : null;
    const wacb = (sym: string) => advisor.portfolio.dcaHoldings.find((h) => h.asset.symbol === sym)?.avgCostUsd ?? null;
    return (['WBTC', 'wstETH', 'JitoSOL'] as const).map((k) => {
      const d = p1.leverageDca?.[k];
      const box = p1.leverageBoxes[k];
      const debt = box.telemetry?.debtUsd ?? 0;
      const px = priceQty(k, p1) > 0 ? livePrice(k, p1) : null;
      const priceUsd = priceQty(k, p1) > 0 ? livePrice(k, p1) : null;
      return auditLeverage({
        key: k,
        collateralQty: priceQty(k, p1),
        debtUsd: debt,
        priceUsd: px && Number.isFinite(px) ? px : null,
        wacbUsd: wacb(k === 'WBTC' ? 'BTC' : k === 'wstETH' ? 'wstETH' : 'SOL'),
        borrowApyPct: k === 'JitoSOL' ? (p1.kaminoBorrow?.borrowApyPct ?? null) : (advisor.leverage.aaveUsdcBorrowApy ?? null),
        daysOpen,
        executions: Math.max(1, levTx.length),
      });
    });
  }, [txs, advisor.portfolio.dcaHoldings, advisor.leverage.aaveUsdcBorrowApy, p1]);

  const stress = useMemo(() => computeStress(advisor, p1, p8), [advisor, p1, p8]);

  const exportBoth = () => {
    const bundle = buildExportBundle(localStorage, {
      transactions: txs,
      wacb: advisor.portfolio.dcaHoldings.map((h) => ({ symbol: h.asset.symbol, quantity: h.quantity, avgCostUsd: h.avgCostUsd ?? null })),
    });
    const stamp = new Date().toISOString().slice(0, 10);
    download(`buy-simple-dca-backup-${stamp}.json`, JSON.stringify(bundle, null, 2), 'application/json');
    setTimeout(() => download(`buy-simple-dca-backup-${stamp}.csv`, exportBundleToCsv(bundle), 'text/csv'), 400);
  };

  return (
    <div className="space-y-2.5">
      <section data-testid="leverage-audit" className="oled-card p-3 space-y-1.5 min-w-0">
        <h2 className="text-xs font-semibold text-zinc-100">Pákový audit · páka vs čistý spot</h2>
        {audits.map((a) => (
          <div key={a.key} className="text-[10px] text-zinc-300 break-words tabular">
            <span className="font-semibold text-white">{a.key}</span>{' '}
            {a.ok ? (
              <>
                čistý prínos páky <span className={a.netBenefitUsd! >= 0 ? 'text-emerald-300' : 'text-rose-300'}>{fmtUsd(a.netBenefitUsd!, 2)}</span> · páka {fmtUsd(a.leveragedPnlUsd!, 2)} vs spot {fmtUsd(a.spotEquivalentPnlUsd!, 2)} · úrok {fmtUsd(a.interestUsd!, 2)} · náklady {fmtUsd(a.costsUsd!, 2)}
                <span className="block text-[9px] text-zinc-500">{a.noteSk}</span>
              </>
            ) : (
              a.noteSk
            )}
          </div>
        ))}
      </section>
      <section data-testid="stress-test" className="oled-card p-3 min-w-0">
        <p className="text-[10px] font-bold tracking-wider text-zinc-400">DEFI · KRÍZOVÝ STRES TEST</p>
        <p className="text-[11px] text-zinc-200 break-words tabular">{stress.lineSk}</p>
      </section>
      <section data-testid="export-backup" className="oled-card p-3 space-y-1.5 min-w-0">
        <h2 className="text-xs font-semibold text-zinc-100">Export zálohy</h2>
        <button type="button" data-testid="export-json-csv" onClick={exportBoth} className="rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-semibold text-black">
          Export JSON + CSV
        </button>
        <p className="text-[9px] text-zinc-500">História nákupov, WACB, tézy a nastavenia. Zašifrované API kľúče ani PIN sa nikdy neexportujú.</p>
      </section>
    </div>
  );
}
