"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowUpRight, CalendarDays, Plus, Save, Trash2 } from "lucide-react";
import type { ApplicationWorkspaceDetail } from "@/lib/application-workspace/store";
import type { DashboardApplication } from "@/lib/dashboard/types";
import { stageLabels } from "@/lib/dashboard/presentation";
import { changeDateTimeZone, dateTimeInput, dateTimeIso } from "@/lib/workspace-dates";
import { StageBadge, type AskAssistant } from "@/components/dashboard/shared";
import { ApplicationStageEditor } from "./application-controls";
import { ResumeEditor } from "./resume-editor";
import styles from "./application-workspace.module.css";

type ContactDraft = { name: string; title: string; email: string; linkedinUrl: string; notes: string };
type Draft = { revision: number; notes: string; zone: string; deadline: string; interview: string; interviewUrl: string; interviewLocation: string; contacts: ContactDraft[] };
const blankContact = (): ContactDraft => ({ name: "", title: "", email: "", linkedinUrl: "", notes: "" });
const editable = (value: ApplicationWorkspaceDetail) => JSON.stringify([value.notes, value.deadlineAt, value.interviewAt, value.interviewTimeZone, value.interviewUrl, value.interviewLocation, value.contacts]);
function toDraft(value: ApplicationWorkspaceDetail): Draft {
  const zone = value.interviewTimeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
  return { revision: value.revision, notes: value.notes, zone, deadline: dateTimeInput(value.deadlineAt, zone), interview: dateTimeInput(value.interviewAt, zone), interviewUrl: value.interviewUrl ?? "", interviewLocation: value.interviewLocation ?? "", contacts: value.contacts.map((contact) => ({ name: contact.name, title: contact.title ?? "", email: contact.email ?? "", linkedinUrl: contact.linkedinUrl ?? "", notes: contact.notes ?? "" })) };
}
function publicUrl(value: string | null) {
  if (!value) return undefined;
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : undefined; } catch { return undefined; }
}
const readable = (value: string, zone: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: zone }).format(new Date(value));

export function ApplicationWorkspace({ application, onAsk, refreshToken = 0 }: { application: DashboardApplication; onAsk: AskAssistant; refreshToken?: number }) {
  const [detail, setDetail] = useState<ApplicationWorkspaceDetail | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState(false);
  const [unresolvedDates, setUnresolvedDates] = useState<Array<"deadline" | "interview">>([]);
  const baseline = useRef<ApplicationWorkspaceDetail | null>(null);
  const replaceDraft = useRef(false);
  const endpoint = `/api/workspace/applications/${encodeURIComponent(application.id)}/workspace`;

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { credentials: "same-origin", cache: "no-store", signal: controller.signal }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message ?? data.error ?? "Your application workspace could not be loaded.");
      const value = data as ApplicationWorkspaceDetail;
      setDetail(value); setError("");
      if (!baseline.current || replaceDraft.current) {
        baseline.current = value; replaceDraft.current = false; setDraft(toDraft(value)); setConflict(false); setUnresolvedDates([]);
      } else if (editable(baseline.current) === editable(value)) {
        // Resume selection may advance the revision while leaving this draft's fields intact.
        baseline.current = value; setDraft((current) => current ? { ...current, revision: value.revision } : toDraft(value));
      } else { setConflict(true); }
    }).catch((failure) => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Your application workspace could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [endpoint, reload, refreshToken]);

  const update = <K extends keyof Draft>(field: K, value: Draft[K]) => { setDraft((current) => current ? { ...current, [field]: value } : current); setMessage(""); };
  function changeZone(zone: string) {
    if (!draft) return;
    try {
      const deadline = changeDateTimeZone(draft.deadline, draft.zone, zone), interview = changeDateTimeZone(draft.interview, draft.zone, zone);
      setDraft({ ...draft, zone, deadline: deadline.value, interview: interview.value });
      setUnresolvedDates([...(deadline.needsReview ? ["deadline" as const] : []), ...(interview.needsReview ? ["interview" as const] : [])]);
      setError(""); setMessage("");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Check the dates before changing timezone."); }
  }
  function changeDate(field: "deadline" | "interview", value: string) { update(field, value); setUnresolvedDates((fields) => fields.filter((entry) => entry !== field)); }
  function changeContact(index: number, field: keyof ContactDraft, value: string) {
    if (draft) update("contacts", draft.contacts.map((contact, position) => position === index ? { ...contact, [field]: value } : contact));
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!draft || saving || unresolvedDates.length) return;
    setSaving(true); setError(""); setMessage("");
    try {
      const deadlineAt = dateTimeIso(draft.deadline, draft.zone), interviewAt = dateTimeIso(draft.interview, draft.zone);
      const body = { revision: draft.revision, notes: draft.notes, deadlineAt, interviewAt, interviewTimeZone: interviewAt || deadlineAt ? draft.zone : null,
        interviewUrl: draft.interviewUrl.trim() || null, interviewLocation: draft.interviewLocation.trim() || null,
        contacts: draft.contacts.map((contact) => ({ name: contact.name.trim(), title: contact.title.trim() || null, email: contact.email.trim() || null, linkedinUrl: contact.linkedinUrl.trim() || null, notes: contact.notes.trim() || null })) };
      const response = await fetch(endpoint, { method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) { if (response.status === 409) setConflict(true); throw new Error(data.error?.message ?? data.error ?? "Your changes could not be saved."); }
      setDetail(data); baseline.current = data; setDraft(toDraft(data)); setConflict(false); setMessage("Application details saved.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Your changes could not be saved. Your draft is still here."); }
    finally { setSaving(false); }
  }
  const refresh = () => setReload((value) => value + 1);
  const zone = draft?.zone ?? "UTC";
  const stages = { ...application, stage: detail?.stage ?? application.stage };
  const knownZones = [...new Set([zone, "Asia/Kolkata", "UTC", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Singapore"])];
  const applyUrl = detail ? publicUrl(detail.jobSnapshot.applyUrl ?? detail.jobSnapshot.sourceUrl) : undefined;

  return <div className={styles.workspace}>
    <Link href="/dashboard/student#applications" className={styles.back}><ArrowLeft aria-hidden="true" />All applications</Link>
    <header className={styles.heading}><div><p>{detail?.companyName ?? application.companyName}</p><h1>{detail?.title ?? application.jobTitle}</h1><span className={styles.privacy}>Your private application workspace</span></div><StageBadge stage={stages.stage} /></header>
    {error && <p className="form-error" role="alert">{error}</p>}
    {loading && !detail && <p className={styles.loading} role="status">Loading your saved details…</p>}
    {!detail && !loading && <button type="button" className="subtle-button" onClick={refresh}>Retry loading workspace</button>}
    {detail && draft && <>
      <div className={styles.layout}>
        <section className={styles.details} aria-labelledby="application-details-heading"><div className={styles.sectionHeading}><div><h2 id="application-details-heading">Keep the details close.</h2><p>Dates, conversations and the small things you do not want to lose.</p></div><CalendarDays aria-hidden="true" /></div>
          {conflict && <div className={styles.conflict} role="alert"><strong>Newer details are available.</strong><p>Your draft is still here. Copy anything you need before replacing it with the saved details.</p><button type="button" className="subtle-button" onClick={() => { replaceDraft.current = true; setMessage(""); refresh(); }}>Discard draft and reload saved details</button></div>}
          <form onSubmit={save} aria-busy={saving}><fieldset disabled={saving} className={styles.fields}><legend className="sr-only">Private application details</legend>
            <label className={styles.zone}>Timezone for dates<select value={draft.zone} onChange={(event) => changeZone(event.target.value)}>{knownZones.map((value) => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}</select><span>Dates are saved with the exact time. Switch timezone to view the same moment elsewhere.</span></label>
            {unresolvedDates.length > 0 && <p className="form-error" role="alert">The previous local {unresolvedDates.join(" and ")} time could not be converted. Its value remains for reference. Re-enter the intended UTC time before saving.</p>}
            <div className={styles.dateGrid}><label>Application / assessment deadline<input type="datetime-local" value={draft.deadline} aria-invalid={unresolvedDates.includes("deadline") || undefined} onChange={(event) => changeDate("deadline", event.target.value)} /></label><label>Next interview<input type="datetime-local" value={draft.interview} aria-invalid={unresolvedDates.includes("interview") || undefined} onChange={(event) => changeDate("interview", event.target.value)} /></label></div>
            <div className={styles.dateGrid}><label>Interview link <span>Optional</span><input type="url" value={draft.interviewUrl} maxLength={2000} placeholder="https://meet.google.com/…" onChange={(event) => update("interviewUrl", event.target.value)} /></label><label>Interview location <span>Optional</span><input value={draft.interviewLocation} maxLength={1000} placeholder="Office address or online" onChange={(event) => update("interviewLocation", event.target.value)} /></label></div>
            <label>Notes<textarea value={draft.notes} maxLength={8000} rows={6} placeholder="Questions to ask, interview preparation, follow-up reminders…" onChange={(event) => update("notes", event.target.value)} /><span className={styles.count}>{draft.notes.length.toLocaleString()} / 8,000</span></label>
            <div className={styles.contactsHeading}><div><h3>People for this application</h3><p>Private contacts stay in this workspace.</p></div><span>{draft.contacts.length} / 10</span></div>
            {draft.contacts.map((contact, index) => <div className={styles.contact} key={index}><div className={styles.contactTitle}><h4>Contact {index + 1}</h4><button type="button" className={styles.remove} aria-label={`Remove contact ${index + 1}`} onClick={() => update("contacts", draft.contacts.filter((_, position) => position !== index))}><Trash2 aria-hidden="true" />Remove</button></div><div className={styles.dateGrid}><label>Name<input required value={contact.name} maxLength={200} onChange={(event) => changeContact(index, "name", event.target.value)} /></label><label>Title<input value={contact.title} maxLength={200} onChange={(event) => changeContact(index, "title", event.target.value)} /></label><label>Email<input type="email" value={contact.email} maxLength={320} onChange={(event) => changeContact(index, "email", event.target.value)} /></label><label>LinkedIn URL<input type="url" value={contact.linkedinUrl} maxLength={2000} onChange={(event) => changeContact(index, "linkedinUrl", event.target.value)} /></label></div><label>Conversation notes<textarea rows={2} value={contact.notes} maxLength={1000} onChange={(event) => changeContact(index, "notes", event.target.value)} /></label></div>)}
            <button type="button" className="subtle-button" disabled={draft.contacts.length >= 10} onClick={() => update("contacts", [...draft.contacts, blankContact()])}><Plus aria-hidden="true" />Add a contact</button>
          </fieldset><div className={styles.saveBar}><button type="submit" className="primary-button" disabled={saving || conflict || unresolvedDates.length > 0}><Save aria-hidden="true" />{saving ? "Saving details…" : "Save details"}</button>{message && <p className="form-success" role="status">{message}</p>}</div></form>
        </section>
        <aside className={styles.side} aria-label="Application progress"><section className={styles.stage}><h2>Where things stand.</h2><ApplicationStageEditor key={application.id + detail.stage} application={stages} onSaved={refresh} /></section><section className={styles.history}><h2>Stage history</h2><ol>{detail.stageHistory.map((event) => <li key={event.id}><strong>{stageLabels[event.toStage as keyof typeof stageLabels] ?? event.toStage.replaceAll("_", " ")}</strong><time dateTime={event.occurredAt}>{readable(event.occurredAt, zone)}</time><span>{event.source === "gmail" ? "Gmail tracker" : event.source === "legacy_baseline" ? "History baseline" : "Updated by you"}</span><p>{event.reason}</p></li>)}</ol></section></aside>
      </div>
      <section className={styles.snapshot}><details><summary>Saved role description<span>Captured {readable(detail.jobSnapshot.capturedAt, zone)}</span></summary><div><p className={styles.snapshotNote}>{detail.jobSnapshot.captureReason === "first_workspace_open" ? "This description was captured when you first opened this workspace. Earlier versions of the listing are unavailable." : "This description was captured when you saved this application. Future listing changes do not replace it."}</p><p className={styles.description}>{detail.jobSnapshot.description}</p>{applyUrl && <a className="text-action" href={applyUrl} target="_blank" rel="noopener noreferrer">Open original application page<ArrowUpRight aria-hidden="true" /></a>}</div></details></section>
      <section className={styles.resumeSection} id="resume-studio"><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>RESUME STUDIO</p><h2>The version you send matters.</h2><p>Edit, review and keep a separate saved version for this application.</p></div>{application.jobId && <button type="button" className="light-button" onClick={() => onAsk("Tailor my CV for " + detail.title, application.jobId!)}>Generate a tailored draft<ArrowUpRight aria-hidden="true" /></button>}</div><ResumeEditor applicationId={application.id} initialResume={application.cv} initialVersions={detail.resumeVersions} usedResumeVersionId={detail.usedResumeVersionId} applicationStage={stages.stage} onSaved={refresh} onUsed={refresh} /></section>
    </>}
  </div>;
}
