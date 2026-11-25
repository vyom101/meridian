"use client";

import { useState, type FormEvent } from "react";
import { ArrowUpRight } from "lucide-react";
import { workspaceRequest } from "@/components/workspace/application-controls";
import type { CampusDrive, CampusWorkspace } from "@/lib/campus/types";
import { dateTimeIso } from "@/lib/workspace-dates";
import styles from "./campus.module.css";

type Reload = () => Promise<void>;
const errorText = (failure: unknown) => failure instanceof Error ? failure.message : "The change could not be saved. Please retry.";

/** A recruiter's request for a campus drive at one college. It waits as a draft until the college opens it. */
export function DriveRequestForm({ workspace, onSaved }: { workspace: CampusWorkspace; onSaved: Reload }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [deadline, setDeadline] = useState("");
  const [scheduled, setScheduled] = useState("");
  const colleges = workspace.colleges ?? [];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending) return;
    const form = event.currentTarget;
    const values = new FormData(form), value = (name: string) => String(values.get(name) ?? "").trim();
    setError(""); setMessage("");
    try {
      const body = { collegeName: value("collegeName"), title: value("title"), description: value("description"), location: value("location") || null, workPolicy: value("workPolicy") || null,
        applicationUrl: value("applicationUrl") || null, applicationInstructions: value("applicationInstructions"),
        scheduledAt: dateTimeIso(scheduled, "Asia/Kolkata"), applicationDeadline: dateTimeIso(deadline, "Asia/Kolkata"),
        minCgpa: value("minCgpa") ? Number(value("minCgpa")) : null, graduationYears: value("graduationYears") ? value("graduationYears").split(/[,\s]+/).filter(Boolean).map(Number) : [],
        eligibilityNotes: value("eligibilityNotes"), note: value("note") };
      setPending(true);
      const result = await workspaceRequest("/api/campus/requests", "POST", body);
      const college = colleges.find((row) => row.name === body.collegeName);
      setMessage(result.duplicate ? "You already asked this college for this role; the request is still waiting."
        : `Request sent to ${body.collegeName}.${college && !college.hasPlacementTeam ? " Their placement team isn't on Placement yet, so it will wait until they join." : " Their placement team will see it in their campus drives."}`);
      if (!result.duplicate) { form.reset(); setDeadline(""); setScheduled(""); }
      await onSaved();
    } catch (failure) { setError(errorText(failure)); }
    finally { setPending(false); }
  }
  if (!colleges.length) return <p className="form-help">No colleges use Placement yet. Once students or a placement team from a college join, you can ask them for a drive here.</p>;
  return <form className={styles.form} onSubmit={submit} aria-busy={pending}>
    <p className="form-help">The college&apos;s placement team reviews your request and decides whether to open it to their students. Nothing is shown to students until they do. Times are in Asia/Kolkata.</p>
    <fieldset className="form-grid" disabled={pending}><legend className="sr-only">Campus drive request</legend>
      <label className="form-wide">College<select name="collegeName" required defaultValue=""><option value="" disabled>Choose a college</option>{colleges.map((college) => <option key={college.name} value={college.name}>{college.name}{college.hasPlacementTeam ? " · placement team on Placement" : " · placement team not on Placement yet"}</option>)}</select></label>
      <label>Role title<input name="title" required minLength={2} maxLength={200} /></label>
      <label>Location <span>Optional for remote work</span><input name="location" maxLength={200} /></label>
      <label>Work policy<select name="workPolicy" defaultValue=""><option value="">Not stated</option><option value="onsite">On-site</option><option value="hybrid">Hybrid</option><option value="remote">Remote</option></select></label>
      <label>Application page URL <span>Optional if you give instructions</span><input name="applicationUrl" type="url" maxLength={2000} /></label>
      <label className="form-wide">Job description<textarea name="description" required minLength={20} maxLength={30000} rows={6} /></label>
      <label className="form-wide">How students apply <span>Needed if there is no application page.</span><textarea name="applicationInstructions" rows={3} maxLength={3000} /></label>
      <label>Application deadline <span>Optional</span><input type="datetime-local" value={deadline} onChange={(event) => setDeadline(event.target.value)} /></label>
      <label>Drive date and time <span>Optional</span><input type="datetime-local" value={scheduled} onChange={(event) => setScheduled(event.target.value)} /></label>
      <label>Minimum CGPA <span>Optional · on a 10-point scale</span><input name="minCgpa" type="number" min={0} max={10} step="0.01" /></label>
      <label>Graduation years <span>Optional · for example 2026, 2027</span><input name="graduationYears" inputMode="numeric" maxLength={100} /></label>
      <label className="form-wide">Other eligibility <span>Optional</span><textarea name="eligibilityNotes" rows={2} maxLength={3000} /></label>
      <label className="form-wide">Note to the placement team <span>Optional</span><input name="note" maxLength={400} /></label>
    </fieldset>
    {error && <p className="form-error" role="alert">{error}</p>}{message && <p className="form-success" role="status">{message}</p>}
    <button className="primary-button" type="submit" disabled={pending}>{pending ? "Sending…" : "Send request"}<ArrowUpRight aria-hidden="true" /></button>
  </form>;
}

/** The placement team's answer to a company's drive request: open it to students, or decline it. */
export function DriveRequestDecision({ drive, onSaved }: { drive: CampusDrive; onSaved: Reload }) {
  const [pending, setPending] = useState<"open" | "cancelled" | null>(null);
  const [error, setError] = useState("");
  async function decide(status: "open" | "cancelled") {
    if (pending) return;
    if (!window.confirm(status === "open" ? `Open ${drive.title} at ${drive.companyName} to your students? Check its dates and eligibility first.` : `Decline ${drive.companyName}'s request for ${drive.title}?`)) return;
    setPending(status); setError("");
    try {
      await workspaceRequest(`/api/campus/drives/${drive.id}`, "PATCH", { title: drive.title, description: drive.description, location: drive.location, workPolicy: drive.workPolicy, status,
        descriptionOrigin: drive.descriptionOrigin, sourceUrl: drive.sourceUrl, sourceNote: drive.sourceNote, applicationUrl: drive.applicationUrl, applicationInstructions: drive.applicationInstructions,
        scheduledAt: drive.scheduledAt, applicationDeadline: drive.applicationDeadline, timeZone: drive.timeZone, minCgpa: drive.minCgpa, graduationYears: drive.graduationYears,
        eligibilityNotes: drive.eligibilityNotes, expectedRevision: drive.revision });
      await onSaved();
    } catch (failure) { setError(errorText(failure)); setPending(null); }
  }
  return <div className={styles.request}>
    <p><strong>{drive.companyName} asked for this drive.</strong> Review the details and eligibility below (you can edit them first), then open it to your students or decline it.</p>
    <div className={styles.actions}>
      <button type="button" className="primary-button" disabled={!!pending} onClick={() => void decide("open")}>{pending === "open" ? "Opening…" : "Accept and open to students"}</button>
      <button type="button" className="subtle-button" disabled={!!pending} onClick={() => void decide("cancelled")}>{pending === "cancelled" ? "Declining…" : "Decline"}</button>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}
