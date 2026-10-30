"use client";

import { useEffect,useState } from "react";
import { ArrowUpRight,RefreshCw } from "lucide-react";
import { placementIntelligenceSchema,type PlacementIntelligence } from "@/lib/placement-intelligence/schemas";
import { SectionHeading } from "@/components/dashboard/shared";
import styles from "../placement-tools.module.css";

export function PlacementIntelligencePanel({role,refreshKey=""}:{role:"tpo"|"company";refreshKey?:string}) {
  const [report,setReport]=useState<{data:PlacementIntelligence;key:string}|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState("");
  const [revision,setRevision]=useState(0);
  const key=JSON.stringify([role,refreshKey,revision]);
  const currentReport=report?.key===key?report.data:null;
  useEffect(()=>{
    const controller=new AbortController();
    const read=async()=>{
      setLoading(true);setError("");setReport(null);
      try {
        const response=await fetch("/api/placement/intelligence",{credentials:"same-origin",cache:"no-store",signal:controller.signal});
        const data=await response.json();if(!response.ok)throw new Error(data.error?.message??"Placement insights could not be loaded.");
        const parsed=placementIntelligenceSchema.safeParse(data);if(!parsed.success||parsed.data.role!==role)throw new Error("Open your assigned workspace and retry the insights.");
        if(!controller.signal.aborted)setReport({data:parsed.data,key});
      }catch(failure){if(!controller.signal.aborted)setError(failure instanceof Error?failure.message:"Placement insights could not be loaded.");}
      finally{if(!controller.signal.aborted)setLoading(false);}
    };void read();return()=>controller.abort();
  },[role,key]);
  return <section className="workspace-panel" id="placement-insights" aria-busy={loading}>
    <SectionHeading title="Placement insights" description="Observed progress and practical next steps from your authorized records." action={<button className="text-action" type="button" disabled={loading} onClick={()=>setRevision((value)=>value+1)}><RefreshCw aria-hidden="true"/>{loading?"Checking…":"Refresh insights"}</button>}/>
    {loading&&!currentReport&&<p role="status" className={styles.help}>Checking saved stages, history and campus deadlines…</p>}
    {error&&<p role="alert" className="form-error">{error} Use Refresh insights to retry.</p>}
    {currentReport&&<PlacementIntelligenceResults report={currentReport}/>}
  </section>;
}

export function PlacementIntelligenceResults({report}:{report:PlacementIntelligence}) {
  return <div>
    <p className={styles.help}>{report.summary.submitted} submitted applications · {report.summary.stale} active records with no update for at least 14 days. Assessment observations below use the last {report.windowDays} days.</p>
    {report.coverage.limited&&<p className={styles.notice}>Coverage is limited to {report.coverage.applicationsScanned} of {report.coverage.totalApplications} applications or the available history limit. Treat these as partial observations.</p>}
    {report.assessments.length>0&&<div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Assessment progression observations"><table className={styles.table}><caption className="sr-only">Observed assessment steps, with unresolved and excluded histories shown separately</caption><thead><tr><th scope="col">Role</th><th scope="col">Progressed</th><th scope="col">Rejected after assessment</th><th scope="col">Unresolved</th><th scope="col">Excluded history</th></tr></thead><tbody>{report.assessments.slice(0,10).map((row)=><tr key={row.jobId||`${row.companyName}:${row.jobTitle}`}><th scope="row">{row.jobTitle}<small>{row.companyName}</small></th><td>{row.progressed}</td><td>{row.rejected}</td><td>{row.unresolved}</td><td>{row.excluded}</td></tr>)}</tbody></table>{report.assessments.length>10&&<p className={styles.help}>Showing 10 of {report.assessments.length} role groups. Ask the assistant about the pipeline for more context.</p>}</div>}
    <ul className={styles.list}>{report.insights.map((insight)=><li className={styles.record} key={insight.id}><h3>{insight.title}</h3><p>{insight.detail}</p><div className={styles.sources}><a href={insight.href} {...(insight.href.startsWith("https://")||insight.href.startsWith("http://")?{target:"_blank",rel:"noopener noreferrer"}:{})}>{insight.category==="outreach"||insight.category==="alumni"?"Review published lead":insight.category==="deadline"?"Review campus drives":"Review records"}<ArrowUpRight size={13} aria-hidden="true"/></a>{insight.sources.map((source)=><a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer">Source · <time dateTime={source.checkedAt}>{new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeZone:"Asia/Kolkata"}).format(new Date(source.checkedAt))}</time></a>)}</div></li>)}</ul>
    {!report.insights.length&&<p className={styles.help}>No next-step signals meet the current rules. Refresh after more progress is recorded.</p>}
    <p className={styles.help}>Current stage counts are separate from observed progression. Suggestions support review; they do not establish rejection causes or send messages.</p>
  </div>;
}
