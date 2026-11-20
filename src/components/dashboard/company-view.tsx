"use client";

import { ArrowUpRight } from "lucide-react";
import { applicationCounts, displayName } from "@/lib/dashboard/presentation";
import type { DashboardSnapshot } from "@/lib/dashboard/types";
import { CampusWorkspacePanel } from "@/components/campus/campus-workspace";
import { CandidateMatchingPanel } from "@/components/candidate-matching/panel";
import { PlacementIntelligencePanel } from "@/components/placement-intelligence/panel";
import { CompanyJobsPanel } from "@/components/company-jobs/company-jobs-panel";
import { PhoneTab } from "./phone-tab";
import { ActivityList, CandidateList, ConnectionList, MetricStrip, OutreachList, RoleList, SectionHeading, type AskAssistant } from "./shared";

export function CompanyView({ snapshot, onAsk }: { snapshot: DashboardSnapshot; onAsk: AskAssistant }) {
  const counts = applicationCounts(snapshot.applications);
  const company = snapshot.companies.find((row) => row.id === snapshot.viewer.companyId);
  const colleges = new Set(snapshot.outreach.map((row) => row.collegeName));
  const projects = snapshot.students.reduce((total, student) => total + student.projects.length, 0);
  return <><PhoneTab tab="overview"><div className="dashboard-heading" id="overview"><div><h1><span>LOOK BEYOND</span>{" "}<span>THE RESUME.</span></h1><p>{company ? displayName(company.name, snapshot.mode) : "Your hiring workspace"} · Meet the people. See what they can build.</p></div><button type="button" className="primary-button" onClick={() => onAsk("Show applicants with React and TypeScript skills")}>Find candidates<ArrowUpRight aria-hidden="true" /></button></div>
    <MetricStrip items={[{ label: "Candidates", value: snapshot.students.length, detail: "applied to your roles" }, { label: "Listed roles", value: snapshot.jobs.length, detail: "in this workspace" }, { label: "Campus connections", value: colleges.size, detail: "college relationships" }, { label: "Interviews", value: counts.interviews, detail: "conversations underway" }]} />
    {snapshot.mode==="live"&&<PlacementIntelligencePanel role="company" refreshKey={snapshot.revision}/>}</PhoneTab>
    <div className="dashboard-columns"><div className="dashboard-main-column"><PhoneTab tab="candidates"><CandidateList snapshot={snapshot} onAsk={onAsk} />
      {snapshot.mode==="live"&&<CandidateMatchingPanel role="company" jobs={snapshot.jobs} onAsk={onAsk} refreshKey={snapshot.revision}/>}</PhoneTab>
      <PhoneTab tab="roles"><section className="opportunities-section" id="roles"><SectionHeading title="Your listed roles" description="The opportunities behind your candidate pipeline." /><RoleList jobs={snapshot.jobs} mode={snapshot.mode} onAsk={onAsk} /></section>
      {snapshot.mode === "live" && <CompanyJobsPanel />}</PhoneTab>
      <PhoneTab tab="outreach">{snapshot.mode === "live" ? <CampusWorkspacePanel role="company" onAsk={onAsk} /> : <section className="workspace-panel" id="outreach"><SectionHeading title="Campus relationships" description="The people and conversations moving hiring forward." /><OutreachList snapshot={snapshot} /></section>}</PhoneTab>
    </div><aside className="dashboard-side-column" aria-label="Hiring context and activity"><PhoneTab tab="overview"><section className="cohort-note"><h2>THE WORK<br />SPEAKS.</h2><p>Your applicants have {projects} saved GitHub {projects === 1 ? "project" : "projects"} to explore. Follow the code alongside their experience.</p><a className="light-button" href="#candidates">Explore your candidates<ArrowUpRight aria-hidden="true" /></a></section></PhoneTab>
      <PhoneTab tab="outreach"><section className="workspace-panel"><SectionHeading title="Your company contacts" description="People in your shared hiring network." /><ConnectionList contacts={snapshot.contacts.filter((row) => row.companyId === snapshot.viewer.companyId)} mode={snapshot.mode} /></section></PhoneTab>
      <PhoneTab tab="overview"><section className="workspace-panel activity-panel"><SectionHeading title="Recent hiring activity" /><ActivityList snapshot={snapshot} /></section></PhoneTab>
    </aside></div></>;
}
