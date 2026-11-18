"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { ArrowDownToLine, Check, FileCheck, Save } from "lucide-react";
import type { TailoredCv } from "../../db/schema/profile-types";
import type { ApplicationStage } from "../../lib/dashboard/types";
import type { ResumeReview, ResumeVersion } from "../../lib/resumes/types";
import styles from "./resume-editor.module.css";
import { MobileResumePdfActions } from "./mobile-resume-pdf-actions";
import { loadSavedResumePdf } from "../../lib/resumes/client-pdf";

export type ResumeEditorProps = {
  applicationId: string;
  initialResume?: TailoredCv | null;
  initialVersions?: ResumeVersion[];
  usedResumeVersionId?: string | null;
  applicationStage?: ApplicationStage | null;
  onSaved?: (version: ResumeVersion) => void;
  onUsed?: () => void;
};
const clone = <T,>(value: T): T => structuredClone(value);
const cleanLines = (values: string[]) => values.map((value) => value.trim()).filter(Boolean);
function normalize(resume: TailoredCv): TailoredCv {
  return { ...resume, summary: resume.summary.trim(), skills_categorized: Object.fromEntries(Object.entries(resume.skills_categorized).map(([key, skills]) => [key, cleanLines(skills)])), experience: resume.experience.map((item) => ({ ...item, bullets: cleanLines(item.bullets) })), selected_github_projects: resume.selected_github_projects.map((item) => ({ ...item, technologies: cleanLines(item.technologies), bullets: cleanLines(item.bullets) })) };
}
async function request<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : data.error?.message ?? data.message ?? "This action could not be completed. Try again.");
  return data as T;
}

export function ResumeEditor({ applicationId, initialResume, initialVersions = [], usedResumeVersionId = null, applicationStage, onSaved, onUsed }: ResumeEditorProps) {
  const latest = initialVersions.at(-1);
  const original = initialResume ?? latest?.resume ?? null;
  const [draftValue, setDraft] = useState<TailoredCv | null>(() => original ? clone(original) : null);
  const [sourceValue, setSource] = useState<TailoredCv | null>(() => original ? clone(original) : null);
  const [savedVersions, setVersions] = useState<ResumeVersion[]>([]);
  const versions = [...new Map([...initialVersions, ...savedVersions].map((version) => [version.id, version])).values()].sort((a, b) => a.version - b.version);
  const draft = draftValue ?? initialResume ?? versions.at(-1)?.resume ?? null;
  const source = sourceValue ?? draft;
  const [selectedId, setSelectedId] = useState<string | null>(latest?.id ?? null);
  const [usedSelection, setUsedSelection] = useState({ prop: usedResumeVersionId, value: usedResumeVersionId });
  const usedId = usedSelection.prop === usedResumeVersionId ? usedSelection.value : usedResumeVersionId;
  const setUsedId = (value: string | null) => setUsedSelection({ prop: usedResumeVersionId, value });
  const [review, setReview] = useState<ResumeReview | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [pending, setPending] = useState<"review" | "save" | "pdf" | "used" | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const prefix = useId().replace(/:/g, "");
  const baseUrl = `/api/workspace/applications/${encodeURIComponent(applicationId)}/resume`;
  const selectedVersion = versions.find((version) => version.id === selectedId) ?? versions.at(-1);
  const warnings = review?.issues.filter((issue) => issue.severity === "warning") ?? [];
  const hasUnsavedChanges = draft && (!selectedVersion || JSON.stringify(normalize(draft)) !== JSON.stringify(selectedVersion.resume));
  const fieldId = (path: string) => `${prefix}-${path.replace(/\./g, "-")}`;
  function change(update: (value: TailoredCv) => TailoredCv) {
    if (!sourceValue && source) setSource(clone(source));
    setDraft((current) => current || draft ? update(current ?? draft!) : null); setReview(null); setAcknowledged(false); setError(""); setStatus("");
  }
  const fieldError = (path: string) => review?.issues.some((issue) => issue.severity === "error" && (issue.path === path || issue.path.startsWith(`${path}.`))) || undefined;
  async function run(action: "review" | "save" | "pdf" | "used", work: () => Promise<void>) {
    if (pending) return;
    setPending(action); setError(""); setStatus("");
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message : "This action could not be completed. Try again."); }
    finally { setPending(null); }
  }
  async function reviewDraft() {
    if (!draft) return;
    await run("review", async () => {
      const result = await request<ResumeReview>(`${baseUrl}/review`, { resume: normalize(draft) });
      setReview(result); setAcknowledged(false);
      setStatus(result.canSave ? "Review complete. Check any warnings before saving." : "Review found facts to fix. Follow the linked findings below.");
    });
  }
  async function saveVersion() {
    if (!draft || !review?.canSave || (warnings.length > 0 && !acknowledged)) return;
    await run("save", async () => {
      const result = await request<{ version: ResumeVersion; usedResumeVersionId: string | null }>(baseUrl, { resume: normalize(draft), acknowledgeWarnings: acknowledged });
      setVersions((current) => [...current.filter((version) => version.id !== result.version.id), result.version].sort((a, b) => a.version - b.version));
      setSelectedId(result.version.id); setUsedId(result.usedResumeVersionId); setDraft(clone(result.version.resume)); setReview(result.version.review);
      setStatus(`Version ${result.version.version} saved. Your submitted version has not changed.`); onSaved?.(result.version);
    });
  }
  async function download() {
    if (!selectedVersion) return;
    await run("pdf", async () => {
      const file = await loadSavedResumePdf(applicationId, selectedVersion, new AbortController().signal);
      const url = URL.createObjectURL(file);
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = file.name; document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus(`Downloaded saved version ${selectedVersion.version}.`);
    });
  }
  async function markUsed() {
    if (!selectedVersion || !applicationStage || applicationStage === "saved") return;
    await run("used", async () => { const result = await request<{ usedResumeVersionId: string }>(`${baseUrl}/used`, { versionId: selectedVersion.id }); setUsedId(result.usedResumeVersionId); setStatus(`Version ${selectedVersion.version} recorded as the resume you submitted.`); onUsed?.(); });
  }
  function openVersion(version: ResumeVersion) {
    setSelectedId(version.id); setDraft(clone(version.resume)); setSource(clone(version.resume)); setReview(null); setAcknowledged(false); setError(""); setStatus(`Opened version ${version.version} as an editable draft. The saved version stays unchanged.`);
  }
  if (!draft || !source) return <section className={styles.empty}><h2>Make this resume yours.</h2><p>Generate a tailored draft for this role with the placement assistant, then review and edit it here. Saved versions stay available with this application.</p><Link href="/onboarding">Check your profile evidence</Link></section>;

  return <section id={fieldId("draft")} className={styles.studio} aria-busy={Boolean(pending)}>
    <div className={styles.intro}><div><h2>Your resume, your words.</h2><p>Shape your draft for <strong id={fieldId("target_role")}>{draft.target_role}</strong>. Review the evidence, then save a version you can return to.</p></div><Link href="/onboarding">Edit profile facts</Link></div>
    {versions.length > 0 && <a className={styles.mobileResumeJump} href={`#${fieldId("versions")}`}><ArrowDownToLine size={18} aria-hidden="true" />Saved PDFs<span>Open, save or share</span></a>}
    <div className={styles.layout}>
      <div className={styles.editing}>
        <fieldset disabled={Boolean(pending)} className={styles.fields}><legend>Draft</legend>
          <label htmlFor={fieldId("summary")}>Summary</label><textarea id={fieldId("summary")} aria-invalid={fieldError("summary")} rows={5} maxLength={1600} value={draft.summary} onChange={(event) => change((value) => ({ ...value, summary: event.target.value }))} />
          <h3>Skills</h3><p className={styles.hint}>Separate skills with commas. Include only skills supported by your profile or public repositories.</p>
          <div className={styles.skillGrid}>{Object.entries(draft.skills_categorized).map(([category, skills]) => <label key={category} htmlFor={fieldId(`skills_categorized.${category}`)}><span className={styles.category}>{category}</span><input id={fieldId(`skills_categorized.${category}`)} aria-invalid={fieldError(`skills_categorized.${category}`)} value={skills.join(", ")} maxLength={4000} onChange={(event) => change((value) => ({ ...value, skills_categorized: { ...value.skills_categorized, [category]: event.target.value.split(",").map((skill) => skill.trim()) } }))} /></label>)}</div>
          <h3>Experience</h3><p className={styles.hint}>Choose entries to include. Employer, role and dates come from your saved evidence.</p>
          {source.experience.map((entry, index) => {
            const included = draft.experience.findIndex((item) => item.company === entry.company && item.title === entry.title && item.start_date === entry.start_date && item.end_date === entry.end_date);
            return <div id={fieldId(`experience.${included >= 0 ? included : index}`)} key={index} className={styles.entry}><label className={styles.choice}><input type="checkbox" checked={included >= 0} onChange={(event) => change((value) => ({ ...value, experience: event.target.checked ? [...value.experience, clone(entry)] : value.experience.filter((_, i) => i !== included) }))} /><span><strong>{entry.title} · {entry.company}</strong><span>{entry.start_date} — {entry.end_date ?? "Present"}</span></span></label>{included >= 0 && <label htmlFor={fieldId(`experience.${included}.bullets`)}>Accomplishments <span className={styles.hint}>One per line</span><textarea id={fieldId(`experience.${included}.bullets`)} aria-invalid={fieldError(`experience.${included}`)} rows={4} maxLength={24000} value={draft.experience[included].bullets.join("\n")} onChange={(event) => change((value) => ({ ...value, experience: value.experience.map((item, i) => i === included ? { ...item, bullets: event.target.value.split("\n") } : item) }))} /></label>}</div>;
          })}
          {!source.experience.length && <p className={styles.hint}>No experience is included in this draft. Add your experience in your profile before generating another draft.</p>}
          <h3>Projects</h3><p className={styles.hint}>Choose repositories from this draft and emphasize the relevant work.</p>
          {source.selected_github_projects.map((project, index) => {
            const included = draft.selected_github_projects.findIndex((item) => item.url === project.url);
            return <div id={fieldId(`selected_github_projects.${included >= 0 ? included : index}`)} className={styles.entry} key={index}><label className={styles.choice}><input type="checkbox" checked={included >= 0} onChange={(event) => change((value) => ({ ...value, selected_github_projects: event.target.checked ? [...value.selected_github_projects, clone(project)] : value.selected_github_projects.filter((_, i) => i !== included) }))} /><span><strong>{project.name}</strong><span>{project.technologies.join(", ")}</span></span></label>{included >= 0 && <><label htmlFor={fieldId(`selected_github_projects.${included}.technologies`)}>Project technologies<input id={fieldId(`selected_github_projects.${included}.technologies`)} aria-invalid={fieldError(`selected_github_projects.${included}.technologies`)} value={draft.selected_github_projects[included].technologies.join(", ")} maxLength={2000} onChange={(event) => change((value) => ({ ...value, selected_github_projects: value.selected_github_projects.map((item, i) => i === included ? { ...item, technologies: event.target.value.split(",").map((skill) => skill.trim()) } : item) }))} /></label><label htmlFor={fieldId(`selected_github_projects.${included}.bullets`)}>Project accomplishments <span className={styles.hint}>One per line</span><textarea id={fieldId(`selected_github_projects.${included}.bullets`)} aria-invalid={fieldError(`selected_github_projects.${included}`)} value={draft.selected_github_projects[included].bullets.join("\n")} rows={4} maxLength={10000} onChange={(event) => change((value) => ({ ...value, selected_github_projects: value.selected_github_projects.map((item, i) => i === included ? { ...item, bullets: event.target.value.split("\n") } : item) }))} /></label></>}</div>;
          })}
          <h3 id={fieldId("education")}>Education & certifications</h3><p className={styles.hint}>Qualifications stay tied to your profile. <Link href="/onboarding">Update profile facts</Link> before generating a new draft.</p>
          {draft.education.map((item, index) => <p id={fieldId(`education.${index}`)} className={styles.fact} key={index}><strong>{item.degree}</strong><span>{item.institution} · {item.graduation_year}{item.cgpa === undefined ? "" : ` · CGPA ${item.cgpa}`}</span></p>)}
          {source.certifications.map((item, index) => <label key={index} id={fieldId(`certifications.${index}`)} className={styles.choice}><input type="checkbox" checked={draft.certifications.some((entry) => entry.name === item.name && entry.issuer === item.issuer && entry.issued_at === item.issued_at)} onChange={(event) => change((value) => ({ ...value, certifications: event.target.checked ? [...value.certifications, clone(item)] : value.certifications.filter((entry) => !(entry.name === item.name && entry.issuer === item.issuer && entry.issued_at === item.issued_at)) }))} /><span><strong>{item.name}</strong><span>{item.issuer} · {item.issued_at}</span></span></label>)}
        </fieldset>
        <div className={styles.actions}><button type="button" className="subtle-button" disabled={Boolean(pending)} onClick={reviewDraft}><FileCheck aria-hidden="true" />{pending === "review" ? "Reviewing…" : "Review draft"}</button><button type="button" className="primary-button" disabled={Boolean(pending) || !review?.canSave || (warnings.length > 0 && !acknowledged)} onClick={saveVersion}><Save aria-hidden="true" />{pending === "save" ? "Saving…" : "Save version"}</button></div>
        <p className={styles.hint}>Review after each edit. Saving creates an immutable version; it does not submit an application.</p>
      </div>
      <aside className={styles.sidebar}>
        <div className={styles.review}><h3>Evidence review</h3>{review ? <><p className={styles.coverage}><strong>{review.coverage.percent}%</strong> Keyword coverage</p><p className={styles.hint}>Literal job keywords reflected in supported skills. This is a keyword heuristic, not an employer ATS score or hiring prediction.</p>{review.coverage.missingKeywords.length > 0 && <p className={styles.hint}><strong>Missing:</strong> {review.coverage.missingKeywords.join(", ")}</p>}<ul className={styles.findings}>{review.issues.map((issue, index) => {
          const parts = issue.path.split(".");
          const anchorPath = parts[0] === "skills_categorized" ? parts.slice(0, 2).join(".") : parts.includes("bullets") ? parts.slice(0, parts.indexOf("bullets") + 1).join(".") : parts.includes("technologies") ? parts.slice(0, parts.indexOf("technologies") + 1).join(".") : issue.path;
          return <li key={index} className={issue.severity === "error" ? styles.errorFinding : styles.warningFinding}><a href={`#${fieldId(anchorPath || "draft")}`}><strong>{issue.severity === "error" ? "Fix" : "Check"}: {issue.path || "draft"}</strong></a><span>{issue.message}</span></li>;
        })}</ul>{!review.issues.length && <p>No unsupported facts were detected by these checks. Read the draft carefully before saving.</p>}{warnings.length > 0 && review.canSave && <label className={styles.acknowledgement}><input type="checkbox" checked={acknowledged} disabled={Boolean(pending)} onChange={(event) => setAcknowledged(event.target.checked)} /><span>I checked the flagged wording and confirm that these claims are accurate.</span></label>}</> : <p className={styles.hint}>Review your draft to check saved facts, technical skills and numeric claims. Wording still needs your judgment.</p>}</div>
        <details className={styles.preview}><summary>Read draft preview</summary><div><h3>{draft.target_role}</h3><p>{draft.summary}</p><h4>Skills</h4><p>{Object.values(draft.skills_categorized).flat().join(", ")}</p>{draft.experience.map((item, index) => <div key={index}><h4>{item.title} · {item.company}</h4><ul>{item.bullets.map((bullet, i) => <li key={i}>{bullet}</li>)}</ul></div>)}{draft.selected_github_projects.map((item, index) => <div key={index}><h4>{item.name}</h4><p>{item.url}</p><ul>{item.bullets.map((bullet, i) => <li key={i}>{bullet}</li>)}</ul></div>)}<h4>Education</h4>{draft.education.map((item, i) => <p key={i}>{item.degree} · {item.institution} · {item.graduation_year}</p>)}{draft.certifications.length > 0 && <><h4>Certifications</h4>{draft.certifications.map((item, i) => <p key={i}>{item.name} · {item.issuer}</p>)}</>}</div></details>
        <div id={fieldId("versions")} tabIndex={-1} className={styles.versions}><h3>Saved versions</h3>{versions.length ? <><label htmlFor={`${prefix}-version`}>Version for export or submission</label><select id={`${prefix}-version`} value={selectedVersion?.id ?? ""} disabled={Boolean(pending)} onChange={(event) => setSelectedId(event.target.value)}>{versions.map((version) => <option key={version.id} value={version.id}>Version {version.version}{usedId === version.id ? " · Submitted" : ""}</option>)}</select>{selectedVersion && <><p className={styles.hint}>Saved {new Date(selectedVersion.createdAt).toLocaleString()}. {hasUnsavedChanges ? "The current draft differs from this saved version. Opening it for editing replaces the unsaved draft." : "This saved version matches the draft."}</p><button className="subtle-button" type="button" disabled={Boolean(pending)} onClick={() => openVersion(selectedVersion)}>Open saved version for editing</button><MobileResumePdfActions applicationId={applicationId} version={selectedVersion} disabled={Boolean(pending)} /><button className={`primary-button ${styles.desktopPdfDownload}`} type="button" disabled={Boolean(pending)} onClick={download}><ArrowDownToLine aria-hidden="true" />{pending === "pdf" ? "Preparing PDF…" : "Download saved PDF"}</button><button className="subtle-button" type="button" disabled={Boolean(pending) || !applicationStage || applicationStage === "saved" || usedId === selectedVersion.id} onClick={markUsed}><Check aria-hidden="true" />{usedId === selectedVersion.id ? "Submitted version" : pending === "used" ? "Recording…" : "I submitted this version"}</button><p className={styles.hint}>{!applicationStage || applicationStage === "saved" ? "Mark the application as applied before recording which version you submitted." : "Only choose this after you have submitted this saved version to the employer."}</p></>}</> : <p className={styles.hint}>Save your reviewed draft to keep the first version and unlock PDF download.</p>}</div>
      </aside>
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}<p className={styles.status} role="status" aria-live="polite">{status}</p>
  </section>;
}
