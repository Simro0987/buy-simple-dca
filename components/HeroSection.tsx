"use client";

import { motion } from "framer-motion";
import { LiveIndicator } from "@/components/LiveIndicator";
import { PriceSkeleton } from "@/components/ui/PriceSkeleton";
import { formatUsd } from "@/lib/data";
import { glassInset, glassPanel, pnlSurfaceStyle, pnlTextStyle } from "@/lib/theme";

interface HeroSectionProps {
  totalBalance: number;
  totalInvested: number;
  profitLoss: number;
  loading?: boolean;
  isLive?: boolean;
}

export function HeroSection({
  totalBalance,
  totalInvested,
  profitLoss,
  loading = false,
  isLive = false,
}: HeroSectionProps) {
  const pnlSurface = pnlSurfaceStyle(profitLoss);
  const pnlText = pnlTextStyle(profitLoss);

  return (
    <motion.section
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: "easeOut" }}
      className="space-y-6"
    >
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-medium uppercase tracking-[0.2em] text-zinc-500">
            Moje portfólio — USD
          </p>
          <LiveIndicator isLive={isLive} loading={loading} compact />
        </div>
        <h1 className="num text-5xl font-bold tracking-tight text-white sm:text-6xl">
          {loading ? (
            <PriceSkeleton className="h-12 w-56 sm:h-14 sm:w-64" />
          ) : (
            formatUsd(totalBalance)
          )}
        </h1>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className={`${glassInset} p-4`}>
          <p className="text-xs font-medium text-zinc-500">Reálny vklad</p>
          <p className="num mt-1 text-lg font-semibold text-zinc-200">
            {loading ? (
              <PriceSkeleton className="h-6 w-24" />
            ) : (
              formatUsd(totalInvested)
            )}
          </p>
          <p className="mt-1 text-[10px] text-zinc-600">
            Celkovo investované cez DCA
          </p>
        </div>
        <div className={`${glassPanel} rounded-2xl p-4`} style={pnlSurface}>
          <p className="text-xs font-medium text-zinc-500">Zisk / Strata</p>
          <p className="num mt-1 text-lg font-semibold" style={pnlText}>
            {loading ? (
              <PriceSkeleton className="h-6 w-24" />
            ) : (
              formatUsd(profitLoss, { showSign: true })
            )}
          </p>
          <p className="mt-1 text-[10px] text-zinc-600">Nerealizovaný P&L</p>
        </div>
      </div>
    </motion.section>
  );
}
