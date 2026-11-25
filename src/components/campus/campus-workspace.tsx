"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, ChevronDown, Plus, RefreshCw } from "lucide-react";
import { EmptyState, SectionHeading, type AskAssistant } from "@/components/dashboard/shared";
import { workspaceRequest } from "@/components/workspace/application-controls";
import { outreachLabels, stageLabels } from "@/lib/dashboard/presentation";
import type { ApplicationStage } from "@/lib/dashboard/types";
import type { CampusDrive, CampusRelationship, CampusWorkspace } from "@/lib/campus/types";
import { publicSourceUrlSchema } from "@/lib/workspace/schemas";
import { DriveForm, driveLabels, NewDrive, RelationshipForm } from "./campus-forms";
import { DriveRequestDecision, DriveRequestForm } from "./drive-request";
import styles from "./campus.module.css";

function safeUrl(value: string | null) { return value && publicSourceUrlSchema.safeParse(value).success ? value : null; }
function formattedDate(value: string | null, timeZone: string) {
  if (!value) return "To be confirmed";
  try { return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(value)); }
  catch { return "Check with the placement team"; }
}
async function loadWorkspace(signal?: AbortSignal): Promise<CampusWorkspace> {
  const response = await fetch("/api/campus", { credentials: "same-origin", cache: "no-store", signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message ?? "Campus records could not be loaded. Please retry.");
  if (!Array.isArray(data.drives) || !Array.isArray(data.outreach) || !Array.isArray(data.companies) || !Array.isArray(data.contacts)) throw new Error("Campus records could not be read. Please retry.");
  return data as CampusWorkspace;
}

export function CampusWorkspacePanel({ role, onAsk }: { role: CampusWorkspace["role"]; onAsk: AskAssistant }) {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<CampusWorkspace | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const receive = useCallback((data: CampusWorkspace) => {
    if (data.role !== role) throw new Error("Open your assigned dashboard to view campus records.");
    setWorkspace(data); setError(""); setLoading(false);
  }, [role]);
  useEffect(() => {
    const controller = new AbortController();
    loadWorkspace(controller.signal).then(receive).catch((failure) => {
      if (!controller.signal.aborted) { setError(failure instanceof Error ? failure.message : "Campus records could not be loaded."); setLoading(false); }
    });
    return () => controller.abort();
  }, [receive]);
  useEffect(() => {
    const refreshCampus = () => { void loadWorkspace().then(receive).catch((failure) => setError(failure instanceof Error ? failure.message : "Campus records could not be refreshed.")); };
    window.addEventListener("placement:campus-changed", refreshCampus);
    return () => window.removeEventListener("placement:campus-changed", refreshCampus);
  }, [receive]);
  async function refresh() {
    setLoading(true); setError(""); setNotice("");
    try { receive(await loadWorkspace()); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Campus records could not be loaded."); setLoading(false); }
  }
  async function saved() { await refresh(); setNotice("Your change was saved."); router.refresh(); }
  return <div className={styles.workspace}>
    <section className={styles.section} id="campus-drives" aria-busy={loading}>
      <SectionHeading title={role === "student" ? "Drives at your college" : "Campus drives"} description={role === "student" ? "College opportunities, with saved eligibility rules and application instructions." : role === "tpo" ? "Manage roles, dates and eligibility for your assigned college." : "Schedules and role descriptions for your company’s college drives."} action={<button type="button" className="text-action" onClick={() => void refresh()} disabled={loading}><RefreshCw aria-hidden="true" />{loading ? "Loading…" : "Refresh"}</button>} />
      {error && <div className={styles.error} role="alert"><p className="form-error">{error}</p><button className="subtle-button" type="button" onClick={() => void refresh()} disabled={loading}>Retry campus records</button></div>}
      {notice && <p className="form-success" role="status">{notice}</p>}
      {loading && !workspace && <p className={styles.loading} role="status">Loading saved campus records…</p>}
      {workspace && <>
        {role === "student" && <p className={`form-help ${styles.toolbar}`}>You can view your college’s drives without enabling college sharing. Your sharing preference controls whether your private application progress appears for your placement team.</p>}
        {role === "company" && <details className={styles.editor}><summary><Plus aria-hidden="true" />Ask a college for a campus drive</summary><DriveRequestForm workspace={workspace} onSaved={saved} /></details>}
        {role === "tpo" && <><NewDrive workspace={workspace} onSaved={saved} />{!workspace.companies.length && <div className="form-notice">Discover a real company through the assistant first, then refresh this section to create a drive.</div>}</>}
        {workspace.drives.length ? <div className={styles.list}>{workspace.drives.map((drive) => <DriveRecord key={drive.id} drive={drive} workspace={workspace} onSaved={saved} onAsk={onAsk} />)}</div> : <EmptyState title="No campus drives yet">{role === "student" ? "Your college’s published drives will appear here when the placement team adds them." : role === "tpo" ? "Create a drive from a real employer’s description to make it available to your students." : "Drives arranged by college placement teams for your company will appear here."}</EmptyState>}
      </>}
    </section>
    {workspace && role !== "student" && <section className={styles.section} id="outreach">
      <SectionHeading title={role === "tpo" ? "Company relationships" : "Campus relationships"} description="Record conversations, contacts and milestones shared with the college and company." />
      {role === "tpo" && <details className={styles.editor}><summary><Plus aria-hidden="true" />Record a company relationship</summary><RelationshipForm workspace={workspace} onSaved={saved} /></details>}
      {workspace.outreach.length ? <div className={styles.list}>{workspace.outreach.map((relationship) => <RelationshipRecord key={relationship.id} relationship={relationship} workspace={workspace} onSaved={saved} />)}</div> : <EmptyState title="No relationships recorded">{role === "tpo" ? "Choose a saved company and record a first connection. You can add a contact now or later." : "A college placement team can initiate a relationship with your company. You can then maintain its contacts, notes and stage here."}</EmptyState>}
      {role === "tpo" && <div className="panel-footer"><span>{workspace.outreach.length} college relationships</span><button className="text-action" type="button" onClick={() => onAsk("Find hybrid companies in Mumbai for our next campus drive")}>Discover companies<ArrowUpRight aria-hidden="true" /></button></div>}
    </section>}
  </div>;
}

/** A company's request reads as a request on both sides until the college opens or declines it. */
function driveStatusLabel(drive: CampusDrive, role: CampusWorkspace["role"]) {
  if (drive.requestedByCompany && drive.status === "draft") return role === "company" ? "Waiting for the college" : `Requested by ${drive.companyName}`;
  if (drive.requestedByCompany && drive.status === "cancelled") return "Declined";
  return driveLabels[drive.status];
}

function DriveRecord({ drive, workspace, onSaved, onAsk }: { drive: CampusDrive; workspace: CampusWorkspace; onSaved: () => Promise<void>; onAsk: AskAssistant }) {
  const applyUrl = safeUrl(drive.applicationUrl), sourceUrl = safeUrl(drive.sourceUrl);
  return <details className={styles.record}>
    <summary><div className={styles.identity}><strong>{drive.title}</strong><span>{drive.companyName} · {workspace.role === "company" ? drive.collegeName : [drive.location, drive.workPolicy].filter(Boolean).join(" · ") || "Location to be confirmed"}</span></div><div className={styles.summaryEnd}><span className={styles.status} data-status={drive.status}>{driveStatusLabel(drive, workspace.role)}</span><ChevronDown aria-hidden="true" /></div></summary>
    <div className={styles.detail}>
      <dl className={styles.metadata}><div><dt>Application deadline · {drive.timeZone}</dt><dd>{formattedDate(drive.applicationDeadline, drive.timeZone)}</dd></div><div><dt>Drive date · {drive.timeZone}</dt><dd>{formattedDate(drive.scheduledAt, drive.timeZone)}</dd></div><div><dt>Minimum CGPA</dt><dd>{drive.minCgpa === null ? "No minimum recorded" : `${drive.minCgpa} / 10`}</dd></div><div><dt>Graduation years</dt><dd>{drive.graduationYears.length ? drive.graduationYears.join(", ") : "All years"}</dd></div></dl>
      {drive.eligibilityNotes && <div className={styles.copy}><h4>Additional eligibility instructions</h4><p>{drive.eligibilityNotes}</p></div>}
      {workspace.role === "student" && drive.eligibility && <div className={styles.eligibility}><strong>{drive.eligibility.eligible ? drive.minCgpa === null && !drive.graduationYears.length ? "No CGPA or graduation-year restrictions are recorded." : "You meet the saved CGPA and graduation criteria." : "Check before applying"}</strong>{drive.eligibility.reasons.length > 0 && <ul>{drive.eligibility.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>}{drive.eligibility.eligible && <p>Review the employer’s additional instructions before applying.</p>}</div>}
      <div className={styles.copy}><h4>Job description</h4><p>{drive.description}</p></div>
      <div className={styles.copy}><h4>{drive.descriptionOrigin === "published" ? "Published source" : "Description supplied to the placement team"}</h4><p>{drive.sourceNote}</p></div>
      {drive.applicationInstructions && <div className={styles.copy}><h4>How to apply</h4><p>{drive.applicationInstructions}</p></div>}
      <div className={styles.links}>{sourceUrl && <a href={sourceUrl} target="_blank" rel="noopener noreferrer">Read original posting<ArrowUpRight aria-hidden="true" /></a>}{applyUrl && <a href={applyUrl} target="_blank" rel="noopener noreferrer">Open application page<ArrowUpRight aria-hidden="true" /></a>}</div>
      {workspace.role === "student" && <DriveTracking drive={drive} onSaved={onSaved} onAsk={onAsk} />}
      {workspace.role === "tpo" && drive.requestedByCompany && drive.status === "draft" && <DriveRequestDecision drive={drive} onSaved={onSaved} />}
      {workspace.role === "tpo" && <details className={styles.editor}><summary>Edit this drive<ChevronDown aria-hidden="true" /></summary><DriveForm key={drive.revision} workspace={workspace} drive={drive} onSaved={onSaved} /></details>}
    </div>
  </details>;
}

function DriveTracking({ drive, onSaved, onAsk }: { drive: CampusDrive; onSaved: () => Promise<void>; onAsk: AskAssistant }) {
  const [pending, setPending] = useState(false), [confirmed, setConfirmed] = useState(false), [error, setError] = useState(""), [message, setMessage] = useState("");
  async function track(stage: "saved" | "applied") {
    if (pending || (stage === "applied" && !confirmed)) return;
    setPending(true); setError(""); setMessage("");
    try {
      await workspaceRequest("/api/workspace/applications", "POST", { jobId: drive.jobId, stage, appliedVia: "college_tpo" });
      setMessage(stage === "saved" ? "Drive saved to your private application tracker." : "Your submitted application was recorded.");
      setConfirmed(false); await onSaved();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The drive could not be saved. Please retry."); }
    finally { setPending(false); }
  }
  const eligible = drive.eligibility?.eligible === true;
  return <div className={styles.tracking} aria-busy={pending}>
    {drive.application ? <><p className="form-help">In your tracker · {stageLabels[drive.application.stage as ApplicationStage] ?? "Stage not set"}</p><div className={styles.actions}><Link className="primary-button" href={`/dashboard/student/applications/${drive.application.id}`}>Open my application<ArrowUpRight aria-hidden="true" /></Link><button type="button" className="subtle-button" onClick={() => onAsk(`Generate a tailored ATS CV for ${drive.title}`, drive.jobId)}>Tailor my CV</button></div></> : <button className="primary-button" type="button" disabled={pending || !eligible} onClick={() => void track("saved")}>{pending ? "Saving…" : "Save to my applications"}<ArrowUpRight aria-hidden="true" /></button>}
    {eligible && (!drive.application || drive.application.stage === "saved") && <><label className={styles.confirm}><input type="checkbox" checked={confirmed} disabled={pending} onChange={(event) => setConfirmed(event.target.checked)} />I have submitted this application using the employer or college instructions.</label><button className="subtle-button" type="button" disabled={pending || !confirmed} onClick={() => void track("applied")}>{pending ? "Recording…" : "Record as applied"}</button></>}
    <p className="form-help">Saving a drive or opening an application page does not submit an application.</p>
    {error && <p className="form-error" role="alert">{error}</p>}{message && <p className="form-success" role="status">{message}</p>}
  </div>;
}

function RelationshipRecord({ relationship, workspace, onSaved }: { relationship: CampusRelationship; workspace: CampusWorkspace; onSaved: () => Promise<void> }) {
  const contact = workspace.contacts.find((row) => row.id === relationship.primaryContactId);
  const linkedin = safeUrl(contact?.linkedinUrl ?? null);
  const email = contact?.email && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(contact.email) ? contact.email : null;
  return <details className={styles.record}>
    <summary><div className={styles.identity}><strong>{workspace.role === "company" ? relationship.collegeName : relationship.companyName}</strong><span>{contact ? `${contact.fullName} · ${contact.jobTitle}` : "No primary contact selected"}</span></div><div className={styles.summaryEnd}><span className={styles.status}>{outreachLabels[relationship.stage]}</span><ChevronDown aria-hidden="true" /></div></summary>
    <div className={styles.detail}>{relationship.notes && <div className={styles.copy}><h4>Shared notes</h4><p>{relationship.notes}</p></div>}
      {contact && <div className={styles.links}>{email && <a href={`mailto:${encodeURIComponent(email)}`}>Open email draft<ArrowUpRight aria-hidden="true" /></a>}{linkedin && <a href={linkedin} target="_blank" rel="noopener noreferrer">Open LinkedIn profile<ArrowUpRight aria-hidden="true" /></a>}</div>}
      <p className={styles.updated}>{relationship.updatedAt ? `Updated ${formattedDate(relationship.updatedAt, "Asia/Kolkata")} · Asia/Kolkata` : "Update time not recorded"}</p>
      <RelationshipForm key={relationship.updatedAt} workspace={workspace} relationship={relationship} onSaved={onSaved} />
    </div>
  </details>;
}
