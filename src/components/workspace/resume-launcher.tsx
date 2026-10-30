"use client";

import Link from "next/link";
import { useState } from "react";
import { FilePenLine, ArrowUpRight } from "lucide-react";
import type { TailoredCv } from "@/db/schema/profile-types";
import type { ApplicationWorkspaceDetail } from "@/lib/application-workspace/store";
import { workspaceRequest } from "./application-controls";
import { ResumeEditor } from "./resume-editor";

export function ResumeLauncher({ jobId, resume, onSaved }: { jobId: string; resume: TailoredCv; onSaved?: () => void }) {
  const [workspace, setWorkspace] = useState<ApplicationWorkspaceDetail | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function open() {
    if (pending) return;
    setPending(true); setError("");
    try {
      const saved = await workspaceRequest("/api/workspace/applications", "POST", { jobId, stage: "saved", appliedVia: "direct_portal" });
      if (typeof saved.applicationId !== "string") throw new Error("Your saved application could not be identified. Try again.");
      const response = await fetch(`/api/workspace/applications/${encodeURIComponent(saved.applicationId)}/workspace`, { credentials: "same-origin", cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message ?? data.error ?? "The resume editor could not be opened. Try again.");
      setWorkspace(data); onSaved?.();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The resume editor could not be opened."); }
    finally { setPending(false); }
  }
  return <div className="resume-launcher">
    {!workspace ? <div className="cv-save-control"><p className="form-help">Opening the editor saves this role in your applications. Review and edit the draft before saving a resume version.</p><button type="button" className="primary-button" onClick={open} disabled={pending}><FilePenLine aria-hidden="true" />{pending ? "Opening editor…" : "Open resume editor"}</button></div> : <>
      <Link className="text-action" href={`/dashboard/student/applications/${workspace.applicationId}#resume-studio`}>Open full application workspace<ArrowUpRight aria-hidden="true" /></Link>
      <ResumeEditor applicationId={workspace.applicationId} initialResume={resume} initialVersions={workspace.resumeVersions} usedResumeVersionId={workspace.usedResumeVersionId} applicationStage={workspace.stage} onSaved={onSaved} onUsed={onSaved} />
    </>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}
