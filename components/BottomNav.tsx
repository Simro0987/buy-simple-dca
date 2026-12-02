"use client";

import { motion } from "framer-motion";
import { Home, Newspaper, PieChart, Repeat } from "lucide-react";
import { interactiveButton } from "@/lib/motion";
import { HEAT } from "@/lib/theme";

export type Tab = "home" | "news" | "portfolio" | "dca";

interface BottomNavProps {
  activeTab: Tab;
  onTabChange: (tab: Tab) => void;
}

const tabs: { id: Tab; label: string; icon: typeof Home }[] = [
  { id: "home", label: "Domov", icon: Home },
  { id: "news", label: "Noviny", icon: Newspaper },
  { id: "portfolio", label: "Portfólio", icon: PieChart },
  { id: "dca", label: "DCA", icon: Repeat },
];

export function BottomNav({ activeTab, onTabChange }: BottomNavProps) {
  return (
    <motion.nav
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.3, ease: "easeOut" }}
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div className="glass-nav pointer-events-auto mx-auto flex max-w-lg items-center justify-around rounded-3xl px-2 py-2.5">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTab;
          const Icon = tab.icon;

          return (
            <motion.button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              {...interactiveButton}
              className="group relative flex flex-col items-center gap-1 px-4 py-1"
              aria-current={isActive ? "page" : undefined}
            >
              {isActive && (
                <span
                  className="absolute -top-2.5 h-1 w-8 rounded-full"
                  style={{
                    background: HEAT.green,
                    boxShadow: `0 0 14px ${HEAT.green}`,
                  }}
                />
              )}
              <Icon
                className={`h-5 w-5 transition-colors ${
                  isActive
                    ? "nav-active"
                    : "nav-inactive group-hover:text-zinc-300"
                }`}
                strokeWidth={isActive ? 2.5 : 2}
              />
              <span
                className={`text-[10px] font-medium ${
                  isActive ? "nav-active-label" : "nav-inactive"
                }`}
              >
                {tab.label}
              </span>
            </motion.button>
          );
        })}
      </div>
    </motion.nav>
  );
}
