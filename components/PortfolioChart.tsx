"use client";

import { motion } from "framer-motion";
import { useMemo } from "react";
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { PriceSkeleton } from "@/components/ui/PriceSkeleton";
import { formatUsd } from "@/lib/data";
import {
  generatePortfolioHistory,
  type PortfolioHistoryPoint,
} from "@/lib/chartData";
import { HEAT, glassPanel, hexToRgba, pnlTextStyle } from "@/lib/theme";

interface ChartTooltipProps {
  active?: boolean;
  payload?: { payload: PortfolioHistoryPoint }[];
}

function ChartTooltip({ active, payload }: ChartTooltipProps) {
  if (!active || !payload?.length) return null;

  const point = payload[0].payload;

  return (
    <div className={`${glassPanel} rounded-2xl px-4 py-3 shadow-xl`}>
      <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
        {point.label}
      </p>
      <p
        className="num mt-0.5 text-lg font-bold tracking-tight"
        style={pnlTextStyle(1)}
      >
        {formatUsd(point.value)}
      </p>
    </div>
  );
}

interface PortfolioChartProps {
  endValue?: number;
  loading?: boolean;
}

export function PortfolioChart({
  endValue = 5747.87,
  loading = false,
}: PortfolioChartProps) {
  const chartData = useMemo(
    () => generatePortfolioHistory(3000, endValue),
    [endValue],
  );

  const percentChange = useMemo(() => {
    const start = chartData[0]?.value ?? 3000;
    if (!start) return 0;
    return ((endValue - start) / start) * 100;
  }, [chartData, endValue]);

  const changeStyle = pnlTextStyle(percentChange);

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, delay: 0.08, ease: "easeOut" }}
      className={`${glassPanel} p-4`}
    >
      <div className="mb-3 flex items-center justify-between px-1">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-zinc-600">
            Performance
          </p>
          <p className="text-sm font-medium text-zinc-400">30-day history</p>
        </div>
        <span
          className="num rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide"
          style={{
            ...changeStyle,
            borderColor: hexToRgba(percentChange >= 0 ? HEAT.green : HEAT.blood, 0.3),
            background: hexToRgba(percentChange >= 0 ? HEAT.green : HEAT.blood, 0.1),
          }}
        >
          {loading ? (
            <PriceSkeleton className="inline-block h-3 w-12" />
          ) : (
            `${percentChange >= 0 ? "+" : ""}${percentChange.toFixed(1)}%`
          )}
        </span>
      </div>

      <div className="relative h-48 w-full">
        {loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-oled/60 backdrop-blur-[1px]">
            <PriceSkeleton className="h-40 w-full rounded-2xl" />
          </div>
        )}
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={chartData}
            margin={{ top: 8, right: 4, left: 4, bottom: 0 }}
          >
            <defs>
              <linearGradient id="portfolioGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={HEAT.green} stopOpacity={0.35} />
                <stop offset="60%" stopColor={HEAT.green} stopOpacity={0.08} />
                <stop offset="100%" stopColor="#000000" stopOpacity={0} />
              </linearGradient>
              <filter id="glow">
                <feGaussianBlur stdDeviation="2" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            <Tooltip
              content={<ChartTooltip />}
              cursor={{
                stroke: hexToRgba(HEAT.green, 0.25),
                strokeWidth: 1,
                strokeDasharray: "4 4",
              }}
            />

            <Area
              type="monotone"
              dataKey="value"
              stroke={HEAT.green}
              strokeWidth={2.5}
              fill="url(#portfolioGradient)"
              filter="url(#glow)"
              dot={false}
              activeDot={{
                r: 5,
                fill: HEAT.green,
                stroke: "#000000",
                strokeWidth: 2,
              }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </motion.section>
  );
}
