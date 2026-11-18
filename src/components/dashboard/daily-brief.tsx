"use client";

import { ArrowUpRight, CalendarClock, ChevronDown, Filter, Inbox, Lightbulb, Sparkles, TrendingUp, UserRound, X } from "lucide-react";
import { useSyncExternalStore } from "react";
import type { DashboardDigest, DigestItem } from "@/lib/dashboard/digest";
import { getSafeResultHref } from "@/components/dashboard/command-bar";
import type { DashboardMode } from "@/lib/dashboard/types";

const icons: Record<DigestItem["kind"], typeof Sparkles> = {
  deadline: CalendarClock, interview: CalendarClock, assessment: CalendarClock, follow_up: TrendingUp, intro: UserRound,
  role: Sparkles, set_aside: Filter, inbox: Inbox, bottleneck: TrendingUp, stale: TrendingUp, lead: UserRound, pipeline: TrendingUp, offer: Sparkles,
};
// Hiding lasts for the rest of the day in this browser; tomorrow's brief appears again.
const storageKey = (generatedAt: string) => `placement:brief-hidden:${generatedAt.slice(0, 10)}`;
function readHidden(key: string) { try { return window.localStorage.getItem(key) === "1"; } catch { return false; } }
const listeners = new Set<() => void>();
function writeHidden(key: string, hidden: boolean) {
  try { if (hidden) window.localStorage.setItem(key, "1"); else window.localStorage.removeItem(key); } catch { /* Storage can be unavailable. */ }
  memory.set(key, hidden);
  listeners.forEach((listener) => listener());
}
// Remembers the choice for this page even where storage is blocked.
const memory = new Map<string, boolean>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function DailyBrief({ digest, mode, onAsk }: { digest: DashboardDigest | undefined; mode: DashboardMode; onAsk(text: string, jobId?: string): void }) {
  const key = digest ? storageKey(digest.generatedAt) : "";
  const hidden = useSyncExternalStore(subscribe, () => !!key && (memory.get(key) ?? readHidden(key)), () => false);
  if (!digest?.items.length) return null;
  const toggle = (value: boolean) => writeHidden(key, value);
  if (hidden) return <button type="button" className="daily-brief-restore text-action" onClick={() => toggle(false)}><Lightbulb size={15} aria-hidden="true" />Show today’s brief ({digest.items.length})<ChevronDown size={14} aria-hidden="true" /></button>;
  return <section className="daily-brief" aria-labelledby="daily-brief-title">
    <div className="daily-brief-heading">
      <h2 id="daily-brief-title"><Lightbulb size={18} aria-hidden="true" />Today’s brief</h2>
      <span className="daily-brief-note">{mode === "demo" ? "From fictional records" : "From your saved records"}</span>
      <button type="button" className="daily-brief-hide" aria-label="Hide today’s brief" onClick={() => toggle(true)}><X size={16} aria-hidden="true" /></button>
    </div>
    <ul className="daily-brief-items">{digest.items.map((item) => {
      const Icon = icons[item.kind];
      const href = item.href?.startsWith("#") || item.href?.startsWith("/dashboard/") ? item.href : getSafeResultHref(item.href, mode);
      const external = !!href && !href.startsWith("#") && !href.startsWith("/");
      return <li key={item.id} className="daily-brief-item" data-kind={item.kind}>
        <Icon size={17} className="daily-brief-icon" aria-hidden="true" />
        <div className="daily-brief-text"><p className="daily-brief-title">{item.title}</p><p className="daily-brief-detail">{item.detail}</p></div>
        {item.prompt ? <button type="button" className="daily-brief-action" onClick={() => onAsk(item.prompt!, item.jobId)}>{item.kind === "role" ? "Tailor CV" : "Ask assistant"}<ArrowUpRight size={14} aria-hidden="true" /></button>
          : href ? <a className="daily-brief-action" href={href} {...(external ? { target: href.startsWith("mailto:") ? undefined : "_blank", rel: "noopener noreferrer" } : {})}>{href.startsWith("mailto:") ? "Email" : external ? "View profile" : "Open"}<ArrowUpRight size={14} aria-hidden="true" /></a> : null}
      </li>;
    })}</ul>
  </section>;
}
