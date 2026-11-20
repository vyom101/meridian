"use client";

import { ArrowRight, ArrowUpRight } from "lucide-react";
import { PreferencesPanel } from "@/components/workspace/preferences-panel";
import { applicationCounts, displayName } from "@/lib/dashboard/presentation";
import type { DashboardSnapshot } from "@/lib/dashboard/types";
import { JobExplorer, suggestedSearches } from "@/components/workspace/job-explorer";
import { sameAlumniCollege } from "@/lib/agents/scout/college";
import { ManualApplicationForm } from "@/components/workspace/application-controls";
import { CampusWorkspacePanel } from "@/components/campus/campus-workspace";
import { PhoneTab } from "./phone-tab";
import { ActivityList, ApplicationList, ConnectionList, MetricStrip, NetworkPrompt, ProfileSummary, RoleList, SectionHeading, StageBadge, type AskAssistant } from "./shared";

export function StudentView({ snapshot, onAsk }: { snapshot: DashboardSnapshot; onAsk: AskAssistant }) {
  const counts = applicationCounts(snapshot.applications);
  const student = snapshot.students.find((row) => row.id === snapshot.viewer.id);
  const interview = snapshot.applications.find((row) => row.stage === "interview_scheduled");
  const nextApplication = interview ?? snapshot.applications.find((row) => row.stage === "oa_received") ?? snapshot.applications.find((row) => row.stage === "saved");
  const connections = snapshot.contacts.filter((row) => row.isAlumni && sameAlumniCollege(row.alumniCollegeName ?? "", snapshot.viewer.collegeName));
  const appliedJobs = new Set(snapshot.applications.map((row) => row.jobId));
  const opportunities = snapshot.jobs.filter((row) => !appliedJobs.has(row.id));
  return <><PhoneTab tab="overview"><div className="dashboard-heading" id="overview"><div><h1><span>MAKE YOUR</span>{" "}<span>NEXT MOVE.</span></h1><p>{snapshot.viewer.fullName.split(" ")[0]}, your next chapter starts with what you do today.</p></div><div className="heading-actions"><a className="subtle-button" href="#applications">View applications</a><a className="primary-button" href="#opportunities">Explore roles<ArrowUpRight aria-hidden="true" /></a></div></div>
    <MetricStrip items={[{ label: "Applications", value: counts.total, detail: "campus + direct" }, { label: "In progress", value: counts.active, detail: "active applications" }, { label: "Interviews", value: counts.interviews, detail: "next steps to prepare" }, { label: "Offers", value: counts.offers, detail: "offers received" }]} /></PhoneTab>
    <div className="dashboard-columns"><div className="dashboard-main-column"><PhoneTab tab="applications"><ApplicationList snapshot={snapshot} onAsk={onAsk} />
      {snapshot.mode === "live" && <ManualApplicationForm />}</PhoneTab>
      <PhoneTab tab="opportunities">{snapshot.mode === "live" && <CampusWorkspacePanel role="student" onAsk={onAsk} />}
      <section className="opportunities-section" id="opportunities"><SectionHeading title="Find your next opening" description={snapshot.mode === "live" ? "Real postings, with their original sources and application links." : "Campus and direct roles worth a closer look."} />{snapshot.mode === "live" ? <><PreferencesPanel preferences={snapshot.preferences} mode={snapshot.mode} onAsk={onAsk} /><JobExplorer initialJobs={opportunities.filter((job) => job.isOpen !== false || job.needsRecheck)} savedJobIds={[...appliedJobs].filter((id): id is string => id !== null)} onAsk={onAsk} preferences={snapshot.preferences} suggestions={suggestedSearches(snapshot.preferences, [...(student?.skills ?? []), ...(student?.projects ?? []).flatMap((project) => project.technologies ?? [])])} /></> : <><PreferencesPanel preferences={snapshot.preferences} mode={snapshot.mode} onAsk={onAsk} /><RoleList jobs={opportunities} mode={snapshot.mode} onAsk={onAsk} allowCv /></>}</section></PhoneTab>
      <PhoneTab tab="connections"><section className="workspace-panel" id="connections"><SectionHeading title="Someone to start with" description="Alumni from your college in the shared placement network." /><ConnectionList contacts={connections} mode={snapshot.mode} /><div className="panel-footer"><span>{connections.length} alumni connections</span><button className="text-action" type="button" onClick={() => onAsk("Find my college alumni at VP level and above in Mumbai")}>Explore alumni<ArrowRight aria-hidden="true" /></button></div></section></PhoneTab>
    </div><aside className="dashboard-side-column" aria-label="Profile and next steps">
      <PhoneTab tab="overview"><section className="next-step-panel"><div className="next-step-title"><h2>ONE STEP<br />CLOSER.</h2></div>
        {nextApplication ? <><StageBadge stage={nextApplication.stage} /><p><strong>{nextApplication.jobTitle}</strong><br />{displayName(nextApplication.companyName, snapshot.mode)}</p><span className="quiet-note">{nextApplication.stage === "interview_scheduled" ? "Check your invitation for the time and details." : nextApplication.stage === "oa_received" ? "Check the assessment invitation for instructions and its deadline." : "Read the role and decide if it belongs in your next chapter."}</span><button type="button" className="text-action" onClick={() => onAsk(`Show my ${nextApplication.stage === "interview_scheduled" ? "interview" : nextApplication.stage === "oa_received" ? "assessment" : "saved"} applications at ${nextApplication.companyName}`, nextApplication.jobId ?? undefined)}>Review {nextApplication.stage === "interview_scheduled" ? "interview" : nextApplication.stage === "oa_received" ? "assessment" : "saved role"}<ArrowUpRight aria-hidden="true" /></button></> : <><p>A role that fits your work could be the start of something.</p><a className="text-action" href="#opportunities">Explore your next role<ArrowUpRight aria-hidden="true" /></a></>}
      </section></PhoneTab>
      <PhoneTab tab="profile"><ProfileSummary student={student} mode={snapshot.mode} onAsk={onAsk} target={snapshot.jobs.find((row) => row.id === snapshot.applications.find((row) => row.cv)?.jobId) ?? snapshot.jobs.find((row) => row.isOpen !== false && !row.needsRecheck)} /></PhoneTab>
      <PhoneTab tab="overview"><section className="workspace-panel activity-panel"><SectionHeading title="Recent activity" /><ActivityList snapshot={snapshot} /></section></PhoneTab>
      <PhoneTab tab="connections"><NetworkPrompt onAsk={onAsk} title="Make a new connection." prompt="Find hybrid companies in Mumbai with 10-20 people">Tell your assistant the role, city or kind of company you have in mind.</NetworkPrompt></PhoneTab>
    </aside></div></>;
}
