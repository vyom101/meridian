"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Plus, Trash2 } from "lucide-react";
import type { ProfileDraft as Profile } from "@/lib/profile-import/schemas";
import { mergeImportedProfile } from "@/lib/profile-import/merge";
import { CvImport } from "./cv-import";

export function ProfileEditor() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [pending, setPending] = useState(false);
  const [importing, setImporting] = useState(false);
  const [undoImport, setUndoImport] = useState<Profile | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [knownColleges, setKnownColleges] = useState<string[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/workspace/profile", { credentials: "same-origin", cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error("Your profile could not be loaded. Sign in again or retry.");
      const data = await response.json();
      if (!data.profile) throw new Error("Your profile could not be loaded. Please retry.");
      setProfile(data.profile);
      setKnownColleges(Array.isArray(data.knownColleges) ? data.knownColleges.filter((name: unknown): name is string => typeof name === "string").slice(0, 200) : []);
      setError("");
    }).catch((failure) => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Your profile could not be loaded."); });
    return () => controller.abort();
  }, [reload]);
  const update = <K extends keyof Profile>(key: K, value: Profile[K]) => { setUndoImport(null); setProfile((current) => current ? { ...current, [key]: value } : current); };
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile || pending || importing) return;
    if (!profile.education.length) { setError("Add at least one education entry before saving your profile."); return; }
    setPending(true); setError("");
    try {
      const cleanProfile = { ...profile, skills: [...new Set(profile.skills.map((skill) => skill.trim()).filter(Boolean))], past_experience: profile.past_experience.map((item) => ({ ...item, bullets: item.bullets.map((bullet) => bullet.trim()).filter(Boolean) })) };
      const response = await fetch("/api/workspace/profile", { method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile: cleanProfile }) });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : data.error?.message ?? data.message ?? "Your profile could not be saved. Check the fields and retry.");
      router.push("/dashboard/student"); router.refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Your profile could not be saved."); }
    finally { setPending(false); }
  }
  if (!profile) return <div className="profile-editor-status" role="status">{error ? <><p className="form-error">{error}</p><button className="subtle-button" type="button" onClick={() => setReload((value) => value + 1)}>Try again</button></> : "Loading your profile…"}</div>;
  return <form className="profile-editor" onSubmit={save} aria-busy={pending || importing}>
    <CvImport disabled={pending} onBusyChange={setImporting} onImported={(result) => { setUndoImport(profile); setProfile(mergeImportedProfile(profile, result.draft)); setError(""); }} />
    {undoImport && <div><button className="text-action" type="button" disabled={pending || importing} onClick={() => { setProfile(undoImport); setUndoImport(null); }}>Undo CV import</button></div>}
    <fieldset id="profile-essentials" tabIndex={-1} disabled={pending || importing}><legend>The essentials</legend><div className="form-grid">
      <label>Full name<input required maxLength={160} autoComplete="name" value={profile.fullName} onChange={(e) => update("fullName", e.target.value)} /></label>
      <label>College<input required maxLength={200} autoComplete="organization" list="known-colleges" value={profile.collegeName} onChange={(e) => update("collegeName", e.target.value)} />{knownColleges.length > 0 && <span className="form-section-note">Choose your college from the list so your placement team can see your progress.</span>}</label>{knownColleges.length > 0 && <datalist id="known-colleges">{knownColleges.map((name) => <option key={name} value={name} />)}</datalist>}
      <label>Graduation year<input type="number" min={1950} max={2100} value={profile.graduationYear ?? ""} onChange={(e) => update("graduationYear", e.target.value ? Number(e.target.value) : null)} /></label>
      <label>CGPA (out of 10)<input type="number" min={0} max={10} step="0.01" value={profile.cgpa ?? ""} onChange={(e) => update("cgpa", e.target.value ? Number(e.target.value) : null)} /></label>
      <label>GitHub username <span>Optional</span><input maxLength={39} autoCapitalize="none" spellCheck={false} value={profile.githubUsername ?? ""} onChange={(e) => update("githubUsername", e.target.value || null)} placeholder="Your public GitHub username" /></label>
      <label>LinkedIn profile <span>Optional</span><input type="url" maxLength={2000} value={profile.linkedinUrl ?? ""} onChange={(e) => update("linkedinUrl", e.target.value || null)} placeholder="https://www.linkedin.com/in/…" /></label>
      <label className="form-wide">Skills <span>Separate with commas</span><input maxLength={3000} value={profile.skills.join(", ")} onChange={(e) => update("skills", e.target.value.split(",").map((skill) => skill.trim()))} placeholder="TypeScript, React, PostgreSQL" /></label>
    </div></fieldset>
    <fieldset disabled={pending || importing}><legend>Education</legend><p className="form-section-note">Add the qualifications you have earned or are working toward.</p>{profile.education.map((item, index) => <div className="form-repeat" key={index}><div className="form-grid"><label>Institution<input required maxLength={200} value={item.institution} onChange={(e) => update("education", profile.education.map((row, i) => i === index ? { ...row, institution: e.target.value } : row))} /></label><label>Degree or qualification<input required maxLength={200} value={item.degree} onChange={(e) => update("education", profile.education.map((row, i) => i === index ? { ...row, degree: e.target.value } : row))} /></label><label>Graduation year<input type="number" required min={1950} max={2100} value={item.graduation_year ?? ""} onChange={(e) => update("education", profile.education.map((row, i) => i === index ? { ...row, graduation_year: e.target.value ? Number(e.target.value) : null } : row))} /></label><label>CGPA (out of 10) <span>Optional</span><input type="number" min={0} max={10} step="0.01" value={item.cgpa ?? ""} onChange={(e) => update("education", profile.education.map((row, i) => i === index ? { ...row, cgpa: e.target.value ? Number(e.target.value) : undefined } : row))} /></label></div><button type="button" className="text-action" aria-label={`Remove education ${index + 1}`} onClick={() => update("education", profile.education.filter((_, i) => i !== index))}><Trash2 aria-hidden="true" />Remove education</button></div>)}<button type="button" className="subtle-button" disabled={profile.education.length >= 10} onClick={() => update("education", [...profile.education, { institution: profile.collegeName, degree: "", graduation_year: profile.graduationYear ?? new Date().getFullYear() }])}><Plus aria-hidden="true" />Add education</button></fieldset>
    <fieldset disabled={pending || importing}><legend>Experience</legend><p className="form-section-note">Internships, employment and meaningful project work. Leave this empty if you are just starting.</p>{profile.past_experience.map((item, index) => <div className="form-repeat" key={index}><div className="form-grid"><label>Company or organization<input required maxLength={200} value={item.company} onChange={(e) => update("past_experience", profile.past_experience.map((row, i) => i === index ? { ...row, company: e.target.value } : row))} /></label><label>Role<input required maxLength={200} value={item.title} onChange={(e) => update("past_experience", profile.past_experience.map((row, i) => i === index ? { ...row, title: e.target.value } : row))} /></label><label>Started<input required type="month" value={item.start_date} onChange={(e) => update("past_experience", profile.past_experience.map((row, i) => i === index ? { ...row, start_date: e.target.value } : row))} /></label><label>Ended<input type="month" required={item.end_date !== null} disabled={item.end_date === null} value={item.end_date ?? ""} onChange={(e) => update("past_experience", profile.past_experience.map((row, i) => i === index ? { ...row, end_date: e.target.value } : row))} /></label><label className="profile-current-role"><input type="checkbox" checked={item.end_date === null} onChange={(e) => update("past_experience", profile.past_experience.map((row, i) => i === index ? { ...row, end_date: e.target.checked ? null : "" } : row))} /><span>I currently work here</span></label><label className="form-wide">What did you do? <span>One accomplishment per line; include only facts you can support.</span><textarea required maxLength={12000} rows={4} value={item.bullets.join("\n")} onChange={(e) => update("past_experience", profile.past_experience.map((row, i) => i === index ? { ...row, bullets: e.target.value.split("\n") } : row))} /></label></div><button type="button" className="text-action" aria-label={`Remove experience ${index + 1}`} onClick={() => update("past_experience", profile.past_experience.filter((_, i) => i !== index))}><Trash2 aria-hidden="true" />Remove experience</button></div>)}<button type="button" className="subtle-button" disabled={profile.past_experience.length >= 20} onClick={() => update("past_experience", [...profile.past_experience, { company: "", title: "", start_date: "", end_date: null, bullets: [] }])}><Plus aria-hidden="true" />Add experience</button></fieldset>
    <fieldset disabled={pending || importing}><legend>Certificates</legend>{profile.certificates.map((item, index) => <div className="form-repeat" key={index}><div className="form-grid"><label>Certificate<input required maxLength={200} value={item.name} onChange={(e) => update("certificates", profile.certificates.map((row, i) => i === index ? { ...row, name: e.target.value } : row))} /></label><label>Issued by<input required maxLength={200} value={item.issuer} onChange={(e) => update("certificates", profile.certificates.map((row, i) => i === index ? { ...row, issuer: e.target.value } : row))} /></label><label>Issue date<input required type="month" value={item.issued_at} onChange={(e) => update("certificates", profile.certificates.map((row, i) => i === index ? { ...row, issued_at: e.target.value } : row))} /></label><label>Credential URL <span>Optional</span><input type="url" maxLength={2000} value={item.credential_url ?? ""} onChange={(e) => update("certificates", profile.certificates.map((row, i) => i === index ? { ...row, credential_url: e.target.value || undefined } : row))} /></label></div><button type="button" className="text-action" aria-label={`Remove certificate ${index + 1}`} onClick={() => update("certificates", profile.certificates.filter((_, i) => i !== index))}><Trash2 aria-hidden="true" />Remove certificate</button></div>)}<button type="button" className="subtle-button" disabled={profile.certificates.length >= 30} onClick={() => update("certificates", [...profile.certificates, { name: "", issuer: "", issued_at: "" }])}><Plus aria-hidden="true" />Add certificate</button></fieldset>
    <div className="consent-panel"><label><input type="checkbox" disabled={pending || importing} checked={profile.collegeSharing} onChange={(e) => update("collegeSharing", e.target.checked)} /><span><strong>Share my placement progress with my college</strong><span>The placement team for your named college can see your application stages, skills and saved GitHub evidence. Your CV and email contents stay private. You can turn this off here at any time.</span></span></label></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="form-submit"><p>Use only your own information. The resume agent will work from the profile you save.</p><button className="primary-button" type="submit" disabled={pending || importing}>{pending ? "Saving…" : "Save profile & open workspace"}<ArrowRight aria-hidden="true" /></button></div>
  </form>;
}
