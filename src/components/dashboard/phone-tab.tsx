"use client";

import { createContext, useContext, type ReactNode } from "react";

/** The bottom tab picked on a phone. `null` means show every section (no tab bar in use). */
export const PhoneTabContext = createContext<string | null>(null);

/**
 * Groups dashboard sections under a phone tab. On wider screens the wrapper is invisible to
 * layout (`display: contents`) and everything shows; on a phone only the active tab's groups do.
 */
export function PhoneTab({ tab, children }: { tab: string | readonly string[]; children: ReactNode }) {
  const active = useContext(PhoneTabContext);
  const tabs: readonly string[] = typeof tab === "string" ? [tab] : tab;
  return <div className="phone-tab" data-tab={tabs.join(" ")} data-hidden={active !== null && !tabs.includes(active) ? "true" : undefined}>{children}</div>;
}
