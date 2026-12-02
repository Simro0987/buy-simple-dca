import type { ReactNode } from "react";

/** Root OLED terminal shell. Tokens live in globals.css `:root`. */
export function ThemeRoot({ children }: { children: ReactNode }) {
  return (
    <div data-theme="oled-terminal" className="min-h-full bg-oled text-zinc-100">
      {children}
    </div>
  );
}
