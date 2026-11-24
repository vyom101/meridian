"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Plus } from "lucide-react";
import type { ApplicationStage, DashboardApplication } from "@/lib/dashboard/types";
import { stageLabels, stageOrder } from "@/lib/dashboard/presentation";
import type { TailoredCv } from "@/db/schema/profile-types";

export async function workspaceRequest(url: string, method: string, body: unknown) {
  const response = await fetch(url, { method, credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : data.error?.message ?? data.message ?? "The change could not be saved. Please retry.");
  return data;
}

export function SaveJobButton({ jobId, saved = false, onSaved }: { jobId: string; saved?: boolean; onSaved?: () => void }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "saving" | "saved">(saved ? "saved" : "idle");
  const [error, setError] = useState("");
  async function save() {
    if (state !== "idle") return;
    setState("saving"); setError("");
    try { await workspaceRequest("/api/workspace/applications", "POST", { jobId, stage: "saved", appliedVia: "direct_portal" }); setState("saved"); onSaved?.(); router.refresh(); }
    catch (failure) { setState("idle"); setError(failure instanceof Error ? failure.message : "The role could not be saved."); }
  }
  return <span className="save-job-control"><button type="button" className="subtle-button" onClick={save} disabled={state !== "idle"}>{state === "saving" ? "Saving…" : state === "saved" ? "Saved to applications" : "Save role"}</button>{error && <span className="form-error" role="alert">{error}</span>}</span>;
}

export function SaveResumeButton({ jobId, resume }: { jobId: string; resume: TailoredCv }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");
  async function save() {
    if (state !== "idle") return;
    setState("saving"); setError("");
    try {
      const application = await workspaceRequest("/api/workspace/applications", "POST", { jobId, stage: "saved", appliedVia: "direct_portal" });
      if (typeof application.applicationId !== "string") throw new Error("The application could not be identified. Please retry.");
      await workspaceRequest("/api/workspace/applications/" + encodeURIComponent(application.applicationId) + "/cv", "POST", { resume });
      setState("saved"); router.refresh();
    } catch (failure) { setState("idle"); setError(failure instanceof Error ? failure.message : "The CV could not be saved."); }
  }
  return <div className="cv-save-control"><button className="subtle-button" type="button" disabled={state !== "idle"} onClick={save}>{state === "saving" ? "Saving CV…" : state === "saved" ? "CV saved to this application" : "Save CV to this application"}</button>{error && <p className="form-error" role="alert">{error}</p>}{state === "saved" && <p className="form-success" role="status">Your reviewed CV is saved with this role.</p>}</div>;
}

export function ApplicationStageEditor({ application, onSaved }: { application: DashboardApplication; onSaved?: () => void }) {
  const router = useRouter();
  const [stage, setStage] = useState<ApplicationStage>(application.stage ?? "saved");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function save(event: FormEvent) {
    event.preventDefault(); if (pending) return;
    setPending(true); setError(""); setMessage("");
    try { await workspaceRequest("/api/workspace/applications/" + encodeURIComponent(application.id), "PATCH", { stage }); setMessage("Application stage saved."); onSaved?.(); router.refresh(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The stage could not be saved."); }
    finally { setPending(false); }
  }
  return <form className="stage-editor" onSubmit={save} aria-busy={pending}><label>Update application stage<select value={stage} onChange={(e) => { setStage(e.target.value as ApplicationStage); setMessage(""); }} disabled={pending}>{stageOrder.map((key) => <option key={key} value={key}>{stageLabels[key]}</option>)}</select></label><button type="submit" className="primary-button" disabled={pending}>{pending ? "Saving…" : "Save stage"}</button><p className="form-help">Choose Applied only after you have submitted the employer’s application.</p>{error && <p className="form-error" role="alert">{error}</p>}{message && <p className="form-success" role="status">{message}</p>}</form>;
}

export function ManualApplicationForm() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const value = (name: string) => String(values.get(name) ?? "").trim();
    const body = { companyName: value("companyName"), title: value("title"), description: value("description"), stage: value("stage"), appliedVia: value("appliedVia"), ...(value("companyDomain") ? { companyDomain: value("companyDomain") } : {}), ...(value("sourceUrl") ? { sourceUrl: value("sourceUrl") } : {}), ...(value("location") ? { location: value("location") } : {}), ...(value("workPolicy") ? { workPolicy: value("workPolicy") } : {}) };
    setPending(true); setError(""); setMessage("");
    try { await workspaceRequest("/api/workspace/applications", "POST", body); setMessage("Application added to your tracker."); form.reset(); router.refresh(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The application could not be added."); }
    finally { setPending(false); }
  }
  return <details className="manual-application"><summary><Plus aria-hidden="true" />Add an application you found elsewhere</summary><form onSubmit={submit} aria-busy={pending}><p>Paste a real job description to save the role or record an application you have already submitted.</p><fieldset disabled={pending} className="form-grid"><legend className="sr-only">Application details</legend><label>Company<input name="companyName" required maxLength={200} /></label><label>Role title<input name="title" required maxLength={200} /></label><label>Company website domain <span>Optional; for example acme.com</span><input name="companyDomain" maxLength={253} autoCapitalize="none" spellCheck={false} /></label><label>Original job URL <span>Optional</span><input name="sourceUrl" type="url" maxLength={2000} placeholder="https://…" /></label><label>Location <span>Optional</span><input name="location" maxLength={200} /></label><label>Work policy<select name="workPolicy" defaultValue=""><option value="">Not stated</option><option value="remote">Remote</option><option value="hybrid">Hybrid</option><option value="onsite">On-site</option></select></label><label className="form-wide">Job description<textarea name="description" required minLength={20} maxLength={30000} rows={5} /></label><label>Current stage<select name="stage" defaultValue="saved"><option value="saved">Saved — I have not applied</option><option value="applied">Applied — I have submitted it</option></select></label><label>Application route<select name="appliedVia" defaultValue="direct_portal"><option value="direct_portal">Employer / job portal</option><option value="college_tpo">College placement team</option><option value="cold_outreach">Direct outreach</option></select></label></fieldset>{error && <p className="form-error" role="alert">{error}</p>}{message && <p className="form-success" role="status">{message}</p>}<button type="submit" className="primary-button" disabled={pending}>{pending ? "Saving…" : "Add to my applications"}<ArrowUpRight aria-hidden="true" /></button></form></details>;
}

/**
 * Shown with a generated CV: records the role in the student's tracker together with this
 * exact CV, so a downloaded CV never leaves the application untracked.
 */
export function TrackWithCv({ jobId, resume, onTracked }: { jobId: string; resume: TailoredCv; onTracked?: () => void }) {
  const router = useRouter();
  const [state, setState] = useState<{ stage: ApplicationStage; applicationId: string; cvAttached: boolean } | null>(null);
  const [pending, setPending] = useState<"applied" | "saved" | null>(null);
  const [error, setError] = useState("");
  async function track(stage: "applied" | "saved") {
    if (pending) return;
    setPending(stage); setError("");
    try {
      const application = await workspaceRequest("/api/workspace/applications", "POST", { jobId, stage, appliedVia: "direct_portal" });
      if (typeof application.applicationId !== "string") throw new Error("The application could not be identified. Please retry.");
      let cvAttached = true;
      // The role is tracked even if this CV can't be attached (for example after the role was renamed).
      try { await workspaceRequest("/api/workspace/applications/" + encodeURIComponent(application.applicationId) + "/cv", "POST", { resume }); }
      catch { cvAttached = false; }
      setState({ stage: application.stage, applicationId: application.applicationId, cvAttached });
      onTracked?.(); router.refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The role could not be added to your applications."); }
    finally { setPending(null); }
  }
  if (state) return <div className="cv-track" role="status">
    <p><strong>{state.stage === "applied" ? "Added as applied." : state.stage === "saved" ? "Saved to your applications." : `Already in your applications at the ${stageLabels[state.stage]} stage.`}</strong> {state.cvAttached ? "This CV is attached to it." : "Attach a CV from the application page."}{state.stage === "saved" ? " Mark it applied there once you send it." : " Email updates from this company can now update it."}</p>
    <a className="text-action" href={`/dashboard/student/applications/${state.applicationId}`}>Open application<ArrowUpRight aria-hidden="true" /></a>
  </div>;
  return <div className="cv-track">
    <p><strong>Applied with this CV?</strong> Add it to your applications so its stages, reminders and emails stay in one place.</p>
    <div className="cv-track-actions">
      <button type="button" className="primary-button" disabled={!!pending} onClick={() => void track("applied")}>{pending === "applied" ? "Adding…" : "I applied with this CV"}</button>
      <button type="button" className="subtle-button" disabled={!!pending} onClick={() => void track("saved")}>{pending === "saved" ? "Saving…" : "Save for later"}</button>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}
