"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, SlidersHorizontal, X } from "lucide-react";
import { careerPreferencesSchema, emptyPreferences, hasPreferences, workPolicyLabel, type CareerPreferences } from "@/lib/preferences/schema";
import type { AskAssistant } from "@/components/dashboard/shared";
import type { DashboardMode } from "@/lib/dashboard/types";
import styles from "./preferences-panel.module.css";

type ListKey = "locations" | "roles" | "avoidKeywords" | "avoidCompanies";
const groups: { key: ListKey | "workPolicies"; label: string; avoid?: boolean }[] = [
  { key: "roles", label: "Looking for" }, { key: "locations", label: "Cities" }, { key: "workPolicies", label: "Work style" },
  { key: "avoidKeywords", label: "Dealbreakers", avoid: true }, { key: "avoidCompanies", label: "Not interested in", avoid: true },
];

/** What the student wants next. Edited in plain words through the assistant, or by removing a chip. */
export function PreferencesPanel({ preferences, mode, onAsk }: { preferences: CareerPreferences | undefined; mode: DashboardMode; onAsk: AskAssistant }) {
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const value = preferences ?? emptyPreferences();
  const editable = mode === "live";

  async function remove(key: ListKey | "workPolicies", item: string) {
    if (!editable || saving) return;
    const next = careerPreferencesSchema.parse({ ...value, [key]: (value[key] as string[]).filter((entry) => entry !== item) });
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/workspace/preferences", { method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ preferences: next }) });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error?.message ?? "Your preference could not be removed. Retry.");
      router.refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Your preference could not be removed. Retry."); }
    finally { setSaving(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    onAsk(text);
    setDraft("");
  }

  return <section className={styles.panel} aria-labelledby="preferences-title" aria-busy={saving}>
    <div className={styles.heading}>
      <h3 id="preferences-title"><SlidersHorizontal aria-hidden="true" />What you want next</h3>
      {mode === "demo" && <span className={styles.note}>Sample preferences</span>}
    </div>
    {hasPreferences(value) ? <dl className={styles.groups}>{groups.map(({ key, label, avoid }) => {
      const items = value[key] as string[];
      if (!items.length) return null;
      return <div key={key} className={styles.group}><dt>{label}</dt><dd>{items.map((item) => <span key={item} className={avoid ? `${styles.chip} ${styles.avoid}` : styles.chip}>
        {key === "workPolicies" ? workPolicyLabel[item as keyof typeof workPolicyLabel] : item}
        {editable && <button type="button" onClick={() => void remove(key, item)} disabled={saving} aria-label={`Remove ${item} from ${label.toLowerCase()}`}><X aria-hidden="true" /></button>}
      </span>)}</dd></div>;
    })}</dl> : <p className={styles.empty}>Tell me the cities, kind of role and work style you want, and anything that rules a role out. Openings and your morning matches will follow it.</p>}
    <form className={styles.ask} onSubmit={submit}>
      <label className="sr-only" htmlFor="preferences-input">Tell the assistant what you want</label>
      <input id="preferences-input" value={draft} maxLength={400} onChange={(event) => setDraft(event.target.value)} placeholder="e.g. Only remote or Bengaluru, no sales roles, avoid service bonds" />
      <button type="submit" className="subtle-button" disabled={!draft.trim()}>Update<ArrowUpRight aria-hidden="true" /></button>
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
