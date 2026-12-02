"use client";

import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { useEffect } from "react";

export type ToastVariant = "success" | "error";

interface ToastProps {
  message: string;
  visible: boolean;
  variant?: ToastVariant;
  onClose: () => void;
}

export function Toast({
  message,
  visible,
  variant = "success",
  onClose,
}: ToastProps) {
  useEffect(() => {
    if (!visible) return;

    const timer = window.setTimeout(onClose, 2800);
    return () => window.clearTimeout(timer);
  }, [visible, onClose]);

  const isError = variant === "error";
  const Icon = isError ? AlertCircle : CheckCircle2;

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role={isError ? "alert" : "status"}
          aria-live={isError ? "assertive" : "polite"}
          initial={{ opacity: 0, y: 24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 16, scale: 0.96 }}
          transition={{ duration: 0.28, ease: "easeOut" }}
          className={`glass-panel fixed inset-x-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[120] mx-auto flex max-w-lg items-center gap-3 rounded-2xl px-4 py-3 ${
            isError
              ? "border-neon-loss/30 shadow-[0_0_32px_rgba(255,42,109,0.18)]"
              : "border-neon-profit/30 shadow-[0_0_32px_rgba(0,255,163,0.2)]"
          }`}
        >
          <Icon
            className={`h-5 w-5 shrink-0 ${
              isError ? "text-neon-loss" : "text-neon-profit"
            }`}
            aria-hidden="true"
          />
          <p className="text-sm font-semibold text-white">{message}</p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
