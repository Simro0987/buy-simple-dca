"use client";

import { motion } from "framer-motion";
import { formatUsd } from "@/lib/data";
import {
  formatYieldBalance,
  yieldTokens,
} from "@/lib/yieldTokensData";
import {
  interactiveRow,
  listContainerVariants,
  listItemVariants,
} from "@/lib/motion";
import { glassPanel, pnlTextStyle } from "@/lib/theme";

export function YieldTokensList() {
  return (
    <motion.section
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
      className="space-y-3"
    >
      <h2 className="px-1 text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">
        Yield Tokeny
      </h2>

      <motion.div
        variants={listContainerVariants}
        initial="hidden"
        animate="show"
        className={`${glassPanel} overflow-hidden`}
      >
        {yieldTokens.map((token, index) => {
          const hasHistory = token.balance > 0 && token.totalSpent > 0;
          const pnlStyle = pnlTextStyle(token.pnlUsd);

          return (
            <motion.div
              key={token.symbol}
              variants={listItemVariants}
              {...interactiveRow}
              className={`flex items-center gap-4 px-4 py-4 ${
                index < yieldTokens.length - 1
                  ? "border-b border-white/5"
                  : ""
              }`}
            >
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ring-2 ${token.ring} ${token.accent}`}
              >
                <span className="text-xs font-bold text-white">
                  {token.symbol.slice(0, 1)}
                </span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-white">{token.symbol}</p>
                  <span className="rounded-full border border-neon-profit/20 bg-neon-profit/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-neon-profit">
                    EARNING
                  </span>
                </div>
                <p className="num mt-0.5 text-sm text-zinc-500">
                  {formatYieldBalance(token.balance, token.symbol)}
                </p>
              </div>

              <div className="text-right">
                <p className="num font-semibold text-white">
                  {formatUsd(token.usdValue)}
                </p>
                {hasHistory ? (
                  <p className="num mt-1 text-xs font-medium" style={pnlStyle}>
                    {token.pnlUsd >= 0 ? "+" : "-"}
                    {formatUsd(Math.abs(token.pnlUsd))}{" "}
                    {token.pnlUsd >= 0 ? "+" : "-"}
                    {Math.abs(token.roiPercent).toFixed(1)}%
                  </p>
                ) : (
                  <p className="num mt-1 text-xs font-medium text-heat-grey">
                    +$0.00 +0.0%
                  </p>
                )}
              </div>
            </motion.div>
          );
        })}
      </motion.div>
    </motion.section>
  );
}
