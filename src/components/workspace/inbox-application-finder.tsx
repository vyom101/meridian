"use client";

import { useState } from "react";
import { Check, Search } from "lucide-react";
import type { ApplicationSuggestion, SuggestionResult } from "@/lib/gmail/suggest";
import styles from "./gmail-connection-panel.module.css";

const endpoint = "/api/integrations/gmail";
const stageOptions = [["applied", "Applied"], ["oa_received", "Assessment"], ["interview_scheduled", "Interview"], ["offer_received", "Offer"], ["rejected", "Not selected"]] as const;
type Stage = ApplicationSuggestion["stage"];
type Draft = ApplicationSuggestion & { include: boolean };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const day = (value: string) => new Date(value).toLocaleDateString(undefined, { day: "numeric", month: "short" });

async function post(path: string, body: unknown) {
  // An inbox check holds the mailbox briefly; wait for it rather than failing.
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${endpoint}/${path}`, { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const value = await response.json().catch(() => ({}));
    if (response.ok) return value;
    if (value?.error?.code === "GMAIL_BUSY" && attempt < 6) { await wait(5000); continue; }
    throw new Error(value?.error?.message ?? "Something went wrong. Try again.");
  }
}

/**
 * Turns flagged emails into applications the student chooses to track. The AI only proposes;
 * each proposal is backed by quotes from the email, and nothing is added until the student
 * reviews it and presses Add.
 */
export function InboxApplicationFinder({ flaggedIds, onAdded }: { flaggedIds: string[]; onAdded(): void }) {
  const [state, setState] = useState<"idle" | "finding" | "review" | "adding" | "done">("idle");
  const [progress, setProgress] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [skipped, setSkipped] = useState<SuggestionResult["skipped"]>([]);
  const [error, setError] = useState("");
  const [added, setAdded] = useState(0);

  async function find() {
    setState("finding"); setError(""); setDrafts([]); setSkipped([]); setAdded(0);
    const found: ApplicationSuggestion[] = [], left: SuggestionResult["skipped"] = [];
    try {
      for (let index = 0; index < flaggedIds.length; index += 3) {
        setProgress(`Reading emails ${index + 1}–${Math.min(index + 3, flaggedIds.length)} of ${flaggedIds.length}…`);
        const result = await post("suggest", { messageIds: flaggedIds.slice(index, index + 3), consent: true }) as SuggestionResult;
        found.push(...result.suggestions); left.push(...result.skipped);
      }
      setDrafts(found.map((row) => ({ ...row, include: true }))); setSkipped(left); setState("review");
    } catch (failure) {
      setDrafts(found.map((row) => ({ ...row, include: true }))); setSkipped(left);
      setError(failure instanceof Error ? failure.message : "Your inbox could not be read."); setState(found.length ? "review" : "idle");
    }
  }

  const valid = (row: Draft) => row.include && row.companyName.trim().length >= 2 && row.roleTitle.trim().length >= 2;
  async function add() {
    const chosen = drafts.filter(valid);
    setState("adding"); setError("");
    let count = 0;
    try {
      for (const row of chosen) {
        setProgress(`Adding ${count + 1} of ${chosen.length}…`);
        await post("accept", { messageId: row.messageId, companyName: row.companyName.trim(), roleTitle: row.roleTitle.trim(), stage: row.stage });
        count++;
      }
      setAdded(count); setState("done"); onAdded();
    } catch (failure) {
      setAdded(count); setError(`${count ? `Added ${count}. ` : ""}${failure instanceof Error ? failure.message : "The rest could not be added."}`);
      setDrafts((rows) => rows.filter((row) => !chosen.slice(0, count).some((done) => done.messageId === row.messageId)));
      setState("review"); if (count) onAdded();
    }
  }

  const update = (messageId: string, patch: Partial<Draft>) => setDrafts((rows) => rows.map((row) => row.messageId === messageId ? { ...row, ...patch } : row));
  const chosen = drafts.filter(valid);
  const notOwn = skipped.filter((row) => row.reason === "not_own_application").length;
  const unclear = skipped.length - notOwn;

  return <div className={styles.review}>
    <h3>Find applications in your inbox</h3>
    <p>Some flagged emails confirm applications you haven&apos;t added yet. The AI reads up to {flaggedIds.length} flagged {flaggedIds.length === 1 ? "email" : "emails"} and suggests the company, role and stage for each, only when the email itself says them. Clicking sends each email&apos;s sender, subject and text to the configured AI provider; nothing is added until you choose.</p>
    {(state === "idle" || state === "done") && flaggedIds.length > 0 && <button type="button" className="subtle-button" onClick={() => void find()}><Search aria-hidden="true" />{state === "done" ? "Look again" : `Find applications in ${flaggedIds.length} flagged ${flaggedIds.length === 1 ? "email" : "emails"}`}</button>}
    {(state === "finding" || state === "adding") && <p className={styles.progress} role="status">{progress}</p>}
    {state === "done" && <p className="form-success" role="status">Added {added} {added === 1 ? "application" : "applications"} to your tracker. Future emails in those conversations will keep them up to date.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {(state === "review" || state === "adding") && <>
      {drafts.length ? <ul className={styles.suggestions} aria-label="Suggested applications">{drafts.map((row) => <li key={row.messageId}>
        <label className={styles.suggestionInclude}><input type="checkbox" checked={row.include} disabled={state === "adding"} onChange={(event) => update(row.messageId, { include: event.target.checked })} /><span className="sr-only">Add {row.roleTitle} at {row.companyName}</span></label>
        <div className={styles.suggestionFields}>
          <label><span>Company</span><input value={row.companyName} maxLength={120} disabled={state === "adding"} onChange={(event) => update(row.messageId, { companyName: event.target.value })} /></label>
          <label><span>Role</span><input value={row.roleTitle} maxLength={160} disabled={state === "adding"} onChange={(event) => update(row.messageId, { roleTitle: event.target.value })} /></label>
          <label><span>Stage</span><select value={row.stage} disabled={state === "adding"} onChange={(event) => update(row.messageId, { stage: event.target.value as Stage })}>{stageOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <small>{day(row.receivedAt)} · “{row.subject}”{row.existingApplicationId ? " · Already in your tracker: adding links this email and moves the stage forward." : ""}</small>
        </div>
      </li>)}</ul> : <p className="quiet-note">No applications could be confirmed from these emails.</p>}
      {(notOwn > 0 || unclear > 0) && <p className="quiet-note">{notOwn ? `${notOwn} ${notOwn === 1 ? "email wasn't" : "emails weren't"} about your own application. ` : ""}{unclear ? `${unclear} didn't clearly name the company, role and stage; they stay flagged for you.` : ""}</p>}
      <div className={styles.actions}>
        {drafts.length > 0 && <button type="button" className="primary-button" disabled={state === "adding" || !chosen.length} onClick={() => void add()}><Check aria-hidden="true" />{state === "adding" ? "Adding…" : `Add ${chosen.length} to my applications`}</button>}
        <button type="button" className="subtle-button" disabled={state === "adding"} onClick={() => { setState("idle"); setDrafts([]); setSkipped([]); }}>Cancel</button>
      </div>
    </>}
  </div>;
}
