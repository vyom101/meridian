"use client";

import { useId,useState,type FormEvent } from "react";
import { ArrowUpRight } from "lucide-react";
import type { DashboardJob } from "@/lib/dashboard/types";
import { candidateMatchResponseSchema,type CandidateMatchResponse } from "@/lib/candidate-matching/schemas";
import { EmptyState,SectionHeading,type AskAssistant } from "@/components/dashboard/shared";
import styles from "../placement-tools.module.css";

export function CandidateMatchingPanel({jobs,role,onAsk,refreshKey=""}:{jobs:DashboardJob[];role:"tpo"|"company";onAsk:AskAssistant;refreshKey?:string}) {
  const id=useId();
  const [jobId,setJobId]=useState("");const [cgpa,setCgpa]=useState("");const [technologies,setTechnologies]=useState("");
  const [pending,setPending]=useState(false);const [error,setError]=useState("");
  const [report,setReport]=useState<{data:CandidateMatchResponse;key:string}|null>(null);
  const selected=jobs.find((job)=>job.id===jobId);
  const key=JSON.stringify([role,refreshKey,jobId,selected?.title,selected?.description,selected?.keywords,selected?.canMatchCandidates,cgpa,technologies]);
  function askAssistant() {
    if(!selected)return;
    onAsk(`Rank candidates for ${selected.title}${cgpa?` with minimum CGPA ${cgpa}`:""}${technologies.trim()?` requiring GitHub technologies ${technologies.trim()}`:""}`,selected.id);
  }
  async function submit(event:FormEvent) {
    event.preventDefault();if(pending||!selected||selected.canMatchCandidates===false)return;setPending(true);setError("");setReport(null);
    try {
      const response=await fetch("/api/candidates/match",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({jobId,minCgpa:cgpa?Number(cgpa):null,requiredGithubTech:technologies.split(",").map((term)=>term.trim()).filter(Boolean)})});
      const data=await response.json();if(!response.ok)throw new Error(data.error?.message??"Matching could not finish. Retry or use the candidate filters.");
      const parsed=candidateMatchResponseSchema.safeParse(data);if(!parsed.success)throw new Error("The match results could not be read. Retry from this workspace.");
      setReport({data:parsed.data,key});
    }catch(failure){setError(failure instanceof Error?failure.message:"Matching could not finish. Please retry.");}
    finally{setPending(false);}
  }
  return <section className="workspace-panel" id="candidate-matching" aria-busy={pending}>
    <SectionHeading title="Match candidates to a role" description={role==="company"?"Rank this role’s submitted applicants against its saved job description.":"Find relevant students in your college’s consenting cohort for a saved role."}/>
    <form className={styles.form} onSubmit={submit}>
      <fieldset className={styles.fields} disabled={pending}><legend className="sr-only">Role matching filters</legend>
        <label htmlFor={`${id}-role`}>Saved role<select id={`${id}-role`} required value={jobId} onChange={(event)=>setJobId(event.target.value)}><option value="" disabled>Choose a role</option>{jobs.map((job)=><option key={job.id} value={job.id} disabled={job.canMatchCandidates===false}>{job.title} · {job.companyName}{job.canMatchCandidates===false?" · private description":""}</option>)}</select></label>
        <label htmlFor={`${id}-cgpa`}>Minimum CGPA · optional<input id={`${id}-cgpa`} type="number" min={0} max={10} step="0.1" value={cgpa} onChange={(event)=>setCgpa(event.target.value)} placeholder="Any CGPA"/></label>
        <label className={styles.wide} htmlFor={`${id}-tech`}>Required GitHub technologies · optional<input id={`${id}-tech`} maxLength={480} value={technologies} onChange={(event)=>setTechnologies(event.target.value)} placeholder="For example: React, PostgreSQL" aria-describedby={`${id}-help`}/></label>
      </fieldset>
      <p className={styles.help} id={`${id}-help`}>Required technologies need saved repository evidence. The local model ranks relatedness; it does not prove every qualification or predict a hiring outcome. The first run may take longer while the model loads.</p>
      <div className={styles.actions}><button className="primary-button" type="submit" disabled={pending||!selected||selected.canMatchCandidates===false}>{pending?"Preparing local matches…":report?.key===key&&report.data.coverage.pending>0?"Prepare next batch":"Rank candidates"}<ArrowUpRight aria-hidden="true"/></button><button className="text-action" type="button" disabled={pending||!selected||selected.canMatchCandidates===false} onClick={askAssistant}>Use the assistant<ArrowUpRight aria-hidden="true"/></button></div>
      {pending&&<p role="status" className={styles.help}>Checking saved vectors and preparing at most 20 new candidate profiles. This does not contact anyone.</p>}
      {error&&<p className="form-error" role="alert">{error}</p>}
    </form>
    {!jobs.length&&<EmptyState title="Choose a real role first">Published roles and your authorized campus drives will be available for matching when they are added.</EmptyState>}
    {report?.key===key&&<CandidateMatchResults report={report.data}/>}
  </section>;
}

export function CandidateMatchResults({report}:{report:CandidateMatchResponse}) {
  const {coverage}=report;
  return <div className={styles.results} aria-live="polite">
    <h3>{report.jobTitle}</h3>
    <p className={styles.help}>{coverage.ranked} ranked from {coverage.eligible} candidates meeting the checked filters; {coverage.scanned} of {coverage.total} authorized candidates scanned. {coverage.prepared} profiles prepared this time.</p>
    {coverage.partial&&<p className={styles.notice}>{coverage.pending} candidates still need preparation. {coverage.total>coverage.scanned?"The scan is limited to 200 candidates; narrow the filters before drawing conclusions.":"Use Prepare next batch to continue."} These rankings are incomplete.</p>}
    {coverage.jobInputLimited&&<p className={styles.help}>The job description exceeded the model’s input limit; only bounded sections contributed to this ranking.</p>}
    {!report.candidates.length?<EmptyState title={coverage.pending?"Preparation is incomplete":coverage.partial?"No matches in the current scan":"No candidates meet these filters"}>Review the selected role, evidence and CGPA threshold. A company sees only people who submitted an application to this role.</EmptyState>:<ol className={styles.list}>{report.candidates.map((candidate)=><li className={styles.record} key={candidate.id}>
      <div className={styles.identity}><div><h4>{candidate.fullName}</h4><small>{candidate.collegeName} · {candidate.cgpa===null?"CGPA not shared":`${candidate.cgpa.toFixed(2)} CGPA`}</small></div><div className={styles.score}>{candidate.similarity.toFixed(3)}<small>Semantic similarity</small></div></div>
      {candidate.explanation&&<p className={styles.why}><strong>Why this match:</strong> {candidate.explanation.summary}</p>}
      {!!candidate.explanation?.evidence.length&&<ul className={styles.evidence} aria-label={`Repository evidence for ${candidate.fullName}`}>{candidate.explanation.evidence.slice(0,4).map((row)=><li key={row.skill}><span>{row.skill}</span>{row.projects.slice(0,2).map((project)=><a href={project.url} key={project.url} target="_blank" rel="noopener noreferrer">{project.name}<ArrowUpRight size={12} aria-hidden="true"/></a>)}</li>)}</ul>}
      <p><strong>Saved skill matches:</strong> {candidate.matchedSkills.join(", ")||"No matching skill labels recorded."}</p>
      {candidate.missingSkills.length>0&&<p><strong>Missing skill evidence:</strong> {candidate.missingSkills.join(", ")}</p>}
      <p className={styles.help}>{candidate.eligibilityNotes.join(" ")}{candidate.inputLimited?" Candidate text was shortened to fit the model.":""}</p>
      {!!candidate.projects.length&&<div className={styles.sources}>{candidate.projects.map((project)=><a href={project.url} key={project.url} target="_blank" rel="noopener noreferrer">{project.name}<ArrowUpRight size={13} aria-hidden="true"/></a>)}</div>}
    </li>)}</ol>}
    <p className={styles.help}>Similarity ranges from −1 to 1 and is useful for ordering related evidence. It is not a percentage or a hiring probability. Skill matches use saved profile or repository data; review the linked work before deciding.</p>
  </div>;
}
