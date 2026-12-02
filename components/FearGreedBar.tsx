"use client";

import { heatTextStyle, RSI_INVERSE_GRADIENT } from "@/lib/theme";

interface FearGreedBarProps {
  value: number;
  label: string;
}

export function FearGreedBar({ value, label }: FearGreedBarProps) {
  const tone = heatTextStyle(value, "inverse");

  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
            Fear & Greed Index
          </p>
          <p className="num mt-1 text-2xl font-bold text-white">
            <span style={tone}>{value}</span>
            <span className="text-base font-normal text-zinc-500">/100</span>
          </p>
        </div>
        <span
          className="rounded-full border px-3 py-1 text-xs font-semibold"
          style={{
            ...tone,
            borderColor: tone.color,
            background: `${tone.color}1A`,
          }}
        >
          {label}
        </span>
      </div>

      <div className="relative h-2 overflow-hidden rounded-full bg-white/[0.06]">
        <div
          className="absolute inset-y-0 left-0 w-full rounded-full"
          style={{ background: RSI_INVERSE_GRADIENT }}
        />
        <div
          className="absolute top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border-2 border-white bg-oled shadow-[0_0_12px_rgba(255,255,255,0.4)]"
          style={{ left: `calc(${value}% - 8px)` }}
        />
      </div>

      <div className="flex justify-between text-[10px] font-medium uppercase tracking-wider text-zinc-600">
        <span>Extreme Fear</span>
        <span>Neutral</span>
        <span>Extreme Greed</span>
      </div>
    </div>
  );
}
