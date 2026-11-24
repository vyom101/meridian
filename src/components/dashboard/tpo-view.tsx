"use client";

import { ArrowUpRight } from "lucide-react";
import { applicationCounts, stageDistribution } from "@/lib/dashboard/presentation";
import type { DashboardSnapshot } from "@/lib/dashboard/types";
import { sameAlumniCollege } from "@/lib/agents/scout/college";
import { CampusWorkspacePanel } from "@/components/campus/campus-workspace";
import { CandidateMatchingPanel } from "@/components/candidate-matching/panel";
import { PlacementIntelligencePanel } from "@/components/placement-intelligence/panel";
import { PhoneTab } from "./phone-tab";
import { CohortRoster } from "./cohort-roster";
import { ActivityList, ApplicationList, ConnectionList, MetricStrip, NetworkPrompt, OutreachList, SectionHeading, type AskAssistant } from "./shared";

export function TpoView({ snapshot, onAsk }: { snapshot: DashboardSnapshot; onAsk: AskAssistant }) {
  const counts = applicationCounts(snapshot.applications);
  const stages = stageDistribution(snapshot.applications);
  const unsetCount = snapshot.applications.filter((application) => application.stage === null).length;
  const maximum = Math.max(1, unsetCount, ...stages.map((stage) => stage.count));
  const alumni = snapshot.contacts.filter((row) => row.isAlumni && sameAlumniCollege(row.alumniCollegeName ?? "", snapshot.viewer.collegeName) && ["vp", "cxo"].includes(row.seniorityLevel ?? ""));
  return <><PhoneTab tab="overview"><div className="dashboard-heading" id="overview"><div><h1><span>EVERY STUDENT.</span>{" "}<span>A WAY FORWARD.</span></h1><p>{snapshot.viewer.collegeName} · Make the next step count for your whole cohort.</p></div><button type="button" className="primary-button" onClick={() => onAsk("Show our placement funnel")}>Ask for a cohort update<ArrowUpRight aria-hidden="true" /></button></div>
    <MetricStrip items={[{ label: "Students sharing", value: snapshot.students.length, detail: "opted into college sharing" }, { label: "Applications", value: counts.total, detail: "both hiring channels" }, { label: "Interviews", value: counts.interviews, detail: "currently scheduled" }, { label: "Offers", value: counts.offers, detail: "received by students" }]} />
    {snapshot.mode==="live"&&<PlacementIntelligencePanel role="tpo" refreshKey={snapshot.revision}/>}</PhoneTab>
    <div className="dashboard-columns"><div className="dashboard-main-column"><PhoneTab tab="overview"><section className="workspace-panel funnel-panel"><SectionHeading title="Where things stand" description="Application stages across campus and direct hiring." action={<span className="record-count">{counts.total} applications</span>} /><div className="stage-distribution">{stages.map((row) => <div className="distribution-row" key={row.stage}><span>{row.label}</span><div className="distribution-track" aria-hidden="true"><span data-stage={row.stage} style={{ width: `${row.count / maximum * 100}%` }} /></div><strong>{row.count}</strong></div>)}{unsetCount > 0 && <div className="distribution-row"><span>Not set</span><div className="distribution-track" aria-hidden="true"><span data-stage="unset" style={{ width: `${unsetCount / maximum * 100}%` }} /></div><strong>{unsetCount}</strong></div>}</div></section></PhoneTab>
      <PhoneTab tab="students"><CohortRoster snapshot={snapshot} /><ApplicationList snapshot={snapshot} showStudent onAsk={onAsk} />
      {snapshot.mode==="live"&&<CandidateMatchingPanel role="tpo" jobs={snapshot.jobs} onAsk={onAsk} refreshKey={snapshot.revision}/>}</PhoneTab>
      <PhoneTab tab="outreach">{snapshot.mode === "live" ? <CampusWorkspacePanel role="tpo" onAsk={onAsk} /> : <section className="workspace-panel" id="outreach"><SectionHeading title="Company relationships" description="From a first introduction to a campus drive." /><OutreachList snapshot={snapshot} /><div className="panel-footer"><span>{snapshot.outreach.length} college relationships</span><button type="button" className="text-action" onClick={() => onAsk("Find hybrid companies in Mumbai for our next campus drive")}>Discover companies<ArrowUpRight aria-hidden="true" /></button></div></section>}</PhoneTab>
    </div><aside className="dashboard-side-column" aria-label="Placement insights and network"><PhoneTab tab="overview"><section className="cohort-note"><h2>BACK THEIR<br />NEXT MOVE.</h2><p>See campus and off-campus progress together. Find where a conversation or some support could help.</p><a href="#students" className="light-button">Review student progress<ArrowUpRight aria-hidden="true" /></a></section></PhoneTab>
      <PhoneTab tab="alumni"><section className="workspace-panel" id="alumni"><SectionHeading title="Your alumni network" description="VP and C-suite alumni from your college." /><ConnectionList contacts={alumni} mode={snapshot.mode} /></section></PhoneTab>
      <PhoneTab tab="overview"><section className="workspace-panel activity-panel"><SectionHeading title="Recent cohort activity" /><ActivityList snapshot={snapshot} /></section></PhoneTab>
      <PhoneTab tab="alumni"><NetworkPrompt onAsk={onAsk} title="Make the next introduction." prompt="Find my college alumni at VP level and above">Find alumni who could open a new conversation for your students.</NetworkPrompt></PhoneTab>
    </aside></div></>;
}
