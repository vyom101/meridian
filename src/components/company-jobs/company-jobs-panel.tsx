"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Plus, RefreshCw } from "lucide-react";
import { SectionHeading } from "@/components/dashboard/shared";
import { workspaceRequest } from "@/components/workspace/application-controls";
import type { CompanyJob } from "@/lib/company-jobs/schemas";
import styles from "@/components/campus/campus.module.css";

function PostingForm({ job, saved }: { job?: CompanyJob; saved(): Promise<void> }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const creationId = useRef<string | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget, values = new FormData(form);
    const get = (name: string) => String(values.get(name) ?? "").trim();
    if (!job && !creationId.current) creationId.current = crypto.randomUUID();
    const body = { title: get("title"), description: get("description"), location: get("location") || null, workPolicy: get("workPolicy") || null,
      applyUrl: get("applyUrl"), isOpen: get("status") === "open", ...(job ? { expectedUpdatedAt: job.updatedAt } : { requestId: creationId.current }) };
    setPending(true); setError(""); setNotice("");
    try {
      await workspaceRequest(job ? `/api/company/jobs/${job.id}` : "/api/company/jobs", job ? "PATCH" : "POST", body);
      if (!job) { form.reset(); creationId.current = null; }
      setNotice(job ? "Posting updated." : "Posting created.");
      try { await saved(); } catch { setNotice("Posting saved. Refresh the list to see the latest details."); }
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The posting could not be saved."); }
    finally { setPending(false); }
  }
  return <form className={styles.form} onSubmit={submit} aria-busy={pending}>
    <p className="form-help">Use a distinct application link for each role. Open postings are available to students; closing one keeps existing applications. Campus drives are managed by the placement team.</p>
    <fieldset className="form-grid" disabled={pending}><legend className="sr-only">Company posting details</legend>
      <label>Role title<input name="title" required minLength={2} maxLength={200} defaultValue={job?.title} /></label>
      <label>Location <span>Optional</span><input name="location" maxLength={200} defaultValue={job?.location ?? ""} /></label>
      <label>Work policy<select name="workPolicy" defaultValue={job?.workPolicy ?? ""}><option value="">Not stated</option><option value="onsite">On-site</option><option value="hybrid">Hybrid</option><option value="remote">Remote</option></select></label>
      <label>Posting status<select name="status" defaultValue={job?.isOpen ? "open" : "closed"}><option value="closed">Closed</option><option value="open">Open to applications</option></select></label>
      <label className="form-wide">Job description<textarea name="description" required minLength={20} maxLength={30000} rows={6} defaultValue={job?.description} /></label>
      <label className="form-wide">Public HTTPS application link<input name="applyUrl" type="url" required maxLength={2000} defaultValue={job?.applyUrl} placeholder="https://…" /></label>
    </fieldset>
    {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="form-success" role="status">{notice}</p>}
    <button className="primary-button" type="submit" disabled={pending}>{pending ? "Saving…" : job ? "Save posting" : "Create posting"}<ArrowUpRight aria-hidden="true" /></button>
  </form>;
}

async function loadCompanyJobs(signal?: AbortSignal): Promise<CompanyJob[]> {
  const response = await fetch("/api/company/jobs", { credentials: "same-origin", cache: "no-store", signal });
  const data = await response.json();
  if (!response.ok || !Array.isArray(data.jobs)) throw new Error(data.error?.message ?? "Company postings could not be loaded.");
  return data.jobs as CompanyJob[];
}

export function CompanyJobsPanel() {
  const router = useRouter();
  const [jobs, setJobs] = useState<CompanyJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const refresh = useCallback(async (signal?: AbortSignal) => {
    setJobs(await loadCompanyJobs(signal)); setError(""); setLoading(false);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    loadCompanyJobs(controller.signal).then((rows) => { setJobs(rows); setError(""); setLoading(false); }).catch((failure) => { if (!controller.signal.aborted) { setError(failure instanceof Error ? failure.message : "Company postings could not be loaded."); setLoading(false); } });
    return () => controller.abort();
  }, []);
  async function reload() { await refresh(); router.refresh(); }
  return <section className={styles.section} id="company-postings" aria-busy={loading}>
    <SectionHeading title="Manage company postings" description="Create and update your company's direct openings." action={<button className="text-action" type="button" onClick={() => void refresh().catch((failure) => setError(failure instanceof Error ? failure.message : "Could not refresh postings."))}><RefreshCw aria-hidden="true" />Refresh</button>} />
    {error && <p className="form-error" role="alert">{error}</p>}
    {loading ? <p role="status">Loading company postings…</p> : <>
      <details className={styles.editor}><summary><Plus aria-hidden="true" />Create a company posting</summary><PostingForm saved={reload} /></details>
      {jobs.length ? <div className={styles.list}>{jobs.map((job) => <details className={styles.editor} key={`${job.id}:${job.updatedAt}`}><summary>{job.title} · {job.isOpen ? "Open" : "Closed"}</summary><PostingForm job={job} saved={reload} /></details>)}</div> : <p className="form-help">No company postings yet. Create one when you have a public application link.</p>}
    </>}
  </section>;
}
