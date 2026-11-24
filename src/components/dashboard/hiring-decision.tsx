"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ApplicationStage, DashboardApplication, DashboardMode } from "@/lib/dashboard/types";
import { displayName } from "@/lib/dashboard/presentation";
import { StageBadge } from "./shared";

type Decision = "oa_received" | "interview_scheduled" | "offer_received" | "rejected";
const decisions: { stage: Decision; label: string; confirm?: string }[] = [
  { stage: "oa_received", label: "Send assessment" },
  { stage: "interview_scheduled", label: "Invite to interview" },
  { stage: "offer_received", label: "Make an offer", confirm: "Record an offer for this candidate? They'll see it on their dashboard straight away." },
  { stage: "rejected", label: "Not selected", confirm: "Mark this candidate as not selected? They'll see it on their dashboard straight away." },
];

/** A recruiter's next step for one application. The student sees the change and the note at once. */
export function HiringDecision({ application, mode }: { application: DashboardApplication; mode: DashboardMode }) {
  const router = useRouter();
  // A just-saved choice shows until fresh page data arrives; after that the server's stage wins.
  const [saved, setSaved] = useState<{ from: ApplicationStage | null; to: ApplicationStage } | null>(null);
  const stage = saved && saved.from === application.stage ? saved.to : application.stage;
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<Decision | null>(null);
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  async function decide(choice: (typeof decisions)[number]) {
    if (choice.confirm && !window.confirm(choice.confirm)) return;
    setPending(choice.stage); setMessage(null);
    try {
      const response = await fetch(`/api/company/applications/${encodeURIComponent(application.id)}`, {
        method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: choice.stage, ...(note.trim() ? { note: note.trim() } : {}) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error?.message ?? "The decision could not be saved. Try again.");
      setSaved({ from: application.stage, to: choice.stage }); setNote("");
      setMessage({ kind: "success", text: `Saved. ${application.studentName || "The candidate"} can see this now.` });
      router.refresh();
    } catch (failure) { setMessage({ kind: "error", text: failure instanceof Error ? failure.message : "The decision could not be saved." }); }
    finally { setPending(null); }
  }

  return <div className="hiring-decision">
    <p>Applied for <strong>{application.jobTitle}</strong> at {displayName(application.companyName, mode)}. <StageBadge stage={stage} /></p>
    {mode === "live" && <>
      <label className="hiring-note"><span>Note for the candidate (optional)</span><input value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Interview link coming by email this week" disabled={!!pending} /></label>
      <div className="hiring-actions" role="group" aria-label={`Next step for ${application.jobTitle}`}>
        {decisions.map((choice) => <button key={choice.stage} type="button" className={choice.stage === "rejected" ? "subtle-button" : "light-button"} disabled={!!pending || stage === choice.stage} aria-pressed={stage === choice.stage} onClick={() => void decide(choice)}>{pending === choice.stage ? "Saving…" : choice.label}</button>)}
      </div>
      {message && <p className={message.kind === "success" ? "form-success" : "form-error"} role={message.kind === "error" ? "alert" : "status"}>{message.text}</p>}
    </>}
  </div>;
}
