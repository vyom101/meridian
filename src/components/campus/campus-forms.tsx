"use client";

import { useState, type FormEvent } from "react";
import { ArrowUpRight, Plus } from "lucide-react";
import { workspaceRequest } from "@/components/workspace/application-controls";
import { outreachLabels } from "@/lib/dashboard/presentation";
import { outreachStages, type DriveStatus } from "@/lib/campus/schemas";
import type { CampusDrive, CampusRelationship, CampusWorkspace } from "@/lib/campus/types";
import { changeDateTimeZone, dateTimeInput, dateTimeIso } from "@/lib/workspace-dates";
import styles from "./campus.module.css";

export const driveLabels: Record<DriveStatus, string> = { draft: "Draft", open: "Open for applications", closed: "Applications closed", completed: "Completed", cancelled: "Cancelled" };
const driveChoices: Record<DriveStatus, DriveStatus[]> = { draft: ["draft", "open", "cancelled"], open: ["open", "closed", "completed", "cancelled"], closed: ["closed", "open", "completed", "cancelled"], completed: ["completed"], cancelled: ["cancelled"] };
type Reload = () => Promise<void>;
const errorText = (failure: unknown) => failure instanceof Error ? failure.message : "The change could not be saved. Please retry.";

export function DriveForm({ workspace, drive, onSaved }: { workspace: CampusWorkspace; drive?: CampusDrive; onSaved: Reload }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [zone, setZone] = useState(drive?.timeZone ?? "Asia/Kolkata");
  const [scheduled, setScheduled] = useState(dateTimeInput(drive?.scheduledAt ?? null, drive?.timeZone ?? "Asia/Kolkata"));
  const [deadline, setDeadline] = useState(dateTimeInput(drive?.applicationDeadline ?? null, drive?.timeZone ?? "Asia/Kolkata"));
  const [origin, setOrigin] = useState(drive?.descriptionOrigin ?? "provided");
  const zones = [...new Set([zone, "Asia/Kolkata", "UTC", "Europe/London", "America/New_York"])];

  function changeZone(next: string) {
    try {
      const nextScheduled = changeDateTimeZone(scheduled, zone, next), nextDeadline = changeDateTimeZone(deadline, zone, next);
      setScheduled(nextScheduled.value); setDeadline(nextDeadline.value); setZone(next); setError("");
      if (nextScheduled.needsReview || nextDeadline.needsReview) setMessage("Review the dates in UTC before saving.");
    } catch (failure) { setError(errorText(failure)); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending) return;
    const form = event.currentTarget;
    const values = new FormData(form), value = (name: string) => String(values.get(name) ?? "").trim();
    setError(""); setMessage("");
    try {
      const body = { title: value("title"), description: value("description"), location: value("location") || null, workPolicy: value("workPolicy") || null, status: value("status"),
        descriptionOrigin: origin, sourceUrl: value("sourceUrl") || null, sourceNote: value("sourceNote"), applicationUrl: value("applicationUrl") || null,
        applicationInstructions: value("applicationInstructions"), scheduledAt: dateTimeIso(scheduled, zone), applicationDeadline: dateTimeIso(deadline, zone), timeZone: zone,
        minCgpa: value("minCgpa") ? Number(value("minCgpa")) : null, graduationYears: value("graduationYears") ? value("graduationYears").split(/[,\s]+/).filter(Boolean).map(Number) : [], eligibilityNotes: value("eligibilityNotes"),
        ...(drive ? { expectedRevision: drive.revision } : { companyId: value("companyId") }) };
      setPending(true);
      await workspaceRequest(drive ? `/api/campus/drives/${drive.id}` : "/api/campus/drives", drive ? "PATCH" : "POST", body);
      setMessage(drive ? "Drive updated." : "Campus drive created.");
      if (!drive) { form.reset(); setScheduled(""); setDeadline(""); setOrigin("provided"); }
      await onSaved();
    } catch (failure) { setError(errorText(failure)); }
    finally { setPending(false); }
  }
  return <form className={styles.form} onSubmit={submit} aria-busy={pending}>
    <p className="form-help">This drive belongs to {workspace.collegeName}. Use the employer’s published or directly supplied role description.</p>
    <fieldset className="form-grid" disabled={pending}><legend className="sr-only">Campus drive details</legend>
      {drive ? <label>Company<input value={drive.companyName} readOnly /></label> : <label>Company from the shared network<select name="companyId" required defaultValue=""><option value="" disabled>Choose a saved company</option>{workspace.companies.map((company) => <option key={company.id} value={company.id}>{company.name} · {company.domain}</option>)}</select></label>}
      <label>Role title<input name="title" required minLength={2} maxLength={200} defaultValue={drive?.title} /></label>
      <label>Location <span>Optional for remote work</span><input name="location" maxLength={200} defaultValue={drive?.location ?? ""} /></label>
      <label>Work policy<select name="workPolicy" defaultValue={drive?.workPolicy ?? ""}><option value="">Not stated</option><option value="onsite">On-site</option><option value="hybrid">Hybrid</option><option value="remote">Remote</option></select></label>
      <label className="form-wide">Employer’s job description<textarea name="description" required minLength={20} maxLength={30000} rows={6} defaultValue={drive?.description} /></label>
      <label>Job description source<select value={origin} onChange={(event) => setOrigin(event.target.value as "published" | "provided")}><option value="provided">Provided by the employer</option><option value="published">Published job posting</option></select></label>
      <label>Original posting URL <span>{origin === "published" ? "Required for a published description" : "Optional"}</span><input name="sourceUrl" type="url" required={origin === "published"} maxLength={2000} defaultValue={drive?.sourceUrl ?? ""} /></label>
      <label className="form-wide">Source details <span>Record who supplied the description, or identify the published source.</span><input name="sourceNote" required minLength={5} maxLength={500} defaultValue={drive?.sourceNote} /></label>
      <label>Application page URL <span>Optional if campus instructions are provided</span><input name="applicationUrl" type="url" maxLength={2000} defaultValue={drive?.applicationUrl ?? ""} /></label>
      <label>Drive status<select name="status" defaultValue={drive?.status ?? "draft"}>{(drive ? driveChoices[drive.status] : ["draft", "open"] as DriveStatus[]).map((status) => <option key={status} value={status}>{driveLabels[status]}</option>)}</select></label>
      <label className="form-wide">How students apply <span>Give instructions if there is no application page.</span><textarea name="applicationInstructions" rows={3} maxLength={3000} defaultValue={drive?.applicationInstructions} /></label>
      <label className="form-wide">Schedule time zone<select value={zone} onChange={(event) => changeZone(event.target.value)}>{zones.map((timeZone) => <option key={timeZone} value={timeZone}>{timeZone}</option>)}</select></label>
      <label>Application deadline <span>Optional · {zone}</span><input type="datetime-local" value={deadline} onChange={(event) => setDeadline(event.target.value)} /></label>
      <label>Drive date and time <span>Optional · {zone}</span><input type="datetime-local" value={scheduled} onChange={(event) => setScheduled(event.target.value)} /></label>
      <label>Minimum CGPA <span>Optional · on a 10-point scale</span><input name="minCgpa" type="number" min={0} max={10} step="0.01" defaultValue={drive?.minCgpa ?? ""} /></label>
      <label>Graduation years <span>Optional · separate years with commas</span><input name="graduationYears" maxLength={120} inputMode="numeric" defaultValue={drive?.graduationYears.join(", ") ?? ""} placeholder="All years when left empty" /></label>
      <label className="form-wide">Additional eligibility instructions <span>Students review these alongside the checked CGPA and graduation year.</span><textarea name="eligibilityNotes" maxLength={3000} rows={3} defaultValue={drive?.eligibilityNotes} /></label>
    </fieldset>
    {error && <p className="form-error" role="alert">{error}</p>}{message && <p className="form-success" role="status">{message}</p>}
    <button className="primary-button" type="submit" disabled={pending || (!drive && !workspace.companies.length)}>{pending ? "Saving drive…" : drive ? "Save drive changes" : "Create campus drive"}<ArrowUpRight aria-hidden="true" /></button>
  </form>;
}

export function NewDrive({ workspace, onSaved }: { workspace: CampusWorkspace; onSaved: Reload }) {
  return <details className={styles.editor}><summary><Plus aria-hidden="true" />Create a campus drive</summary><DriveForm workspace={workspace} onSaved={onSaved} /></details>;
}

export function RelationshipForm({ workspace, relationship, onSaved }: { workspace: CampusWorkspace; relationship?: CampusRelationship; onSaved: Reload }) {
  const [companyId, setCompanyId] = useState(relationship?.companyId ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const contacts = workspace.contacts.filter((contact) => contact.companyId === companyId);
  const stage = relationship?.stage ?? "lead_discovered_in_datalake";
  const nextStage = outreachStages[outreachStages.indexOf(stage) + 1];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending) return;
    const form = event.currentTarget, values = new FormData(form);
    const body = { primaryContactId: String(values.get("primaryContactId") ?? "") || null, notes: String(values.get("notes") ?? "").trim(),
      ...(relationship ? { stage: String(values.get("stage")), expectedUpdatedAt: relationship.updatedAt } : { companyId }) };
    setPending(true); setError(""); setMessage("");
    try {
      await workspaceRequest(relationship ? `/api/campus/outreach/${relationship.id}` : "/api/campus/outreach", relationship ? "PATCH" : "POST", body);
      setMessage(relationship ? "Relationship updated. No message was sent." : "Relationship recorded. No message was sent.");
      if (!relationship) { form.reset(); setCompanyId(""); }
      await onSaved();
    } catch (failure) { setError(errorText(failure)); }
    finally { setPending(false); }
  }
  return <form className={styles.form} onSubmit={submit} aria-busy={pending}>
    <p className="form-help">Notes are shared between the college placement team and the company. Recording a stage or contact does not send a message.</p>
    <fieldset className="form-grid" disabled={pending}><legend className="sr-only">Company relationship</legend>
      {!relationship && <label className="form-wide">Company<select required value={companyId} onChange={(event) => setCompanyId(event.target.value)}><option value="" disabled>Choose a saved company</option>{workspace.companies.map((company) => <option key={company.id} value={company.id}>{company.name} · {company.domain}</option>)}</select></label>}
      <label>Company contact <span>Optional · only saved contacts from this company</span><select key={companyId} name="primaryContactId" defaultValue={relationship?.primaryContactId ?? ""}><option value="">No contact selected</option>{contacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.fullName} · {contact.jobTitle}</option>)}</select></label>
      {relationship ? <label>Relationship stage<select name="stage" defaultValue={stage}><option value={stage}>{outreachLabels[stage]}</option>{nextStage && <option value={nextStage}>{outreachLabels[nextStage]}</option>}</select></label> : <p className={styles.stageNote}>Starts at “New connection”. Advance the stage after a real communication or milestone.</p>}
      <label className="form-wide">Shared notes <span>Add a description of the milestone when advancing a stage.</span><textarea name="notes" maxLength={5000} rows={4} defaultValue={relationship?.notes ?? ""} /></label>
    </fieldset>
    {error && <p className="form-error" role="alert">{error}</p>}{message && <p className="form-success" role="status">{message}</p>}
    <button type="submit" className="primary-button" disabled={pending || (!relationship && !companyId)}>{pending ? "Saving relationship…" : relationship ? "Save relationship" : "Record relationship"}<ArrowUpRight aria-hidden="true" /></button>
  </form>;
}
