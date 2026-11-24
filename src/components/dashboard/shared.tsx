"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, ChevronDown, FileText, Mail, Search } from "lucide-react";
import { channelLabel, displayName, filterApplications, filterStudents, initials, mainTechnologies, outreachLabels, readableDate, stageLabels, stageOrder } from "@/lib/dashboard/presentation";
import type { ApplicationStage, DashboardApplication, DashboardContact, DashboardJob, DashboardMode, DashboardSnapshot, DashboardStudent } from "@/lib/dashboard/types";
import { groupApplicationsByLane } from "./application-board";
import { ApplicationStageEditor } from "@/components/workspace/application-controls";
import { HiringDecision } from "./hiring-decision";

export type AskAssistant = (text: string, jobId?: string) => void;
export function SectionHeading({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <div className="section-heading"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>;
}
export function Avatar({ name, small = false }: { name: string; small?: boolean }) {
  return <span className={`person-avatar${small ? " is-small" : ""}`} aria-hidden="true">{initials(name)}</span>;
}
export function CompanyMark({ name }: { name: string }) { return <span className="company-mark" data-tone={name.length % 3} aria-hidden="true">{initials(name)}</span>; }
export function StageBadge({ stage }: { stage: ApplicationStage | null }) { return <span className="stage-badge" data-stage={stage ?? "unset"}><span />{stage ? stageLabels[stage] : "Not set"}</span>; }
export function MetricStrip({ items }: { items: { label: string; value: number; detail?: string }[] }) {
  return <dl className="metric-strip">{items.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}{item.detail && <span>{item.detail}</span>}</dd></div>)}</dl>;
}
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="workspace-empty"><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
}
export function TextAction({ children, onClick }: { children: ReactNode; onClick: () => void }) { return <button type="button" className="text-action" onClick={onClick}>{children}<ArrowUpRight aria-hidden="true" /></button>; }

function ApplicationDetail({ application, snapshot, onAsk }: { application: DashboardApplication; snapshot: DashboardSnapshot; onAsk: AskAssistant }) {
  const canViewCv = snapshot.role === "student" && application.studentId === snapshot.viewer.id && !!application.jobId;
  return <div className="record-detail">
    <p>{application.reason ? displayName(application.reason, snapshot.mode) : "No update details have been added yet."}</p>
    <dl>
      <div><dt>Role</dt><dd>{application.jobTitle}</dd></div>
      <div><dt>Channel</dt><dd>{channelLabel(application.channel)}</dd></div>
      <div><dt>Applied via</dt><dd>{application.appliedVia?.replaceAll("_", " ") ?? "Not recorded"}</dd></div>
      {readableDate(application.updatedAt) && <div><dt>Last update</dt><dd>{readableDate(application.updatedAt)}</dd></div>}
      {application.cv && <div><dt>Resume</dt><dd>CV saved for this application</dd></div>}
    </dl>
    {application.cv && canViewCv && <button className="subtle-button" type="button" onClick={() => onAsk("Show my saved CV for " + application.jobTitle, application.jobId!)}><FileText aria-hidden="true" />View saved CV<ArrowUpRight aria-hidden="true" /></button>}
    {snapshot.mode === "live" && snapshot.role === "student" && application.studentId === snapshot.viewer.id && <Link className="primary-button" href={`/dashboard/student/applications/${application.id}`}>Open application workspace<ArrowUpRight aria-hidden="true" /></Link>}
    {snapshot.mode === "live" && snapshot.role === "student" && application.studentId === snapshot.viewer.id && <ApplicationStageEditor key={application.id + ":" + application.stage} application={application} />}
  </div>;
}

function applicationLabel(application: DashboardApplication, mode: DashboardMode) {
  return `View details for ${application.studentName}, ${application.jobTitle}, ${displayName(application.companyName, mode)}, ${application.stage ? stageLabels[application.stage] : "Stage not set"}, ${channelLabel(application.channel)}`;
}

export function ApplicationList({ snapshot, showStudent = false, onAsk }: { snapshot: DashboardSnapshot; showStudent?: boolean; onAsk: AskAssistant }) {
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState<ApplicationStage | "all">("all");
  const [channel, setChannel] = useState<DashboardApplication["channel"] | "all">("all");
  const [view, setView] = useState<"board" | "list">(showStudent ? "list" : "board");
  const rows = filterApplications(snapshot.applications, { query, stage, channel });
  const lanes = groupApplicationsByLane(rows);
  const reset = () => { setQuery(""); setStage("all"); setChannel("all"); };
  const visibleStages = stageOrder.filter((key) => snapshot.applications.some((application) => application.stage === key));
  const filtered = !!query || stage !== "all" || channel !== "all";
  return <section className="workspace-panel application-panel" id={showStudent ? "student-applications" : "applications"}>
    <SectionHeading title={showStudent ? "Student progress" : "Your applications"} description={showStudent ? "Every student. Both application channels." : "From a first possibility to a final decision."} action={<div className="application-view-switch" role="group" aria-label="Application view"><button type="button" aria-pressed={view === "board"} onClick={() => setView("board")}>Board</button><button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>List</button></div>} />
    <div className="application-stage-tabs" aria-label="Quick application stages">
      <button type="button" aria-pressed={stage === "all"} onClick={() => setStage("all")}>All applications<span>{snapshot.applications.length}</span></button>
      {visibleStages.map((key) => <button key={key} type="button" aria-pressed={stage === key} onClick={() => setStage(key)}>{stageLabels[key]}<span>{snapshot.applications.filter((application) => application.stage === key).length}</span></button>)}
    </div>
    <div className="record-filters">
      <label className="search-field"><Search aria-hidden="true" /><span className="sr-only">Search applications</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={showStudent ? "Student, role or company" : "Role or company"} /></label>
      <label className="select-field"><span className="sr-only">Application stage</span><select value={stage} onChange={(event) => setStage(event.target.value as ApplicationStage | "all")}><option value="all">All stages</option>{stageOrder.map((key) => <option key={key} value={key}>{stageLabels[key]}</option>)}</select></label>
      <label className="select-field"><span className="sr-only">Application channel</span><select value={channel ?? "all"} onChange={(event) => setChannel(event.target.value as "all" | "on_campus_tpo" | "direct_off_campus")}><option value="all">All channels</option><option value="on_campus_tpo">Campus</option><option value="direct_off_campus">Direct</option></select></label>
    </div>
    {view === "board" ? <div className="application-board">
      {lanes.map((lane) => <section className="application-lane" data-lane={lane.id} key={lane.id} aria-label={`${lane.title} applications`}>
        <div className="application-lane-heading"><h3>{lane.title}</h3><span className="application-lane-count">{lane.applications.length}</span></div>
        {lane.applications.map((application) => <details className="application-board-card" key={application.id}>
          <summary aria-label={applicationLabel(application, snapshot.mode)}>
            <div className="board-card-heading"><StageBadge stage={application.stage} /><span className="record-channel">{channelLabel(application.channel)}</span></div>
            <h4>{showStudent ? application.studentName : application.jobTitle}</h4>
            <p className="board-card-company">{showStudent ? `${application.jobTitle} · ` : ""}{displayName(application.companyName, snapshot.mode)}</p>
            <div className="board-card-meta">{application.location && <span>{application.location}</span>}<time dateTime={application.updatedAt ?? undefined}>{readableDate(application.updatedAt) ? `Updated ${readableDate(application.updatedAt)}` : "Update not recorded"}</time></div>
            <span className="board-card-expand">Details{application.cv ? " · CV saved" : ""}<ChevronDown aria-hidden="true" /></span>
          </summary>
          <ApplicationDetail application={application} snapshot={snapshot} onAsk={onAsk} />
        </details>)}
        {!lane.applications.length && <p className="application-lane-empty">{filtered ? "No matches in this lane." : lane.id === "saved" ? "Your saved roles will appear here." : lane.id === "in_motion" ? "Applications in progress will appear here." : "Offers and decisions will appear here."}</p>}
        {lane.id === "saved" && lane.applications.some((application) => application.stage === null) && <p className="quiet-note">Includes applications with no stage recorded.</p>}
      </section>)}
    </div> : <>
      <div className="application-table-head" aria-hidden="true"><span>{showStudent ? "Student & role" : "Role & company"}</span><span className="record-channel">Channel</span><span>Stage</span><span className="record-date">Updated</span><span /></div>
      <div className="application-list">{rows.map((application) => <details className="application-record" key={application.id}>
      <summary aria-label={applicationLabel(application, snapshot.mode)}>
        <div className="record-identity">{showStudent ? <Avatar name={application.studentName} /> : <CompanyMark name={displayName(application.companyName, snapshot.mode)} />}<div><h3>{showStudent ? application.studentName : application.jobTitle}</h3><p>{showStudent ? application.jobTitle + " · " : ""}{displayName(application.companyName, snapshot.mode)}{application.location ? " · " + application.location : ""}</p></div></div>
        <span className="record-channel">{channelLabel(application.channel)}</span><StageBadge stage={application.stage} />
        <time className="record-date" dateTime={application.updatedAt ?? undefined}>{readableDate(application.updatedAt) || "Not recorded"}</time><ChevronDown aria-hidden="true" />
      </summary>
      <ApplicationDetail application={application} snapshot={snapshot} onAsk={onAsk} />
    </details>)}</div></>}
    {!rows.length && <EmptyState title={snapshot.applications.length ? "No applications match" : "Your pipeline starts here"} action={filtered ? <button className="text-action" type="button" onClick={reset}>Reset filters<ArrowRight aria-hidden="true" /></button> : <a className="text-action" href={showStudent ? "#outreach" : "#opportunities"}>{showStudent ? "Explore company relationships" : "Explore available roles"}<ArrowRight aria-hidden="true" /></a>}>{snapshot.applications.length ? "Try another role, name, stage or channel." : "Applications will appear here as your placement journey moves forward."}</EmptyState>}
    <div className="panel-footer"><span role="status" aria-live="polite">Showing {rows.length} of {snapshot.applications.length} applications</span>{filtered && <button className="text-action" type="button" onClick={reset}>Clear filters</button>}<span className="quiet-note">Campus + direct, together</span></div>
  </section>;
}
export function RoleList({ jobs, mode, onAsk, allowCv = false }: { jobs: DashboardJob[]; mode: DashboardMode; onAsk: AskAssistant; allowCv?: boolean }) {
  const [channel, setChannel] = useState<"all" | "on_campus_tpo" | "direct_off_campus">("all");
  const rows = jobs.filter((job) => channel === "all" || job.channel === channel);
  const [shown, setShown] = useState(6);
  return <><div className="segmented-control" role="group" aria-label="Filter opportunities by channel">{([{ key: "all", label: "All roles" }, { key: "on_campus_tpo", label: "Campus" }, { key: "direct_off_campus", label: "Direct" }] as const).map((item) => <button type="button" key={item.key} aria-pressed={channel === item.key} onClick={() => setChannel(item.key)}>{item.label}</button>)}</div>
    <div className="opportunity-grid">{rows.slice(0, shown).map((job) => <article className="opportunity" key={job.id}>
      <div className="opportunity-heading"><div className="opportunity-company"><CompanyMark name={displayName(job.companyName, mode)} /><div><span>{displayName(job.companyName, mode)}</span><small>{channelLabel(job.channel)}</small></div></div><h3>{job.title}</h3></div>
      <div className="opportunity-content"><p className="job-location">{[job.location, job.workPolicy].filter(Boolean).join(" · ") || "Location not shared"}</p><div className="skill-list">{job.keywords.slice(0, 4).map((keyword) => <span key={keyword}>{keyword}</span>)}</div></div>
      <details className="job-details"><summary>Role details<ChevronDown aria-hidden="true" /></summary><div><p>{displayName(job.description, mode)}</p>{allowCv && <button type="button" className="primary-button" onClick={() => onAsk(`Tailor my CV for ${job.title}`, job.id)}>Tailor my CV<ArrowUpRight aria-hidden="true" /></button>}</div></details>
    </article>)}</div>
    {rows.length > shown && <div className="opportunity-more"><button type="button" className="subtle-button" onClick={() => setShown((count) => count + 6)}>Show {Math.min(6, rows.length - shown)} more</button><span>{shown} of {rows.length} shown</span></div>}
    {!rows.length && <EmptyState title={jobs.length ? "No roles in this channel" : "New roles start here"} action={channel !== "all" ? <button className="text-action" type="button" onClick={() => setChannel("all")}>Show all roles<ArrowRight aria-hidden="true" /></button> : undefined}>{jobs.length ? "Switch to all roles to see the opportunities available." : "Roles will appear here when they are added to your placement workspace."}</EmptyState>}
  </>;
}
export function ConnectionList({ contacts, mode }: { contacts: DashboardContact[]; mode: DashboardMode }) {
  return <div className="connection-list">{contacts.length ? contacts.map((contact) => <details className="connection-row" key={contact.id}><summary><Avatar name={contact.fullName} small /><span><strong>{contact.fullName}</strong><small>{contact.jobTitle} · {displayName(contact.companyName, mode)}</small></span><ChevronDown aria-hidden="true" /></summary><div className="connection-detail"><p>{[contact.location, contact.isAlumni ? `${contact.alumniCollegeName ?? "College"} alumnus` : null].filter(Boolean).join(" · ")}</p>{mode === "demo" ? <span className="quiet-note">Example connection · profile details are fictional.</span> : contact.email ? <a className="text-action" href={`mailto:${contact.email}`}><Mail aria-hidden="true" />Email contact</a> : /^https:\/\/(www\.)?linkedin\.com\/in\//i.test(contact.linkedinUrl) ? <a className="text-action" href={contact.linkedinUrl} target="_blank" rel="noopener noreferrer">View LinkedIn<ArrowUpRight aria-hidden="true" /></a> : <span>Contact profile is unavailable.</span>}</div></details>) : <EmptyState title="Your network can grow here">Ask the assistant to find relevant alumni and company contacts.</EmptyState>}</div>;
}
export function OutreachList({ snapshot }: { snapshot: DashboardSnapshot }) {
  return <div className="outreach-list">{snapshot.outreach.map((relationship) => <details className="outreach-row" key={relationship.id}><summary><CompanyMark name={snapshot.role === "company" ? relationship.collegeName : displayName(relationship.companyName, snapshot.mode)} /><span><strong>{snapshot.role === "company" ? relationship.collegeName : displayName(relationship.companyName, snapshot.mode)}</strong><small>{snapshot.role === "company" ? relationship.tpoName ?? "Placement team" : relationship.contactName ?? "Contact not added"}</small></span><span className="outreach-stage" data-stage={relationship.stage}>{relationship.stage ? outreachLabels[relationship.stage] : "Not set"}</span></summary><div className="outreach-detail"><p>{relationship.notes ? displayName(relationship.notes, snapshot.mode) : "No conversation notes yet."}</p>{snapshot.role !== "company" && <span>{relationship.collegeName}</span>}</div></details>)}{!snapshot.outreach.length && <EmptyState title="Room for a new conversation">Campus relationships will appear here as your hiring conversations develop.</EmptyState>}</div>;
}
export function ActivityList({ snapshot }: { snapshot: DashboardSnapshot }) {
  return <div className="activity-list">{snapshot.activity.slice(0, 4).map((activity) => <div className="activity-row" key={activity.id}><span className="activity-dot" data-agent={activity.isAgent} /><div><strong>{displayName(activity.title, snapshot.mode)}</strong><p>{displayName(activity.detail, snapshot.mode)}</p>{readableDate(activity.createdAt) && <time dateTime={activity.createdAt ?? undefined}>{readableDate(activity.createdAt)}</time>}</div></div>)}{!snapshot.activity.length && <p className="empty-inline">Application updates will appear here as your pipeline moves.</p>}</div>;
}
export function CandidateList({ snapshot, onAsk }: { snapshot: DashboardSnapshot; onAsk: AskAssistant }) {
  const [query, setQuery] = useState("");
  const [minCgpa, setMinCgpa] = useState(0);
  const [projectsOnly, setProjectsOnly] = useState(false);
  const rows = filterStudents(snapshot.students, { query, minCgpa, projectsOnly });
  const filtered = !!query || minCgpa > 0 || projectsOnly;
  const reset = () => { setQuery(""); setMinCgpa(0); setProjectsOnly(false); };
  return <section className="workspace-panel" id="candidates"><SectionHeading title="Meet your candidates" description="The applicants behind your roles. Start with their work." action={<span className="record-count">{rows.length} {rows.length === 1 ? "candidate" : "candidates"}</span>} />
    <div className="record-filters"><label className="search-field"><Search aria-hidden="true" /><span className="sr-only">Search candidates</span><input type="search" placeholder="Name, college, or skill" value={query} onChange={(event) => setQuery(event.target.value)} /></label><label className="select-field"><span className="sr-only">Minimum CGPA</span><select value={minCgpa} onChange={(event) => setMinCgpa(Number(event.target.value))}><option value={0}>Any CGPA</option><option value={8}>8.0 and above</option><option value={9}>9.0 and above</option></select></label></div>
    <label className="filter-checkbox"><input type="checkbox" checked={projectsOnly} onChange={(event) => setProjectsOnly(event.target.checked)} />With saved GitHub projects</label>
    <div className="candidate-list">{rows.map((student) => <Candidate key={student.id} student={student} mode={snapshot.mode} applications={snapshot.applications} />)}</div>
    {!rows.length && <EmptyState title={snapshot.students.length ? "No candidates match these filters" : "Your next hire starts here"} action={filtered ? <button className="text-action" type="button" onClick={reset}>Reset filters<ArrowRight aria-hidden="true" /></button> : undefined}>{snapshot.students.length ? "Try a different skill or a lower CGPA threshold." : "Candidates will appear here as students apply to your roles."}</EmptyState>}
    <div className="panel-footer"><span role="status" aria-live="polite">{rows.length} of {snapshot.students.length} applicants</span>{filtered && <button className="text-action" type="button" onClick={reset}>Clear filters</button>}<TextAction onClick={() => onAsk("Show candidates with React and TypeScript skills")}>Ask about skills</TextAction></div>
  </section>;
}
function Candidate({ student, mode, applications }: { student: DashboardStudent; mode: DashboardMode; applications: DashboardApplication[] }) {
  const studentApplications = applications.filter((entry) => entry.studentId === student.id);
  return <details className="candidate-row">
    <summary>
      <div className="candidate-identity"><Avatar name={student.fullName} /><span className="candidate-name"><strong>{student.fullName}</strong><small>{student.collegeName} · {student.graduationYear ?? "Year not shared"}</small></span><span className="candidate-grade">{student.cgpa?.toFixed(2) ?? "—"}<small>CGPA</small></span><ChevronDown aria-hidden="true" /></div>
      <div className="candidate-preview"><div className="skill-list">{student.skills.slice(0, 6).map((skill) => <span key={skill}>{skill}</span>)}</div><p>{student.projects.length} saved {student.projects.length === 1 ? "project" : "projects"}{studentApplications.length === 1 && <><span className="candidate-separator">·</span><StageBadge stage={studentApplications[0].stage} /></>}{studentApplications.length > 1 && <><span className="candidate-separator">·</span>{studentApplications.length} applications</>}</p></div>
    </summary>
    <div className="candidate-detail">{studentApplications.map((application) => <HiringDecision key={application.id} application={application} mode={mode} />)}{student.projects.map((project) => <div className="project-evidence" key={project.url}><strong>{project.name}</strong><p>{displayName(project.description, mode)}</p><span>{(() => { const tech = mainTechnologies(project.technologies); return [...tech.shown, ...(tech.more ? [`+${tech.more} more`] : [])].join(" · "); })()}{project.technologies.length ? " · " : ""}{project.commits} repository commits</span>{mode === "live" && /^https:\/\/github\.com\/[\w-]+\/[\w.-]+\/?$/.test(project.url) && <a href={project.url} className="text-action" target="_blank" rel="noopener noreferrer">View repository<ArrowUpRight aria-hidden="true" /></a>}</div>)}{!student.projects.length && <p>No GitHub project evidence has been saved.</p>}{student.education.map((education) => <p key={`${education.institution}-${education.degree}`}>{education.degree} · {education.graduationYear}</p>)}</div>
  </details>;
}
export function ProfileSummary({ student, mode, onAsk, target }: { student?: DashboardStudent; mode: DashboardMode; onAsk: AskAssistant; target?: DashboardJob }) {
  if (!student) return <section id="profile" className="workspace-panel"><EmptyState title="Start with your experience">Your education, skills and projects will appear here when your profile is connected.</EmptyState></section>;
  return <section className="profile-panel" id="profile" aria-label="Resume studio">
    <h2><span>YOUR WORK.</span>{" "}<span>YOUR EDGE.</span></h2>
    <p>Turn your experience and GitHub projects into a CV for the role you want.</p>{mode === "live" && <a className="profile-edit-link" href="/onboarding">Edit your profile<ArrowUpRight aria-hidden="true" /></a>}
    <div className="profile-evidence"><span><strong>{student.projects.length}</strong>GitHub {student.projects.length === 1 ? "project" : "projects"}</span><span><strong>{student.skills.length}</strong>profile skills</span></div>
    <div className="profile-projects">{student.projects.slice(0, 2).map((project) => <div key={project.url}><strong>{project.name}</strong><span>{(() => { const tech = mainTechnologies(project.technologies); return tech.shown.length ? tech.shown.join(" · ") + (tech.more ? ` · +${tech.more} more` : "") : "Technologies not recorded"; })()}</span></div>)}{!student.projects.length && <p>No GitHub projects saved yet.</p>}</div>
    {target ? <><p className="profile-target">CV target<strong>{target.title}</strong>{displayName(target.companyName, mode)}</p><button type="button" className="light-button" onClick={() => onAsk("Tailor my CV for " + target.title, target.id)}>Tailor my CV<ArrowRight aria-hidden="true" /></button></> : <a className="light-button" href="#opportunities">Choose a role for your CV<ArrowRight aria-hidden="true" /></a>}
    <details className="profile-details"><summary>View your profile<ChevronDown aria-hidden="true" /></summary><div><div className="skill-list">{student.skills.map((skill) => <span key={skill}>{skill}</span>)}</div>{student.education.map((item) => <p key={item.degree}><strong>{item.degree}</strong><br />{item.institution} · {item.graduationYear}</p>)}{student.projects.map((project) => <div className="project-evidence" key={project.url}><strong>{project.name}</strong><p>{displayName(project.description, mode)}</p><span>{project.commits} repository commits</span>{mode === "live" && /^https:\/\/github\.com\/[\w-]+\/[\w.-]+\/?$/.test(project.url) && <a className="text-action" href={project.url} target="_blank" rel="noopener noreferrer">View repository<ArrowUpRight aria-hidden="true" /></a>}</div>)}{student.experience.map((item) => <p key={item.company + "-" + item.title}><strong>{item.title}</strong><br />{displayName(item.company, mode)}</p>)}{student.certificates.map((item) => <p key={item.name}>{displayName(item.name, mode)}<br /><small>{displayName(item.issuer, mode)}</small></p>)}</div></details>
  </section>;
}
export function NetworkPrompt({ onAsk, title, children, prompt }: { onAsk: AskAssistant; title: string; children: ReactNode; prompt: string }) { return <section className="network-prompt"><h3>{title}</h3><p>{children}</p><TextAction onClick={() => onAsk(prompt)}>Find a connection</TextAction></section>; }
