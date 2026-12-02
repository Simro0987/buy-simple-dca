"use client";

import { motion } from "framer-motion";
import { Plus } from "lucide-react";
import { interactiveButton } from "@/lib/motion";
import { glassPanel } from "@/lib/theme";

interface AddAssetButtonProps {
  onClick: () => void;
}

export function AddAssetButton({ onClick }: AddAssetButtonProps) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      {...interactiveButton}
      className={`group flex w-full items-center justify-center gap-2 ${glassPanel} rounded-2xl px-4 py-3.5 text-sm font-semibold text-zinc-300 transition-colors hover:border-neon-profit/30 hover:text-neon-profit`}
    >
      <Plus className="h-4 w-4 transition group-hover:scale-110" />
      Pridať aktívum
    </motion.button>
  );
}
